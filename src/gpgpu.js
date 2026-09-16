import * as THREE from 'three';
import { GPUComputationRenderer } from 'three/examples/jsm/misc/GPUComputationRenderer.js';
import { MeshSurfaceSampler } from 'three/examples/jsm/math/MeshSurfaceSampler.js';
import { snoise } from './shaders.js';

// Simulation GPGPU (ping-pong de textures flottantes), un texel par particule.
// Récit : buste -> bloc équarri (uMorph 0 -> 1) -> taille (1 -> 2).
// Pendant la taille, les particules « matière » rejoignent la surface du buste ;
// les particules « éclat » sont lâchées : gravité, projection, rebond et frottement sur le sol.

export const FLOOR_Y = -1.0;
// Bloc équarri 34 x 36 x 56 cm à l'échelle du buste (51 cm = 2 unités)
const BLOCK = { w: 1.33, d: 1.41, y0: FLOOR_Y, y1: FLOOR_Y + 2.2 };
const CHIP_RATIO = 0.4;

const common = /* glsl */ `
${snoise}
uniform float uGroundY;
// dessus du socle (local) ou sol de la salle au-delà
float floorAt(vec2 xz){ return (abs(xz.x) < 0.9 && abs(xz.y) < 0.9) ? ${FLOOR_Y.toFixed(3)} : uGroundY; }
float seg(float m, float i, float r){ return smoothstep(0.0, 1.0, clamp((m - i) * 1.45 - r * 0.45, 0.0, 1.0)); }
`;

const velocityShader = /* glsl */ `
uniform float uTime;
uniform float uDelta;
uniform float uMorph;
uniform float uScatter;
uniform float uWind;
uniform float uBurst;
uniform vec3 uPointer;
uniform vec3 uPointerVel;
uniform vec3 uBurstAt;
uniform vec3 uCamDir;
uniform sampler2D tBust;
uniform sampler2D tBlock;
uniform sampler2D tRand;
${common}
vec3 curl(vec3 p){
  const float e = 0.12;
  vec3 dx = vec3(e, 0.0, 0.0), dy = vec3(0.0, e, 0.0), dz = vec3(0.0, 0.0, e);
  vec3 oy = vec3(31.416, -47.853, 12.793), oz = vec3(-233.145, -113.408, -185.31);
  float x = (snoise(p + dy + oz) - snoise(p - dy + oz)) - (snoise(p + dz + oy) - snoise(p - dz + oy));
  float y = (snoise(p + dz) - snoise(p - dz)) - (snoise(p + dx + oz) - snoise(p - dx + oz));
  float z = (snoise(p + dx + oy) - snoise(p - dx + oy)) - (snoise(p + dy) - snoise(p - dy));
  return vec3(x, y, z) / (2.0 * e);
}
void main(){
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec3 pos = texture2D(texturePosition, uv).xyz;
  vec3 vel = texture2D(textureVelocity, uv).xyz;
  vec4 R = texture2D(tRand, uv);
  float chip = step(0.5, R.w);

  float s1 = seg(uMorph, 0.0, R.x);
  float s2 = seg(uMorph, 1.0, R.z);
  vec3 bust = texture2D(tBust, uv).xyz;
  vec3 block = texture2D(tBlock, uv).xyz;
  vec3 target = mix(bust, block, s1);
  target = mix(target, bust, s2 * (1.0 - chip));

  float tr = s1 * (1.0 - s1) + s2 * (1.0 - s2) * (1.0 - chip);
  float turb = clamp(tr * 1.6 + uScatter, 0.0, 1.0);
  float freed = chip * step(0.5, s2);

  float stiff = mix(18.0, 2.2, turb) * (0.6 + R.y * 0.8);
  vec3 acc = (target - pos) * stiff * (1.0 - freed);
  acc += curl(pos * 0.55 + vec3(0.0, uTime * 0.07, 0.0)) * (0.25 + turb * 1.5 + abs(uWind) * 2.0) * (1.0 - freed * 0.85);

  // éclats : gravité + projection vers l'extérieur tant qu'ils sont en l'air
  float airborne = step(floorAt(pos.xz) + 0.02, pos.y);
  vec3 radial = normalize(vec3(pos.x, 0.0, pos.z) + 1e-4);
  acc.y -= 7.5 * freed;
  acc += radial * freed * airborne * smoothstep(-0.6, 1.0, pos.y) * (2.5 + R.y * 4.0);

  // pointeur : répulsion, tourbillon, entraînement
  vec3 d = pos - uPointer;
  vec3 dn = normalize(d + 1e-5);
  float fall = exp(-dot(d, d) * 5.0);
  acc += dn * fall * 26.0;
  acc += cross(dn, uCamDir) * fall * 16.0;
  acc += uPointerVel * fall * 5.0;
  vec3 b = pos - uBurstAt;
  acc += normalize(b + 1e-5) * uBurst * exp(-dot(b, b) * 0.8) * 80.0;

  vel += acc * uDelta;
  vel *= exp(-uDelta * mix(mix(6.5, 1.8, turb), 0.5, freed));

  // sol : rebond amorti et frottement
  if (pos.y <= floorAt(pos.xz) + 0.004 && vel.y < 0.0) {
    vel.y *= -0.25;
    vel.xz *= 0.78;
  }
  gl_FragColor = vec4(vel, 1.0);
}
`;

const positionShader = /* glsl */ `
uniform float uDelta;
uniform float uGroundY;
float floorAt(vec2 xz){ return (abs(xz.x) < 0.9 && abs(xz.y) < 0.9) ? ${FLOOR_Y.toFixed(3)} : uGroundY; }
void main(){
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec4 p = texture2D(texturePosition, uv);
  vec3 v = texture2D(textureVelocity, uv).xyz;
  vec3 n = p.xyz + v * uDelta;
  n.y = max(n.y, floorAt(n.xz) + 0.003);
  gl_FragColor = vec4(n, p.w);
}
`;

const renderVert = /* glsl */ `
uniform sampler2D tPos;
uniform sampler2D tVel;
uniform float uTime;
uniform float uMorph;
uniform float uSize;
uniform float uPixelRatio;
uniform float uAlpha;
uniform float uFocus;
uniform float uAperture;
uniform vec3 uAudio;
attribute vec2 aRef;
attribute vec4 aRand;
varying vec3 vColor;
varying float vAlpha;
varying float vCoc;
float seg(float m, float i, float r){ return smoothstep(0.0, 1.0, clamp((m - i) * 1.45 - r * 0.45, 0.0, 1.0)); }
void main(){
  vec3 p = texture2D(tPos, aRef).xyz;
  vec3 v = texture2D(tVel, aRef).xyz;
  float chip = step(0.5, aRand.w);
  float s1 = seg(uMorph, 0.0, aRand.x);
  float s2 = seg(uMorph, 1.0, aRand.z);

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = max(0.05, -mv.z);

  float onFloor = chip * s2 * (1.0 - smoothstep(${(FLOOR_Y + 0.01).toFixed(3)}, ${(FLOOR_Y + 0.25).toFixed(3)}, p.y));
  float base = uSize * (0.35 + aRand.y * aRand.y * 1.3) * mix(1.0, 0.7, chip * s2);
  float sharpPx = max(1.6, base * uPixelRatio / depth);
  float coc = clamp(abs(depth - uFocus) * uAperture, 0.0, 1.0);
  float size = sharpPx + coc * 30.0 * uPixelRatio;
  gl_PointSize = size;

  float speed = length(v);
  vec3 marble = mix(vec3(1.0, 0.95, 0.88), vec3(0.86, 0.84, 0.8), aRand.y);
  vec3 raw = mix(vec3(0.9, 0.93, 0.98), vec3(0.72, 0.72, 0.74), aRand.z);
  vec3 col = mix(marble, raw, s1 * (1.0 - s2 * (1.0 - chip)));
  float density = mix(0.24, 0.3, s1) * mix(1.0, 0.55, onFloor);
  vColor = col * density * (1.0 + smoothstep(0.3, 2.5, speed) * 1.6 + uAudio.z * 0.6);

  // conservation d'énergie : un point hors mise au point s'étale et s'assombrit
  float energy = clamp((sharpPx * sharpPx) / (size * size), 0.035, 1.0);
  vAlpha = uAlpha * energy * (0.92 + 0.08 * sin(uTime * (0.3 + aRand.y * 0.6) + aRand.x * 60.0));
  vCoc = coc;
}
`;

const renderFrag = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
varying float vCoc;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float sharp = pow(1.0 - d, 2.0);
  float disc = smoothstep(1.0, 0.82, d) * (0.55 + 0.45 * smoothstep(0.55, 0.95, d));
  float a = mix(sharp, disc, smoothstep(0.12, 0.5, vCoc));
  gl_FragColor = vec4(vColor, a * vAlpha);
}
`;

function dataTexture(size, data) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

// Projette un point du buste sur la face du bloc dans sa direction horizontale
function toBlockSurface(x, y, z, out) {
  const hx = BLOCK.w / 2;
  const hz = BLOCK.d / 2;
  const len = Math.hypot(x, z) || 1e-4;
  const dx = x / len;
  const dz = z / len;
  const t = Math.min(hx / Math.max(Math.abs(dx), 1e-4), hz / Math.max(Math.abs(dz), 1e-4));
  const jitter = Math.random() * 0.035;
  out[0] = dx * (t - jitter);
  out[1] = y;
  out[2] = dz * (t - jitter);
  return out;
}

function randomBlockPoint(out) {
  const hx = BLOCK.w / 2;
  const hz = BLOCK.d / 2;
  const H = BLOCK.y1 - BLOCK.y0;
  if (Math.random() < 0.3) {
    out[0] = (Math.random() * 2 - 1) * hx;
    out[1] = BLOCK.y0 + Math.random() * H;
    out[2] = (Math.random() * 2 - 1) * hz;
    return out;
  }
  // faces pondérées par leur aire, avec un léger relief de coups de pointe
  const aX = BLOCK.d * H;
  const aZ = BLOCK.w * H;
  const aY = BLOCK.w * BLOCK.d;
  const r = Math.random() * (2 * aX + 2 * aZ + aY);
  const u = Math.random() * 2 - 1;
  const v = Math.random();
  const dent = Math.random() * 0.03;
  if (r < 2 * aX) {
    const s = r < aX ? 1 : -1;
    out[0] = s * (hx - dent);
    out[1] = BLOCK.y0 + v * H;
    out[2] = u * hz;
  } else if (r < 2 * aX + 2 * aZ) {
    const s = r < 2 * aX + aZ ? 1 : -1;
    out[0] = u * hx;
    out[1] = BLOCK.y0 + v * H;
    out[2] = s * (hz - dent);
  } else {
    out[0] = u * hx;
    out[1] = BLOCK.y1 - dent;
    out[2] = (v * 2 - 1) * hz;
  }
  return out;
}

export class ParticleSim {
  constructor(renderer, bustMesh, size) {
    this.size = size;
    const count = (this.count = size * size);
    const gpu = (this.gpu = new GPUComputationRenderer(size, size, renderer));
    const touch = matchMedia('(pointer: coarse)').matches;
    gpu.setDataType(touch ? THREE.HalfFloatType : THREE.FloatType);

    const bust = (this.bust = new Float32Array(count * 4));
    const block = new Float32Array(count * 4);
    const rand = new Float32Array(count * 4);
    const pos0 = gpu.createTexture();
    const vel0 = gpu.createTexture();
    const P = pos0.image.data;

    const sampler = new MeshSurfaceSampler(bustMesh).build();
    const v = new THREE.Vector3();
    const tmp = [0, 0, 0];
    const H = BLOCK.y1 - BLOCK.y0;
    for (let i = 0; i < count; i++) {
      const k = i * 4;
      sampler.sample(v);
      bust.set([v.x, v.y, v.z, 1], k);
      const chip = Math.random() < CHIP_RATIO;
      if (chip) randomBlockPoint(tmp);
      else toBlockSurface(v.x, v.y, v.z, tmp);
      block.set([tmp[0], tmp[1], tmp[2], 1], k);
      // ordre de taille : du haut vers le bas, avec un peu d'aléa
      const carve = (1 - (tmp[1] - BLOCK.y0) / H) * 0.75 + Math.random() * 0.25;
      rand.set([Math.random(), Math.random(), carve, chip ? 1 : 0], k);
      // départ : essaim de poussière dispersé, aspiré vers le buste à l'entrée
      const u = Math.random() * 2 - 1;
      const th = Math.random() * Math.PI * 2;
      const rr = 2.5 + Math.random() * 5;
      P.set([Math.sqrt(1 - u * u) * Math.cos(th) * rr, Math.abs(u) * rr * 0.6, Math.sqrt(1 - u * u) * Math.sin(th) * rr, 1], k);
    }

    this.velVar = gpu.addVariable('textureVelocity', velocityShader, vel0);
    this.posVar = gpu.addVariable('texturePosition', positionShader, pos0);
    gpu.setVariableDependencies(this.velVar, [this.velVar, this.posVar]);
    gpu.setVariableDependencies(this.posVar, [this.velVar, this.posVar]);

    this.simUniforms = Object.assign(this.velVar.material.uniforms, {
      uTime: { value: 0 },
      uDelta: { value: 0 },
      uGroundY: { value: -40 },
      uMorph: { value: 0 },
      uScatter: { value: 0 },
      uWind: { value: 0 },
      uBurst: { value: 0 },
      uPointer: { value: new THREE.Vector3(99, 99, 99) },
      uPointerVel: { value: new THREE.Vector3() },
      uBurstAt: { value: new THREE.Vector3() },
      uCamDir: { value: new THREE.Vector3(0, 0, -1) },
      tBust: { value: dataTexture(size, bust) },
      tBlock: { value: dataTexture(size, block) },
      tRand: { value: dataTexture(size, rand) },
    });
    this.posVar.material.uniforms.uDelta = this.simUniforms.uDelta;
    this.posVar.material.uniforms.uGroundY = this.simUniforms.uGroundY;
    const err = gpu.init();
    if (err) throw new Error(err);

    const ref = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      ref[i * 2] = ((i % size) + 0.5) / size;
      ref[i * 2 + 1] = (Math.floor(i / size) + 0.5) / size;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aRef', new THREE.BufferAttribute(ref, 2));
    g.setAttribute('aRand', new THREE.BufferAttribute(rand, 4));
    this.uniforms = {
      tPos: { value: null },
      tVel: { value: null },
      uTime: { value: 0 },
      uMorph: { value: 0 },
      uSize: { value: 16 },
      uPixelRatio: { value: 1 },
      uAlpha: { value: 0 },
      uFocus: { value: 6 },
      uAperture: { value: 0.1 },
      uAudio: { value: new THREE.Vector3() },
    };
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        vertexShader: renderVert,
        fragmentShader: renderFrag,
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.points.frustumCulled = false;
    this.bind();
  }

  bind() {
    this.uniforms.tPos.value = this.gpu.getCurrentRenderTarget(this.posVar).texture;
    this.uniforms.tVel.value = this.gpu.getCurrentRenderTarget(this.velVar).texture;
  }

  step(dt, time) {
    this.simUniforms.uDelta.value = Math.min(dt, 1 / 30);
    this.simUniforms.uTime.value = time;
    this.gpu.compute();
    this.bind();
  }

  // Point de la surface du buste, pour placer un coup de ciseau dans l'espace
  samplePosition(out, minY = -1) {
    for (let n = 0; n < 8; n++) {
      const i = Math.floor(Math.random() * this.count) * 4;
      out.set(this.bust[i], this.bust[i + 1], this.bust[i + 2]);
      if (out.y >= minY) break;
    }
    return out;
  }
}
