// Audio engine for the v0.0 latency test: amen slices + a simple synth blip.

// Slice start points in MIDI ticks (96 per beat), taken from samples/amen.mid.
// That file is a slice map: 45 notes (36–80) across 16 beats = the 4-bar break.
// samples/amen.wav is exactly those 16 beats (~7.1 s, ~135 BPM).
const SLICE_TICKS = [
  0, 46, 97, 148, 169, 197, 220, 242, 270, 288, 340, 364, 388, 436, 485, 535,
  556, 583, 604, 629, 656, 676, 727, 752, 773, 822, 870, 919, 943, 966, 990,
  1011, 1061, 1107, 1157, 1182, 1203, 1229, 1249, 1300, 1324, 1346, 1370, 1392, 1487,
];
const TOTAL_TICKS = 1536;
const FADE = 0.004; // seconds — short fade at slice end to avoid clicks

// A natural minor, used to give non-drum pads a pitch for testing.
const A_MINOR = [0, 2, 3, 5, 7, 8, 10];

export class Engine {
  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(this.ctx.destination);
    this.amen = null;
    this.slices = [];
    this.voice = null; // currently playing slice (slices choke each other, like a mono sampler)
  }

  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  // Output latency the browser reports for this device, in ms.
  // Doesn't include USB/MIDI time or the time the event spent waiting to be handled.
  outputLatencyMs() {
    return ((this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0)) * 1000;
  }

  async loadAmen(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    this.amen = await this.ctx.decodeAudioData(await res.arrayBuffer());
    const secPerTick = this.amen.duration / TOTAL_TICKS;
    this.slices = SLICE_TICKS.map((t, i) => {
      const end = i + 1 < SLICE_TICKS.length ? SLICE_TICKS[i + 1] : TOTAL_TICKS;
      return { offset: t * secPerTick, duration: (end - t) * secPerTick };
    });
  }

  playSlice(index) {
    const slice = this.slices[index];
    if (!slice) return false;
    const now = this.ctx.currentTime;

    if (this.voice) {
      const { src, gain } = this.voice;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0, now + FADE);
      src.stop(now + FADE);
    }

    const src = this.ctx.createBufferSource();
    src.buffer = this.amen;
    const gain = this.ctx.createGain();
    const end = now + slice.duration;
    gain.gain.setValueAtTime(1, now);
    gain.gain.setValueAtTime(1, end - FADE);
    gain.gain.linearRampToValueAtTime(0, end);
    src.connect(gain).connect(this.master);
    src.start(now, slice.offset, slice.duration);
    const voice = { src, gain };
    src.onended = () => { if (this.voice === voice) this.voice = null; };
    this.voice = voice;
    return true;
  }

  // Short plucky saw through a closing lowpass — just enough to hear timing and pitch.
  blip(degree) {
    const octave = Math.floor(degree / A_MINOR.length);
    const semis = A_MINOR[((degree % A_MINOR.length) + A_MINOR.length) % A_MINOR.length] + 12 * octave;
    const freq = 110 * 2 ** (semis / 12); // A2 upward
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = freq;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 6;
    filter.frequency.setValueAtTime(4000, now);
    filter.frequency.exponentialRampToValueAtTime(300, now + 0.25);
    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.exponentialRampToValueAtTime(0.35, now + 0.003);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);

    osc.connect(filter).connect(amp).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.4);
  }
}
