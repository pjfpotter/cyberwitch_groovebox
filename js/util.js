// Freeze an AudioParam at its current value from time t, so new ramps start smoothly.
export function hold(param, t) {
  if (param.cancelAndHoldAtTime) {
    param.cancelAndHoldAtTime(t);
  } else { // Firefox
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
  }
}

// LFO modes shared by the side buttons: 0 off, 1 slow, 2 fast.
// `bars` gives the cycle length in bars for each mode.
export function lfoRate(bpm, bars) {
  return bpm / 240 / bars;
}
