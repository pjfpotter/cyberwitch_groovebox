// Atmos quadrant: latching chord pads and stackable drone/texture layers.
//
// Every sound exposes:
//   out          — its output gain (fades in on start, out on stop)
//   holdParams   — what the hold gesture sweeps: [{ param, rest, open }]
//   lfoTargets   — params the atmos LFO (side button A) moves, in cents
//   nodes        — sources to stop when it ends
//   release      — seconds to fade out
//   onStep / onTempo — optional, for clock-driven sounds

import { hold, lfoRate } from './util.js';
import { chorus } from './fx.js';

const A2 = 110; // chord voicings are semitones above A2
const PENTA = [0, 3, 5, 7, 10]; // BELLS stick to these notes of A minor: they never clash

// Pad order: top-left of the quadrant first, reading left to right.
export const ATMOS_PADS = [
  // Rows 1–2: chords, one at a time.
  { label: 'Am', chord: [0, 7, 12, 15] },
  { label: 'C', chord: [3, 10, 15, 19] },
  { label: 'Dm', chord: [5, 12, 17, 20] },
  { label: 'Em', chord: [7, 14, 19, 22] },
  { label: 'F', chord: [8, 15, 20, 24] },
  { label: 'G', chord: [10, 17, 22, 26] },
  { label: 'Asus', chord: [0, 7, 14, 19] },
  { label: 'E', chord: [7, 14, 19, 23] }, // major: the dramatic one
  // Rows 3–4: layers, any combination.
  { label: 'SUB', layer: 'sub' },
  { label: 'DRNE', layer: 'drone' },
  { label: 'STRG', layer: 'strings' },
  { label: 'METL', layer: 'metal' },
  { label: 'SWEP', layer: 'sweep' },
  { label: 'CHOI', layer: 'choir' },
  { label: 'BELL', layer: 'bells' },
  { label: 'RISE', layer: 'rise' },
];

const hz = (semis, root = A2) => root * 2 ** (semis / 12);

export class Atmos {
  constructor(ctx, { out, hall, delay }) {
    this.ctx = ctx;
    this.bpm = 80;
    this.sounds = new Map(); // 'chord' or layer name → sound
    this.onAutoOff = null;   // called with a layer name when a sound ends by itself (RISE)
    this.lastChord = ATMOS_PADS[0].chord; // STRINGS follow the chord pads

    this.bus = ctx.createGain();
    this.bus.gain.value = 0.8;
    this.bus.connect(out);
    const toHall = ctx.createGain();
    toHall.gain.value = 0.7;
    this.bus.connect(toHall).connect(hall);
    const toDelay = ctx.createGain();
    toDelay.gain.value = 0.22;
    this.bus.connect(toDelay).connect(delay);

    // Atmos LFO: off / 4 bars / 1 bar, ±1 octave of filter movement.
    this.lfo = ctx.createOscillator();
    this.lfoDepth = ctx.createGain();
    this.lfoDepth.gain.value = 0;
    this.lfo.connect(this.lfoDepth);
    this.lfo.start();
    this.lfoMode = 0;

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  // ---- control ---------------------------------------------------------------
  setTempo(bpm) {
    this.bpm = bpm;
    this.lfo.frequency.setTargetAtTime(lfoRate(bpm, this.lfoMode === 2 ? 1 : 4), this.ctx.currentTime, 0.05);
    for (const s of this.sounds.values()) s.onTempo?.(bpm);
  }

  setLfo(mode) {
    this.lfoMode = mode;
    this.setTempo(this.bpm);
    const now = this.ctx.currentTime;
    hold(this.lfoDepth.gain, now);
    this.lfoDepth.gain.setTargetAtTime(mode ? 1200 : 0, now, 0.3);
  }

  isOn(key) { return this.sounds.has(key); }

  // semis = chord voicing, or null to stop the chord.
  chord(semis) {
    this._stop('chord');
    if (semis) {
      this._start('chord', this._pad(semis));
      this.lastChord = semis;
      for (const s of this.sounds.values()) s.onChord?.(semis);
    }
  }

  layer(name, on) {
    if (on && !this.sounds.has(name)) this._start(name, this[`_${name}`]());
    if (!on) this._stop(name);
  }

  allOff() {
    for (const key of [...this.sounds.keys()]) this._stop(key);
  }

  // Hold gesture: sweep open while held, ease back on release.
  holdStart(key) {
    const s = this.sounds.get(key);
    if (!s) return;
    const now = this.ctx.currentTime;
    for (const h of s.holdParams) {
      hold(h.param, now);
      h.param.setTargetAtTime(h.open, now, h.tc ?? 1.3);
    }
  }

  holdEnd(key) {
    const s = this.sounds.get(key);
    if (!s) return;
    const now = this.ctx.currentTime;
    for (const h of s.holdParams) {
      hold(h.param, now);
      h.param.setTargetAtTime(h.rest, now, 0.7);
    }
  }

  onStep(step, time) {
    for (const s of this.sounds.values()) s.onStep?.(step, time);
  }

  // ---- plumbing ----------------------------------------------------------------
  _start(key, s) {
    s.out.connect(this.bus);
    for (const p of s.lfoTargets) this.lfoDepth.connect(p);
    this.sounds.set(key, s);
  }

  _stop(key) {
    const s = this.sounds.get(key);
    if (!s) return;
    this.sounds.delete(key);
    const now = this.ctx.currentTime;
    hold(s.out.gain, now);
    s.out.gain.setTargetAtTime(0, now, s.release / 4);
    for (const n of s.nodes) n.stop(now + s.release + 0.1);
    clearTimeout(s.timer);
    setTimeout(() => {
      for (const p of s.lfoTargets) this.lfoDepth.disconnect(p);
      s.out.disconnect();
    }, (s.release + 0.3) * 1000);
  }

  _osc(type, freq, detune = 0) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.detune.value = detune;
    o.start();
    return o;
  }

  _filter(type, freq, q = 0.7) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  _amp(level, attack) {
    const g = this.ctx.createGain();
    const now = this.ctx.currentTime;
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(level, now + attack);
    return g;
  }

  _noiseSrc() {
    const n = this.ctx.createBufferSource();
    n.buffer = this.noise;
    n.loop = true;
    n.start(this.ctx.currentTime, Math.random() * 2);
    return n;
  }

  // ---- sounds ----------------------------------------------------------------------
  // Chord pad: two detuned saws per note through a resonant lowpass — brassy, Prophet-ish.
  _pad(semis) {
    const f = this._filter('lowpass', 700, 2.5);
    const out = this._amp(0.07, 1.2);
    const nodes = [];
    for (const st of semis) {
      for (const det of [-9, 9]) {
        const o = this._osc('sawtooth', hz(st), det);
        o.connect(f);
        nodes.push(o);
      }
    }
    f.connect(out);
    return { out, nodes, release: 2.5, holdParams: [{ param: f.frequency, rest: 700, open: 5000 }], lfoTargets: [f.detune] };
  }

  // SUB: deep A1 sine, plus a saturated copy whose harmonics let small speakers
  // (and ears) hear the note. Holding opens up the grit.
  _sub() {
    const out = this._amp(0.1, 2);
    const s = this._osc('sine', 55);
    const drive = this.ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / 1023) * 2 - 1) * 4);
    drive.curve = curve;
    const f = this._filter('lowpass', 420, 1.5);
    const grit = this.ctx.createGain();
    grit.gain.value = 0.55;
    s.connect(out);
    s.connect(drive).connect(f).connect(grit).connect(out);
    return { out, nodes: [s], release: 3, holdParams: [{ param: f.frequency, rest: 420, open: 2400 }], lfoTargets: [f.detune] };
  }

  // DRONE: root and fifth on beating saws, dark and resonant.
  _drone() {
    const f = this._filter('lowpass', 320, 6);
    const out = this._amp(0.09, 3);
    const nodes = [this._osc('sawtooth', 110, -5), this._osc('sawtooth', 110, 5), this._osc('sawtooth', hz(7), -3)];
    for (const o of nodes) o.connect(f);
    f.connect(out);
    return { out, nodes, release: 4, holdParams: [{ param: f.frequency, rest: 320, open: 3200 }], lfoTargets: [f.detune] };
  }

  // STRINGS: an 80s string machine. Plays the current chord (or the last one)
  // an octave up, through an ensemble chorus; follows the chord pads as you change them.
  _strings() {
    const hp = this._filter('highpass', 250);
    const f = this._filter('lowpass', 2800, 0.5);
    const out = this._amp(0.035, 1.5);
    const ens = chorus(this.ctx, { rates: [0.55, 0.9, 1.35], depth: 0.003, delay: 0.01, highpass: 0 });
    const dry = this.ctx.createGain();
    dry.gain.value = 0.5;
    const voices = this.lastChord.map((st) => [-7, 7].map((det) => {
      const o = this._osc('sawtooth', hz(st + 12), det);
      o.connect(hp);
      return o;
    }));
    hp.connect(f);
    f.connect(ens.input);
    f.connect(dry).connect(out);
    ens.output.connect(out);
    return {
      out, nodes: [...voices.flat(), ...ens.nodes], release: 2.5,
      holdParams: [{ param: f.frequency, rest: 2800, open: 7500 }],
      lfoTargets: [f.detune],
      onChord: (semis) => {
        const now = this.ctx.currentTime;
        semis.forEach((st, i) => voices[i]?.forEach((o) => {
          hold(o.frequency, now);
          o.frequency.setTargetAtTime(hz(st + 12), now, 0.03);
        }));
      },
    };
  }

  // METAL: FM tones at inharmonic ratios — cold, ringing, Terminator-ish.
  _metal() {
    const f = this._filter('bandpass', 2200, 0.8);
    const out = this._amp(0.16, 4);
    const nodes = [];
    for (const [carrier, ratio, index] of [[440, 1.414, 300], [hz(31), 2.71, 500]]) {
      const c = this._osc('sine', carrier);
      const m = this._osc('sine', carrier * ratio);
      const mg = this.ctx.createGain();
      mg.gain.value = index;
      m.connect(mg).connect(c.frequency);
      c.connect(f);
      nodes.push(c, m);
    }
    f.connect(out);
    return { out, nodes, release: 4, holdParams: [{ param: f.frequency, rest: 2200, open: 6500 }], lfoTargets: [f.detune] };
  }

  // SWEEP: resonant saw drone whose filter sweeps up and down by itself every 8 bars.
  _sweep() {
    const f = this._filter('lowpass', 350, 12);
    const out = this._amp(0.08, 1);
    const nodes = [this._osc('sawtooth', 110), this._osc('sawtooth', 220, 7)];
    for (const o of nodes) o.connect(f);
    const auto = this._osc('sine', lfoRate(this.bpm, 8));
    const ad = this.ctx.createGain();
    ad.gain.value = 2400;
    auto.connect(ad).connect(f.detune);
    f.connect(out);
    return {
      out, nodes: [...nodes, auto], release: 2,
      holdParams: [{ param: f.frequency, rest: 350, open: 2200 }],
      lfoTargets: [f.detune],
      onTempo: (bpm) => auto.frequency.setTargetAtTime(lfoRate(bpm, 8), this.ctx.currentTime, 0.05),
    };
  }

  // CHOIR: saws through vowel formants. Holding morphs "ah" towards "ee".
  _choir() {
    const out = this._amp(0.55, 2);
    const src = this.ctx.createGain();
    const nodes = [this._osc('sawtooth', 220, -8), this._osc('sawtooth', 220, 8), this._osc('sawtooth', hz(19), 0)];
    for (const o of nodes) o.connect(src);
    const formants = [[800, 1, 350], [1150, 0.5, 2000], [2900, 0.25, 2800]].map(([fr, gain, ee]) => {
      const f = this._filter('bandpass', fr, 9);
      const g = this.ctx.createGain();
      g.gain.value = gain;
      src.connect(f).connect(g).connect(out);
      return { f, fr, ee };
    });
    return {
      out, nodes, release: 3,
      holdParams: formants.map(({ f, fr, ee }) => ({ param: f.frequency, rest: fr, open: ee, tc: 1.6 })),
      lfoTargets: formants.map(({ f }) => f.detune),
    };
  }

  // BELLS: sparse FM bells on random notes of the scale, on the clock.
  _bells() {
    const f = this._filter('lowpass', 3000);
    const out = this._amp(0.3, 0.05);
    f.connect(out);
    const ring = (time) => {
      const note = PENTA[Math.floor(Math.random() * PENTA.length)] + 12 * Math.floor(Math.random() * 2);
      const freq = hz(note, 440);
      const c = this.ctx.createOscillator();
      c.frequency.value = freq;
      const m = this.ctx.createOscillator();
      m.frequency.value = freq * 3.5;
      const mg = this.ctx.createGain();
      mg.gain.setValueAtTime(freq * 2, time);
      mg.gain.exponentialRampToValueAtTime(1, time + 2);
      m.connect(mg).connect(c.frequency);
      const a = this.ctx.createGain();
      a.gain.setValueAtTime(0.0001, time);
      a.gain.exponentialRampToValueAtTime(0.5, time + 0.005);
      a.gain.exponentialRampToValueAtTime(0.0001, time + 3);
      c.connect(a).connect(f);
      c.start(time); m.start(time);
      c.stop(time + 3.1); m.stop(time + 3.1);
    };
    return {
      out, nodes: [], release: 3,
      holdParams: [{ param: f.frequency, rest: 3000, open: 9000 }],
      lfoTargets: [f.detune],
      onStep: (step, time) => { if (step % 2 === 0 && Math.random() < 0.22) ring(time); },
    };
  }

  // RISE: a noise riser that builds over 4 bars, then switches itself off.
  _rise() {
    const n = this._noiseSrc();
    const f = this._filter('bandpass', 200, 2);
    const out = this.ctx.createGain();
    const now = this.ctx.currentTime;
    const dur = (240 / this.bpm) * 4;
    f.frequency.setValueAtTime(200, now);
    f.frequency.exponentialRampToValueAtTime(7000, now + dur);
    out.gain.setValueAtTime(0.0001, now);
    out.gain.exponentialRampToValueAtTime(0.5, now + dur);
    n.connect(f).connect(out);
    const s = { out, nodes: [n], release: 0.15, holdParams: [], lfoTargets: [] };
    s.timer = setTimeout(() => {
      if (this.sounds.get('rise') !== s) return;
      this._stop('rise');
      this.onAutoOff?.('rise');
    }, dur * 1000);
    return s;
  }
}
