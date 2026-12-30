import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { WORKS, PAINTINGS, SCHEDULE, cameraAt, roomAt, roomStartU, smooth, paceAt } from './tour.js';
import { loadPaintings } from './paintings.js';
import { loadWorks } from './works.js';
import { buildGalleryCloud, createGalleryPoints } from './gallery.js';
import { ParticleSim } from './gpgpu.js';
import { Hud, DragLook } from './hud.js';
import { Sound } from './sound.js';
import * as S from './shaders.js';

/* ============================================================ utilitaires */
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const isTouch = matchMedia('(pointer: coarse)').matches;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const QUALITY = isTouch ? 0.3 : 0.75;
const SIM_SIZE = isTouch ? 128 : 256;
const SCROLL_VH = 40; // longueur de la visite, en hauteurs d'écran

/* ============================================================ préchargement */
const loader = $('#loader');
const counter = $('#loader-count');
const bar = $('#loader-bar');
const stageLabel = $('#loader-stage');
let loadTarget = 5;
let loadShown = 0;
const setLoad = (v, label) => {
  loadTarget = Math.max(loadTarget, Math.min(100, v));
  if (label) stageLabel.textContent = label;
};

/* ============================================================ rendu */
const canvas = $('#gl');
canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
canvas.addEventListener('webglcontextrestored', () => location.reload());
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
let paintShaderFailed = false;
let paintFallbackApplied = false;
// En local, les erreurs de shader s'affichent aussi à l'écran (diagnostic sans ouvrir la console)
const isLocal = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
function debugNote(text) {
  if (!isLocal) return;
  let box = document.getElementById('debug-note');
  if (!box) {
    box = document.createElement('pre');
    box.id = 'debug-note';
    box.style.cssText = 'position:fixed;left:16px;top:80px;z-index:50;max-width:min(560px,90vw);max-height:40vh;overflow:auto;margin:0;padding:12px 14px;font:11px/1.5 ui-monospace,Consolas,monospace;color:#ece6dc;background:rgba(60,12,8,.92);border:1px solid #b08d57;white-space:pre-wrap;pointer-events:auto;';
    document.body.append(box);
  }
  box.textContent += text + '\n';
}
renderer.debug.onShaderError = (gl, program, vs, fs) => {
  const src = gl.getShaderSource(fs) || '';
  const log = [gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs), gl.getProgramInfoLog(program)].filter(Boolean).join('\n');
  console.error('Shader :', log);
  const isPaint = src.includes('tPaint');
  if (isPaint) paintShaderFailed = true;
  debugNote(`[${isPaint ? 'shader peinture' : 'shader'}] ${log.trim().split('\n').slice(0, 6).join('\n')}`);
};
function applyPaintFallback() {
  if (paintFallbackApplied || !paintShaderFailed) return;
  paintFallbackApplied = true;
  // la toile s'affiche quand même, sans l'effet de peinture en direct
  paintings.forEach((p) => (p.canvas.material = new THREE.MeshBasicMaterial({ map: p.uniforms.tPaint.value })));
  console.warn('Peinture en direct indisponible sur ce GPU : toiles affichées sans effet.');
  debugNote('→ repli : toiles affichées sans effet de peinture');
}
renderer.setClearColor(0x030302, 1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
const maxDpr = Math.min(window.devicePixelRatio || 1, isTouch ? 1.5 : 1.5);
let dpr = maxDpr;
renderer.setPixelRatio(dpr);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(46, innerWidth / Math.max(1, innerHeight), 0.05, 150);
camera.layers.enable(1);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.add(new THREE.HemisphereLight(0x9aa6c0, 0x1a140e, 0.12));

/* ------------------------------------------------ fond */
const bgUniforms = { uTime: { value: 0 }, uColA: { value: new THREE.Color(0x020202) }, uColB: { value: new THREE.Color(0x0b0907) } };
const bg = new THREE.Mesh(
  new THREE.SphereGeometry(120, 32, 16),
  new THREE.ShaderMaterial({ vertexShader: S.bgVert, fragmentShader: S.bgFrag, uniforms: bgUniforms, side: THREE.BackSide, depthWrite: false, depthTest: false })
);
bg.renderOrder = -10;
bg.frustumCulled = false;
bg.layers.set(1);
scene.add(bg);

/* ------------------------------------------------ sol de galerie réfléchissant */
const floor = new Reflector(new THREE.PlaneGeometry(9, 64), {
  clipBias: 0.003,
  textureWidth: 512,
  textureHeight: 512,
  color: 0x100e0c,
  multisample: 0,
  shader: S.floorShader,
});
floor.rotation.x = -Math.PI / 2;
floor.position.set(0, -0.001, -29);
floor.material.transparent = true;
const FLU = floor.material.uniforms;
FLU.uCam.value = camera.position;
FLU.uSpots.value = WORKS.map((w) => new THREE.Vector3(...w.pos));
FLU.uSpotI.value = [0, 0, 0, 0];
floor.renderOrder = -1;
scene.add(floor);

/* ------------------------------------------------ post-traitement */
const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: isTouch ? 0 : 2 });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.42, 0.45, 0.9);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const finalPass = new ShaderPass({
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVel: { value: 0 },
    uCA: { value: 0.003 },
    uGrain: { value: 0.028 },
    uFade: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uRipple: { value: new THREE.Vector3(0.5, 0.5, 2) },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: S.finalFrag,
});
composer.addPass(finalPass);
const FU = finalPass.uniforms;

/* ============================================================ état */
const state = {
  time: 0,
  started: false,
  intro: 0,
  scrollTarget: 0,
  scroll: 0,
  vel: 0,
  u: 0,
  auto: null,
  mouse: new THREE.Vector2(0, 0),
  mouseS: new THREE.Vector2(0, 0),
  ripple: 2,
  burst: 0,
  front: 16,
  focus: 8,
  room: -1,
  stepAcc: 0,
  stepSide: 1,
  lastCam: new THREE.Vector3(0, 1.7, 9.5),
};
const sound = new Sound();
let works = null;
let gallery = null;
let sim = null;
let hud = null;
let bust = null;
let paintings = [];
const dragLook = new DragLook(canvas);

/* ============================================================ construction */
async function build() {
  setLoad(8, 'Chargement des œuvres');
  const paintingsP = loadPaintings(PAINTINGS, scene, renderer, () => {});
  works = await loadWorks(WORKS, renderer, scene, (f, l, t) => setLoad(8 + f * 50, `Œuvres : ${(l / 1e6).toFixed(2)} / ${(t / 1e6).toFixed(2)} Mo`));
  works.forEach((w) => (w.beamUniforms.uCam.value = camera.position));
  bust = works.find((w) => w.id === 'bust');
  setLoad(60, 'Toiles de la salle IV');
  paintings = await paintingsP;
  await nextFrame();

  setLoad(66, 'Construction de la galerie');
  await nextFrame();
  const cloud = buildGalleryCloud(QUALITY, works);
  gallery = createGalleryPoints(cloud);
  gallery.points.layers.set(1); // hors reflet : la galerie en particules n'est rendue qu'une fois
  scene.add(gallery.points);
  setLoad(78, `${Math.round(cloud.count / 1000)} 000 particules d'architecture`);
  await nextFrame();

  // Atelier du marbre : simulation GPGPU dans le repère local du buste
  sim = new ParticleSim(renderer, bust.meshes[0], SIM_SIZE);
  sim.simUniforms.uGroundY.value = -(1 + bust.base / (bust.height / 2));
  sim.uniforms.uSize.value = 6;
  bust.group.add(sim.points);
  sound.strikeAt = () => bust.group.localToWorld(sim.samplePosition(new THREE.Vector3(), 0.2 + Math.random() * 0.6));
  sound.setSandPosition(bust.anchor);
  setLoad(88, `${(SIM_SIZE * SIM_SIZE).toLocaleString('fr-FR')} particules simulées sur GPU`);

  hud = new Hud({ items: [...works, ...paintings], goToU });
  state.walkSpeed = 0;
  resize();
  applyTimeline(0, 0.016);
  cameraAt(0, camera.position, _tgt);
  camera.lookAt(_tgt);
  if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
  composer.render(0);
  applyPaintFallback();
  setLoad(100, 'Galerie prête');
}
const nextFrame = () => new Promise((r) => setTimeout(r, 16));

/* ============================================================ défilement virtuel et pilote */
const spacer = $('#spacer');
let vh = Math.max(1, innerHeight);
let maxScroll = 1;
function measure() {
  vh = Math.max(1, innerHeight);
  spacer.style.height = `${SCROLL_VH * vh}px`;
  maxScroll = Math.max(1, SCROLL_VH * vh - vh);
}
addEventListener('scroll', () => {
  if (!state.auto) state.scrollTarget = scrollY;
}, { passive: true });
addEventListener('wheel', () => (state.auto = null), { passive: true });
addEventListener('touchstart', () => (state.auto = null), { passive: true });

// Aller à une salle : trajet automatique adouci (le défilement reprend la main à tout moment)
function goToU(u, room) {
  const target = u ?? roomStartU(room);
  const from = state.scroll / maxScroll;
  state.auto = { from, to: target, t: 0, dur: clamp(Math.abs(target - from) * 7, 1.2, 4.5) };
}

function resize() {
  const w = Math.max(1, innerWidth);
  const h = Math.max(1, innerHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(dpr);
  composer.setSize(w, h);
  bloom.resolution.set(w / 2, h / 2);
  floor.getRenderTarget().setSize(Math.round(w * dpr * 0.45), Math.round(h * dpr * 0.45));
  FU.uRes.value.set(w * dpr, h * dpr);
  if (sim) sim.uniforms.uPixelRatio.value = dpr * (h / 900);
  measure();
}
addEventListener('resize', resize);

/* ============================================================ interactions */
const cursor = $('#cursor');
const ring = $('.ring', cursor);
const dot = $('.dot', cursor);
const cur = { x: innerWidth / 2, y: innerHeight / 2, rx: innerWidth / 2, ry: innerHeight / 2 };
addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse' && !document.body.classList.contains('has-cursor')) {
    cur.rx = e.clientX;
    cur.ry = e.clientY;
    document.body.classList.add('has-cursor');
  }
  cur.x = e.clientX;
  cur.y = e.clientY;
  state.mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
});
$$('[data-hover]').forEach((el) => {
  el.addEventListener('pointerenter', () => {
    cursor.classList.add('is-hover');
    sound.hover();
  });
  el.addEventListener('pointerleave', () => cursor.classList.remove('is-hover'));
});
$$('.magnetic').forEach((el) => {
  el.addEventListener('pointermove', (e) => {
    const r = el.getBoundingClientRect();
    el.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.3}px, ${(e.clientY - r.top - r.height / 2) * 0.4}px)`;
  });
  el.addEventListener('pointerleave', () => (el.style.transform = ''));
});
canvas.addEventListener('dblclick', (e) => {
  if (!state.started) return;
  FU.uRipple.value.set(e.clientX / innerWidth, 1 - e.clientY / innerHeight, 0);
  state.ripple = 0;
  state.burst = 1;
  sound.click(pointerWorld);
});

const bookBtn = $('#book-btn');
const bookNote = $('#book-note');
let chosenSlot = null;
$$('#slots .slot').forEach((slot) => {
  slot.addEventListener('click', () => {
    $$('#slots .slot').forEach((s) => {
      s.classList.toggle('is-selected', s === slot);
      s.setAttribute('aria-pressed', String(s === slot));
    });
    chosenSlot = slot.dataset.slot;
    if (bookBtn) bookBtn.textContent = `Réserver ${chosenSlot}`;
    if (bookNote) bookNote.textContent = 'Créneau sélectionné. Démo : aucune réservation n’est envoyée.';
  });
});
bookBtn?.addEventListener('click', (e) => {
  e.preventDefault();
  if (bookNote) bookNote.textContent = chosenSlot ? `Démo : la réservation du ${chosenSlot} n’a pas été envoyée.` : 'Choisissez d’abord un créneau ci-dessus.';
});

const soundBtn = $('#sound-toggle');
function setSound(on) {
  sound.setEnabled(on);
  soundBtn.classList.toggle('is-on', on);
  soundBtn.setAttribute('aria-pressed', String(on));
  $('.label', soundBtn).textContent = on ? 'Son de la visite' : 'Son coupé';
}
soundBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setSound(!sound.enabled);
});
document.addEventListener('visibilitychange', () => sound.suspend(document.hidden));

function enter(withSound) {
  if (state.started || !sim) return;
  state.started = true;
  setSound(withSound);
  if (withSound) sound.swell(1);
  loader.classList.add('is-out');
  document.body.classList.add('is-ready');
  setTimeout(() => loader.remove(), 1600);
  scrollTo(0, 0);
  state.scrollTarget = state.scroll = 0;
}
$('#enter-sound').addEventListener('click', (e) => (e.stopPropagation(), enter(true)));
$('#enter-silent').addEventListener('click', (e) => (e.stopPropagation(), enter(false)));

/* ============================================================ calendrier de la visite */
function applyTimeline(u, dt) {
  const t = state.time;
  const shell = new THREE.Vector4();
  const solid = new THREE.Vector4();
  for (const w of works) {
    let sh = 0;
    let so = 0;
    if (w.id === 'bust') {
      const B = SCHEDULE.bust;
      so = smooth(B.polish[0], B.polish[1], u);
      w.uniforms.uPolish.value = u > B.polish[0] - 0.01 && u < B.polish[1] + 0.01 ? smooth(B.polish[0], B.polish[1], u) : 0;
      w.uniforms.uGloss.value = smooth(B.polish[0] + 0.03, B.polish[1], u);
      const lit = smooth(B.in[0], B.in[1], u);
      w.light.intensity = lerp(0, 22, lit);
      w.beamUniforms.uIntensity.value = lit * 0.9;
      w.plinth.material.opacity = lit;
      FLU.uSpotI.value[w.index] = lit * 0.8;
      // atelier : essaim -> buste -> bloc -> taille, puis extinction pendant le poli
      const m = smooth(B.block[0], B.block[1], u) + smooth(B.carve[0], B.carve[1], u);
      sim.uniforms.uMorph.value = sim.simUniforms.uMorph.value = m;
      sim.uniforms.uAlpha.value = smooth(B.in[0], B.in[1], u) * (1 - smooth(B.polish[0] + 0.02, B.polish[1], u));
      const act = u > B.polish[0] && u < B.out[1] ? 3 : u > B.carve[0] && u < B.carve[1] ? 2 : u > B.block[0] && u < B.block[1] ? 1 : 0;
      if (u < B.out[1] + 0.01) {
        sound.setActivity(act);
        if (act === 3) sound.setSandPosition(w.anchor);
      }
    } else {
      const Sc = SCHEDULE[w.id];
      sh = smooth(Sc.shell[0], Sc.shell[1], u);
      so = smooth(Sc.solid[0], Sc.solid[1], u);
      w.light.intensity = lerp(0, w.id === 'statue' ? 60 : 18, so);
      w.beamUniforms.uIntensity.value = so * (w.id === 'statue' ? 1 : 0.8);
      w.plinth.material.opacity = so;
      FLU.uSpotI.value[w.index] = so * (w.id === 'statue' ? 1 : 0.6);
      if (so > 0.5 && !w.rang && (w.id === 'horse' || w.id === 'bull')) {
        w.rang = true;
        sound.bronze(w.anchor, w.id === 'horse' ? 196 : 147);
      }
    }
    w.uniforms.uDissolve.value = 1 - so;
    w.uniforms.uTime.value = t;
    w.beamUniforms.uTime.value = t;
    w.group.visible = so > 0.001 || (w.id === 'bust' && sim.uniforms.uAlpha.value > 0.002);
    w.presence = so;
    shell.setComponent(w.index, sh);
    solid.setComponent(w.index, so);
  }
  // tableaux : la lampe s'allume, puis la toile se peint ; le pinceau sonne pendant le travail
  // La peinture suit le défilement pendant que la caméra fait face à la toile : on peint en
  // avançant, on s'arrête pour regarder, on « dépeint » en remontant. Complète avant de tourner.
  let painting = null;
  for (const p of paintings) {
    const [a, b] = SCHEDULE[p.id];
    const dist = camera.position.distanceTo(p.anchor);
    const target = smooth(a, b, u);
    // léger lissage pour que chaque cran de molette donne un coup de pinceau fluide
    p.progress = damp(p.progress || 0, target, 6, dt);
    if (Math.abs(p.progress - target) < 0.001) p.progress = target;
    const pr = p.progress;
    p.uniforms.uProgress.value = pr;
    p.lamp = damp(p.lamp ?? 0, u > a - 0.03 ? 1 : 0, 2, dt);
    p.uniforms.uLight.value = 0.25 + 0.75 * p.lamp;
    p.presence = Math.max(pr, p.lamp * 0.65);
    if (pr > 0.002 && pr < 0.998 && dist < 9) painting = p;
  }
  state.painting = painting;
  if (painting) {
    sound.setActivity(4);
    sound.setSandPosition(painting.anchor);
  } else if (u > SCHEDULE.bust.out[1] + 0.01) {
    sound.setActivity(0);
  }
  gallery.uniforms.uWorkShell.value.copy(shell);
  gallery.uniforms.uWorkSolid.value.copy(solid);
}

/* ============================================================ caméra */
const _pos = new THREE.Vector3();
const _tgt = new THREE.Vector3();
const _ray = new THREE.Raycaster();
const pointerWorld = new THREE.Vector3();
const _local = new THREE.Vector3();
const _prevLocal = new THREE.Vector3(99, 99, 99);
const _plane = new THREE.Plane();
const _fwd = new THREE.Vector3();
const INTRO_FROM = new THREE.Vector3(0, 3.5, 24);
const FAR = new THREE.Vector3(99, 99, 99);

function updateCamera(u, dt) {
  const { fov, ap } = cameraAt(u, _pos, _tgt);
  const ei = easeInOut(clamp(state.intro));
  _pos.lerpVectors(INTRO_FROM, _pos, ei);

  // respiration de marche, proportionnelle à la vitesse
  const t = state.time;
  const walk = reduceMotion ? 0 : Math.min(1, state.walkSpeed || 0);
  _pos.y += Math.sin(t * 7.5) * 0.012 * walk + Math.sin(t * 0.8) * 0.01;
  _pos.x += Math.sin(t * 3.75) * 0.008 * walk;

  camera.position.copy(_pos);
  camera.lookAt(_tgt);
  dragLook.update(dt);
  camera.rotateY(dragLook.yaw + state.mouseS.x * -0.035);
  camera.rotateX(dragLook.pitch + state.mouseS.y * 0.02);
  camera.rotateZ(reduceMotion ? 0 : state.vel * -0.01);
  let f = lerp(58, fov, ei) + (state.walkSpeed || 0) * 1.2;
  if (camera.aspect < 1) f = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(f) / 2) / Math.max(0.6, camera.aspect)));
  camera.fov = f;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();

  // mise au point avec retard (pointeur de point), ouverture en pixels selon la hauteur de rendu
  const hPx = innerHeight * dpr;
  state.focus = damp(state.focus, camera.position.distanceTo(_tgt), 2.2, dt);
  const apPx = (reduceMotion ? 3 : ap) * (hPx / 900);
  const G = gallery.uniforms;
  G.uFocus.value = state.focus;
  G.uAperturePx.value = apPx;
  G.uScale.value = hPx / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  sim.uniforms.uFocus.value = state.focus;
  sim.uniforms.uAperture.value = ap * 0.08;

  // rayon du pointeur : écarte les particules de l'architecture
  _ray.setFromCamera(state.mouseS, camera);
  G.uRayO.value.copy(_ray.ray.origin);
  G.uRayD.value.copy(_ray.ray.direction);
  G.uPush.value = isTouch ? 0 : 1;

  // pointeur dans le repère de l'atelier (plan face caméra passant par le buste)
  camera.getWorldDirection(_fwd);
  _plane.setFromNormalAndCoplanarPoint(_fwd, bust.anchor);
  if (_ray.ray.intersectPlane(_plane, pointerWorld)) {
    _local.copy(pointerWorld);
    bust.group.worldToLocal(_local);
    const SU = sim.simUniforms;
    if (_prevLocal.x < 50 && dt > 0) SU.uPointerVel.value.subVectors(_local, _prevLocal).divideScalar(dt).clampLength(0, 8);
    _prevLocal.copy(_local);
    SU.uPointer.value.copy(isTouch ? FAR : _local);
    SU.uCamDir.value.copy(_fwd).transformDirection(bust.group.matrixWorld.clone().invert());
    if (state.burst > 0.95) SU.uBurstAt.value.copy(_local);
  }
}

/* ============================================================ boucle */
let frameAcc = 0;
let frameCount = 0;
let fps = 60;
let slowSeconds = 0;
function adapt(dt) {
  frameAcc += dt;
  frameCount++;
  if (frameAcc < 1) return;
  fps = frameCount / frameAcc;
  frameAcc = 0;
  frameCount = 0;
  if (document.hidden || !state.started) return;
  slowSeconds = fps < 40 ? slowSeconds + 1 : 0;
  if (slowSeconds >= 3 && dpr > 0.75) {
    slowSeconds = -4; // laisse le temps à la nouvelle résolution de se stabiliser
    dpr = Math.max(0.75, +(dpr - 0.25).toFixed(2));
    resize();
  }
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const raw = Math.max(0, (now - last) / 1000);
  last = now;
  tick(Math.min(0.05, raw), Math.min(0.5, raw));
}

function updateCursor(dt) {
  cur.rx = damp(cur.rx, cur.x, 16, dt);
  cur.ry = damp(cur.ry, cur.y, 16, dt);
  dot.style.transform = `translate(${cur.x}px, ${cur.y}px)`;
  ring.style.transform = `translate(${cur.rx}px, ${cur.ry}px) scale(${1 + Math.min(0.6, Math.abs(state.vel))})`;
}

function tick(dt, realDt = dt) {
  state.time += dt;
  const t = state.time;

  if (loader.isConnected) {
    loadShown = damp(loadShown, loadTarget, 4, realDt);
    if (loadTarget >= 100 && loadShown > 99.4) loadShown = 100;
    counter.textContent = String(Math.floor(loadShown)).padStart(3, '0');
    bar.style.transform = `scaleX(${loadShown / 100})`;
    if (loadShown === 100) loader.classList.add('is-loaded');
  }
  updateCursor(dt);
  if (!hud) return;

  if (state.started) state.intro = Math.min(1, state.intro + dt / 4.5);

  // pilote automatique vers une salle
  if (state.auto) {
    const A = state.auto;
    A.t = Math.min(1, A.t + dt / A.dur);
    state.scrollTarget = lerp(A.from, A.to, easeInOut(A.t)) * maxScroll;
    state.scroll = state.scrollTarget;
    scrollTo(0, state.scrollTarget);
    if (A.t >= 1) state.auto = null;
  }
  const prev = state.scroll;
  state.scroll = damp(state.scroll, state.scrollTarget, reduceMotion ? 20 : 3.2, dt);
  const rawVel = dt > 0 ? (state.scroll - prev) / dt / vh : 0;
  state.vel = damp(state.vel, Number.isFinite(rawVel) ? clamp(rawVel, -1, 1) * 0.5 : 0, 4, dt);
  // la caméra suit directement le défilement (lissé), sans limiteur d'allure
  const uNext = clamp(state.scroll / maxScroll);
  const du = uNext - state.u;
  state.u = uNext;
  state.walkSpeed = damp(state.walkSpeed || 0, dt > 0 ? Math.min(1.5, Math.abs(du) / dt / Math.max(paceAt(state.u), 1e-5)) : 0, 6, dt); // intensité de la marche (balancement, pas)
  state.mouseS.x = damp(state.mouseS.x, state.mouse.x, 3, dt);
  state.mouseS.y = damp(state.mouseS.y, state.mouse.y, 3, dt);
  state.burst = damp(state.burst, 0, 5, dt);
  state.ripple = Math.min(2, state.ripple + dt * 0.9);
  const u = state.u;

  applyPaintFallback();
  applyTimeline(u, dt);
  updateCamera(u, dt);

  // front de construction de la galerie : suit la caméra avec retard, ne recule jamais
  const want = camera.position.z - 17;
  const lagged = state.started ? damp(state.front, want, 1.1, dt) : state.front;
  state.front = Math.min(state.front, lagged, camera.position.z - 2.5);
  gallery.uniforms.uFront.value = state.front;
  gallery.uniforms.uTime.value = t;

  // salle courante, pas du visiteur
  const room = roomAt(u);
  if (room !== state.room) {
    if (state.room >= 0) sound.setRoom(room);
    state.room = room;
  }
  const moved = Math.hypot(camera.position.x - state.lastCam.x, camera.position.z - state.lastCam.z);
  state.lastCam.copy(camera.position);
  if (state.started && state.intro > 0.9 && moved < 1) {
    state.stepAcc += moved;
    if (state.stepAcc > 0.72) {
      state.stepAcc = 0;
      state.stepSide *= -1;
      _pos.set(camera.position.x + state.stepSide * 0.15, 0.05, camera.position.z);
      sound.footstep(_pos, 0.7 + Math.min(0.6, Math.abs(state.vel)));
    }
  }
  sound.setListener(camera);
  sound.update(dt, { velocity: state.vel, pointerY: (1 - state.mouseS.y) / 2, time: t });

  // atelier GPGPU : ne calcule que lorsqu'il est visible
  const B = SCHEDULE.bust;
  const simOn = state.started && u > B.in[0] - 0.05 && u < B.out[1] + 0.02;
  sim.points.visible = simOn && sim.uniforms.uAlpha.value > 0.002;
  if (simOn) {
    sim.simUniforms.uWind.value = reduceMotion ? 0 : state.vel * 0.5;
    sim.simUniforms.uBurst.value = state.burst;
    sim.step(dt, t);
  }
  sim.uniforms.uTime.value = t;

  bgUniforms.uTime.value = t;
  FU.uTime.value = Math.floor(t * 24) / 24; // grain tenu à 24 i/s, comme la pellicule
  FU.uVel.value = reduceMotion ? 0 : state.vel * 0.3;
  FU.uRipple.value.z = state.ripple;
  FU.uFade.value = state.started ? smooth(0, 0.25, state.intro) : 0;
  bloom.strength = 0.42;

  hud.update({ u, camera, intro: state.intro, dt });


  composer.render(dt);
  adapt(dt);
}

requestAnimationFrame(frame);
window.__demo = { state, tick, camera, renderer, sound, goToU, get works() { return works; }, get gallery() { return gallery; }, get sim() { return sim; } };

build().catch((err) => {
  console.error(err);
  stageLabel.textContent = 'Erreur de chargement : ' + err.message;
});
