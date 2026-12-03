// Audio engine: master bus, the amen break, the drum machine and the bass synth.
// The break always plays "tape style": slower tempo = slower and lower, like a record.

import { DrumSynth } from './drumsynth.js';

// ---- Amen timing ------------------------------------------------------------
// Measured from samples/amen.wav (transient detection), in seconds.
// The break is 4 bars and ends at 6.957 s; the rest of the file is silence.
// The drummer speeds up slightly, so bars are 1.76 s down to 1.72 s long.
const BAR_STARTS = [0, 1.7595, 3.5054, 5.2347];
const BREAK_END = 6.957;
const FADE = 0.004; // seconds — short fades at cuts to avoid clicks

// Freeze a parameter at its current value from time t, so new ramps start smoothly.
function hold(param, t) {
  if (param.cancelAndHoldAtTime) {
    param.cancelAndHoldAtTime(t);
  } else { // Firefox
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
  }
}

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
    this.kit = new DrumSynth(this.ctx, this.master);
    this.bass = new Bass(this.ctx, this.master);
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

  // The break's original average tempo (~138 BPM).
  get amenBpm() {
    return (16 * 60) / BREAK_END;
  }

  // Start a chunk of the amen buffer at `when`, cutting off whatever else is
  // playing in the same choke group (like a mono sampler).
  _play(group, offset, duration, when, rate) {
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
    gain.gain.setValueAtTime(1, end - FADE);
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

  // Schedule one bar of an amen pattern starting at `when`.
  // `refs` is 16 steps of [sourceBar, sourceStep] or null (see patterns.js).
  // Runs of steps that follow on in the source play as one chunk, stretched so
  // each source 16th lasts exactly one 16th at `bpm`. Bars are measured
  // separately, so the drummer's tempo drift disappears.
  playAmenBar(refs, when, bpm) {
    if (!this.amen) return;
    const stepDur = 60 / bpm / 4;
    for (let i = 0; i < refs.length;) {
      if (!refs[i]) { i++; continue; }
      const [bar, step] = refs[i];
      let n = 1;
      while (refs[i + n] && refs[i + n][0] === bar && refs[i + n][1] === step + n) n++;
      const barStart = BAR_STARTS[bar];
      const srcStep = ((bar + 1 < BAR_STARTS.length ? BAR_STARTS[bar + 1] : BREAK_END) - barStart) / 16;
      const src = this._play('loop', barStart + step * srcStep, n * srcStep, when + i * stepDur, srcStep / stepDur);
      this.loopSources.add(src);
      i += n;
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
    }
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
