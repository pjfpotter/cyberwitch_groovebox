// Mono bass synth: oscillators → transistor-ladder filter (js/ladder-worklet.js)
// → amp → optional ensemble chorus. Four patches, switched with side button H.
//
// Playing: last-note priority, legato glide when you hold one pad and press
// another, and held notes slowly swell brighter. playNote() is for the
// pattern generator (BASS_PATTERNS in js/patterns.js). Side button G puts an LFO on
// the filter.

import { hold, lfoRate } from './util.js';
import { chorus } from './fx.js';

// Each patch is plain data, so it's easy to tweak by ear:
//   saws      detune (cents) of each sawtooth; saw = their level
//   pulse     level of a 25% pulse wave (hollow, Juno-ish)
//   sub       level of a sine at the note's pitch (keeps the body when the filter is low)
//   fm        { level, ratio, index, sustainIndex, decay }: DX7-style sine FM
//   filter    base/peak cutoff (Hz at A1), attack/decay (s) of the filter sweep,
//             res 0–1, drive, keytrack (0 = fixed, 1 = follows the note fully),
//             swell = where it heads if you keep holding
//   amp       attack, decay, sustain (0–1), release
//   glide     seconds; chorus = how much ensemble; level = loudness
export const BASS_PATCHES = [
  {
    name: 'BRASS', // Brad Fiedel: fat detuned saws, filter opens like a brass section
    saws: [-9, 9], saw: 0.5, pulse: 0, sub: 0.5, fm: null,
    filter: { base: 300, peak: 1500, attack: 0.06, decay: 0.35, res: 0.4, drive: 1.8, keytrack: 0.5, swell: 2600 },
    amp: { attack: 0.01, decay: 0.3, sustain: 0.85, release: 0.12 },
    glide: 0.05, chorus: 0.3, level: 0.5,
  },
  {
    name: 'PLUCK', // Gunship / Juno: snappy filter blip, hollow pulse, wide chorus
    saws: [0], saw: 0.35, pulse: 0.6, sub: 0.6, fm: null,
    filter: { base: 140, peak: 3800, attack: 0.002, decay: 0.08, res: 0.6, drive: 2.5, keytrack: 0.6, swell: 1400 },
    amp: { attack: 0.002, decay: 0.35, sustain: 0.55, release: 0.08 },
    glide: 0.03, chorus: 0.55, level: 0.55,
  },
  {
    name: 'REESE', // three saws beating against each other, dark and moving
    saws: [-16, 0, 15], saw: 0.4, pulse: 0, sub: 0.5, fm: null,
    filter: { base: 420, peak: 800, attack: 0.02, decay: 0.4, res: 0.25, drive: 3, keytrack: 0.4, swell: 2200 },
    amp: { attack: 0.015, decay: 0.3, sustain: 1, release: 0.18 },
    glide: 0.06, chorus: 0.5, level: 0.32,
  },
  {
    name: 'FM', // 80s digital "solid bass": bright knock on the attack that settles
    saws: [], saw: 0, pulse: 0, sub: 0.3,
    fm: { level: 0.8, ratio: 1, index: 4, sustainIndex: 0.9, decay: 0.12 },
    filter: { base: 900, peak: 3500, attack: 0.002, decay: 0.15, res: 0.15, drive: 1.3, keytrack: 0.7, swell: 4500 },
    amp: { attack: 0.002, decay: 0.4, sustain: 0.65, release: 0.1 },
    glide: 0.03, chorus: 0.2, level: 0.65,
  },
];

const BASE_HZ = 55; // filter settings are written for A1
const MAX_SAWS = 3;

export function pulseWave(ctx, width) {
  const n = 64;
  const real = new Float32Array(n);
  const imag = new Float32Array(n);
  for (let k = 1; k < n; k++) real[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * width);
  return ctx.createPeriodicWave(real, imag);
}

export class Bass {
  constructor(ctx, out, { ladder = true } = {}) {
    this.ctx = ctx;
    this.held = []; // [{ id, freq }], most recent last
    this.freq = BASE_HZ;
    this.patches = BASS_PATCHES;
    this.bpm = 80;
    this.lfoMode = 0;
    this.busyUntil = 0; // end of the last pattern note scheduled

    const osc = (type) => {
      const o = ctx.createOscillator();
      if (type === 'pulse') o.setPeriodicWave(pulseWave(ctx, 0.25));
      else o.type = type;
      o.start();
      return o;
    };
    const gain = (v = 0) => {
      const g = ctx.createGain();
      g.gain.value = v;
      return g;
    };

    // Oscillators all run all the time; each patch sets their levels.
    this.mix = gain(1);
    this.saws = Array.from({ length: MAX_SAWS }, () => ({ osc: osc('sawtooth'), level: gain() }));
    this.pulse = { osc: osc('pulse'), level: gain() };
    this.sub = { osc: osc('sine'), level: gain() };
    this.carrier = { osc: osc('sine'), level: gain() };
    this.modulator = osc('sine');
    this.modDepth = gain(); // FM deviation in Hz
    this.modulator.connect(this.modDepth).connect(this.carrier.osc.frequency);
    for (const v of [...this.saws, this.pulse, this.sub, this.carrier]) v.osc.connect(v.level).connect(this.mix);

    // Filter: the ladder if the worklet loaded, otherwise a plain resonant lowpass.
    if (ladder) {
      this.filter = new AudioWorkletNode(ctx, 'ladder', {
        outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit',
      });
      this.cutoff = this.filter.parameters.get('frequency');
      this.cutoffCents = this.filter.parameters.get('detune');
      this.setRes = (r, drive) => {
        this.filter.parameters.get('resonance').value = r;
        this.filter.parameters.get('drive').value = drive;
      };
    } else {
      this.filter = ctx.createBiquadFilter();
      this.filter.type = 'lowpass';
      this.cutoff = this.filter.frequency;
      this.cutoffCents = this.filter.detune;
      this.setRes = (r) => { this.filter.Q.value = 0.7 + r * 12; };
    }
    this.cutoff.value = 200;

    this.amp = gain();
    this.level = gain();
    this.chorusSend = gain();
    const ens = chorus(ctx, { rates: [0.45, 0.7], depth: 0.0025, delay: 0.009 });
    this.mix.connect(this.filter).connect(this.amp).connect(this.level);
    this.level.connect(out);
    this.level.connect(this.chorusSend).connect(ens.input);
    ens.output.connect(out);

    // LFO → filter cutoff, in cents so it moves in musical steps.
    this.lfo = osc('sine');
    this.lfoDepth = gain();
    this.lfo.connect(this.lfoDepth).connect(this.cutoffCents);

    this.setPatch(0);
  }

  get patchName() { return this.p.name; }

  setPatch(i) {
    this.patchIndex = i;
    const p = (this.p = this.patches[i]);
    const now = this.ctx.currentTime;
    const to = (param, v) => { hold(param, now); param.setTargetAtTime(v, now, 0.02); };
    this.saws.forEach((s, j) => {
      to(s.level.gain, j < p.saws.length ? p.saw : 0);
      s.osc.detune.value = p.saws[j] ?? 0;
    });
    to(this.pulse.level.gain, p.pulse);
    to(this.sub.level.gain, p.sub);
    to(this.carrier.level.gain, p.fm ? p.fm.level : 0);
    to(this.level.gain, p.level);
    to(this.chorusSend.gain, p.chorus);
    this.setRes(p.filter.res, p.filter.drive);
    if (this.busyUntil > now) return; // a pattern is playing: its next note picks up the patch
    this._setPitch(this.freq, false);
    if (this.held.length) this._trigger(); // hear the new patch straight away
  }

  // Filter cutoff scaled for the note being played.
  _track(hz) {
    return hz * (this.freq / BASE_HZ) ** this.p.filter.keytrack;
  }

  _setPitch(freq, glide, now = this.ctx.currentTime) {
    this.freq = freq;
    const set = (param, v) => {
      hold(param, now);
      if (glide) param.setTargetAtTime(v, now, this.p.glide);
      else param.setValueAtTime(v, now);
    };
    for (const v of [...this.saws, this.pulse, this.sub, this.carrier]) set(v.osc.frequency, freq);
    if (this.p.fm) {
      set(this.modulator.frequency, freq * this.p.fm.ratio);
      if (glide) set(this.modDepth.gain, freq * this.p.fm.sustainIndex); // keep the tone as the pitch moves
    } else {
      hold(this.modDepth.gain, now);
      this.modDepth.gain.setValueAtTime(0, now);
    }
  }

  _trigger(now = this.ctx.currentTime) {
    const { amp, filter: f, fm } = this.p;

    const a = this.amp.gain;
    hold(a, now);
    a.linearRampToValueAtTime(1, now + amp.attack);
    a.setTargetAtTime(amp.sustain, now + amp.attack, amp.decay / 3);

    const c = this.cutoff;
    hold(c, now);
    c.linearRampToValueAtTime(this._track(f.peak), now + f.attack);
    c.setTargetAtTime(this._track(f.base), now + f.attack, f.decay / 3);
    c.setTargetAtTime(this._track(f.swell), now + 0.6, 2.2); // keep holding: it swells brighter

    if (fm) {
      const m = this.modDepth.gain;
      hold(m, now);
      m.setValueAtTime(this.freq * fm.index, now);
      m.setTargetAtTime(this.freq * fm.sustainIndex, now, fm.decay);
    }
  }

  _release(now = this.ctx.currentTime) {
    const r = this.p.amp.release;
    hold(this.amp.gain, now);
    this.amp.gain.setTargetAtTime(0, now, r / 3);
    hold(this.cutoff, now);
    this.cutoff.setTargetAtTime(this._track(this.p.filter.base) * 0.7, now, r / 2);
  }

  // Pattern generator: one note at a set time (scheduled ahead by the clock).
  playNote(freq, when, dur) {
    this._setPitch(freq, false, when);
    this._trigger(when);
    this._release(when + dur);
    this.busyUntil = when + dur;
  }

  setLfo(mode) {
    this.lfoMode = mode;
    this.setTempo(this.bpm);
    const now = this.ctx.currentTime;
    hold(this.lfoDepth.gain, now);
    this.lfoDepth.gain.setTargetAtTime(mode ? 1400 : 0, now, 0.2);
  }

  setTempo(bpm) {
    this.bpm = bpm;
    this.lfo.frequency.setTargetAtTime(lfoRate(bpm, this.lfoMode === 2 ? 0.5 : 2), this.ctx.currentTime, 0.05);
  }

  noteOn(id, freq) {
    const legato = this.held.length > 0;
    this.held = this.held.filter((n) => n.id !== id);
    this.held.push({ id, freq });
    this._setPitch(freq, legato);
    if (!legato) this._trigger();
  }

  noteOff(id) {
    const wasTop = this.held.length && this.held[this.held.length - 1].id === id;
    this.held = this.held.filter((n) => n.id !== id);
    if (!this.held.length) this._release();
    else if (wasTop) this._setPitch(this.held[this.held.length - 1].freq, true);
  }
}
