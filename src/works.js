import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshSurfaceSampler } from 'three/examples/jsm/math/MeshSurfaceSampler.js';
import { patchBustMaterial, beamVert, beamFrag } from './shaders.js';

// Pipeline d'assets : glTF Poly Haven (CC0) -> gltf-transform optimize
// (géométrie meshopt + quantification, textures WebP 1024) -> .glb chargés ici avec progression réelle.

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

async function fetchWithProgress(url, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} : HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !total) {
    const buf = await res.arrayBuffer();
    onBytes(buf.byteLength, buf.byteLength);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onBytes(loaded, total);
  }
  const out = new Uint8Array(loaded);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return out.buffer;
}

// Les attributs quantifiés (KHR_mesh_quantization) sont repassés en flottants avant d'être déformés
function dequantize(src) {
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const a = src.getAttribute(name);
    if (!a) continue;
    const n = a.itemSize;
    const arr = new Float32Array(a.count * n);
    for (let i = 0; i < a.count; i++) {
      arr[i * n] = a.getX(i);
      if (n > 1) arr[i * n + 1] = a.getY(i);
      if (n > 2) arr[i * n + 2] = a.getZ(i);
    }
    g.setAttribute(name, new THREE.BufferAttribute(arr, n));
  }
  if (src.index) g.setIndex(src.index.clone());
  return g;
}

function prepareModel(gltf) {
  gltf.scene.updateMatrixWorld(true);
  const parts = [];
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const geo = dequantize(o.geometry);
    geo.applyMatrix4(o.matrixWorld);
    parts.push({ geo, material: o.material });
  });
  const box = new THREE.Box3();
  parts.forEach((p) => {
    p.geo.computeBoundingBox();
    box.union(p.geo.boundingBox);
  });
  const size = box.getSize(new THREE.Vector3());
  const c = box.getCenter(new THREE.Vector3());
  const s = 2 / size.y;
  parts.forEach((p) => {
    p.geo.translate(-c.x, -c.y, -c.z);
    p.geo.scale(s, s, s);
    p.geo.computeBoundingSphere();
    if (!p.geo.getAttribute('normal')) p.geo.computeVertexNormals();
  });
  return parts;
}

export async function loadWorks(defs, renderer, scene, onProgress) {
  const bytes = defs.map(() => ({ loaded: 0, total: 1 }));
  const report = () => {
    const l = bytes.reduce((a, b) => a + b.loaded, 0);
    const t = bytes.reduce((a, b) => a + b.total, 0);
    onProgress(l / t, l, t);
  };
  const buffers = await Promise.all(
    defs.map((d, i) =>
      fetchWithProgress(`assets/${d.file}.glb`, (l, t) => {
        bytes[i] = { loaded: l, total: t };
        report();
      })
    )
  );
  const gltfs = await Promise.all(buffers.map((b) => loader.parseAsync(b, '')));

  return defs.map((w, index) => {
    const parts = prepareModel(gltfs[index]);
    const uniforms = {
      uTime: { value: 0 },
      uDissolve: { value: 1 },
      uPolish: { value: 0 },
      uGloss: { value: 0 },
      uEdge: { value: new THREE.Color(...w.edge) },
    };
    const group = new THREE.Group();
    group.position.set(w.pos[0], w.base + w.height / 2, w.pos[2]);
    group.scale.setScalar(w.height / 2);
    group.rotation.y = w.rotY;
    const meshes = parts.map((p) => {
      const mat = p.material.clone();
      if (mat.map) mat.map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      mat.envMapIntensity = w.id === 'bust' ? 0.14 : 0.3;
      mat.side = THREE.DoubleSide;
      patchBustMaterial(mat, uniforms);
      const m = new THREE.Mesh(p.geo, mat);
      group.add(m);
      return m;
    });
    scene.add(group);
    group.updateMatrixWorld(true);

    // Socle plein (apparaît avec l'œuvre)
    const plinthMat = new THREE.MeshStandardMaterial({ color: 0x1d1a17, roughness: 0.55, metalness: 0, transparent: true, opacity: 0 });
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(w.baseSize[0] * 0.98, w.base, w.baseSize[1] * 0.98), plinthMat);
    plinth.position.set(w.pos[0], w.base / 2, w.pos[2]);
    scene.add(plinth);

    // Éclairage muséographique : projecteur et faisceau visibles, allumés à l'apparition
    const light = new THREE.SpotLight(0xffd6a8, 0, 0, w.id === 'statue' ? 0.45 : 0.28, 0.65, 2);
    light.position.set(w.pos[0] + 0.35, 5.6, w.pos[2] + 1.1);
    light.target = group;
    scene.add(light);
    const beamUniforms = { uTime: { value: 0 }, uIntensity: { value: 0 }, uCam: { value: null } };
    const topY = 5.6;
    const bottomR = w.id === 'statue' ? 1.5 : 0.75;
    const beamH = topY;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, bottomR, beamH, 48, 1, true),
      new THREE.ShaderMaterial({ vertexShader: beamVert, fragmentShader: beamFrag, uniforms: beamUniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })
    );
    beam.position.set(w.pos[0] + 0.17, beamH / 2, w.pos[2] + 0.55);
    beam.rotation.x = -Math.atan2(1.1, topY) * 0.9;
    scene.add(beam);

    // Points de coque en coordonnées monde
    let shellPoints = null;
    if (w.id !== 'bust') {
      const merged = mergeGeometries(parts.map((p) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', p.geo.getAttribute('position'));
        if (p.geo.index) g.setIndex(p.geo.index);
        return g.index ? g.toNonIndexed() : g;
      }));
      const sampler = new MeshSurfaceSampler(new THREE.Mesh(merged)).build();
      const count = w.id === 'statue' ? 34000 : 14000;
      shellPoints = new Float32Array(count * 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < count; i++) {
        sampler.sample(v);
        v.applyMatrix4(group.matrixWorld);
        shellPoints.set([v.x, v.y, v.z], i * 3);
      }
    }

    const anchor = new THREE.Vector3(w.pos[0], w.base + w.height * 0.8, w.pos[2]);
    const box = new THREE.Box3().setFromObject(group);
    return { ...w, index, group, meshes, uniforms, plinth, light, beam, beamUniforms, shellPoints, shellCount: w.id === 'statue' ? 34000 : 14000, anchor, box, presence: 0, seen: false, kind: 'sculpture' };
  });
}
