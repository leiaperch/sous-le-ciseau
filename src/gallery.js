import * as THREE from 'three';
import { snoise } from './shaders.js';
import { NAVE, ARCHES } from './tour.js';

// Galerie procédurale échantillonnée en particules (un seul draw call).
// Les points ne sont pas des sommets de maillage : ils sont tirés directement sur des surfaces
// analytiques (murs appareillés, fûts cannelés, arcades, voûte, arches), avec plus de densité
// sur les arêtes et les joints pour que l'architecture se lise comme un dessin de lumière.

const KIND = { fill: 0, line: 1, floor: 2, shell: 3 };
const TAU = Math.PI * 2;

class Cloud {
  constructor(q) {
    this.q = q; // facteur de qualité (1 desktop, ~0.35 mobile)
    this.p = [];
    this.r = [];
    this.i = [];
  }
  n(count) {
    return Math.max(1, Math.round(count * this.q));
  }
  push(x, y, z, kind, bright = 1, work = -1) {
    this.p.push(x, y, z);
    this.r.push(Math.random(), Math.random(), Math.random(), Math.random());
    this.i.push(kind, work, bright);
  }
  get count() {
    return this.p.length / 3;
  }
}

const j = (s) => (Math.random() - 0.5) * s;

/* ---------------------------------------------------------------- primitives */

// Mur vertical (plan x = cte) appareillé : joints horizontaux et verticaux décalés
function ashlarWallX(c, x, z0, z1, y0, y1, density, inward) {
  const area = Math.abs(z1 - z0) * (y1 - y0);
  const N = c.n(area * density);
  const course = 0.55;
  const block = 1.1;
  for (let k = 0; k < N; k++) {
    let z = z0 + Math.random() * (z1 - z0);
    let y = y0 + Math.random() * (y1 - y0);
    const roll = Math.random();
    let kind = KIND.fill;
    let b = 0.45;
    if (roll < 0.32) {
      y = Math.round(y / course) * course + j(0.01);
      kind = KIND.line;
      b = 0.7;
    } else if (roll < 0.5) {
      const row = Math.floor(y / course);
      const off = row % 2 ? block / 2 : 0;
      z = Math.round((z - off) / block) * block + off + j(0.01);
      kind = KIND.line;
      b = 0.6;
    }
    if (y < y0 || y > y1) continue;
    c.push(x + inward * Math.random() * 0.015, y, z, kind, b);
  }
}

// Ligne 3D échantillonnée (moulures, arêtes)
function line(c, a, b, perMeter, bright = 1, thick = 0.012) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const N = c.n(len * perMeter);
  for (let k = 0; k < N; k++) {
    const t = Math.random();
    c.push(a[0] + (b[0] - a[0]) * t + j(thick), a[1] + (b[1] - a[1]) * t + j(thick), a[2] + (b[2] - a[2]) * t + j(thick), KIND.line, bright);
  }
}

// Fût de colonne cannelé + base + chapiteau
function column(c, cx, cz, r, h) {
  const flutes = 16;
  const N = c.n(h * r * TAU * 520);
  for (let k = 0; k < N; k++) {
    const a = Math.random() * TAU;
    const y = 0.28 + Math.random() * (h - 0.28);
    const f = Math.cos(a * flutes);
    const rr = r * (0.94 + 0.06 * Math.abs(f)) * (1 - (y / h) * 0.08); // entasis légère
    const ridge = Math.abs(f) > 0.92;
    c.push(cx + Math.cos(a) * rr, y, cz + Math.sin(a) * rr, ridge ? KIND.line : KIND.fill, ridge ? 0.9 : 0.4);
  }
  // base : deux tores
  for (const [y, rr] of [[0.08, r * 1.35], [0.2, r * 1.2]]) {
    const M = c.n(rr * TAU * 160);
    for (let k = 0; k < M; k++) {
      const a = Math.random() * TAU;
      c.push(cx + Math.cos(a) * rr, y + j(0.04), cz + Math.sin(a) * rr, KIND.line, 0.85);
    }
  }
  // chapiteau : abaque carré
  const s = r * 1.55;
  const top = h + 0.22;
  for (const y of [h, top]) {
    line(c, [cx - s, y, cz - s], [cx + s, y, cz - s], 260, 0.9);
    line(c, [cx - s, y, cz + s], [cx + s, y, cz + s], 260, 0.9);
    line(c, [cx - s, y, cz - s], [cx - s, y, cz + s], 260, 0.9);
    line(c, [cx + s, y, cz - s], [cx + s, y, cz + s], 260, 0.9);
  }
  const M = c.n(700);
  for (let k = 0; k < M; k++) {
    const t = Math.random();
    const a = Math.random() * TAU;
    const rr = r + (s * 1.2 - r) * t; // échine évasée
    c.push(cx + Math.cos(a) * rr * 0.9, h - 0.25 + t * 0.25, cz + Math.sin(a) * rr * 0.9, KIND.fill, 0.55);
  }
}

// Arc en plein cintre dans le plan (axe z), de largeur d'intrados `depth` selon x
function arcadeZ(c, x, zc, radius, springY, depth, bright) {
  const N = c.n(radius * Math.PI * depth * 900);
  for (let k = 0; k < N; k++) {
    const a = Math.random() * Math.PI;
    const joint = Math.abs(((a / Math.PI) * 11) % 1 - 0.5) > 0.46;
    const edge = Math.random() < 0.35;
    const dx = edge ? (Math.random() < 0.5 ? -depth / 2 : depth / 2) : j(depth);
    c.push(x + dx, springY + Math.sin(a) * radius, zc + Math.cos(a) * radius, joint || edge ? KIND.line : KIND.fill, joint || edge ? bright : 0.45);
  }
}

// Mur de refend (plan z = cte) percé d'une arche, sommet suivant la voûte
function archWall(c, z, openR, openSpring, glow = false) {
  const hw = NAVE.halfWidth;
  const R = NAVE.vaultR;
  const top = (x) => NAVE.springY + Math.sqrt(Math.max(0, R * R - x * x));
  const N = c.n(9 * 8 * 70);
  for (let k = 0; k < N; k++) {
    const x = (Math.random() * 2 - 1) * hw;
    const y = Math.random() * top(x);
    const inOpening = Math.abs(x) < openR && (y < openSpring || Math.hypot(x, y - openSpring) < openR);
    if (inOpening) continue;
    const roll = Math.random();
    let yy = y;
    let kind = KIND.fill;
    let b = 0.4;
    if (roll < 0.3) {
      yy = Math.round(y / 0.55) * 0.55;
      kind = KIND.line;
      b = 0.6;
    }
    for (const face of [0.3, -0.3]) if (Math.random() < 0.5) c.push(x, yy, z + face, kind, b);
  }
  // intrados de l'arche : voussoirs rayonnants
  const M = c.n(openR * Math.PI * 0.6 * 1300);
  for (let k = 0; k < M; k++) {
    const a = Math.random() * Math.PI;
    const joint = Math.abs(((a / Math.PI) * 15) % 1 - 0.5) > 0.44;
    c.push(Math.cos(a) * openR, openSpring + Math.sin(a) * openR, z + j(0.6), joint ? KIND.line : KIND.fill, joint ? 1 : 0.5);
  }
  // piédroits
  for (const sx of [-1, 1]) {
    const P = c.n(openSpring * 0.6 * 700);
    for (let k = 0; k < P; k++) c.push(sx * openR, Math.random() * openSpring, z + j(0.6), KIND.fill, 0.5);
  }
  // archivoltes : trois rouleaux moulurés sur chaque face
  for (const face of [0.31, -0.31]) {
    for (const dr of [0.12, 0.26, 0.4]) {
      const rr = openR + dr;
      const L = c.n(rr * Math.PI * 240);
      for (let k = 0; k < L; k++) {
        const a = Math.random() * Math.PI;
        c.push(Math.cos(a) * rr, openSpring + Math.sin(a) * rr, z + face, KIND.line, 1.1);
      }
    }
  }
  if (glow) {
    // baie du fond : vitrage lumineux
    const G = c.n(openR * openR * 4 * 500);
    for (let k = 0; k < G; k++) {
      const x = (Math.random() * 2 - 1) * openR;
      const y = Math.random() * (openSpring + openR);
      if (y > openSpring && Math.hypot(x, y - openSpring) > openR) continue;
      const mullion = Math.abs(((x / openR) * 2.5) % 1) < 0.04 || Math.abs((y * 1.6) % 1) < 0.03;
      c.push(x, y, z - 0.1, KIND.line, mullion ? 0.5 : 1.6);
    }
  }
}

// Voûte en berceau avec doubleaux
function vault(c) {
  const R = NAVE.vaultR;
  const len = NAVE.z0 - NAVE.z1;
  const N = c.n(Math.PI * R * len * 32);
  for (let k = 0; k < N; k++) {
    const a = Math.random() * Math.PI;
    let z = NAVE.z1 + Math.random() * len;
    const roll = Math.random();
    let kind = KIND.fill;
    let b = 0.35;
    if (roll < 0.35) {
      z = Math.round(z / 3.5) * 3.5 + j(0.18); // doubleaux
      kind = KIND.line;
      b = 0.9;
    } else if (roll < 0.5) {
      const aa = Math.round((a / Math.PI) * 12) * (Math.PI / 12); // caissons
      c.push(Math.cos(aa) * R, NAVE.springY + Math.sin(aa) * R, z, KIND.line, 0.55);
      continue;
    }
    c.push(Math.cos(a) * R, NAVE.springY + Math.sin(a) * R, z, kind, b);
  }
}

// Cadre mural avec médaillon en relief (œuvres secondaires qui défilent)
function wallFrame(c, x, zc, inward, seed) {
  const w = 1.1;
  const h = 1.5;
  const y0 = 1.25;
  const X = x + inward * 0.04;
  const pts = [
    [zc - w / 2, y0], [zc + w / 2, y0], [zc + w / 2, y0 + h], [zc - w / 2, y0 + h], [zc - w / 2, y0],
  ];
  for (let k = 0; k < 4; k++) {
    line(c, [X, pts[k][1], pts[k][0]], [X, pts[k + 1][1], pts[k + 1][0]], 170, 1.1, 0.01);
    line(c, [X, pts[k][1] + (k === 0 ? 0.07 : k === 2 ? -0.07 : 0), pts[k][0] + (k === 1 ? -0.07 : k === 3 ? 0.07 : 0)], [X, pts[k + 1][1] + (k === 0 ? 0.07 : k === 2 ? -0.07 : 0), pts[k + 1][0] + (k === 1 ? -0.07 : k === 3 ? 0.07 : 0)], 80, 0.7, 0.008);
  }
  // relief : profil sculpté généré par bruit (un « bas-relief » différent par cadre)
  const M = c.n(1100);
  for (let k = 0; k < M; k++) {
    const u = Math.random() * 2 - 1;
    const v = Math.random() * 2 - 1;
    const r = Math.hypot(u * 0.9, v);
    const shape = Math.sin(seed * 3.1 + u * 3.0) * 0.25 + Math.cos(seed * 1.7 + v * 2.2) * 0.25;
    if (r > 0.75 + shape * 0.3) continue;
    const depth = (1 - r) * 0.08;
    const contour = Math.abs(((r + shape) * 6) % 1 - 0.5) > 0.4;
    c.push(X + inward * depth, y0 + h / 2 + v * (h / 2 - 0.12), zc + u * (w / 2 - 0.12), contour ? KIND.line : KIND.fill, contour ? 0.8 : 0.35);
  }
  // petit cartel sous le cadre
  line(c, [X, y0 - 0.25, zc - 0.12], [X, y0 - 0.25, zc + 0.12], 300, 0.8, 0.004);
  line(c, [X, y0 - 0.33, zc - 0.12], [X, y0 - 0.33, zc + 0.12], 300, 0.5, 0.004);
}

// Socle : arêtes denses, faces clairsemées
function plinth(c, cx, cz, sx, sz, h) {
  const hx = sx / 2;
  const hz = sz / 2;
  const corners = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]];
  for (let k = 0; k < 4; k++) {
    const [ax, az] = corners[k];
    const [bx, bz] = corners[(k + 1) % 4];
    for (const y of [0.02, h]) line(c, [cx + ax, y, cz + az], [cx + bx, y, cz + bz], 500, 1.1, 0.006);
    line(c, [cx + ax, 0, cz + az], [cx + ax, h, cz + az], 500, 1.1, 0.006);
  }
  const N = c.n((sx * 2 + sz * 2) * h * 900);
  for (let k = 0; k < N; k++) {
    const side = Math.floor(Math.random() * 4);
    const t = Math.random() * 2 - 1;
    const y = Math.random() * h;
    const x = side < 2 ? t * hx : side === 2 ? hx : -hx;
    const z = side < 2 ? (side === 0 ? hz : -hz) : t * hz;
    c.push(cx + x, y, cz + z, KIND.fill, 0.35);
  }
}

// Joints du dallage
function floorGrid(c) {
  const hw = NAVE.halfWidth;
  const len = NAVE.z0 - NAVE.z1;
  const N = c.n(len * 2 * hw * 26);
  for (let k = 0; k < N; k++) {
    let x = (Math.random() * 2 - 1) * hw;
    let z = NAVE.z1 + Math.random() * len;
    if (Math.random() < 0.5) x = Math.round(x / 1.2) * 1.2;
    else z = Math.round(z / 1.2) * 1.2;
    c.push(x, 0.004, z, KIND.floor, 0.5);
  }
}

/* ---------------------------------------------------------------- assemblage */

export function buildGalleryCloud(q, works) {
  const c = new Cloud(q);
  const hw = NAVE.halfWidth;

  for (const sx of [-1, 1]) {
    ashlarWallX(c, sx * hw, NAVE.z0, NAVE.z1, 0, NAVE.springY, 95, -sx);
    for (const dy of [0, 0.09, 0.18]) line(c, [sx * (hw - 0.05 - dy * 0.4), NAVE.springY + dy, NAVE.z0], [sx * (hw - 0.05 - dy * 0.4), NAVE.springY + dy, NAVE.z1], 120, 1.0);
    line(c, [sx * (hw - 0.02), 0.35, NAVE.z0], [sx * (hw - 0.02), 0.35, NAVE.z1], 90, 0.8); // plinthe
  }
  vault(c);
  floorGrid(c);

  // Arcades latérales : colonnes tous les 3,5 m, hors murs de refend
  const colX = 3.3;
  const bays = [];
  for (let z = -2.5; z > NAVE.z1 + 1; z -= 3.5) {
    if (ARCHES.some((a) => Math.abs(a - z) < 1.0)) continue;
    bays.push(z);
  }
  for (const z of bays) {
    for (const sx of [-1, 1]) column(c, sx * colX, z, 0.24, 3.3);
  }
  for (let k = 0; k < bays.length - 1; k++) {
    if (Math.abs(bays[k] - bays[k + 1]) > 3.6) continue;
    for (const sx of [-1, 1]) arcadeZ(c, sx * colX, (bays[k] + bays[k + 1]) / 2, 1.75, 3.52, 0.5, 1.0);
  }
  // Cadres entre les colonnes, sur les murs
  let seed = 1;
  for (let k = 0; k < bays.length - 1; k++) {
    if (Math.abs(bays[k] - bays[k + 1]) > 3.6) continue;
    const zc = (bays[k] + bays[k + 1]) / 2;
    if (zc < -50 && zc > -64) continue; // salle IV : de vraies toiles à la place des bas-reliefs
    for (const sx of [-1, 1]) wallFrame(c, sx * hw, zc, -sx, seed++);
  }
  ARCHES.forEach((z) => archWall(c, z, 1.75, 2.9));
  archWall(c, NAVE.z1, 2.2, 2.6, true);

  // Socles et coques de particules des œuvres
  for (const w of works) {
    plinth(c, w.pos[0], w.pos[2], w.baseSize[0], w.baseSize[1], w.base);
    if (!w.shellPoints) continue;
    const P = w.shellPoints;
    const N = Math.min(P.length / 3, c.n(w.shellCount));
    const stride = (P.length / 3) / N;
    for (let k = 0; k < N; k++) {
      const i = Math.floor(k * stride) * 3;
      c.push(P[i], P[i + 1], P[i + 2], KIND.shell, 1, w.index);
    }
  }
  return c;
}

/* ---------------------------------------------------------------- rendu */

const vert = /* glsl */ `
uniform float uTime;
uniform float uFront;
uniform float uScale;
uniform float uFocus;
uniform float uAperturePx;
uniform float uPush;
uniform vec4 uWorkShell;
uniform vec4 uWorkSolid;
uniform vec3 uRayO;
uniform vec3 uRayD;
attribute vec4 aRand;
attribute vec3 aInfo;
varying vec3 vColor;
varying float vAlpha;
varying float vCoc;
${snoise}
void main(){
  vec3 target = position;
  float kind = aInfo.x;
  float work = aInfo.y;
  float bright = aInfo.z;

  float r;
  vec3 start;
  if (work >= 0.0) {
    int wi = int(work + 0.5);
    r = clamp(uWorkShell[wi] * 1.6 - aRand.x * 0.6, 0.0, 1.0);
    vec3 dir = normalize(vec3(aRand.y - 0.5, aRand.z * 0.8, aRand.w - 0.5) + 1e-4);
    start = target + dir * (0.8 + aRand.x * 1.5);
  } else {
    // front de construction : les parties basses montent d'abord
    float order = (target.z - uFront) / 5.0 + (aRand.x - 0.5) * 0.9 + (1.0 - target.y / 8.5) * 0.45;
    r = clamp(order, 0.0, 1.0);
    start = vec3(target.x * 0.85 + (aRand.y - 0.5) * 2.5, 0.0, target.z + (aRand.z - 0.5) * 4.0);
  }
  float e = r * r * (3.0 - 2.0 * r);
  float flight = sin(e * 3.14159);
  vec3 p = mix(start, target, e);
  vec3 q = target * 0.7 + vec3(0.0, uTime * 0.15, 0.0);
  p += vec3(snoise(q), snoise(q + 17.1), snoise(q - 23.7)) * (flight * 0.9 + 0.006);

  // la main du visiteur écarte les particules (distance au rayon du pointeur)
  vec3 w = p - uRayO;
  float along = dot(w, uRayD);
  vec3 perp = w - uRayD * along;
  float dperp = length(perp);
  float f = smoothstep(0.55, 0.0, dperp) * smoothstep(0.3, 1.5, along) * smoothstep(16.0, 6.0, along) * uPush;
  p += normalize(perp + 1e-5) * f * 0.3;

  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = max(0.05, -mv.z);

  float worldSize = kind == 3.0 ? 0.0065 : (kind == 1.0 ? 0.013 : 0.011);
  float truePx = worldSize * uScale / depth;
  float sharpPx = max(1.6, truePx);
  float subPixel = clamp((truePx * truePx) / (sharpPx * sharpPx), 0.08, 1.0);
  float cocPx = min(34.0, uAperturePx * abs(depth - uFocus) / depth);
  float size = sharpPx + cocPx;
  gl_PointSize = size;

  // teinte par salle : pierre ocre, marbre froid, bronze doré
  float z = target.z;
  vec3 ivory = vec3(1.0, 0.92, 0.8);
  vec3 stone = vec3(1.0, 0.8, 0.58);
  vec3 marble = vec3(0.86, 0.92, 1.0);
  vec3 bronze = vec3(1.0, 0.72, 0.4);
  vec3 tint = mix(ivory, stone, smoothstep(-5.0, -10.0, z));
  tint = mix(tint, marble, smoothstep(-21.0, -24.0, z));
  tint = mix(tint, bronze, smoothstep(-35.0, -38.0, z));
  tint = mix(tint, ivory, smoothstep(-49.0, -52.0, z));
  float kindGain = kind == 2.0 ? 0.35 : (kind == 1.0 ? 1.0 : 0.6);
  vec3 col = tint * bright * kindGain * 0.3;
  col += vec3(1.0, 0.75, 0.45) * flight * 0.9;
  col += tint * f * 0.8;

  float shellFade = work >= 0.0 ? 1.0 - 0.85 * uWorkSolid[int(work + 0.5)] : 1.0;
  float energy = clamp((sharpPx * sharpPx) / (size * size), 0.03, 1.0);
  float twinkle = 0.94 + 0.06 * sin(uTime * (0.25 + aRand.y * 0.5) + aRand.x * 50.0);
  vAlpha = smoothstep(0.0, 0.2, r) * energy * subPixel * twinkle * shellFade * smoothstep(0.25, 1.0, depth) * smoothstep(55.0, 18.0, depth);
  vColor = col;
  vCoc = cocPx / size;
}
`;

const frag = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
varying float vCoc;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float sharp = pow(1.0 - d, 1.6);
  float disc = smoothstep(1.0, 0.8, d) * (0.6 + 0.4 * smoothstep(0.5, 0.95, d));
  float a = mix(sharp, disc, smoothstep(0.25, 0.7, vCoc));
  gl_FragColor = vec4(vColor, a * vAlpha);
}
`;

export function createGalleryPoints(cloud) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(cloud.p, 3));
  g.setAttribute('aRand', new THREE.Float32BufferAttribute(cloud.r, 4));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(cloud.i, 3));
  const uniforms = {
    uTime: { value: 0 },
    uFront: { value: 12 },
    uScale: { value: 800 },
    uFocus: { value: 5 },
    uAperturePx: { value: 10 },
    uPush: { value: 1 },
    uWorkShell: { value: new THREE.Vector4() },
    uWorkSolid: { value: new THREE.Vector4() },
    uRayO: { value: new THREE.Vector3() },
    uRayD: { value: new THREE.Vector3(0, 0, -1) },
  };
  const points = new THREE.Points(
    g,
    new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  points.frustumCulled = false;
  return { points, uniforms };
}
