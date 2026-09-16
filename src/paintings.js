import * as THREE from 'three';
import { REF_W, PAD } from './paint-recipes.js';

// Tableaux qui se peignent selon la technique de leur auteur, pilotés par uProgress ∈ [0, 1] (défilement).
//
// Le travail lourd est fait une fois, dans des workers (voir paint-recipes.js) : filtres de Kuwahara,
// champ de flux, placement des touches dans l'ordre de pose d'un peintre, encodage par pixel de la
// couleur et de l'instant d'arrivée du pinceau. Le shader ne fait que composer ces couches :
// une poignée de lectures de texture par pixel, quel que soit le nombre de touches.

const MAX_LAYERS = 6;
const WORKERS = Math.max(1, Math.min(2, (navigator.hardwareConcurrency || 2) - 1));

const vert = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

const frag = /* glsl */ `
uniform sampler2D tPaint;
uniform sampler2D tC0;
uniform sampler2D tC1;
uniform sampler2D tT;
uniform float uLayers;
uniform float uReady;
uniform float uProgress;
uniform float uLight;
uniform float uSoft[${MAX_LAYERS}];
uniform vec3 uAtlas;   // x = hauteur d'une rangée, y = marge, z = hauteur de l'image (fractions de l'atlas)
uniform vec3 uGround;  // préparation de la toile (linéaire)
uniform vec3 uGlaze;   // début, fin, intensité du glacis final
uniform vec2 uCanvasM;
varying vec2 vUv;

float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main(){
  vec2 uv = vUv;
  float p = uProgress;

  // toile préparée : léger grain de lin
  vec2 weave = uv * uCanvasM * 160.0;
  float grain = 0.5 + 0.25 * (sin(weave.x) + sin(weave.y)) + (hash(floor(uv * uCanvasM * 400.0)) - 0.5) * 0.3;
  vec3 col = uGround * (0.96 + 0.05 * grain);

  if (uReady > 0.5) {
    for (int i = 0; i < ${MAX_LAYERS}; i++) {
      if (float(i) >= uLayers) break;
      vec2 a = vec2(uv.x, (uLayers - 1.0 - float(i)) * uAtlas.x + uAtlas.y + uv.y * uAtlas.z);
      // lectures à niveau explicite : pas de dérivées implicites dans une boucle (compatibilité ANGLE/D3D)
      vec4 t = textureLod(tT, a, 0.0);
      vec4 c0 = textureLod(tC0, a, 0.0);
      vec4 c1 = textureLod(tC1, a, 0.0);
      float s = uSoft[i];
      col = mix(col, c0.rgb, c0.a * smoothstep(t.r, t.r + s, p));
      col = mix(col, c1.rgb, c1.a * smoothstep(t.g, t.g + s, p));
    }
    col = mix(col, texture2D(tPaint, uv).rgb, uGlaze.z * smoothstep(uGlaze.x, uGlaze.y, p));
  }

  // lampe de tableau au-dessus du cadre
  float lampFall = mix(0.55, 1.15, pow(max(uv.y, 0.001), 1.3)) * (0.82 + 0.18 * (1.0 - abs(uv.x - 0.5) * 2.0));
  gl_FragColor = vec4(col * lampFall * uLight, 1.0);
}
`;

// Pixels de référence (REF_W de large) lus sur le fil principal, envoyés au worker sans copie
function readPixels(image) {
  const c = document.createElement('canvas');
  c.width = REF_W;
  c.height = Math.max(1, Math.round((image.height / image.width) * REF_W));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, c.width, c.height);
  const src = ctx.getImageData(0, 0, c.width, c.height).data;
  const rgb = new Float32Array(c.width * c.height * 3);
  for (let i = 0; i < c.width * c.height; i++) {
    rgb[i * 3] = src[i * 4] / 255;
    rgb[i * 3 + 1] = src[i * 4 + 1] / 255;
    rgb[i * 3 + 2] = src[i * 4 + 2] / 255;
  }
  return { w: c.width, h: c.height, rgb };
}

// File de calcul répartie sur quelques workers
function createPainterPool() {
  const pending = new Map();
  let nextId = 0;
  const workers = Array.from({ length: WORKERS }, () => {
    const wk = new Worker('paint-worker.js', { type: 'module' });
    wk.onmessage = (e) => {
      const job = pending.get(e.data.id);
      if (!job) return;
      pending.delete(e.data.id);
      if (e.data.error) job.reject(new Error(e.data.error));
      else job.resolve(e.data.atlas);
    };
    return wk;
  });
  let rr = 0;
  return {
    run(name, ref) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        workers[rr++ % workers.length].postMessage({ id, name, w: ref.w, h: ref.h, rgb: ref.rgb.buffer }, [ref.rgb.buffer]);
      });
    },
    dispose() {
      workers.forEach((w) => w.terminate());
    },
  };
}

function atlasTextures(atlas) {
  const color = (data) => {
    const t = new THREE.DataTexture(data, atlas.w, atlas.h, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.colorSpace = THREE.SRGBColorSpace;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    return t;
  };
  const half = new Uint16Array(atlas.times.length);
  for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(atlas.times[i]);
  const times = new THREE.DataTexture(half, atlas.w, atlas.h, THREE.RGBAFormat, THREE.HalfFloatType);
  times.minFilter = times.magFilter = THREE.LinearFilter;
  times.generateMipmaps = false;
  times.needsUpdate = true;
  return { c0: color(atlas.c0), c1: color(atlas.c1), times };
}

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

export async function loadPaintings(defs, scene, renderer, onProgress) {
  const loader = new THREE.TextureLoader();
  const textures = await Promise.all(
    defs.map((d) =>
      loader.loadAsync(`assets/paintings/${d.file}.jpg`).then((t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        return t;
      })
    )
  );

  const gold = new THREE.MeshStandardMaterial({ color: 0xb08d57, metalness: 0.9, roughness: 0.38, envMapIntensity: 0.6 });
  const liner = new THREE.MeshStandardMaterial({ color: 0x2a221a, metalness: 0.2, roughness: 0.7 });
  const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  blank.needsUpdate = true;
  const pool = createPainterPool();
  let done = 0;

  const paintings = defs.map((d, index) => {
    const tex = textures[index];
    const w = d.width;
    const h = w / d.aspect;
    const group = new THREE.Group();
    group.position.set(...d.pos);
    group.rotation.y = d.side < 0 ? Math.PI / 2 : -Math.PI / 2; // la toile regarde le centre de la nef

    const uniforms = {
      tPaint: { value: tex },
      tC0: { value: blank },
      tC1: { value: blank },
      tT: { value: blank },
      uLayers: { value: 0 },
      uReady: { value: 0 },
      uProgress: { value: 0 },
      uLight: { value: 0.3 },
      uSoft: { value: new Array(MAX_LAYERS).fill(0.01) },
      uAtlas: { value: new THREE.Vector3(1, 0, 1) },
      uGround: { value: new THREE.Vector3(0.8, 0.78, 0.74) },
      uGlaze: { value: new THREE.Vector3(0.95, 1, 0.5) },
      uCanvasM: { value: new THREE.Vector2(w, h) },
    };
    const canvasMesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms }));
    canvasMesh.position.z = 0.012;
    group.add(canvasMesh);

    // cadre doré mouluré : quatre baguettes + fond sombre
    const fw = 0.12;
    const depth = 0.08;
    for (const [bw, bh, x, y] of [
      [w + fw * 2, fw, 0, h / 2 + fw / 2],
      [w + fw * 2, fw, 0, -h / 2 - fw / 2],
      [fw, h, -w / 2 - fw / 2, 0],
      [fw, h, w / 2 + fw / 2, 0],
    ]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, depth), gold);
      bar.position.set(x, y, depth / 2);
      group.add(bar);
    }
    group.add(new THREE.Mesh(new THREE.PlaneGeometry(w + 0.04, h + 0.04), liner));

    // lampe de tableau en laiton
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, w * 0.5, 12), new THREE.MeshBasicMaterial({ color: 0xffd9a8 }));
    lamp.rotation.z = Math.PI / 2;
    lamp.position.set(0, h / 2 + fw + 0.12, 0.22);
    group.add(lamp);

    scene.add(group);
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(canvasMesh).union(new THREE.Box3().setFromObject(lamp));
    const anchor = new THREE.Vector3(0, h * 0.2, 0.02).applyMatrix4(group.matrixWorld);
    const painting = { ...d, index, group, canvas: canvasMesh, uniforms, box, anchor, presence: 0, seen: false, kind: 'painting', ready: false };

    // calcul de la recette en tâche de fond : la toile reste préparée (vierge) en attendant
    pool
      .run(d.id, readPixels(tex.image))
      .then((atlas) => {
        const t = atlasTextures(atlas);
        uniforms.tC0.value = t.c0;
        uniforms.tC1.value = t.c1;
        uniforms.tT.value = t.times;
        uniforms.uLayers.value = atlas.count;
        uniforms.uSoft.value = atlas.soft.concat(new Array(MAX_LAYERS - atlas.count).fill(0.01)).slice(0, MAX_LAYERS);
        uniforms.uAtlas.value.set(atlas.rowH / atlas.h, PAD / atlas.h, atlas.imageH / atlas.h);
        uniforms.uGround.value.set(...atlas.ground.map(srgbToLinear));
        uniforms.uGlaze.value.set(...atlas.glaze);
        uniforms.uReady.value = 1;
        painting.ready = true;
      })
      .catch((err) => console.error(`Peinture ${d.id} :`, err))
      .finally(() => {
        onProgress(++done / defs.length);
        if (done === defs.length) pool.dispose();
      });

    return painting;
  });

  return paintings;
}
