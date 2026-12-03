// Shared effects: a long dark hall reverb and a tempo-synced echo.
// Instruments send to `fx.hall` / `fx.delay` (GainNode inputs).
import { impulse } from './drumsynth.js';

export class Fx {
  constructor(ctx, out) {
    this.ctx = ctx;

    // Hall: 2.8 s exponential tail, darkened.
    this.hall = ctx.createGain();
    const conv = ctx.createConvolver();
    conv.buffer = impulse(ctx, 2.8, (t) => Math.exp(-t * 2.2));
    const hallTone = ctx.createBiquadFilter();
    hallTone.type = 'lowpass';
    hallTone.frequency.value = 3500;
    const hallOut = ctx.createGain();
    hallOut.gain.value = 0.25;
    this.hall.connect(conv).connect(hallTone).connect(hallOut).connect(out);

    // Echo: dotted 8th, darkening with each repeat, feeding the hall a little.
    this.delay = ctx.createGain();
    this.delayNode = ctx.createDelay(2);
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 2500;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.38;
    const delayOut = ctx.createGain();
    delayOut.gain.value = 0.5;
    this.delay.connect(this.delayNode).connect(tone);
    tone.connect(feedback).connect(this.delayNode);
    tone.connect(delayOut).connect(out);
    delayOut.connect(this.hall);
    this.setTempo(80);
  }

  setTempo(bpm) {
    const dottedEighth = (60 / bpm) * 0.75;
    this.delayNode.delayTime.setTargetAtTime(dottedEighth, this.ctx.currentTime, 0.05);
  }
}

// Ensemble chorus: a few slowly wobbling short delays spread across the
// stereo field (the Juno / string-machine trick). Low end stays dry and centred.
export function chorus(ctx, { rates = [0.5, 0.8], depth = 0.002, delay = 0.012, highpass = 180 } = {}) {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = highpass;
  input.connect(hp);
  const lfos = rates.map((rate, i) => {
    const d = ctx.createDelay(0.1);
    d.delayTime.value = delay + i * 0.003;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = rate;
    const amount = ctx.createGain();
    amount.gain.value = depth;
    lfo.connect(amount).connect(d.delayTime);
    lfo.start();
    const pan = ctx.createStereoPanner();
    pan.pan.value = rates.length > 1 ? (i / (rates.length - 1)) * 1.6 - 0.8 : 0;
    hp.connect(d).connect(pan).connect(output);
    return lfo;
  });
  return { input, output, nodes: lfos };
}
