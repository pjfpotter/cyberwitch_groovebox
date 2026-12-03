// Audio engine: master bus, the amen break, the drum machine and the bass synth.
// The break always plays "tape style": slower tempo = slower and lower, like a record.

import { DrumSynth } from './drumsynth.js';
import { Fx } from './fx.js';
import { Atmos } from './atmos.js';
import { hold, lfoRate } from './util.js';
import { BAR_STARTS, BREAK_END, AMEN_BPM, SLICES } from './amen.js';

const FADE = 0.004;      // seconds — fade when one hit cuts off another
const TAIL_FADE = 0.012; // seconds — fade when a slice reaches its natural end
const PRE_ROLL = 0.002;  // start slices just before the transient so the attack is intact

export class Engine {
  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    // Master bus: gentle compressor to glue things together, then a tanh
    // soft-clipper so loud moments saturate warmly instead of clipping.
    // (Chrome's compressor adds make-up gain, so it doesn't stop peaks by itself.)
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.15;
    const clip = this.ctx.createWaveShaper();
    const curve = new Float32Array(2048);
    for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh(((i / (curve.length - 1)) * 2 - 1) * 1.5);
    clip.curve = curve;
    clip.oversample = '2x';
    this.master.connect(comp).connect(clip).connect(this.ctx.destination);
    this.comp = comp;
    this.clip = clip;

    this.amen = null;
    this.voices = { loop: null }; // one voice per choke group
    this.loopSources = new Set();
    this.fx = new Fx(this.ctx, this.master);
    this.kit = new DrumSynth(this.ctx, this.master, this.fx.hall);
    this.bass = new Bass(this.ctx, this.master);
    this.atmos = new Atmos(this.ctx, { out: this.master, hall: this.fx.hall, delay: this.fx.delay });
  }

  // Everything tempo-synced (echo, LFOs, sweeps) follows the clock.
  setTempo(bpm) {
    this.fx.setTempo(bpm);
    this.atmos.setTempo(bpm);
    this.bass.setTempo(bpm);
  }

  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  outputLatencyMs() {
    return ((this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0)) * 1000;
  }

  async loadAmen(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    this.amen = await this.ctx.decodeAudioData(await res.arrayBuffer());
  }

  get amenBpm() {
    return AMEN_BPM;
  }

  // Start a chunk of the amen buffer at `when`, cutting off whatever else is
  // playing in the same choke group (like a mono sampler).
  _play(group, offset, duration, when, rate, fadeOut = FADE) {
    const prev = this.voices[group];
    if (prev) {
      hold(prev.gain.gain, when);
      prev.gain.gain.linearRampToValueAtTime(0, when + FADE);
      prev.src.stop(when + FADE);
    }

    const src = this.ctx.createBufferSource();
    src.buffer = this.amen;
    src.playbackRate.value = rate;
    const gain = this.ctx.createGain();
    const end = when + duration / rate;
    gain.gain.setValueAtTime(1, when);
    gain.gain.setValueAtTime(1, end - fadeOut);
    gain.gain.linearRampToValueAtTime(0, end);
    src.connect(gain).connect(this.master);
    src.start(when, offset);
    src.stop(end);

    const voice = { src, gain };
    this.voices[group] = voice;
    src.onended = () => {
      if (this.voices[group] === voice) this.voices[group] = null;
      this.loopSources.delete(src);
    };
    return src;
  }

  // One bar (0–3) of the break as recorded, starting at `when`, stretched to
  // last exactly one bar at `bpm`. Each bar is stretched separately, so the
  // drummer's tempo drift disappears and the loop stays locked to the clock.
  playAmenBar(bar, when, bpm) {
    if (!this.amen) return;
    const start = BAR_STARTS[bar];
    const end = bar + 1 < BAR_STARTS.length ? BAR_STARTS[bar + 1] : BREAK_END;
    this.loopSources.add(this._play('loop', start, end - start, when, (end - start) / (240 / bpm)));
  }

  // One bar of a chop pattern (see patterns.js), e.g. 'K.c.S.cgc.k.s.c.'.
  // Each letter starts that slice exactly on its 16th; it rings until the next
  // letter or '-', or until its natural end in the recording.
  playChopBar(bar, when, bpm) {
    if (!this.amen) return;
    const rate = bpm / AMEN_BPM; // same tape pitch as the full break
    const stepDur = 60 / bpm / 4;
    for (let i = 0; i < bar.length; i++) {
      const slice = SLICES[bar[i]];
      if (!slice) continue;
      let next = i + 1;
      while (next < bar.length && bar[next] === '.') next++;
      const slot = (next - i) * stepDur;
      const natural = slice.len / rate;
      const dur = Math.min(slot, natural);
      const pre = Math.min(PRE_ROLL, slice.start); // the first kick has no audio before it
      const src = this._play('loop', slice.start - pre, dur * rate, when + i * stepDur - pre / rate, rate,
        natural <= slot ? TAIL_FADE : FADE);
      this.loopSources.add(src);
    }
  }

  stopLoops() {
    const now = this.ctx.currentTime;
    for (const src of this.loopSources) {
      try { src.stop(now + FADE); } catch { /* already stopped */ }
    }
    this.loopSources.clear();
    this.voices.loop = null;
  }
}

// ---- Bass -------------------------------------------------------------------
// Mono synth: two detuned saws + a sub square, through two stacked lowpass
// filters with an envelope. Legato notes glide instead of retriggering.
// Last-note priority: releasing a pad falls back to the note still held.
// Hold gesture: the longer a note is held, the further the filter opens.
// LFO (side button G): slow filter movement, off / 2 bars / half a bar.
export class Bass {
  constructor(ctx, out) {
    this.ctx = ctx;
    this.held = []; // [{ id, freq }], most recent last

    const mkOsc = (type, detune) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.detune.value = detune;
      o.start();
      return o;
    };
    this.oscs = [mkOsc('sawtooth', -7), mkOsc('sawtooth', 7)];
    this.sub = mkOsc('square', 0);
    this.subGain = ctx.createGain();
    this.subGain.gain.value = 0.35;

    this.filters = [0, 1].map((i) => {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.Q.value = i === 0 ? 7 : 0.7;
      f.frequency.value = 200;
      return f;
    });
    this.amp = ctx.createGain();
    this.amp.gain.value = 0;
    const level = ctx.createGain();
    level.gain.value = 0.32;

    // LFO → filter detune (in cents, so it moves in musical steps).
    this.lfo = ctx.createOscillator();
    this.lfoDepth = ctx.createGain();
    this.lfoDepth.gain.value = 0;
    this.lfo.connect(this.lfoDepth);
    for (const f of this.filters) this.lfoDepth.connect(f.detune);
    this.lfo.start();
    this.lfoMode = 0;
    this.bpm = 80;

    for (const o of this.oscs) o.connect(this.filters[0]);
    this.sub.connect(this.subGain).connect(this.filters[0]);
    this.filters[0].connect(this.filters[1]).connect(this.amp).connect(level).connect(out);
  }

  _setPitch(freq, glide) {
    const now = this.ctx.currentTime;
    const params = [...this.oscs.map((o) => o.frequency), this.sub.frequency];
    params.forEach((p, i) => {
      const f = i === params.length - 1 ? freq / 2 : freq; // sub an octave down
      hold(p, now);
      if (glide) p.setTargetAtTime(f, now, 0.03);
      else p.setValueAtTime(f, now);
    });
  }

  _trigger() {
    const now = this.ctx.currentTime;
    const a = this.amp.gain;
    hold(a, now);
    a.linearRampToValueAtTime(1, now + 0.005);
    a.setTargetAtTime(0.75, now + 0.005, 0.15); // decay to sustain

    for (const f of this.filters) {
      const p = f.frequency;
      hold(p, now);
      p.linearRampToValueAtTime(2400, now + 0.004);
      p.setTargetAtTime(320, now + 0.004, 0.12);
      p.setTargetAtTime(2600, now + 0.6, 2.2); // hold to swell: brighter the longer it's held
    }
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

  _release() {
    const now = this.ctx.currentTime;
    hold(this.amp.gain, now);
    this.amp.gain.setTargetAtTime(0, now, 0.07);
    for (const f of this.filters) {
      hold(f.frequency, now);
      f.frequency.setTargetAtTime(200, now, 0.1);
    }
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
