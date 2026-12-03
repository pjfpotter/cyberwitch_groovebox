// A 4-pole transistor-ladder lowpass, the Moog-style filter at the heart of
// most classic analog bass sounds. Zero-delay-feedback (TPT) form after
// Vadim Zavalishin, "The Art of VA Filter Design", with tanh saturation where
// the resonance feeds back, so it growls when pushed instead of just clipping.
//
// Params (all automatable like any AudioParam):
//   frequency  cutoff in Hz
//   detune     cents added to the cutoff (LFOs connect here)
//   resonance  0–1 (about 0.95 and up starts to whistle)
//   drive      input gain into the saturator

class Ladder extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'frequency', defaultValue: 1000, minValue: 10, maxValue: 20000 },
      { name: 'detune', defaultValue: 0, minValue: -9600, maxValue: 9600 },
      { name: 'resonance', defaultValue: 0.3, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'drive', defaultValue: 1, minValue: 0.1, maxValue: 10, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.s = new Float64Array(4); // one-pole stage states
  }

  process(inputs, outputs, params) {
    const out = outputs[0][0];
    if (!out) return true;
    const input = inputs[0][0];
    const s = this.s;
    const freq = params.frequency;
    const det = params.detune;
    const k = params.resonance[0] * 4;
    const drive = params.drive[0];
    const makeUp = 1 + 0.6 * k; // resonance thins the low end; give some back
    const nyquist = sampleRate * 0.45;
    const constant = freq.length === 1 && det.length === 1;
    let g = 0, G = 0;
    const coeffs = (i) => {
      let fc = freq[freq.length === 1 ? 0 : i] * 2 ** (det[det.length === 1 ? 0 : i] / 1200);
      fc = Math.min(Math.max(fc, 10), nyquist);
      g = Math.tan((Math.PI * fc) / sampleRate);
      G = g / (1 + g);
    };
    if (constant) coeffs(0);

    for (let i = 0; i < out.length; i++) {
      if (!constant) coeffs(i);
      const x = input ? input[i] : 0;
      // Solve the feedback loop for this sample (linear part), then saturate.
      const b = 1 / (1 + g);
      const G2 = G * G;
      const S = (G2 * G * s[0] + G2 * s[1] + G * s[2] + s[3]) * b;
      let u = (x * drive * makeUp - k * S) / (1 + k * G2 * G2);
      u = Math.tanh(u);
      for (let j = 0; j < 4; j++) {
        const v = (u - s[j]) * G;
        const y = v + s[j];
        s[j] = y + v + 1e-18; // tiny offset keeps the states out of denormal range
        u = y;
      }
      out[i] = u;
    }
    return true;
  }
}

registerProcessor('ladder', Ladder);
