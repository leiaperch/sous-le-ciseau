// Recettes de peinture par tableau, fidèles à la technique de chaque peintre.
// Module pur (sans DOM ni three.js) : exécuté dans un worker au chargement, et testable dans Node.
//
// Principe d'encodage : chaque étape (dessin, lavis, couche de touches…) est une « couche ».
// Pour chaque pixel d'une couche on retient deux niveaux :
//   niveau 0 = la première touche qui atteint ce pixel (couleur, opacité, instant d'arrivée)
//   niveau 1 = la touche posée en dernier sur ce pixel (couleur, opacité, instant d'arrivée)
// Le shader compose les couches dans l'ordre et révèle chaque niveau quand uProgress dépasse son instant.
// L'instant d'arrivée suit le trajet du pinceau le long de la touche : on voit la peinture se déposer.

export const REF_W = 512;
const NEVER = 2;

/* ------------------------------------------------------------------ outils */

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

function sample(im, x, y) {
  const i = (clamp(Math.round(y), 0, im.h - 1) * im.w + clamp(Math.round(x), 0, im.w - 1)) * 3;
  return [im.rgb[i], im.rgb[i + 1], im.rgb[i + 2]];
}

function hueShift([r, g, b], deg, satMul = 1) {
  const l = lum(r, g, b);
  const cr = r - l;
  const cg = g - l;
  const cb = b - l;
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    clamp(l + (cr * c - (cg - cb) * s * 0.577) * satMul),
    clamp(l + (cg * c + (cr - cb) * s * 0.577) * satMul),
    clamp(l + (cb * c + (cg - cr) * s * 0.577) * satMul),
  ];
}

// Kuwahara rapide : 4 quadrants calculés par images intégrales (O(1) par pixel), chaque quadrant
// pondéré par 1 / (1 + écart-type^q) comme dans la version généralisée, puis léger adoucissement.
export function kuwahara(im, r, q = 8) {
  const { w, h, rgb } = im;
  const W1 = w + 1;
  const S = new Float64Array(W1 * (h + 1) * 3);
  const S2 = new Float64Array(W1 * (h + 1) * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        const v = rgb[(y * w + x) * 3 + c];
        const o = ((y + 1) * W1 + x + 1) * 3 + c;
        S[o] = v + S[o - 3] + S[o - W1 * 3] - S[o - W1 * 3 - 3];
        S2[o] = v * v + S2[o - 3] + S2[o - W1 * 3] - S2[o - W1 * 3 - 3];
      }
    }
  }
  const rect = (A, x0, y0, x1, y1, c) => {
    x0 = clamp(x0, 0, w); x1 = clamp(x1, 0, w); y0 = clamp(y0, 0, h); y1 = clamp(y1, 0, h);
    return A[(y1 * W1 + x1) * 3 + c] - A[(y0 * W1 + x1) * 3 + c] - A[(y1 * W1 + x0) * 3 + c] + A[(y0 * W1 + x0) * 3 + c];
  };
  const out = new Float32Array(rgb.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const quads = [[x - r, y - r, x + 1, y + 1], [x, y - r, x + r + 1, y + 1], [x - r, y, x + 1, y + r + 1], [x, y, x + r + 1, y + r + 1]];
      let or = 0, og = 0, ob = 0, aw = 0;
      for (const [x0, y0, x1, y1] of quads) {
        const n = (clamp(x1, 0, w) - clamp(x0, 0, w)) * (clamp(y1, 0, h) - clamp(y0, 0, h)) || 1;
        const m = [rect(S, x0, y0, x1, y1, 0) / n, rect(S, x0, y0, x1, y1, 1) / n, rect(S, x0, y0, x1, y1, 2) / n];
        let v = 0;
        for (let c = 0; c < 3; c++) v += Math.max(0, rect(S2, x0, y0, x1, y1, c) / n - m[c] * m[c]);
        const a = 1 / (1 + Math.pow(Math.sqrt(v) * 12, q));
        or += m[0] * a; og += m[1] * a; ob += m[2] * a; aw += a;
      }
      const o = (y * w + x) * 3;
      out[o] = or / aw; out[o + 1] = og / aw; out[o + 2] = ob / aw;
    }
  }
  // adoucissement 3×3 : casse l'aspect « blocs » du Kuwahara à quadrants
  const soft = new Float32Array(rgb.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += out[(clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1)) * 3 + c];
        soft[(y * w + x) * 3 + c] = s / 9;
      }
    }
  }
  return { w, h, rgb: soft };
}

// Champ de flux par tenseur de structure lissé : angle le long des formes, cohérence, magnitude
export function flowField(im) {
  const { w, h, rgb } = im;
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = lum(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
  const at = (x, y) => L[clamp(y, 0, h - 1) * w + clamp(x, 0, w - 1)];
  const xx = new Float32Array(w * h), yy = new Float32Array(w * h), xy = new Float32Array(w * h), mag = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      const i = y * w + x;
      xx[i] = gx * gx; yy[i] = gy * gy; xy[i] = gx * gy; mag[i] = Math.hypot(gx, gy);
    }
  }
  const blur = (src, r) => {
    const t = new Float32Array(w * h), o = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += src[y * w + clamp(k, 0, w - 1)];
      for (let x = 0; x < w; x++) {
        t[y * w + x] = s / (2 * r + 1);
        s += src[y * w + clamp(x + r + 1, 0, w - 1)] - src[y * w + clamp(x - r, 0, w - 1)];
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += t[clamp(k, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        o[y * w + x] = s / (2 * r + 1);
        s += t[clamp(y + r + 1, 0, h - 1) * w + x] - t[clamp(y - r, 0, h - 1) * w + x];
      }
    }
    return o;
  };
  const bx = blur(xx, 4), by = blur(yy, 4), bxy = blur(xy, 4);
  const angle = new Float32Array(w * h), coh = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    angle[i] = 0.5 * Math.atan2(2 * bxy[i], bx[i] - by[i]) + Math.PI / 2; // le long du contour (y vers le bas)
    coh[i] = (Math.sqrt((bx[i] - by[i]) ** 2 + 4 * bxy[i] ** 2) / (bx[i] + by[i] + 1e-4)) * clamp((bx[i] + by[i]) * 3);
  }
  return { angle, coh, mag };
}

function edgesOf(im, lo, hi, thick = false) {
  const { w, h } = im;
  const f = flowField(im);
  const e = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) e[i] = clamp((f.mag[i] - lo) / (hi - lo));
  if (!thick) return e;
  const o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) m = Math.max(m, e[clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1)]);
      o[y * w + x] = m;
    }
  }
  return o;
}

// Bruit de valeur lisse (bilinéaire) sur une grille G×G
function valueNoise(seed, G = 32) {
  const grid = new Float32Array((G + 1) * (G + 1));
  const r = rng(seed);
  for (let i = 0; i < grid.length; i++) grid[i] = r();
  return (fx, fy) => {
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const g = (xx, yy) => grid[clamp(yy, 0, G) * (G + 1) + clamp(xx, 0, G)];
    return (g(x0, y0) * (1 - sx) + g(x0 + 1, y0) * sx) * (1 - sy) + (g(x0, y0 + 1) * (1 - sx) + g(x0 + 1, y0 + 1) * sx) * sy;
  };
}

/* ------------------------------------------------------------------ couches encodées */

class Layer {
  constructor(w, h, soft) {
    this.w = w;
    this.h = h;
    this.soft = soft; // largeur de transition dans le temps (lissage du front de peinture)
    this.c0 = new Float32Array(w * h * 4);
    this.c1 = new Float32Array(w * h * 4);
    this.t0 = new Float32Array(w * h).fill(NEVER);
    this.t1 = new Float32Array(w * h).fill(-1);
    this.height = null;
  }
  put(i, color, alpha, time) {
    if (alpha <= 0.01) return;
    if (time < this.t0[i]) {
      this.t0[i] = time;
      this.c0.set([color[0], color[1], color[2], alpha], i * 4);
    }
    if (time >= this.t1[i]) {
      this.t1[i] = time;
      this.c1.set([color[0], color[1], color[2], alpha], i * 4);
    }
  }
}

// Ordre de pose d'un peintre : patchs en serpentin du haut vers le bas, ou partout à la fois ; sombres d'abord
function orderKey(x, y, w, h, l, rand, mode) {
  if (mode === 'allover') return rand() * 0.85 - (1 - l) * 0.15 + 0.15;
  const COLS = 6, ROWS = 5;
  const row = Math.min(ROWS - 1, Math.floor((y / h) * ROWS));
  let col = Math.min(COLS - 1, Math.floor((x / w) * COLS));
  if (row % 2) col = COLS - 1 - col;
  return (row * COLS + col + rand() * 1.6 - (1 - l) * 0.6) / (ROWS * COLS);
}

function layout({ w, h, spacing, window: [a, b], rand, make, mode = 'patch', concurrency = 60 }) {
  const list = [];
  for (let gy = 0; gy < h; gy += spacing) {
    for (let gx = 0; gx < w; gx += spacing) {
      const x = gx + rand() * spacing;
      const y = gy + rand() * spacing;
      const st = make(x, y);
      if (!st) continue;
      st.cx = x;
      st.cy = y;
      st.key = orderKey(x, y, w, h, lum(...st.color), rand, mode);
      list.push(st);
    }
  }
  list.sort((p, q) => p.key - q.key);
  const N = list.length;
  const dur = Math.min((b - a) * 0.25, ((b - a) * concurrency) / Math.max(1, N));
  list.forEach((st, k) => {
    st.t0 = a + (b - a - dur) * (N > 1 ? k / (N - 1) : 0);
    st.dur = dur;
  });
  return list;
}

// Encode une touche : capsule effilée, sillons de poils, charge qui s'épuise ; l'instant d'arrivée
// en chaque pixel suit l'avancée du pinceau de la queue vers la tête
function encodeStroke(layer, st) {
  const { cx, cy, angle, L, Wd, color, alpha = 1, bristles = 7, dry = 0.5, seed = 0, round = false, impasto = 0, t0, dur } = st;
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const rad = Math.max(L, Wd) * 0.6 + 1;
  const hash = (n) => {
    const x = Math.sin(n * 91.345 + seed * 47.13) * 43758.5453;
    return x - Math.floor(x);
  };
  const { w, h } = layer;
  for (let y = Math.max(0, Math.floor(cy - rad)); y <= Math.min(h - 1, Math.ceil(cy + rad)); y++) {
    for (let x = Math.max(0, Math.floor(cx - rad)); x <= Math.min(w - 1, Math.ceil(cx + rad)); x++) {
      const dx = x - cx, dy = y - cy;
      const u = dx * ca + dy * sa;
      const v = -dx * sa + dy * ca;
      let a;
      let time;
      if (round) {
        const d = Math.hypot(u / (L / 2), v / (Wd / 2));
        if (d > 1) continue;
        a = alpha * clamp((1 - d) * 3);
        time = t0 + dur * 0.5;
      } else {
        if (u < -L / 2 || u > L / 2) continue;
        const un = u / (L / 2);
        const taper = (Wd / 2) * (0.55 + 0.45 * Math.sqrt(Math.max(0, 1 - un * un)));
        const vn = v / taper;
        if (Math.abs(vn) > 1) continue;
        const lane = Math.floor((vn * 0.5 + 0.5) * bristles);
        const load = hash(lane + 1);
        const run = clamp((un + 1) / 2);
        const dryOut = run > 1 - dry * load ? 0.25 : 1;
        a = alpha * clamp((1 - Math.abs(vn)) * 4) * dryOut * (0.8 + 0.2 * load);
        time = t0 + dur * run;
      }
      const i = y * w + x;
      layer.put(i, color, a, time);
      if (impasto && layer.height) layer.height[i] = layer.height[i] * (1 - a) + a * impasto * (0.6 + 0.4 * Math.sin(v * 2.2 + seed));
    }
  }
}

function strokeLayer(w, h, list, soft = 0.004, impasto = false) {
  const layer = new Layer(w, h, soft);
  if (impasto) layer.height = new Float32Array(w * h);
  for (const st of list) encodeStroke(layer, st);
  return layer;
}

// Dessin : les lignes apparaissent par zones, du haut vers le bas avec une ondulation
function lineLayer(w, h, edges, [a, b], color, strength) {
  const layer = new Layer(w, h, 0.02);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const e = edges[y * w + x];
      if (e <= 0) continue;
      const order = (y / h) * 0.7 + ((Math.sin(x * 0.05) + Math.sin(y * 0.07)) * 0.25 + 0.5) * 0.3;
      layer.put(y * w + x, color, e * strength, a + ((b - a) * order) / 1.1);
    }
  }
  return layer;
}

// Lavis : une image passée par zones avec un bord de brosse irrégulier
function washLayer(w, h, src, [a, b], opacity, seed, mode = 'patch') {
  const layer = new Layer(w, h, 0.05);
  const noise = valueNoise(seed);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = noise((x / w) * 6, (y / h) * 18) * 0.7 + noise((x / w) * 20, (y / h) * 30) * 0.3;
      const front = mode === 'allover' ? n : (y / h) * 0.8 + n * 0.2;
      const i = y * w + x;
      layer.put(i, [src.rgb[i * 3], src.rgb[i * 3 + 1], src.rgb[i * 3 + 2]], opacity, a + ((b - a) * (front + 0.06)) / 1.25);
    }
  }
  return layer;
}

// Empâtements : l'éclairage rasant (lampe en haut à gauche) est cuit dans les couleurs des touches
function bakeImpasto(layers, amount) {
  const withHeight = layers.filter((l) => l.height);
  if (!withHeight.length) return;
  const { w, h } = withHeight[0];
  const H = new Float32Array(w * h);
  for (const l of withHeight) for (let i = 0; i < w * h; i++) H[i] = Math.max(H[i], l.height[i]);
  for (const l of withHeight) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const light = 1 + (-(H[i + 1] - H[i - 1]) - (H[i + w] - H[i - w])) * amount;
        for (let c = 0; c < 3; c++) {
          l.c0[i * 4 + c] = clamp(l.c0[i * 4 + c] * light);
          l.c1[i * 4 + c] = clamp(l.c1[i * 4 + c] * light);
        }
      }
    }
  }
}

/* ------------------------------------------------------------------ recettes */

// Caillebotte : dessin construit en perspective, ébauche en lavis, couches lissées, glacis
function caillebotte(ref) {
  const { w, h } = ref;
  const rand = rng(11);
  const k9 = kuwahara(ref, 9), k5 = kuwahara(ref, 5), k2 = kuwahara(ref, 2);
  const ebauche = { w, h, rgb: new Float32Array(k9.rgb.length) };
  for (let i = 0; i < w * h; i++) {
    const l = lum(k9.rgb[i * 3], k9.rgb[i * 3 + 1], k9.rgb[i * 3 + 2]);
    for (let c = 0; c < 3; c++) ebauche.rgb[i * 3 + c] = l + (k9.rgb[i * 3 + c] - l) * 0.55;
  }
  const edges = edgesOf(k2, 0.25, 0.8);
  const flow = flowField(k5);
  const vp = [w * 0.47, h * 0.43]; // point de fuite estimé du carrefour
  const persp = new Float32Array(w * h);
  for (let a = -Math.PI; a < Math.PI; a += Math.PI / 18) {
    for (let t = 0; t < w * 1.2; t += 0.5) {
      const x = Math.round(vp[0] + Math.cos(a) * t), y = Math.round(vp[1] + Math.sin(a) * t);
      if (x < 0 || y < 0 || x >= w || y >= h) break;
      persp[y * w + x] = 0.35;
    }
  }
  for (let x = 0; x < w; x++) persp[Math.round(vp[1]) * w + x] = 0.5;
  const atFlow = (x, y) => Math.round(clamp(y, 0, h - 1)) * w + Math.round(clamp(x, 0, w - 1));
  const smooth1 = layout({ w, h, spacing: 6, window: [0.42, 0.72], rand, make: (x, y) => ({ angle: flow.angle[atFlow(x, y)], L: 16, Wd: 9, color: sample(k5, x, y), alpha: 0.85, bristles: 12, dry: 0.15 }) });
  const smooth2 = layout({ w, h, spacing: 3, window: [0.68, 0.92], rand, make: (x, y) => {
    const i = atFlow(x, y);
    if (flow.mag[i] < 0.08 && rand() < 0.6) return null;
    return { angle: flow.angle[i], L: 8, Wd: 4, color: sample(k2, x, y), alpha: 0.9, bristles: 10, dry: 0.1 };
  } });
  return {
    ground: [0.9, 0.88, 0.84],
    layers: [
      lineLayer(w, h, persp, [0.0, 0.1], [0.35, 0.33, 0.3], 1),
      lineLayer(w, h, edges, [0.04, 0.2], [0.3, 0.28, 0.26], 0.8),
      washLayer(w, h, ebauche, [0.18, 0.46], 0.9, 101),
      strokeLayer(w, h, smooth1),
      strokeLayer(w, h, smooth2),
    ],
    glaze: [0.9, 1.0, 0.7],
  };
}

// Seurat : dessin au crayon Conté, balayé en touches croisées, points divisionnistes, bordure peinte
function seurat(ref) {
  const { w, h } = ref;
  const rand = rng(23);
  const k4 = kuwahara(ref, 4);
  const edges = edgesOf(kuwahara(ref, 2), 0.3, 0.9);
  const balaye = layout({ w, h, spacing: 3.5, window: [0.14, 0.52], rand, make: (x, y) => ({
    angle: (rand() < 0.5 ? Math.PI / 4 : -Math.PI / 4) + (rand() - 0.5) * 0.5,
    L: 9 + rand() * 4, Wd: 4.2, color: hueShift(sample(k4, x, y), 0, 0.9), alpha: 0.8, bristles: 5, dry: 0.15, seed: rand() * 10,
  }) });
  const dots = layout({ w, h, spacing: 2.2, window: [0.48, 0.94], rand, concurrency: 500, make: (x, y) => {
    const c = sample(ref, x, y);
    const roll = rand();
    // mélange optique : couleur locale exaltée, teintes voisines, quelques complémentaires en accent
    const col = roll < 0.55 ? hueShift(c, 0, 1.35) : roll < 0.9 ? hueShift(c, (rand() - 0.5) * 70, 1.3) : hueShift(c, 180, 0.6);
    const d = 3.2 + rand() * 0.8;
    return { angle: 0, L: d, Wd: d, color: col, alpha: 0.95, round: true };
  } });
  // bordure peinte en points (ajoutée par Seurat en 1888-1889)
  const border = new Layer(w, h, 0.01);
  const bw = 7;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x > bw && y > bw && x < w - bw && y < h - bw) continue;
      const inner = sample(ref, clamp(x, bw + 2, w - bw - 3), clamp(y, bw + 2, h - bw - 3));
      const dot = (x * 7 + y * 13) % 5 < 2;
      border.put(y * w + x, dot ? hueShift(inner, 180, 0.9).map((v) => v * 0.8) : [0.12, 0.12, 0.14], 0.9, 0.94 + (((x * 3 + y * 5) % 17) / 17) * 0.05);
    }
  }
  return {
    ground: [0.93, 0.91, 0.86],
    layers: [lineLayer(w, h, edges, [0.0, 0.16], [0.18, 0.17, 0.16], 0.75), strokeLayer(w, h, balaye), strokeLayer(w, h, dots), border],
    glaze: [0.93, 1.0, 0.2],
  };
}

// Van Gogh : contours sombres, aplats de couleur pure en touches épaisses orientées, contours repris
function vanGogh(ref) {
  const { w, h } = ref;
  const rand = rng(37);
  const k7 = kuwahara(ref, 7), k3 = kuwahara(ref, 3);
  const edges = edgesOf(k3, 0.22, 0.6, true);
  const flow = flowField(k7);
  const at = (x, y) => Math.round(clamp(y, 0, h - 1)) * w + Math.round(clamp(x, 0, w - 1));
  const fill = layout({ w, h, spacing: 7, window: [0.2, 0.62], rand, make: (x, y) => ({
    angle: flow.angle[at(x, y)] + (rand() - 0.5) * 0.15, L: 18 + rand() * 10, Wd: 8, color: hueShift(sample(k7, x, y), 0, 1.35), alpha: 1, bristles: 6, dry: 0.3, impasto: 0.8, seed: rand() * 10,
  }) });
  const refine = layout({ w, h, spacing: 4, window: [0.55, 0.86], rand, make: (x, y) => ({
    angle: flow.angle[at(x, y)] + (rand() - 0.5) * 0.15, L: 10 + rand() * 6, Wd: 4.5, color: hueShift(sample(k3, x, y), 0, 1.25), alpha: 1, bristles: 5, dry: 0.35, impasto: 0.8, seed: rand() * 10,
  }) });
  const outline = [0.12, 0.15, 0.24]; // bleu de Prusse sombre
  const layers = [
    lineLayer(w, h, edges, [0.0, 0.18], outline, 0.9),
    strokeLayer(w, h, fill, 0.004, true),
    strokeLayer(w, h, refine, 0.004, true),
    lineLayer(w, h, edges, [0.84, 0.95], outline, 0.55),
  ];
  bakeImpasto(layers, 0.16);
  return { ground: [0.92, 0.9, 0.83], layers, glaze: [0.93, 1.0, 0.45] };
}

// Monet : pas de dessin, lavis colorés, touches brisées (verticales dans les reflets), taches, clairs en dernier
function monet(ref) {
  const { w, h } = ref;
  const rand = rng(51);
  const k12 = kuwahara(ref, 12), k5 = kuwahara(ref, 5);
  const flow = flowField(k12);
  const palette = [[0.45, 0.6, 0.8], [0.4, 0.62, 0.45], [0.85, 0.6, 0.7], [0.6, 0.5, 0.78]];
  const at = (x, y) => Math.round(clamp(y, 0, h - 1)) * w + Math.round(clamp(x, 0, w - 1));
  const broken = layout({ w, h, spacing: 5, window: [0.24, 0.6], rand, mode: 'allover', concurrency: 120, make: (x, y) => {
    const c = sample(k5, x, y);
    const tint = palette[Math.floor(rand() * palette.length)];
    const i = at(x, y);
    const vertical = flow.coh[i] > 0.3 && Math.abs(Math.sin(flow.angle[i])) > 0.8;
    return { angle: (vertical ? Math.PI / 2 : 0) + (rand() - 0.5) * 0.5, L: 7 + rand() * 20, Wd: 3 + rand() * 2.5, color: c.map((v, k) => clamp(v * 0.8 + tint[k] * 0.2)), alpha: 0.5 + rand() * 0.35, bristles: 6, dry: 0.6, seed: rand() * 10 };
  } });
  const dabs = layout({ w, h, spacing: 4, window: [0.52, 0.88], rand, mode: 'allover', concurrency: 160, make: (x, y) => {
    const t = palette[Math.floor(rand() * palette.length)];
    return { angle: (rand() - 0.5) * 0.6, L: 6, Wd: 4, color: sample(ref, x, y).map((v, k) => clamp(v * 0.85 + t[k] * 0.15)), alpha: 0.8, bristles: 4, dry: 0.5, seed: rand() * 10 };
  } });
  const lights = layout({ w, h, spacing: 3, window: [0.84, 0.97], rand, mode: 'allover', concurrency: 200, make: (x, y) => {
    const c = sample(ref, x, y);
    if (lum(...c) < 0.55) return null;
    return { angle: (rand() - 0.5) * 0.4, L: 5, Wd: 2.5, color: c.map((v) => clamp(v * 1.08)), alpha: 0.9, bristles: 3, dry: 0.4, seed: rand() * 10 };
  } });
  return {
    ground: [0.94, 0.93, 0.9],
    layers: [washLayer(w, h, k12, [0.0, 0.3], 0.55, 202, 'allover'), strokeLayer(w, h, broken), strokeLayer(w, h, dabs), strokeLayer(w, h, lights)],
    glaze: [0.94, 1.0, 0.35],
  };
}

export const RECIPES = { caillebotte, seurat, 'van-gogh': vanGogh, monet };

/* ------------------------------------------------------------------ atlas */

// Empile les couches verticalement (avec 2 px de marge répétée pour éviter les fuites du filtrage).
// c0/c1 : RGBA 8 bits (sRGB) ; times : RG = instants niveau 0 / niveau 1 (flottants)
export const PAD = 2;
export function packAtlas(result) {
  const { layers } = result;
  const { w, h } = layers[0];
  const rowH = h + PAD * 2;
  const H = rowH * layers.length;
  const c0 = new Uint8Array(w * H * 4);
  const c1 = new Uint8Array(w * H * 4);
  const times = new Float32Array(w * H * 4);
  const toSrgb = (v) => Math.round(clamp(v) * 255);
  layers.forEach((l, li) => {
    for (let ry = 0; ry < rowH; ry++) {
      const sy = clamp(ry - PAD, 0, h - 1);
      // la texture three a v vers le haut : la ligne 0 de l'atlas est le bas de l'image
      const ay = (layers.length - 1 - li) * rowH + (rowH - 1 - ry);
      for (let x = 0; x < w; x++) {
        const i = sy * w + x;
        const o = (ay * w + x) * 4;
        const a0 = l.c0[i * 4 + 3];
        const a1 = l.c1[i * 4 + 3];
        // texels transparents : on reprend la couleur de l'autre niveau pour éviter les franges sombres au filtrage
        const src0 = a0 > 0 ? l.c0 : l.c1;
        const src1 = a1 > 0 ? l.c1 : l.c0;
        for (let c = 0; c < 3; c++) {
          c0[o + c] = toSrgb(src0[i * 4 + c]);
          c1[o + c] = toSrgb(src1[i * 4 + c]);
        }
        c0[o + 3] = toSrgb(a0);
        c1[o + 3] = toSrgb(a1);
        times[o] = a0 > 0 ? l.t0[i] : NEVER;
        times[o + 1] = a1 > 0 ? l.t1[i] : NEVER;
      }
    }
  });
  return {
    w, h: H, rowH, imageH: h, count: layers.length, c0, c1, times,
    soft: layers.map((l) => l.soft), ground: result.ground, glaze: result.glaze,
  };
}

export function paintRecipe(name, ref) {
  const recipe = RECIPES[name];
  if (!recipe) throw new Error(`Recette inconnue : ${name}`);
  return packAtlas(recipe(ref));
}
