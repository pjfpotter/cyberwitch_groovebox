// Lead: a Gunship-style arpeggiator. A steady pulse runs on the clock; the
// chord pads change the notes underneath it. Every note is its own short voice
// (so tails overlap), all feeding a shared lead bus: a lowpass the hold gesture
// and LFO sweep, an ensemble chorus, and sends to the echo and hall.

import { hold, lfoRate } from './util.js';
import { chorus } from './fx.js';
import { pulseWave } from './bass.js';

// Patches are plain data:
//   oscs    [{ type, detune (cents), octave, gain }]; type 'pulse' = 25% pulse
//   fm      { ratio, index, sustainIndex, decay } — sine FM instead of oscs
//   filter  per-note lowpass: starts at peak, settles to base (decay s), q
//   amp     attack, decay, sustain (0–1), release
export const LEAD_PATCHES = [
  {
    name: 'GHOST', // bright detuned saws with a square underneath: the Gunship lead
    oscs: [{ type: 'sawtooth', detune: -12, gain: 0.45 }, { type: 'sawtooth', detune: 12, gain: 0.45 }, { type: 'square', octave: -1, gain: 0.2 }],
    filter: { peak: 7000, base: 2200, decay: 0.25, q: 2 },
    amp: { attack: 0.004, decay: 0.2, sustain: 0.7, release: 0.12 },
    level: 0.3,
  },
  {
    name: 'JUNO', // hollow pulse pluck with a snappy filter
    oscs: [{ type: 'pulse', gain: 0.7 }, { type: 'sawtooth', detune: 6, gain: 0.3 }],
    filter: { peak: 5500, base: 700, decay: 0.09, q: 5 },
    amp: { attack: 0.002, decay: 0.15, sustain: 0.4, release: 0.08 },
    level: 0.28,
  },
  {
    name: 'GLASS', // DX-style FM: glassy, chiming
    fm: { ratio: 2, index: 3, sustainIndex: 0.4, decay: 0.12 },
    filter: { peak: 9000, base: 6000, decay: 0.3, q: 0.7 },
    amp: { attack: 0.002, decay: 0.5, sustain: 0.3, release: 0.3 },
    level: 0.16,
  },
  {
    name: 'SOFT', // round triangle and sine: gentle, for the quiet bits
    oscs: [{ type: 'triangle', gain: 0.8 }, { type: 'sine', octave: 1, gain: 0.25 }],
    filter: { peak: 4000, base: 2500, decay: 0.2, q: 0.7 },
    amp: { attack: 0.01, decay: 0.3, sustain: 0.6, release: 0.2 },
    level: 0.22,
  },
];

// Arp patterns: which chord tone to play on pulse k, out of n tones (low to high).
export const ARP_PATTERNS = [
  { name: 'UP', index: (k, n) => k % n },
  { name: 'UPDN', index: (k, n) => { const c = Math.max(1, 2 * n - 2); const i = k % c; return i < n ? i : c - i; } },
  { name: 'PEDL', index: (k, n) => (k % 2 ? 1 + ((k >> 1) % (n - 1)) : 0) }, // root between every note
  { name: 'SKIP', index: (k, n) => ((k >> 1) + (k % 2) * 2) % n },            // 1 3 2 4 3 5…
];

const BUS = { rest: 2600, open: 11000 }; // hold gesture sweeps the bus filter between these

export class Lead {
  constructor(ctx, { out, hall, delay }) {
    this.ctx = ctx;
    this.bpm = 80;
    this.lfoMode = 0;
    this.pulse = pulseWave(ctx, 0.25);

    this.bus = ctx.createGain();
    this.level = ctx.createGain();
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = BUS.rest;
    this.filter.Q.value = 1.5;
    const ens = chorus(ctx, { rates: [0.4, 0.65], depth: 0.002, delay: 0.008, highpass: 0 });
    this.bus.connect(this.filter).connect(this.level);
    this.level.connect(out);
    this.level.connect(ens.input);
    ens.output.connect(out);

    this.echo = ctx.createGain(); // Gunship arps live in the echo
    this.echo.gain.value = 0.45;
    this.level.connect(this.echo).connect(delay);
    const toHall = ctx.createGain();
    toHall.gain.value = 0.3;
    this.level.connect(toHall).connect(hall);

    this.lfo = ctx.createOscillator();
    this.lfoDepth = ctx.createGain();
    this.lfoDepth.gain.value = 0;
    this.lfo.connect(this.lfoDepth).connect(this.filter.detune);
    this.lfo.start();

    this.setPatch(0);
  }

  setPatch(i) {
    this.p = LEAD_PATCHES[i];
    const now = this.ctx.currentTime;
    hold(this.level.gain, now);
    this.level.gain.setTargetAtTime(this.p.level, now, 0.02);
  }

  setEcho(on) {
    const now = this.ctx.currentTime;
    hold(this.echo.gain, now);
    this.echo.gain.setTargetAtTime(on ? 0.45 : 0, now, 0.05);
  }

  setLfo(mode) {
    this.lfoMode = mode;
    this.setTempo(this.bpm);
    const now = this.ctx.currentTime;
    hold(this.lfoDepth.gain, now);
    this.lfoDepth.gain.setTargetAtTime(mode ? 1500 : 0, now, 0.2);
  }

  setTempo(bpm) {
    this.bpm = bpm;
    this.lfo.frequency.setTargetAtTime(lfoRate(bpm, this.lfoMode === 2 ? 0.5 : 2), this.ctx.currentTime, 0.05);
  }

  // Hold gesture: the longer a lead chord pad is held, the brighter the arp.
  holdStart() {
    const now = this.ctx.currentTime;
    hold(this.filter.frequency, now);
    this.filter.frequency.setTargetAtTime(BUS.open, now, 1.3);
  }

  holdEnd() {
    const now = this.ctx.currentTime;
    hold(this.filter.frequency, now);
    this.filter.frequency.setTargetAtTime(BUS.rest, now, 0.7);
  }

  // One arp note: its own oscillators, filter and amp, gone after the release.
  playNote(freq, t, dur) {
    const { ctx, p } = this;
    const { amp, filter: fl } = p;
    const end = t + Math.max(dur, amp.attack + 0.005);
    const stopAt = end + amp.release * 4;

    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = fl.q;
    f.frequency.setValueAtTime(fl.peak, t);
    f.frequency.setTargetAtTime(fl.base, t, fl.decay / 3);
    const a = ctx.createGain();
    a.gain.setValueAtTime(0, t);
    a.gain.linearRampToValueAtTime(1, t + amp.attack);
    a.gain.setTargetAtTime(amp.sustain, t + amp.attack, amp.decay / 3);
    hold(a.gain, end);
    a.gain.setTargetAtTime(0, end, amp.release / 3);
    f.connect(a).connect(this.bus);

    const sources = [];
    if (p.fm) {
      const c = ctx.createOscillator();
      c.frequency.value = freq;
      const m = ctx.createOscillator();
      m.frequency.value = freq * p.fm.ratio;
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(freq * p.fm.index, t);
      depth.gain.setTargetAtTime(freq * p.fm.sustainIndex, t, p.fm.decay);
      m.connect(depth).connect(c.frequency);
      c.connect(f);
      sources.push(c, m);
    } else {
      for (const o of p.oscs) {
        const osc = ctx.createOscillator();
        if (o.type === 'pulse') osc.setPeriodicWave(this.pulse);
        else osc.type = o.type;
        osc.frequency.value = freq * 2 ** (o.octave ?? 0);
        osc.detune.value = o.detune ?? 0;
        const g = ctx.createGain();
        g.gain.value = o.gain;
        osc.connect(g).connect(f);
        sources.push(osc);
      }
    }
    for (const s of sources) { s.start(t); s.stop(stopAt); }
    sources[0].onended = () => a.disconnect();
  }
}
