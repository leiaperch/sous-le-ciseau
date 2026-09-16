import * as THREE from 'three';
import { NAVE, ARCHES, ROOMS, ROOM_Z, CARD_WINDOWS, BOOKING_U, roomAt } from './tour.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const SVGNS = 'http://www.w3.org/2000/svg';
const LAST_ROOM = ROOMS.length - 1;

export function splitChars(el) {
  let i = 0;
  const walk = (node) => {
    [...node.childNodes].forEach((child) => {
      if (child.nodeType === 3) {
        const frag = document.createDocumentFragment();
        child.textContent.split(/(\s+)/).forEach((word) => {
          if (!word) return;
          if (/^\s+$/.test(word)) return frag.append(' ');
          const w = document.createElement('span');
          w.className = 'w';
          [...word].forEach((ch) => {
            const c = document.createElement('span');
            c.className = 'c';
            c.textContent = ch;
            c.style.setProperty('--i', i++);
            w.append(c);
          });
          frag.append(w);
        });
        child.replaceWith(frag);
      } else if (child.nodeType === 1 && child.tagName !== 'BR') walk(child);
    });
  };
  walk(el);
}

const rectsOverlap = (a, b, pad = 0) => a.l - pad < b.r && a.r + pad > b.l && a.t - pad < b.b && a.b + pad > b.t;

export class Hud {
  // items : sculptures et tableaux, chacun avec { id, pos, anchor, box, presence, kind }
  constructor({ items, goToU }) {
    this.items = items;
    this.goToU = goToU;
    this.room = -1;
    this.cardRoom = -1;
    this.cardBlocked = false;
    this.steps = $$('#rooms .room-step');
    this.fills = this.steps.map((s) => $('.fill', s));
    this.intro = $('#intro-title');
    this.card = $('#room-card');
    this.booking = $('#booking');
    this.leaders = $('#leaders');
    this.map = $('#map');
    this.cartels = items.map((w) => {
      const el = $(`.cartel-3d[data-work="${w.id}"]`);
      const lineEl = document.createElementNS(SVGNS, 'line');
      const dot = document.createElementNS(SVGNS, 'circle');
      dot.setAttribute('r', '2.5');
      lineEl.style.opacity = dot.style.opacity = '0';
      this.leaders.append(lineEl, dot);
      return { w, el, line: lineEl, dot, on: false, x: null, y: null, rect: null };
    });
    $$('.split', this.intro).forEach(splitChars);
    $$('.split', this.booking).forEach(splitChars);

    this.steps.forEach((s) => s.addEventListener('click', () => goToU(null, Number(s.dataset.room))));
    $('#next-room')?.addEventListener('click', () => goToU(null, Math.min(LAST_ROOM, this.room + 1)));
    $('#prev-room')?.addEventListener('click', () => goToU(null, Math.max(0, this.room - 1)));
    addEventListener('keydown', (e) => {
      if (e.target.closest?.('input, textarea')) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') goToU(null, Math.min(LAST_ROOM, this.room + 1));
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') goToU(null, Math.max(0, this.room - 1));
    });
    this.buildMap();
  }

  /* ---------------------------------------------------------- plan */
  buildMap() {
    const host = $('#map .map-svg');
    if (!host) return;
    // plan vu de dessus, horizontal : entrée à gauche, fond de la nef à droite
    const pad = 4;
    const W = 200;
    const len = NAVE.z0 - NAVE.z1;
    const k = (W - pad * 2) / len;
    const planH = NAVE.halfWidth * 2 * k;
    const H = planH + pad * 2 + 16;
    const X = (z) => pad + (NAVE.z0 - z) * k;
    const Y = (x) => pad + (x + NAVE.halfWidth) * k;
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('width', '100%');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', "Plan de l'exposition");
    const el = (tag, attrs, cls) => {
      const n = document.createElementNS(SVGNS, tag);
      Object.entries(attrs).forEach(([key, v]) => n.setAttribute(key, v));
      if (cls) n.setAttribute('class', cls);
      svg.append(n);
      return n;
    };
    ROOM_Z.forEach((r, i) => {
      const rect = el('rect', { x: X(r.z0), y: Y(-NAVE.halfWidth), width: X(r.z1) - X(r.z0), height: planH }, 'map-room');
      rect.addEventListener('click', () => this.goToU(null, i));
      const label = el('text', { x: (X(r.z0) + X(r.z1)) / 2, y: H - 3, 'text-anchor': 'middle' }, 'map-label');
      label.textContent = ROOMS[i].num;
    });
    el('rect', { x: X(NAVE.z0), y: Y(-NAVE.halfWidth), width: X(NAVE.z1) - X(NAVE.z0), height: planH }, 'map-wall');
    ARCHES.forEach((z) => {
      el('line', { x1: X(z), y1: Y(-NAVE.halfWidth), x2: X(z), y2: Y(-1.75) }, 'map-arch');
      el('line', { x1: X(z), y1: Y(1.75), x2: X(z), y2: Y(NAVE.halfWidth) }, 'map-arch');
    });
    this.mapItems = this.items.map((w) =>
      w.kind === 'painting'
        ? el('rect', { x: X(w.pos[2]) - (w.width * k) / 2, y: Y(w.pos[0]) - 0.8, width: w.width * k, height: 1.6 }, 'map-work')
        : el('circle', { cx: X(w.pos[2]), cy: Y(w.pos[0]), r: w.id === 'statue' ? 2.6 : 1.8 }, 'map-work')
    );
    this.mapCone = el('path', { d: '' }, 'map-cone');
    this.mapYou = el('circle', { cx: 0, cy: 0, r: 2.2 }, 'map-you');
    this.X = X;
    this.Y = Y;
    host.append(svg);
  }

  /* ---------------------------------------------------------- mise à jour */
  update({ u, camera, intro, dt }) {
    this.room = roomAt(u);

    this.steps.forEach((s, i) => {
      const [a, b] = ROOMS[i].u;
      const f = Math.min(1, Math.max(0, (u - a) / (b - a)));
      s.classList.toggle('is-active', i === this.room);
      s.classList.toggle('is-done', i < this.room);
      this.fills[i].style.transform = `scaleX(${f.toFixed(3)})`;
    });

    this.intro?.classList.toggle('is-in', intro > 0.5 && u < 0.025);
    this.booking?.classList.toggle('is-in', u > BOOKING_U);

    // silhouettes des œuvres à l'écran (boîtes englobantes projetées)
    this.projectItems(camera);

    // carte de salle : à l'approche de chaque salle, jamais par-dessus une œuvre
    let cardRoom = -1;
    CARD_WINDOWS.forEach(([a, b], i) => {
      if (u > a && u < b) cardRoom = i;
    });
    if (cardRoom !== this.cardRoom) {
      this.cardRoom = cardRoom;
      if (cardRoom >= 0) this.fillCard(cardRoom);
    }
    let blocked = this.cardBlocked;
    if (cardRoom >= 0) {
      const r = this.card.getBoundingClientRect();
      const cr = { l: r.left, t: r.top, r: r.right, b: r.bottom };
      const hit = this.cartels.some((c) => c.rect && c.w.presence > 0.05 && rectsOverlap(cr, c.rect, 24));
      // la carte ne revient qu'après 0,5 s sans chevauchement
      this.cardClear = hit ? 0 : (this.cardClear || 0) + dt;
      blocked = hit || this.cardClear < 0.5;
      this.cardBlocked = blocked;
    }
    this.card.classList.toggle('is-in', cardRoom >= 0 && !blocked);

    this.updateCartels(camera, u, dt);
    this.updateMap(camera);
  }

  fillCard(i) {
    const R = ROOMS[i];
    $('.room-num', this.card).textContent = R.num;
    const t = $('.room-title', this.card);
    t.textContent = R.title;
    splitChars(t);
    $('.room-text', this.card).textContent = R.text;
    $('.room-meta', this.card).textContent = R.meta;
    this.card.classList.remove('is-in');
    void this.card.offsetWidth; // relance la transition
  }

  projectItems(camera) {
    const v = new THREE.Vector3();
    const W = innerWidth;
    const H = innerHeight;
    for (const c of this.cartels) {
      const { min, max } = c.w.box;
      let l = Infinity;
      let t = Infinity;
      let r = -Infinity;
      let b = -Infinity;
      let front = 0;
      for (let k = 0; k < 8; k++) {
        v.set(k & 1 ? max.x : min.x, k & 2 ? max.y : min.y, k & 4 ? max.z : min.z).project(camera);
        if (v.z > 1) continue; // derrière la caméra
        front++;
        const sx = (v.x * 0.5 + 0.5) * W;
        const sy = (-v.y * 0.5 + 0.5) * H;
        l = Math.min(l, sx);
        r = Math.max(r, sx);
        t = Math.min(t, sy);
        b = Math.max(b, sy);
      }
      c.rect = front === 8 && r > 0 && l < W && b > 0 && t < H ? { l, t, r, b } : null;
    }
  }

  // Place le cartel à côté de la silhouette, du côté libre, sans chevaucher d'autre œuvre ni le HUD
  placeCartel(c, W, H) {
    const cw = c.el.offsetWidth || 260;
    const ch = c.el.offsetHeight || 80;
    const R = c.rect;
    const gap = 28;
    const cy = Math.min(Math.max((R.t + R.b) / 2 - ch / 2, 96), H - ch - 110);
    const cx = Math.min(Math.max((R.l + R.r) / 2 - cw / 2, 16), W - cw - 16);
    const prefer = c.w.cartelSide >= 0 ? ['right', 'left'] : ['left', 'right'];
    const candidates = {
      right: { x: R.r + gap, y: cy },
      left: { x: R.l - gap - cw, y: cy },
      below: { x: cx, y: R.b + gap },
      above: { x: cx, y: R.t - gap - ch },
    };
    const blockers = this.cartels.filter((o) => o !== c && o.rect && o.w.presence > 0.05).map((o) => o.rect);
    const mapR = this.map?.getBoundingClientRect();
    if (mapR && mapR.width) blockers.push({ l: mapR.left, t: mapR.top, r: mapR.right, b: mapR.bottom });
    for (const side of [...prefer, 'below', 'above']) {
      const p = candidates[side];
      const box = { l: p.x, t: p.y, r: p.x + cw, b: p.y + ch };
      if (box.l < 16 || box.r > W - 16 || box.t < 90 || box.b > H - 96) continue;
      if (rectsOverlap(box, R, 8) || blockers.some((bl) => rectsOverlap(box, bl, 8))) continue;
      return { ...p, side };
    }
    return null;
  }

  updateCartels(camera, u, dt) {
    const W = innerWidth;
    const H = innerHeight;
    for (const c of this.cartels) {
      if (!c.el) continue;
      const w = c.w;
      const dist = camera.position.distanceTo(w.anchor);
      const maxDist = w.id === 'statue' ? 7.5 : w.kind === 'painting' ? 4.6 : 3.4;
      let place = null;
      const eligible = c.rect && dist < maxDist && w.presence > 0.6 && u < BOOKING_U - 0.08;
      if (eligible) place = this.placeCartel(c, W, H);
      // une place trouvée doit tenir 0,25 s pour afficher ; une place perdue garde l'ancienne 0,6 s
      c.okTime = place ? (c.okTime || 0) + dt : 0;
      if (place) c.last = place;
      c.lostTime = eligible && !place && c.on ? (c.lostTime || 0) + dt : 0;
      if (!place && c.on && eligible && c.lostTime < 0.6) place = c.last;
      const visible = c.on ? !!place : !!place && c.okTime > 0.25;
      if (visible !== c.on) {
        c.on = visible;
        c.el.classList.toggle('is-in', visible);
        c.line.style.opacity = c.dot.style.opacity = visible ? '' : '0';
        if (visible) {
          w.seen = true;
          c.x = place.x;
          c.y = place.y;
        }
      }
      if (!visible) continue;
      c.x += (place.x - c.x) * 0.18;
      c.y += (place.y - c.y) * 0.18;
      c.el.style.transform = `translate(${c.x.toFixed(1)}px, ${c.y.toFixed(1)}px)`;
      // trait de rappel : du bord de la silhouette au bord du cartel
      const R = c.rect;
      const cw = c.el.offsetWidth;
      const ch = c.el.offsetHeight;
      const midY = c.y + ch / 2;
      let x1;
      let y1;
      let x2;
      let y2;
      if (place.side === 'right' || place.side === 'left') {
        x1 = place.side === 'right' ? R.r : R.l;
        y1 = Math.min(Math.max(midY, R.t), R.b);
        x2 = place.side === 'right' ? c.x : c.x + cw;
        y2 = midY;
      } else {
        x1 = Math.min(Math.max(c.x + cw / 2, R.l), R.r);
        y1 = place.side === 'below' ? R.b : R.t;
        x2 = c.x + cw / 2;
        y2 = place.side === 'below' ? c.y : c.y + ch;
      }
      c.line.setAttribute('x1', x1.toFixed(1));
      c.line.setAttribute('y1', y1.toFixed(1));
      c.line.setAttribute('x2', x2.toFixed(1));
      c.line.setAttribute('y2', y2.toFixed(1));
      c.dot.setAttribute('cx', x1.toFixed(1));
      c.dot.setAttribute('cy', y1.toFixed(1));
    }
  }

  updateMap(camera) {
    if (!this.mapYou) return;
    const p = camera.position;
    const x = this.X(Math.min(NAVE.z0, p.z));
    const y = this.Y(p.x);
    this.mapYou.setAttribute('cx', x.toFixed(1));
    this.mapYou.setAttribute('cy', y.toFixed(1));
    const d = new THREE.Vector3();
    camera.getWorldDirection(d);
    const ang = Math.atan2(d.x, -d.z); // 0 = vers le fond de la nef (droite du plan)
    const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * camera.aspect);
    const r = 14;
    const p1 = [x + Math.cos(ang - half) * r, y + Math.sin(ang - half) * r].map((n) => n.toFixed(1));
    const p2 = [x + Math.cos(ang + half) * r, y + Math.sin(ang + half) * r].map((n) => n.toFixed(1));
    this.mapCone.setAttribute('d', `M${x.toFixed(1)},${y.toFixed(1)} L${p1[0]},${p1[1]} A${r},${r} 0 0 1 ${p2[0]},${p2[1]} Z`);
    this.items.forEach((w, i) => this.mapItems[i].classList.toggle('is-seen', !!w.seen));
  }
}

// Regard libre : glisser pour tourner la tête, retour doux au cadrage de la visite
export class DragLook {
  constructor(el) {
    this.yaw = 0;
    this.pitch = 0;
    this.tYaw = 0;
    this.tPitch = 0;
    this.active = false;
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, a, #booking')) return;
      this.active = true;
      this.lx = e.clientX;
      this.ly = e.clientY;
      document.body.classList.add('is-dragging');
    });
    addEventListener('pointermove', (e) => {
      if (!this.active) return;
      this.tYaw -= (e.clientX - this.lx) * 0.0035;
      this.tPitch -= (e.clientY - this.ly) * 0.0025;
      this.tYaw = Math.max(-1.2, Math.min(1.2, this.tYaw));
      this.tPitch = Math.max(-0.45, Math.min(0.45, this.tPitch));
      this.lx = e.clientX;
      this.ly = e.clientY;
    });
    addEventListener('pointerup', () => {
      this.active = false;
      document.body.classList.remove('is-dragging');
    });
  }
  update(dt) {
    if (!this.active) {
      const k = Math.exp(-dt * 1.4);
      this.tYaw *= k;
      this.tPitch *= k;
    }
    const s = 1 - Math.exp(-dt * 8);
    this.yaw += (this.tYaw - this.yaw) * s;
    this.pitch += (this.tPitch - this.pitch) * s;
  }
}
