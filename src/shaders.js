// Simplex noise 3D — Ian McEwan, Ashima Arts (licence MIT)
export const snoise = /* glsl */ `
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+10.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0);
  const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy));
  vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);
  vec3 l=1.0-g;
  vec3 i1=min(g.xyz,l.zxy);
  vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;
  vec3 x2=x0-i2+C.yyy;
  vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857;
  vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z);
  vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy;
  vec4 y=y_*ns.x+ns.yyyy;
  vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);
  vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0;
  vec4 s1=floor(b1)*2.0+1.0;
  vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;
  vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);
  vec3 p1=vec3(a0.zw,h.y);
  vec3 p2=vec3(a1.xy,h.z);
  vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.5-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);
  m=m*m;
  return 105.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
`;

/* ---------- Poussière dans le faisceau (bokeh) ---------- */
export const dustVert = /* glsl */ `
uniform float uTime;
uniform float uPixelRatio;
uniform float uFocus;
uniform float uAperture;
attribute vec4 aRand;
varying float vAlpha;
varying float vCoc;
void main(){
  vec3 p = position;
  p.y = mod(p.y + uTime * (0.015 + aRand.x * 0.03) + 1.0, 7.0) - 1.0;
  p.x += sin(uTime * 0.2 + aRand.y * 20.0) * 0.15;
  p.z += cos(uTime * 0.17 + aRand.x * 13.0) * 0.12;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = max(0.05, -mv.z);
  float sharp = max(1.0, (2.0 + aRand.z * 5.0) * uPixelRatio / depth);
  float coc = clamp(abs(depth - uFocus) * uAperture * 1.3, 0.0, 1.0);
  float size = sharp + coc * 36.0 * uPixelRatio;
  gl_PointSize = size;
  float h = clamp((5.0 - p.y) / 6.0, 0.0, 1.0);
  float coneR = mix(0.2, 1.7, h);
  float inCone = smoothstep(coneR, coneR * 0.35, length(p.xz));
  float energy = clamp(sharp * sharp / (size * size), 0.05, 1.0);
  vAlpha = (0.05 + inCone * 0.9) * (0.4 + 0.6 * aRand.w) * energy * smoothstep(0.15, 0.8, depth);
  vCoc = coc;
}
`;
export const dustFrag = /* glsl */ `
varying float vAlpha;
varying float vCoc;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float disc = smoothstep(1.0, 0.8, d) * (0.6 + 0.4 * smoothstep(0.5, 0.95, d));
  float a = mix(pow(1.0 - d, 2.0), disc, smoothstep(0.1, 0.45, vCoc));
  gl_FragColor = vec4(vec3(1.0, 0.93, 0.82), a * vAlpha);
}
`;

/* ---------- Faisceau du projecteur de salle ---------- */
export const beamVert = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vH;
void main(){
  vH = uv.y;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}
`;
export const beamFrag = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
uniform vec3 uCam;
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vH;
${snoise}
void main(){
  vec3 V = normalize(uCam - vWorld);
  float facing = pow(abs(dot(normalize(vNormalW), V)), 1.8);
  float fall = mix(0.3, 1.0, vH * vH);
  float fade = smoothstep(1.0, 0.86, vH) * smoothstep(0.0, 0.15, vH);
  float n = snoise(vec3(vWorld.xz * 2.2, vWorld.y * 0.5 - uTime * 0.07)) * 0.5 + 0.5;
  float a = facing * fall * fade * (0.55 + 0.45 * n) * uIntensity * 0.11;
  gl_FragColor = vec4(vec3(1.0, 0.9, 0.76) * a, 1.0);
}
`;

/* ---------- Sol de galerie : pierre polie, reflet flou (pour Reflector) ---------- */
export const floorShader = {
  name: 'GalleryFloor',
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uOpacity: { value: 1 },
    uPool: { value: 1 },
    uCam: { value: null },
    uSpots: { value: [] },
    uSpotI: { value: [0, 0, 0, 0] },
  },
  vertexShader: /* glsl */ `
uniform mat4 textureMatrix;
varying vec4 vUv;
varying vec3 vWorld;
void main(){
  vUv = textureMatrix * vec4(position, 1.0);
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`,
  fragmentShader: /* glsl */ `
uniform vec3 color;
uniform sampler2D tDiffuse;
uniform float uOpacity;
uniform float uPool;
uniform vec3 uCam;
uniform vec3 uSpots[4];
uniform float uSpotI[4];
varying vec4 vUv;
varying vec3 vWorld;
${snoise}
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main(){
  float r = length(vWorld.xz - uCam.xz);
  float n = snoise(vec3(vWorld.xz * 0.9, 1.7));
  float n2 = snoise(vec3(vWorld.xz * 7.0, 4.2));
  vec2 uv = vUv.xy / vUv.w + vec2(n, n2) * 0.0025;
  float blur = 0.0015 + min(r, 12.0) * 0.0007;
  float j = hash12(gl_FragCoord.xy) * 6.2831;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 10; i++) {
    float fi = float(i);
    float ang = fi * 2.39996 + j;
    float rad = sqrt((fi + 0.5) / 10.0) * blur;
    acc += texture2D(tDiffuse, uv + vec2(cos(ang), sin(ang)) * rad).rgb;
  }
  vec3 refl = acc / 10.0;
  vec3 V = normalize(uCam - vWorld);
  float fres = 0.05 + 0.95 * pow(1.0 - clamp(V.y, 0.0, 1.0), 5.0);
  float pool = 0.0;
  for (int k = 0; k < 4; k++) { vec2 dd = vWorld.xz - uSpots[k].xz; pool += exp(-dot(dd, dd) * 1.1) * uSpotI[k]; }
  pool *= uPool;
  vec3 stone = color * (0.85 + 0.15 * n) + vec3(0.012) * n2;
  vec3 col = stone * (0.35 + pool * 2.2) + refl * mix(0.35, 0.85, fres);
  float fade = smoothstep(40.0, 4.0, r) * smoothstep(4.6, 3.8, abs(vWorld.x));
  gl_FragColor = vec4(col, fade * uOpacity);
}
`,
};

/* ---------- Fond : pénombre de salle ---------- */
export const bgVert = /* glsl */ `
varying vec3 vDir;
void main(){
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
export const bgFrag = /* glsl */ `
uniform float uTime;
uniform vec3 uColA;
uniform vec3 uColB;
varying vec3 vDir;
${snoise}
void main(){
  vec3 d = normalize(vDir);
  float n = snoise(d * 1.4 + vec3(uTime * 0.01)) * 0.5 + 0.5;
  float wall = smoothstep(-0.2, 0.3, d.y) * smoothstep(1.0, 0.15, d.y);
  vec3 col = mix(uColA, uColB, wall * (0.6 + 0.4 * n));
  gl_FragColor = vec4(col, 1.0);
}
`;

/* ---------- Passe finale : aberration chromatique, onde de choc, grain, vignette ---------- */
export const finalFrag = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uTime;
uniform float uVel;
uniform float uCA;
uniform float uGrain;
uniform float uFade;
uniform vec2 uRes;
uniform vec3 uRipple;
varying vec2 vUv;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main(){
  vec2 uv = vUv;
  vec2 asp = vec2(uRes.x / uRes.y, 1.0);
  vec2 dv = (uv - uRipple.xy) * asp;
  float dist = length(dv);
  float age = uRipple.z;
  float front = age * 1.4;
  float rw = smoothstep(0.14, 0.0, abs(dist - front)) * (1.0 - smoothstep(0.0, 1.0, age));
  uv -= (dv / max(dist, 1e-4)) / asp * rw * 0.02;

  vec2 c = uv - 0.5;
  uv += c * dot(c, c) * uVel * 0.15;
  float ca = uCA + abs(uVel) * 0.008 + rw * 0.01;
  vec2 off = c * ca;
  vec3 col;
  col.r = texture2D(tDiffuse, uv + off).r;
  col.g = texture2D(tDiffuse, uv).g;
  col.b = texture2D(tDiffuse, uv - off).b;

  float v = smoothstep(1.05, 0.2, length(c * vec2(1.0, 1.2)));
  col *= mix(0.5, 1.0, v);
  col += (hash(vUv * uRes + fract(uTime * 7.0) * 100.0) - 0.5) * uGrain;
  col *= uFade;
  gl_FragColor = vec4(col, 1.0);
}
`;

/* ---------- Injection dans le matériau PBR du buste : dissolution + balayage de poli ---------- */
export function patchBustMaterial(material, uniforms) {
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vObjPos;
uniform float uTime;
uniform float uDissolve;
uniform float uPolish;
uniform float uGloss;
uniform vec3 uEdge;
float gEdge = 0.0;
float gH = 0.0;
${snoise}`
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
float dn = snoise(vObjPos * 2.4) * 0.5 + 0.5;
dn += snoise(vObjPos * 9.0) * 0.08;
gH = clamp((vObjPos.y + 1.0) * 0.5, 0.0, 1.0);
float dd = mix(dn, 1.0 - gH, 0.55);
float thr = uDissolve * 1.2 - 0.1;
if (dd < thr) discard;
gEdge = (1.0 - smoothstep(0.0, 0.018, dd - thr)) * step(0.001, uDissolve);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.3, uGloss);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
float fres = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.0);
float bandPos = uPolish * 1.4 - 0.2;
float band = exp(-pow((gH - bandPos) * 16.0, 2.0)) * step(0.001, uPolish) * step(uPolish, 0.999);
totalEmissiveRadiance += vec3(1.0, 0.93, 0.82) * band * (0.25 + fres * 1.2);
totalEmissiveRadiance += diffuseColor.rgb * 0.035 * uGloss;
totalEmissiveRadiance += mix(uEdge, vec3(1.0), pow(gEdge, 4.0)) * gEdge * 1.3;
diffuseColor.rgb *= 1.0 - gEdge * 0.85;`
      );
  };
  material.customProgramCacheKey = () => 'bust-carve';
}
