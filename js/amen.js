// Measurements of samples/amen.wav, taken by transient detection (seconds).
//
// The break is 4 bars and ends at 6.957 s (the rest of the file is silence).
// The drummer speeds up slightly: bars run 1.76 s down to 1.72 s (~138 BPM).
// Bar 4 has no kick on its downbeat — that's the real break, not a mistake.
export const BAR_STARTS = [0, 1.7595, 3.5054, 5.2347];
export const BREAK_END = 6.957;
export const AMEN_BPM = (16 * 60) / BREAK_END;

// Single hits for chopping, named by the letter used in patterns.js.
// start = where the hit's transient begins; len = time until the next real hit
// in the recording (ghost notes included), so a slice never leaks the
// following hit into a pattern.
export const SLICES = {
  K: { start: 0.0000, len: 0.219, name: 'kick' },          // bar 1, beat 1
  k: { start: 1.9760, len: 0.198, name: 'kick 2' },        // bar 2, 1+
  S: { start: 0.4430, len: 0.229, name: 'snare' },         // bar 1, beat 2
  s: { start: 1.3090, len: 0.230, name: 'snare 2' },       // bar 1, beat 4
  g: { start: 0.7970, len: 0.093, name: 'ghost snare' },   // bar 1, 2a (a two-part flam)
  h: { start: 4.4660, len: 0.112, name: 'ghost snare 2' }, // bar 3, 3e
  c: { start: 2.6455, len: 0.205, name: 'ride' },          // bar 2, beat 3 (ride only)
  C: { start: 6.3166, len: 0.419, name: 'kick + crash' },  // bar 4, 3+ (a snare follows on 4a)
};
