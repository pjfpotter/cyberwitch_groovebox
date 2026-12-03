import { Engine } from './audio.js';
import { Clock } from './clock.js';
import { Launchpad, COLOR, buttonKey } from './launchpad.js';

// ---- Layout -----------------------------------------------------------------
// Quadrants (rows 0–3 are the top half, cols 0–3 the left half):
//   Atmos | Lead      (not built yet: v0.2 / v0.3)
//   Drums | Bass
//
// Drums: top row = loop pads, the 12 pads below = the 12 hits of amen bar 1.
// Bass: 16 notes of the scale, bottom-left lowest.
// Top round buttons: 1 play/stop, 2 tempo −, 3 tempo +, 4 slice/tape.

const quadrantOf = (row, col) => (row < 4 ? (col < 4 ? 'atmos' : 'lead') : (col < 4 ? 'drums' : 'bass'));

// Within a 4x4 quadrant, pad 0 is bottom-left, counting left-to-right then upward (MPC-style).
const padIndex = (row, col) => (3 - (row % 4)) * 4 + (col % 4);

// Amen bars 1 and 2 are identical, so: the full break, plus the three distinct bars.
const LOOPS = [
  { label: 'FULL', bars: [0, 1, 2, 3] },
  { label: 'BAR1', bars: [0] },
  { label: 'BAR3', bars: [2] },
  { label: 'BAR4', bars: [3] },
];

const BPM = { min: 60, max: 140, step: 5, start: 80 };

// A natural minor from A1. Scale/key selection comes later (one global setting).
const SCALE = [0, 2, 3, 5, 7, 8, 10];
const ROOT_HZ = 55; // A1
const NOTE_NAMES = ['A', 'A#', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#'];
const degreeSemis = (d) => SCALE[d % SCALE.length] + 12 * Math.floor(d / SCALE.length);
const degreeHz = (d) => ROOT_HZ * 2 ** (degreeSemis(d) / 12);
const degreeName = (d) => NOTE_NAMES[degreeSemis(d) % 12];

const TOP = { play: 0, slower: 1, faster: 2, tape: 3 };
const TOP_LABELS = ['▶', '−', '+', 'T', '5', '6', '7', '8'];

// Computer keyboard: four rows of eight keys = the bottom half of the grid (drums + bass).
const KEY_ROWS = [
  ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8'],
  ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI'],
  ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK'],
  ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma'],
];
const KEYMAP = new Map();
KEY_ROWS.forEach((codes, r) => codes.forEach((code, col) => KEYMAP.set(code, { type: 'grid', row: 4 + r, col })));
KEYMAP.set('Space', { type: 'top', col: TOP.play });
KEYMAP.set('ArrowDown', { type: 'top', col: TOP.slower });
KEYMAP.set('ArrowUp', { type: 'top', col: TOP.faster });
KEYMAP.set('Enter', { type: 'top', col: TOP.tape });

// ---- State --------------------------------------------------------------------
const state = {
  bpm: BPM.start,
  tape: false,
  playing: false,
  beatFlash: false,  // true for the first 16th of each beat
  blink: false,      // toggles every 8th, for queued loop pads
  position: null,    // { bar, beat } of what you're hearing
  loop: {
    active: null,      // index into LOOPS, or null
    queued: undefined, // undefined = no change pending, null = stop, n = switch to n
    startBar: 0,
  },
  held: new Set(),     // buttonKeys currently held (Launchpad, mouse or keyboard)
};

let engine = null;
let clock = null;

const els = {
  device: document.getElementById('device'),
  start: document.getElementById('start'),
  midi: document.getElementById('status-midi'),
  amen: document.getElementById('status-amen'),
  bpm: document.getElementById('bpm'),
  mode: document.getElementById('mode'),
  pos: document.getElementById('position'),
  loop: document.getElementById('loop'),
  latency: document.getElementById('status-latency'),
};
const padEls = new Map();

const launchpad = new Launchpad({
  onButton: (b) => handleButton(b),
  onLed: (b, color) => renderLed(b, color),
  onStatus: (text, ok) => setStatus(els.midi, text, ok),
});

// ---- LEDs -----------------------------------------------------------------------
// One function decides every LED from the current state; render() pushes changes.
const ROOT_GREEN = 16 * 2 + 12; // medium green

function ledFor(b) {
  const held = state.held.has(buttonKey(b));
  if (b.type === 'top') {
    switch (b.col) {
      case TOP.play: return state.playing ? (state.beatFlash ? COLOR.green : COLOR.greenDim) : COLOR.amberDim;
      case TOP.slower:
      case TOP.faster: return held ? COLOR.amber : COLOR.amberDim;
      case TOP.tape: return state.tape ? COLOR.red : COLOR.greenDim;
      default: return COLOR.off;
    }
  }
  if (b.type === 'side') return COLOR.off;

  const q = quadrantOf(b.row, b.col);
  if (q === 'drums') {
    if (b.row === 4) {
      const { active, queued } = state.loop;
      const i = b.col;
      const pending = queued === i || (queued !== undefined && active === i);
      if (pending) return state.blink ? COLOR.amber : COLOR.off;
      return active === i ? COLOR.amber : COLOR.amberDim;
    }
    return held ? COLOR.red : COLOR.redDim;
  }
  if (q === 'bass') {
    if (held) return COLOR.green;
    return padIndex(b.row, b.col) % SCALE.length === 0 ? ROOT_GREEN : COLOR.greenDim;
  }
  return COLOR.off; // atmos + lead: coming in v0.2 / v0.3
}

const ALL_BUTTONS = [
  ...Array.from({ length: 8 }, (_, col) => ({ type: 'top', col })),
  ...Array.from({ length: 64 }, (_, i) => ({ type: 'grid', row: i >> 3, col: i & 7 })),
  ...Array.from({ length: 8 }, (_, row) => ({ type: 'side', row })),
];

function render() {
  for (const b of ALL_BUTTONS) launchpad.setLed(b, ledFor(b));
  els.bpm.textContent = state.bpm;
  els.mode.textContent = state.tape ? 'Tape' : 'Slice';
  els.pos.textContent = state.playing && state.position
    ? `${state.position.bar + 1}.${state.position.beat + 1}` : '—';
  const { active, queued } = state.loop;
  let loopText = active === null ? 'off' : LOOPS[active].label;
  if (queued !== undefined) loopText += ` → ${queued === null ? 'off' : LOOPS[queued].label}`;
  els.loop.textContent = loopText;
}

// Mirror an LED colour on the on-screen device.
function renderLed(b, color) {
  const el = padEls.get(buttonKey(b));
  if (!el) return;
  const red = color & 3;
  const green = (color >> 4) & 3;
  const level = Math.max(red, green);
  el.dataset.level = level;
  if (level === 0) {
    el.style.removeProperty('--led');
    return;
  }
  // Red → amber → green, like the real LEDs.
  const hue = red && green ? 100 * green / (red + green) - 25 : green ? 120 : 0;
  const light = [0, 28, 40, 55][level];
  el.style.setProperty('--led', `hsl(${hue} 95% ${light}%)`);
}

// ---- On-screen device -------------------------------------------------------------
function padLabel(b) {
  if (b.type === 'top') return TOP_LABELS[b.col];
  if (b.type === 'side') return 'ABCDEFGH'[b.row];
  const q = quadrantOf(b.row, b.col);
  if (q === 'drums') return b.row === 4 ? LOOPS[b.col].label : String(padIndex(b.row, b.col) + 1);
  if (q === 'bass') return degreeName(padIndex(b.row, b.col));
  return '';
}

function buildDevice() {
  const add = (b, cls) => {
    const el = document.createElement('button');
    el.className = cls;
    el.type = 'button';
    const label = padLabel(b);
    if (b.type === 'grid') {
      el.dataset.quadrant = quadrantOf(b.row, b.col);
      if (label) el.append(Object.assign(document.createElement('span'), { textContent: label }));
      el.setAttribute('aria-label', `${el.dataset.quadrant} ${label || 'pad'}`);
    } else {
      el.dataset.label = label;
      el.setAttribute('aria-label', `Button ${label}`);
    }
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.setPointerCapture?.(e.pointerId);
      handleButton({ ...b, pressed: true });
    });
    const release = () => {
      if (state.held.has(buttonKey(b))) handleButton({ ...b, pressed: false });
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    els.device.appendChild(el);
    padEls.set(buttonKey(b), el);
  };

  for (let col = 0; col < 8; col++) add({ type: 'top', col }, 'round top');
  els.device.appendChild(Object.assign(document.createElement('span'), { className: 'corner' }));
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) add({ type: 'grid', row, col }, 'pad');
    add({ type: 'side', row }, 'round side');
  }
}

// ---- Transport ------------------------------------------------------------------
// Run a UI update when the audio actually reaches `time`, not when it's scheduled.
function atTime(time, fn) {
  setTimeout(fn, Math.max(0, (time - engine.ctx.currentTime) * 1000));
}

function onStep({ step, bar, time }) {
  const loop = state.loop;
  if (step === 0 && loop.queued !== undefined) {
    loop.active = loop.queued;
    loop.queued = undefined;
    loop.startBar = bar;
  }
  if (step === 0 && loop.active !== null) {
    const bars = LOOPS[loop.active].bars;
    engine.playLoopBar(bars[(bar - loop.startBar) % bars.length], time, state.bpm, state.tape);
  }
  if (step % 2 === 0) {
    atTime(time, () => {
      if (!state.playing) return;
      state.beatFlash = step % 4 === 0;
      state.blink = step % 4 === 0;
      state.position = { bar: bar % 4, beat: step >> 2 };
      render();
    });
  }
}

function play() {
  if (state.playing) return;
  state.playing = true;
  clock.bpm = state.bpm;
  clock.start();
  render();
}

function stop() {
  state.playing = false;
  clock.stop();
  engine.stopLoops();
  state.loop.active = null;
  state.loop.queued = undefined;
  state.beatFlash = false;
  render();
}

function setTempo(bpm) {
  state.bpm = Math.min(BPM.max, Math.max(BPM.min, bpm));
  if (clock) clock.bpm = state.bpm;
}

// Loop pads take effect on the next bar line, so they always land in time.
function pressLoop(i) {
  const loop = state.loop;
  if (loop.queued === i) loop.queued = undefined;          // cancel a pending switch
  else if (loop.active === i && loop.queued === undefined) loop.queued = null; // stop at next bar
  else loop.queued = i;
  if (!state.playing) play();
}

// ---- Input --------------------------------------------------------------------
function handleButton(b) {
  const key = buttonKey(b);
  if (b.pressed) state.held.add(key);
  else state.held.delete(key);
  padEls.get(key)?.classList.toggle('held', b.pressed);

  if (engine) {
    if (b.type === 'top' && b.pressed) {
      if (b.col === TOP.play) (state.playing ? stop : play)();
      if (b.col === TOP.slower) setTempo(state.bpm - BPM.step);
      if (b.col === TOP.faster) setTempo(state.bpm + BPM.step);
      if (b.col === TOP.tape) state.tape = !state.tape;
    } else if (b.type === 'grid') {
      const q = quadrantOf(b.row, b.col);
      const index = padIndex(b.row, b.col);
      if (q === 'drums' && b.pressed) {
        if (b.row === 4) pressLoop(b.col);
        else engine.playSlice(index, state.tape ? state.bpm / engine.amenBpm : 1);
      }
      if (q === 'bass') {
        if (b.pressed) engine.bass.noteOn(key, degreeHz(index));
        else engine.bass.noteOff(key);
      }
    }
  }
  render();
}

window.addEventListener('keydown', (e) => {
  if (!engine || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const b = KEYMAP.get(e.code);
  if (!b) return;
  e.preventDefault();
  handleButton({ ...b, pressed: true });
});
window.addEventListener('keyup', (e) => {
  const b = KEYMAP.get(e.code);
  if (b && state.held.has(buttonKey(b))) handleButton({ ...b, pressed: false });
});

function setStatus(el, text, ok) {
  el.textContent = text;
  el.dataset.ok = ok === undefined ? '' : String(ok);
}

// ---- Start-up -----------------------------------------------------------------
// Browsers only allow audio after a click, so everything starts from the Start button.
async function start() {
  els.start.disabled = true;
  engine = new Engine();
  await engine.resume();
  clock = new Clock(engine.ctx, onStep);
  document.body.classList.add('started');

  setStatus(els.amen, 'Loading…');
  engine.loadAmen('samples/amen.wav')
    .then(() => setStatus(els.amen, `Loaded: ${engine.slices.length} slices, ${engine.amenBpm.toFixed(1)} BPM original`, true))
    .catch((err) => setStatus(els.amen, `Couldn't load samples/amen.wav (${err.message})`, false));

  setInterval(() => {
    els.latency.textContent = `≈ ${engine.outputLatencyMs().toFixed(0)} ms audio output`;
  }, 1000);

  await launchpad.connect();
  render();
}

buildDevice();
render();
els.start.addEventListener('click', start);
window.groovebox = { state, get engine() { return engine; } }; // handy in the console
