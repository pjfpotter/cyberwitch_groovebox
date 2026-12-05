// Audio engine: master bus and the amen break; owns the drum machine, bass, atmos and lead.
// The break always plays "tape style": slower tempo = slower and lower, like a record.

import { DrumSynth } from './drumsynth.js';
import { Fx } from './fx.js';
import { Atmos } from './atmos.js';
import { Bass } from './bass.js';
import { Lead } from './lead.js';
import { hold } from './util.js';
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
    this.bass = null; // created in init(), once the filter worklet has loaded
    this.atmos = new Atmos(this.ctx, { out: this.master, hall: this.fx.hall, delay: this.fx.delay });
    this.lead = new Lead(this.ctx, { out: this.master, hall: this.fx.hall, delay: this.fx.delay });
  }

  // Everything tempo-synced (echo, LFOs, sweeps) follows the clock.
  setTempo(bpm) {
    this.fx.setTempo(bpm);
    this.atmos.setTempo(bpm);
    this.lead.setTempo(bpm);
    this.bass?.setTempo(bpm);
  }

  // Loads the bass's ladder filter (an AudioWorklet); falls back to a plain filter.
  async init() {
    let ladder = true;
    try {
      await this.ctx.audioWorklet.addModule(new URL('./ladder-worklet.js', import.meta.url));
    } catch (err) {
      console.warn('Ladder filter unavailable, using a plain lowpass', err);
      ladder = false;
    }
    this.bass = new Bass(this.ctx, this.master, { ladder });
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
