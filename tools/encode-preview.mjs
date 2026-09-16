// Vérifie l'encodage des recettes sans GPU : recompose l'atlas exactement comme le shader
// (couches dans l'ordre, niveaux 0 et 1 révélés par leurs instants, glacis) et écrit une planche.
import fs from 'node:fs';
import jpeg from 'jpeg-js';
const [root, out, only] = process.argv.slice(2);
const R = await import(`file:///${root}/src/paint-recipes.js`);

function load(name, W) {
  const img = jpeg.decode(fs.readFileSync(`${root}/public/assets/paintings/${name}.jpg`), { useTArray: true, formatAsRGBA: true });
  const H = Math.round((img.height * W) / img.width);
  const rgb = new Float32Array(W * H * 3);
  const sx = img.width / W, sy = img.height / H;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let yy = Math.floor(y * sy); yy < Math.floor((y + 1) * sy); yy++) for (let xx = Math.floor(x * sx); xx < Math.floor((x + 1) * sx); xx++) { const i = (yy * img.width + xx) * 4; r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; n++; }
    const o = (y * W + x) * 3; rgb[o] = r / n / 255; rgb[o + 1] = g / n / 255; rgb[o + 2] = b / n / 255;
  }
  return { w: W, h: H, rgb };
}
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

for (const name of Object.keys(R.RECIPES)) {
  if (only && only !== name) continue;
  const ref = load(name, R.REF_W);
  const t0 = performance.now();
  const A = R.paintRecipe(name, ref);
  const ms = performance.now() - t0;
  const { w, imageH: h, rowH, count } = A;
  const frames = [0.25, 0.5, 0.75, 1.0].map((p) => {
    const img = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let c = [...A.ground];
      for (let i = 0; i < count; i++) {
        // même adressage que le shader : v = rangée de la couche + marge + position dans l'image
        const ay = (count - 1 - i) * rowH + R.PAD + (h - 1 - y);
        const o = (ay * w + x) * 4;
        const k0 = (A.c0[o + 3] / 255) * smoothstep(A.times[o], A.times[o] + A.soft[i], p);
        const k1 = (A.c1[o + 3] / 255) * smoothstep(A.times[o + 1], A.times[o + 1] + A.soft[i], p);
        for (let ch = 0; ch < 3; ch++) {
          c[ch] += (A.c0[o + ch] / 255 - c[ch]) * k0;
          c[ch] += (A.c1[o + ch] / 255 - c[ch]) * k1;
        }
      }
      const g = A.glaze[2] * smoothstep(A.glaze[0], A.glaze[1], p);
      const ri = (y * w + x) * 3;
      for (let ch = 0; ch < 3; ch++) img[ri + ch] = c[ch] + (ref.rgb[ri + ch] - c[ch]) * g;
    }
    return img;
  });
  const gap = 6, SW = w * 2 + gap, SH = h * 2 + gap;
  const data = Buffer.alloc(SW * SH * 4, 20);
  frames.forEach((f, k) => {
    const ox = (k % 2) * (w + gap), oy = Math.floor(k / 2) * (h + gap);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3, o = ((oy + y) * SW + ox + x) * 4;
      data[o] = Math.min(255, f[i] * 255); data[o + 1] = Math.min(255, f[i + 1] * 255); data[o + 2] = Math.min(255, f[i + 2] * 255); data[o + 3] = 255;
    }
  });
  fs.writeFileSync(`${out}/encode-${name}.jpg`, jpeg.encode({ data, width: SW, height: SH }, 88).data);
  const mb = ((A.c0.length + A.c1.length + A.times.length * 2) / 1e6).toFixed(1);
  console.log(name.padEnd(12), 'calcul', (ms / 1000).toFixed(1), 's | couches', count, '| atlas', w + '×' + A.h, '|', mb, 'Mo GPU');
}
