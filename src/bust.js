import * as THREE from 'three';
// Modèle « Marble Bust 01 » — Rico Cilliers, Poly Haven (CC0).
// glTF + bin + textures sont intégrés au bundle par esbuild : aucun fetch au runtime.
import gltf from '../public/models/marble_bust_01_1k.gltf';
import bin from '../public/models/marble_bust_01.bin';
import normalUrl from '../public/models/textures/marble_bust_01_nor_gl_1k.jpg';
import diffuseUrl from '../public/models/textures/marble_bust_01_diff_1k.jpg';
import roughUrl from '../public/models/textures/marble_bust_01_rough_1k.jpg';

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3 };
const ARRAYS = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array };

function accessor(buffer, index) {
  const acc = gltf.accessors[index];
  const view = gltf.bufferViews[acc.bufferView];
  const Arr = ARRAYS[acc.componentType];
  const n = acc.count * COMPONENTS[acc.type];
  const start = (view.byteOffset || 0) + (acc.byteOffset || 0);
  return new THREE.BufferAttribute(new Arr(buffer.slice(start, start + n * Arr.BYTES_PER_ELEMENT)), COMPONENTS[acc.type]);
}

export function loadTexture(url, srgb, renderer) {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(
      url,
      (t) => {
        t.flipY = false; // convention glTF
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        resolve(t);
      },
      undefined,
      reject
    );
  });
}

// Charge le buste, normalisé : hauteur 2, centré à l'origine, face vers +Z.
export async function loadBust(renderer, onStep) {
  const buffer = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
  const prim = gltf.meshes[0].primitives[0];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', accessor(buffer, prim.attributes.POSITION));
  geo.setAttribute('normal', accessor(buffer, prim.attributes.NORMAL));
  geo.setAttribute('uv', accessor(buffer, prim.attributes.TEXCOORD_0));
  geo.setIndex(accessor(buffer, prim.indices));
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  bb.getSize(size);
  bb.getCenter(center);
  const s = 2 / size.y;
  geo.translate(-center.x, -center.y, -center.z);
  geo.scale(s, s, s);
  geo.computeBoundingSphere();
  onStep('geometry');

  const [map, normalMap, roughnessMap] = await Promise.all(
    [
      [diffuseUrl, true],
      [normalUrl, false],
      [roughUrl, false],
    ].map(([u, srgb]) => loadTexture(u, srgb, renderer).then((t) => (onStep('texture'), t)))
  );
  return { geometry: geo, map, normalMap, roughnessMap };
}
