// Audio engine: master bus, the amen break (slices + bar loops) and the bass synth.

// ---- Amen slice map ---------------------------------------------------------
// From samples/amen.mid: a slice map of 45 notes (36–80) over 16 beats = the
// 4-bar break. Values are slice start points in MIDI ticks (96 per beat).
// samples/amen.wav is exactly those 16 beats (~7.1 s, ~135 BPM).
const SLICE_TICKS = [
  0, 46, 97, 148, 169, 197, 220, 242, 270, 288, 340, 364, 388, 436, 485, 535,
  556, 583, 604, 629, 656, 676, 727, 752, 773, 822, 870, 919, 943, 966, 990,
  1011, 1061, 1107, 1157, 1182, 1203, 1229, 1249, 1300, 1324, 1346, 1370, 1392, 1487,
];
const TICKS_PER_BEAT = 96;
const TICKS_PER_BAR = TICKS_PER_BEAT * 4;
const TOTAL_TICKS = TICKS_PER_BAR * 4;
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
    // Gentle compressor on the master bus so drums + bass don't clip.
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.15;
    this.master.connect(comp).connect(this.ctx.destination);

    this.amen = null;
    this.slices = [];
    this.voices = { hits: null, loop: null }; // one voice per choke group
    this.loopSources = new Set();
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
    const secPerTick = this.amen.duration / TOTAL_TICKS;
    this.slices = SLICE_TICKS.map((tick, i) => {
      const end = i + 1 < SLICE_TICKS.length ? SLICE_TICKS[i + 1] : TOTAL_TICKS;
      return { tick, offset: tick * secPerTick, duration: (end - tick) * secPerTick };
    });
  }

  // The break's original tempo, worked out from the file length (~135 BPM).
  get amenBpm() {
    return this.amen ? (16 * 60) / this.amen.duration : 135;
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

  // Finger-drummed hit. `rate` < 1 pitches it down (tape mode).
  playSlice(index, rate = 1) {
    const s = this.slices[index];
    if (!s) return;
    this._play('hits', s.offset, s.duration, this.ctx.currentTime, rate);
  }

  // Schedule one bar (0–3) of the break to start at `when`, stretched to `bpm`.
  //   Slice mode: each hit keeps its pitch and is placed at the new tempo.
  //   Tape mode: the whole bar plays slower/faster, so pitch follows tempo.
  playLoopBar(bar, when, bpm, tape) {
    if (!this.amen) return;
    const secPerTick = 60 / bpm / TICKS_PER_BEAT;
    const barStart = bar * TICKS_PER_BAR;

    if (tape) {
      const rate = bpm / this.amenBpm;
      const offset = this.amen.duration * (bar / 4);
      this.loopSources.add(this._play('loop', offset, this.amen.duration / 4, when, rate));
      return;
    }
    for (const s of this.slices) {
      if (s.tick < barStart || s.tick >= barStart + TICKS_PER_BAR) continue;
      const t = when + (s.tick - barStart) * secPerTick;
      this.loopSources.add(this._play('loop', s.offset, s.duration, t, 1));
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
