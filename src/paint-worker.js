// Worker de peinture : calcule la recette d'un tableau (filtres, touches, instants de pose) hors du
// fil principal, puis renvoie l'atlas encodé en transférant les buffers (sans copie).
import { paintRecipe } from './paint-recipes.js';

self.onmessage = (e) => {
  const { id, name, w, h, rgb } = e.data;
  try {
    const atlas = paintRecipe(name, { w, h, rgb: new Float32Array(rgb) });
    self.postMessage({ id, atlas }, [atlas.c0.buffer, atlas.c1.buffer, atlas.times.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message ? err.message : err) });
  }
};
