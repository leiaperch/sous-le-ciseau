// Son de l'atelier, 100 % procédural (Web Audio), spatialisé en HRTF.
// L'auditeur suit la caméra : les coups de ciseau sont placés sur la surface du buste,
// les éclats retombent autour du socle, la réverbe est celle d'une grande salle de musée.

const CHORDS = [
  [73.42, 110.0, 174.61, 220.0],   // Dm (salle calme)
  [55.0, 82.41, 130.81, 196.0],    // Am7 grave (le bloc)
  [58.27, 87.31, 146.83, 220.0],   // Bbmaj7 (la taille)
  [65.41, 98.0, 164.81, 246.94],   // Cmaj7 (le poli)
  [73.42, 110.0, 174.61, 261.63],  // Dm7 (sortie)
];
const TOOL_RATE = [0, 0, 0.55, 0]; // secondes entre deux coups, par activité (0 aucune, 1 bloc, 2 taille, 3 poli)

export class Sound {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.levels = { bass: 0, mid: 0, high: 0 };
    this.chapter = 0;
    this.nextStrike = 0;
    this.nextKnock = 0;
    this.strikeAt = () => ({ x: 0, y: 0.6, z: 0 });
  }

  start() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    const now = ctx.currentTime;

    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.minDecibels = -95;
    this.analyser.maxDecibels = -15;
    this.fft = new Uint8Array(this.analyser.frequencyBinCount);
    this.master.connect(comp).connect(this.analyser).connect(ctx.destination);

    // Grande salle : réponse impulsionnelle générée, prédélai et queue longue
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.impulse(5.5, 3.2, 0.03);
    const wet = ctx.createGain();
    wet.gain.value = 0.8;
    this.reverb.connect(wet).connect(this.master);

    const nb = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const d = nb.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuffer = nb;
    const bb = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const bd = bb.getChannelData(0);
    for (let i = 0; i < bd.length; i++) {
      brown = (brown + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      bd[i] = brown * 3.5;
    }

    // Bruit de fond de la salle (ventilation lointaine)
    const room = this.loop(bb);
    const roomF = ctx.createBiquadFilter();
    roomF.type = 'lowpass';
    roomF.frequency.value = 380;
    const roomG = ctx.createGain();
    roomG.gain.value = 0.18;
    room.connect(roomF).connect(roomG).connect(this.master);

    // Nappe très discrète, voix disposées en cercle autour de l'œuvre
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 500;
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0.05;
    this.padFilter.connect(this.padGain);
    this.padGain.connect(this.master);
    this.padGain.connect(this.reverb);
    this.voices = CHORDS[0].map((f, i) => {
      const a = (i / CHORDS[0].length) * Math.PI * 2;
      const pan = this.panner(Math.cos(a) * 4, 1.5, Math.sin(a) * 4, 4);
      const g = ctx.createGain();
      g.gain.value = 0.25;
      const oscs = [-6, 6].map((det) => {
        const o = ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.value = f;
        o.detune.value = det;
        o.connect(g);
        o.start(now);
        return o;
      });
      g.connect(pan).connect(this.padFilter);
      return { oscs };
    });

    // Résonance du bloc : grave tenu, présent au chapitre 1
    this.hum = ctx.createOscillator();
    this.hum.frequency.value = 55;
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0;
    const humPan = (this.humPan = this.panner(0, 0, 0, 2));
    this.hum.connect(this.humGain).connect(humPan);
    humPan.connect(this.master);
    humPan.connect(this.reverb);
    this.hum.start(now);

    // Ponçage : bruit filtré, geste de va-et-vient, placé sur le buste
    const sand = this.loop(nb);
    this.sandFilter = ctx.createBiquadFilter();
    this.sandFilter.type = 'bandpass';
    this.sandFilter.frequency.value = 2200;
    this.sandFilter.Q.value = 0.9;
    this.sandGain = ctx.createGain();
    this.sandGain.gain.value = 0;
    this.sandPan = this.panner(0.2, 0.5, 0.3, 1.5);
    sand.connect(this.sandFilter).connect(this.sandGain).connect(this.sandPan);
    this.sandPan.connect(this.master);
    this.sandPan.connect(this.reverb);

    // Souffle lié à la vitesse de défilement
    const wind = this.loop(nb);
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 400;
    this.windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    wind.connect(this.windFilter).connect(this.windGain).connect(this.master);

    this.nextStrike = now + 0.5;
    this.nextKnock = now + 1.5;
  }

  loop(buffer) {
    const s = this.ctx.createBufferSource();
    s.buffer = buffer;
    s.loop = true;
    s.start(this.ctx.currentTime, Math.random() * buffer.duration);
    return s;
  }

  panner(x, y, z, ref = 2) {
    const p = this.ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.rolloffFactor = 0.9;
    if (p.positionX) {
      p.positionX.value = x;
      p.positionY.value = y;
      p.positionZ.value = z;
    } else p.setPosition(x, y, z);
    return p;
  }

  impulse(seconds, decay, predelay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const pre = Math.floor(ctx.sampleRate * predelay);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const ch = buf.getChannelData(c);
      for (let i = pre; i < len; i++) {
        const t = (i - pre) / (len - pre);
        ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (1 - Math.exp(-t * 400));
      }
    }
    return buf;
  }

  setEnabled(on) {
    if (on) this.start();
    if (!this.ctx) return;
    this.enabled = on;
    const t = this.ctx.currentTime;
    if (on && this.ctx.state === 'suspended') this.ctx.resume();
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(on ? 1 : 0, t, on ? 0.8 : 0.25);
  }

  setRoom(i) {
    if (i === this.room) return;
    const dir = Math.sign(i - (this.room ?? 0));
    this.room = i;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const chord = CHORDS[[0, 2, 3, 1, 4][i] ?? 0];
    this.voices.forEach((v, k) => v.oscs.forEach((o) => o.frequency.setTargetAtTime(chord[k], t, 1.2)));
    this.swell(dir);
  }

  // Activité de l'atelier en salle II : 1 on sonde le bloc, 2 on taille, 3 on polit
  setActivity(a) {
    if (a === this.chapter) return;
    this.chapter = a;
    if (!this.ctx) return;
    this.humGain.gain.setTargetAtTime(a === 1 ? 0.22 : 0, this.ctx.currentTime, 0.8);
  }

  setSandPosition(p) {
    if (!this.sandPan || !this.sandPan.positionX) return;
    this.sandPan.positionX.value = p.x;
    this.sandPan.positionZ.value = p.z;
    this.sandBaseY = p.y;
    if (this.humPan) {
      this.humPan.positionX.value = p.x;
      this.humPan.positionY.value = p.y;
      this.humPan.positionZ.value = p.z;
    }
  }

  // Pas du visiteur sur la pierre, sous l'auditeur
  footstep(pos, force = 1) {
    if (!this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const pan = this.panner(pos.x, pos.y, pos.z, 1);
    pan.connect(this.master);
    pan.connect(this.reverb);
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900 + Math.random() * 500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16 * force, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    n.connect(f).connect(g).connect(pan);
    n.start(t, Math.random() * 2);
    n.stop(t + 0.12);
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(95, t);
    o.frequency.exponentialRampToValueAtTime(50, t + 0.08);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.12 * force, t + 0.005);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    o.connect(og).connect(pan);
    o.start(t);
    o.stop(t + 0.12);
  }

  // Bronze qui résonne quand on passe devant : partiels inharmoniques longs
  bronze(pos, base = 180) {
    if (!this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const pan = this.panner(pos.x, pos.y, pos.z, 1.5);
    pan.connect(this.master);
    pan.connect(this.reverb);
    [1, 2.76, 5.4, 8.93].forEach((m, k) => {
      const o = ctx.createOscillator();
      o.frequency.value = base * m * (0.995 + Math.random() * 0.01);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.09 / (k + 1), t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 3.5 - k * 0.6);
      o.connect(g).connect(pan);
      o.start(t);
      o.stop(t + 3.6);
    });
  }

  // Passage d'une salle à l'autre : souffle d'air grave
  swell(dir = 1) {
    if (!this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 3;
    f.frequency.setValueAtTime(dir > 0 ? 150 : 1400, t);
    f.frequency.exponentialRampToValueAtTime(dir > 0 ? 1400 : 150, t + 1.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
    src.connect(f).connect(g);
    g.connect(this.reverb);
    g.connect(this.master);
    src.start(t, Math.random() * 2);
    src.stop(t + 1.9);
  }

  // Coup de ciseau : attaque métallique + choc de pierre + pluie d'éclats
  strike(pos, force = 1) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const pan = this.panner(pos.x, pos.y, pos.z, 1.2);
    pan.connect(this.master);
    pan.connect(this.reverb);

    const hit = ctx.createGain();
    hit.gain.value = 0.9 * force;
    hit.connect(pan);
    // partiels inharmoniques de l'acier
    [2130, 3410, 5270, 7020].forEach((f, k) => {
      const o = ctx.createOscillator();
      o.frequency.value = f * (0.97 + Math.random() * 0.06);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.08 / (k + 1), t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09 + Math.random() * 0.08);
      o.connect(g).connect(hit);
      o.start(t);
      o.stop(t + 0.2);
    });
    // transitoire de bruit
    const n = ctx.createBufferSource();
    n.buffer = this.noiseBuffer;
    const nf = ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.value = 1800 + Math.random() * 1500;
    nf.Q.value = 0.8;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.7, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    n.connect(nf).connect(ng).connect(hit);
    n.start(t, Math.random() * 2);
    n.stop(t + 0.08);
    // corps du choc dans la pierre
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(420, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.06);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.35, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o.connect(og).connect(hit);
    o.start(t);
    o.stop(t + 0.15);

    // éclats qui retombent au sol autour du socle
    const chips = 3 + Math.floor(Math.random() * 5 * force);
    for (let i = 0; i < chips; i++) {
      const when = t + 0.28 + Math.random() * 0.45;
      const a = Math.random() * Math.PI * 2;
      const r = 0.5 + Math.random() * 1.2;
      const cp = this.panner(Math.cos(a) * r, -1, Math.sin(a) * r, 1);
      cp.connect(this.master);
      cp.connect(this.reverb);
      const c = ctx.createBufferSource();
      c.buffer = this.noiseBuffer;
      const cf = ctx.createBiquadFilter();
      cf.type = 'bandpass';
      cf.frequency.value = 3500 + Math.random() * 4000;
      cf.Q.value = 6;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.0001, when);
      cg.gain.exponentialRampToValueAtTime(0.25 * force, when + 0.002);
      cg.gain.exponentialRampToValueAtTime(0.0001, when + 0.03);
      c.connect(cf).connect(cg).connect(cp);
      c.start(when, Math.random() * 2);
      c.stop(when + 0.05);
    }
  }

  // Coup sourd dans la masse du bloc
  knock(pos) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const pan = this.panner(pos.x, pos.y, pos.z, 1.5);
    pan.connect(this.master);
    pan.connect(this.reverb);
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(60, t + 0.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
    o.connect(g).connect(pan);
    o.start(t);
    o.stop(t + 0.5);
  }

  hover() {
    if (!this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(1300, t);
    o.frequency.exponentialRampToValueAtTime(700, t + 0.04);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(g).connect(this.master);
    g.connect(this.reverb);
    o.start(t);
    o.stop(t + 0.09);
  }

  click(pos) {
    if (!this.enabled) return;
    this.strike(pos, 1.2);
  }

  setListener(camera) {
    if (!this.ctx) return;
    const L = this.ctx.listener;
    const e = camera.matrixWorld.elements;
    const p = camera.position;
    const f = [-e[8], -e[9], -e[10]];
    const u = [e[4], e[5], e[6]];
    if (L.positionX) {
      L.positionX.value = p.x;
      L.positionY.value = p.y;
      L.positionZ.value = p.z;
      L.forwardX.value = f[0];
      L.forwardY.value = f[1];
      L.forwardZ.value = f[2];
      L.upX.value = u[0];
      L.upY.value = u[1];
      L.upZ.value = u[2];
    } else {
      L.setPosition(p.x, p.y, p.z);
      L.setOrientation(f[0], f[1], f[2], u[0], u[1], u[2]);
    }
  }

  update(dt, { velocity, pointerY, time }) {
    if (!this.ctx || !this.enabled) {
      const b = 0.2 + 0.2 * Math.pow(Math.max(0, Math.sin(time * 2.1)), 8);
      this.levels.bass += (b - this.levels.bass) * 0.1;
      this.levels.mid += (0.15 - this.levels.mid) * 0.1;
      this.levels.high += (0.08 + 0.05 * Math.sin(time * 3.1) - this.levels.high) * 0.1;
      return;
    }
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const v = Math.min(1, Math.abs(velocity));

    this.padFilter.frequency.setTargetAtTime(380 + (1 - pointerY) * 500, t, 0.3);
    this.windGain.gain.setTargetAtTime(v * 0.3, t, 0.12);
    this.windFilter.frequency.setTargetAtTime(300 + v * 2200, t, 0.15);

    // Salle II : cadence des coups, accélérée par le défilement
    const rate = TOOL_RATE[this.chapter];
    if (rate && t >= this.nextStrike) {
      this.strike(this.strikeAt(), 0.7 + v * 0.6 + Math.random() * 0.2);
      this.nextStrike = t + rate * (0.75 + Math.random() * 0.5) * (1 - v * 0.55);
    }
    // Salle I : on sonde le bloc
    if (this.chapter === 1 && t >= this.nextKnock) {
      this.knock(this.strikeAt());
      this.nextKnock = t + 1.6 + Math.random() * 1.2;
    }
    // Salle III : ponçage en va-et-vient, plus appuyé quand on défile
    const stroke = 0.5 + 0.5 * Math.sin(time * 5.5);
    // 3 : ponçage du marbre ; 4 : pinceau sur la toile, plus doux et plus sourd
    const sand = this.chapter === 3 ? (0.05 + stroke * 0.12 + v * 0.35) : this.chapter === 4 ? (0.02 + stroke * 0.06 + v * 0.12) : 0;
    this.sandGain.gain.setTargetAtTime(sand, t, 0.05);
    this.sandFilter.frequency.setTargetAtTime(this.chapter === 4 ? 700 + stroke * 600 : 1600 + stroke * 1400, t, 0.05);
    if (this.sandPan.positionY) this.sandPan.positionY.setTargetAtTime((this.sandBaseY ?? 1.3) - 0.2 + ((time * 0.15) % 0.4), t, 0.1);

    this.analyser.getByteFrequencyData(this.fft);
    const avg = (a, b) => {
      let s = 0;
      for (let i = a; i < b; i++) s += this.fft[i];
      return s / ((b - a) * 255);
    };
    const k = 1 - Math.exp(-dt * 12);
    this.levels.bass += (Math.min(1, avg(1, 6) * 1.1) - this.levels.bass) * k;
    this.levels.mid += (Math.min(1, avg(6, 40) * 1.4) - this.levels.mid) * k;
    this.levels.high += (Math.min(1, avg(40, 140) * 2.6) - this.levels.high) * k;
  }

  suspend(hidden) {
    if (!this.ctx) return;
    if (hidden) this.ctx.suspend();
    else if (this.enabled) this.ctx.resume();
  }
}
