// Synthesised 80s-style drum kit, plus two reverbs:
//   gated — short, dense, chopped off: the big 80s snare
//   hall  — long and dark, for space (also for atmos/lead later)

function noiseBuffer(ctx, seconds) {
  const buf = ctx.createBuffer(1, Math.round(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

// Stereo impulse response: noise shaped by env(t in seconds) → gain.
function impulse(ctx, seconds, env) {
  const len = Math.round(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * env(i / ctx.sampleRate);
  }
  return buf;
}

export class DrumSynth {
  constructor(ctx, out) {
    this.ctx = ctx;
    this.noise = noiseBuffer(ctx, 1);
    this.openHat = null;

    this.bus = ctx.createGain();
    this.bus.gain.value = 0.6; // sits level with the amen
    this.bus.connect(out);

    // Gated reverb: flat for 0.22 s, then cut hard.
    this.gated = ctx.createConvolver();
    this.gated.buffer = impulse(ctx, 0.3, (t) => (t < 0.22 ? 0.9 - t : Math.max(0, 0.68 - (t - 0.22) * 25)));
    const gatedOut = ctx.createGain();
    gatedOut.gain.value = 0.35;
    this.gated.connect(gatedOut).connect(this.bus);

    // Hall: 2.8 s exponential tail, darkened.
    this.hall = ctx.createConvolver();
    this.hall.buffer = impulse(ctx, 2.8, (t) => Math.exp(-t * 2.2));
    const hallTone = ctx.createBiquadFilter();
    hallTone.type = 'lowpass';
    hallTone.frequency.value = 3500;
    const hallOut = ctx.createGain();
    hallOut.gain.value = 0.25;
    this.hall.connect(hallTone).connect(hallOut).connect(this.bus);
  }

  // ---- building blocks ----
  _env(t, peak, decay) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    return g;
  }

  _noise(t, dur) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur);
    return src;
  }

  _filter(type, freq, q = 0.7) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  _send(node, gated = 0, hall = 0) {
    node.connect(this.bus);
    if (gated) {
      const s = this.ctx.createGain();
      s.gain.value = gated;
      node.connect(s).connect(this.gated);
    }
    if (hall) {
      const s = this.ctx.createGain();
      s.gain.value = hall;
      node.connect(s).connect(this.hall);
    }
  }

  // ---- sounds ----  (t = start time, v = velocity 0–1)
  kick(t, v) {
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    const g = this._env(t, v, 0.55);
    o.connect(g);
    this._send(g, 0, 0.05);
    o.start(t);
    o.stop(t + 0.6);
    // click on the front
    const c = this._noise(t, 0.01);
    const cg = this._env(t, v * 0.25, 0.008);
    c.connect(this._filter('highpass', 1500)).connect(cg);
    this._send(cg);
  }

  snare(t, v) {
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(170, t + 0.05);
    const og = this._env(t, v * 0.45, 0.12);
    o.connect(og);
    o.start(t);
    o.stop(t + 0.15);
    const n = this._noise(t, 0.25);
    const ng = this._env(t, v * 0.6, 0.2);
    n.connect(this._filter('highpass', 1000)).connect(ng);
    const mix = this.ctx.createGain();
    og.connect(mix);
    ng.connect(mix);
    this._send(mix, 0.9, 0.12);
  }

  clap(t, v) {
    const n = this._noise(t, 0.3);
    const g = this.ctx.createGain();
    // three quick bursts, then a tail
    g.gain.setValueAtTime(0, t);
    for (const dt of [0, 0.011, 0.022]) {
      g.gain.setValueAtTime(v * 0.7, t + dt);
      g.gain.exponentialRampToValueAtTime(v * 0.1, t + dt + 0.009);
    }
    g.gain.setValueAtTime(v * 0.5, t + 0.031);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    n.connect(this._filter('bandpass', 1200, 1.2)).connect(g);
    this._send(g, 0.5, 0.5);
  }

  chat(t, v) {
    if (this.openHat) { // closed hat chokes the open hat
      const p = this.openHat.g.gain;
      if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(t);
      else p.cancelScheduledValues(t);
      p.setTargetAtTime(0, t, 0.01);
      this.openHat = null;
    }
    const n = this._noise(t, 0.08);
    const g = this._env(t, v * 0.28, 0.045);
    n.connect(this._filter('highpass', 7500)).connect(g);
    this._send(g);
  }

  ohat(t, v) {
    const n = this._noise(t, 0.45);
    const g = this._env(t, v * 0.22, 0.35);
    n.connect(this._filter('highpass', 6500)).connect(g);
    this._send(g, 0, 0.1);
    this.openHat = { g };
  }

  rim(t, v) {
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = 480;
    const g = this._env(t, v * 0.25, 0.03);
    o.connect(this._filter('highpass', 400)).connect(g);
    this._send(g, 0, 0.35);
    o.start(t);
    o.stop(t + 0.05);
  }

  // Inharmonic square waves through a bandpass: an anvil/metal clank.
  clank(t, v) {
    const g = this._env(t, v * 0.18, 0.28);
    const bp = this._filter('bandpass', 2600, 2.5);
    bp.connect(g);
    for (const ratio of [1, 1.48, 1.92, 2.73]) {
      const o = this.ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = 317 * ratio;
      o.connect(bp);
      o.start(t);
      o.stop(t + 0.3);
    }
    const n = this._noise(t, 0.05);
    const ng = this._env(t, v * 0.3, 0.03);
    n.connect(this._filter('highpass', 3000)).connect(ng).connect(g);
    this._send(g, 0.3, 0.3);
  }

  tom(t, v) {
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(85, t + 0.3);
    const g = this._env(t, v * 0.7, 0.4);
    o.connect(g);
    this._send(g, 0.4, 0.1);
    o.start(t);
    o.stop(t + 0.45);
  }

  // Play one character of a pattern string ('X', 'x' or 'o').
  play(sound, char, t) {
    const v = { X: 1, x: 0.7, o: 0.4 }[char];
    if (v && this[sound]) this[sound](t, v);
  }
}
