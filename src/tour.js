import * as THREE from 'three';

// Source unique de vérité de la visite : salles, œuvres, trajectoire caméra, calendrier.
// Unités : mètres. La nef part de z = 0 (portail d'entrée) vers -z. Œil du visiteur à 1,6 m.

export const NAVE = { halfWidth: 4.5, springY: 4.2, vaultR: 4.5, z0: 2, z1: -74 };
export const ARCHES = [0, -8, -22, -36, -50, -64]; // murs de refend percés d'une arche
export const ROOM_Z = [
  { z0: 2, z1: -22 },   // I   La Pierre (vestibule inclus)
  { z0: -22, z1: -36 }, // II  Le Marbre
  { z0: -36, z1: -50 }, // III Le Bronze
  { z0: -50, z1: -64 }, // IV  La Peinture
  { z0: -64, z1: -74 }, // Sortie
];

export const ROOMS = [
  {
    num: 'I',
    title: 'La Pierre',
    text: 'Calcaire tendre des cathédrales : on le taille à la broche puis au ciseau, et le temps finit le travail. Mousse, épaufrures, arêtes émoussées font partie de l’œuvre.',
    meta: '12 œuvres · XIIIe – XVe siècle',
    u: [0.036, 0.216],
  },
  {
    num: 'II',
    title: 'Le Marbre',
    text: 'Du bloc équarri au poli : le praticien retire la matière coup après coup, puis la pierre ponce et l’émeri referment les pores jusqu’à ce que la lumière entre dans le marbre.',
    meta: '18 œuvres · XVIe – XIXe siècle',
    u: [0.23, 0.432],
  },
  {
    num: 'III',
    title: 'Le Bronze',
    text: 'Fondu, puis repris à froid : la ciselure redessine les crins et les plis, la patine colore le métal. Deux têtes se font face, l’une brune, l’autre aux cornes dorées.',
    meta: '9 œuvres · XVIIIe – XIXe siècle',
    u: [0.454, 0.576],
  },
  {
    num: 'IV',
    title: 'La Peinture',
    text: 'Esquisse au fusain, ébauche en larges touches, puis détails et empâtements : un tableau se construit par couches. Ici, les toiles se peignent pendant que vous passez.',
    meta: '4 œuvres · 1877 – 1906 · domaine public',
    u: [0.585, 0.86],
  },
  { num: '→', title: 'Sortie', text: '', meta: '', u: [0.885, 1] },
];

// Sculptures. `height` = hauteur réelle (m), `base` = hauteur du socle, `rotY` = orientation.
export const WORKS = [
  { id: 'statue', file: 'gothic_statue', room: 0, pos: [0, 0, -16], height: 1.74, base: 0.4, baseSize: [1.9, 1.9], rotY: 0, edge: [1.0, 0.8, 0.55], cartelSide: -1 },
  { id: 'bust', file: 'marble_bust_01', room: 1, pos: [0, 0, -29], height: 0.51, base: 1.1, baseSize: [0.46, 0.46], rotY: 0, edge: [1.0, 0.85, 0.65], cartelSide: 1 },
  { id: 'horse', file: 'horse_head', room: 2, pos: [-1.5, 0, -43], height: 0.42, base: 1.12, baseSize: [0.42, 0.42], rotY: Math.PI / 2, edge: [1.0, 0.7, 0.35], cartelSide: -1 },
  { id: 'bull', file: 'bull_head', room: 2, pos: [1.5, 0, -43], height: 0.43, base: 1.12, baseSize: [0.42, 0.42], rotY: -Math.PI / 2, edge: [1.0, 0.7, 0.35], cartelSide: 1 },
];

// Tableaux (domaine public, fichiers Wikimedia Commons). `width` = largeur accrochée (m).
const WALL_X = NAVE.halfWidth - 0.06;
export const PAINTINGS = [
  { id: 'seurat', file: 'seurat', aspect: 1.5, width: 2.4, side: -1, z: -53.25 },
  { id: 'van-gogh', file: 'van-gogh', aspect: 1.28, width: 1.7, side: 1, z: -56.75 },
  { id: 'caillebotte', file: 'caillebotte', aspect: 1.32, width: 2.2, side: -1, z: -60.25 },
  { id: 'monet', file: 'monet', aspect: 1.04, width: 1.5, side: 1, z: -60.25 },
].map((p) => ({ ...p, pos: [p.side * WALL_X, 2.0, p.z], room: 3, cartelSide: -p.side }));

// Images-clés de la caméra, placées sur l'axe du défilement u ∈ [0, 1].
// Deux clés proches dans l'espace mais éloignées en u = la caméra s'attarde.
export const KEYS = [
  { u: 0.0, p: [0, 1.75, 9.5], t: [0, 2.6, -20], fov: 46, ap: 6 },
  { u: 0.036, p: [0, 1.65, 3.2], t: [0, 2.2, -20], fov: 42, ap: 6 },
  { u: 0.079, p: [0.7, 1.6, -6.5], t: [0, 1.5, -16], fov: 38, ap: 10 },
  { u: 0.122, p: [2.1, 1.2, -12.2], t: [0, 1.45, -16], fov: 33, ap: 16 },
  { u: 0.166, p: [2.6, 1.9, -17.8], t: [0, 1.55, -16], fov: 31, ap: 18 },
  { u: 0.202, p: [0.9, 2.5, -20.8], t: [0, 1.25, -16], fov: 36, ap: 12 },
  { u: 0.238, p: [0, 1.6, -23.8], t: [0, 1.3, -29], fov: 40, ap: 10 },
  { u: 0.274, p: [0.95, 1.45, -27.2], t: [0, 1.36, -29], fov: 32, ap: 22 },
  { u: 0.36, p: [-0.85, 1.52, -27.3], t: [0, 1.36, -29], fov: 30, ap: 24 },
  { u: 0.418, p: [-1.15, 1.38, -29.4], t: [0, 1.36, -29], fov: 29, ap: 24 },
  { u: 0.461, p: [0, 1.7, -36.6], t: [0, 1.35, -43], fov: 40, ap: 10 },
  { u: 0.504, p: [0.1, 1.42, -41.8], t: [-1.5, 1.33, -43], fov: 33, ap: 22 },
  { u: 0.547, p: [-0.1, 1.42, -44.2], t: [1.5, 1.33, -43], fov: 33, ap: 22 },
  { u: 0.585, p: [0, 1.7, -50.6], t: [0, 1.8, -64], fov: 40, ap: 8 },
  { u: 0.615, p: [-1.45, 1.65, -53.0], t: [-4.44, 1.95, -53.25], fov: 40, ap: 12 },
  { u: 0.655, p: [-1.2, 1.62, -53.5], t: [-4.44, 1.95, -53.25], fov: 42, ap: 10 },
  { u: 0.685, p: [1.5, 1.65, -56.4], t: [4.44, 1.95, -56.75], fov: 40, ap: 12 },
  { u: 0.725, p: [1.25, 1.62, -57.0], t: [4.44, 1.95, -56.75], fov: 42, ap: 10 },
  { u: 0.755, p: [-1.45, 1.65, -59.9], t: [-4.44, 1.95, -60.25], fov: 40, ap: 12 },
  { u: 0.795, p: [-1.2, 1.62, -60.5], t: [-4.44, 1.95, -60.25], fov: 42, ap: 10 },
  { u: 0.82, p: [1.5, 1.65, -60.5], t: [4.44, 1.95, -60.25], fov: 40, ap: 12 },
  { u: 0.86, p: [1.25, 1.62, -60.0], t: [4.44, 1.95, -60.25], fov: 42, ap: 10 },
  { u: 0.885, p: [0, 1.8, -64.8], t: [0, 2.2, -74], fov: 42, ap: 8 },
  { u: 0.915, p: [0, 2.0, -68.5], t: [-9, 2.3, -67], fov: 46, ap: 6 },
  { u: 0.955, p: [0.6, 2.4, -71], t: [0, 2.4, -30], fov: 52, ap: 5 },
  { u: 1.0, p: [2.2, 3.6, -72.8], t: [0.4, 2.1, -34], fov: 58, ap: 4 },
];

// Calendrier des œuvres (en u) : particules assemblées, puis matière pleine
export const SCHEDULE = {
  statue: { shell: [0.058, 0.094], solid: [0.1, 0.144] },
  horse: { shell: [0.446, 0.475], solid: [0.482, 0.518] },
  bull: { shell: [0.461, 0.49], solid: [0.511, 0.547] },
  // Buste : bloc -> taille -> poli pendant l'arrêt en salle II
  bust: { in: [0.245, 0.274], block: [0.274, 0.31], carve: [0.317, 0.374], polish: [0.374, 0.425], out: [0.41, 0.432] },
  // Tableaux : la peinture suit le défilement pendant l'arrêt face à la toile ;
  // elle est complète à la clé « recul », juste avant que la caméra ne tourne vers la suivante
  seurat: [0.603, 0.652],
  'van-gogh': [0.673, 0.722],
  caillebotte: [0.743, 0.792],
  monet: [0.81, 0.857],
};

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const posCurve = new THREE.CatmullRomCurve3(KEYS.map((k) => new THREE.Vector3(...k.p)), false, 'centripetal', 0.5);
const tgtCurve = new THREE.CatmullRomCurve3(KEYS.map((k) => new THREE.Vector3(...k.t)), false, 'centripetal', 0.5);

function segment(u) {
  let i = 0;
  while (i < KEYS.length - 2 && u > KEYS[i + 1].u) i++;
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const f = clamp((u - a.u) / (b.u - a.u));
  return { i, f, e: ease(f), a, b };
}

export function cameraAt(u, outPos, outTgt) {
  const { i, e, a, b } = segment(clamp(u));
  const s = (i + e) / (KEYS.length - 1);
  posCurve.getPoint(s, outPos);
  tgtCurve.getPoint(s, outTgt);
  return { fov: a.fov + (b.fov - a.fov) * e, ap: a.ap + (b.ap - a.ap) * e };
}

// Allure de référence (pas de marche, rotation de tête) : sert uniquement à doser le balancement
// de marche et les pas sonores selon la vitesse réelle de la caméra. Le défilement n'est jamais bridé.
const MAX_SPEED = 1.8; // m/s
const MAX_TURN = 0.5; // rad/s
const PACE_N = 1200;
const paceTable = (() => {
  const table = new Float32Array(PACE_N + 1);
  const p0 = new THREE.Vector3();
  const t0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const t1 = new THREE.Vector3();
  const d0 = new THREE.Vector3();
  const d1 = new THREE.Vector3();
  const eps = 1 / PACE_N;
  for (let i = 0; i <= PACE_N; i++) {
    const u = Math.min(1 - eps, i / PACE_N);
    cameraAt(u, p0, t0);
    cameraAt(u + eps, p1, t1);
    const dm = p0.distanceTo(p1) / eps;
    d0.subVectors(t0, p0).normalize();
    d1.subVectors(t1, p1).normalize();
    const dTheta = Math.acos(Math.min(1, Math.max(-1, d0.dot(d1)))) / eps;
    table[i] = Math.min(0.02, MAX_SPEED / Math.max(dm, 1e-3), MAX_TURN / Math.max(dTheta, 1e-3));
  }
  return table;
})();

// du/dt maximal autorisé à la position u ; `metersPerU` sert à exprimer la vitesse en m/s
export function paceAt(u) {
  const f = Math.min(1, Math.max(0, u)) * PACE_N;
  const i = Math.min(PACE_N - 1, Math.floor(f));
  return paceTable[i] + (paceTable[i + 1] - paceTable[i]) * (f - i);
}

export function roomAt(u) {
  for (let i = ROOMS.length - 1; i >= 0; i--) if (u >= ROOMS[i].u[0] - 0.012) return i;
  return 0;
}

export function roomStartU(i) {
  return [0.072, 0.245, 0.475, 0.6, 0.925][i];
}

// Fenêtres d'affichage de la carte de salle (approche de chaque salle)
export const CARD_WINDOWS = [[0.036, 0.094], [0.23, 0.265], [0.454, 0.49], [0.585, 0.605]];
export const BOOKING_U = 0.96;
