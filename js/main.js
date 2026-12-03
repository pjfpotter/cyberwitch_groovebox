import { Engine } from './audio.js';
import { Launchpad, COLOR, buttonKey } from './launchpad.js';

// ---- Layout -----------------------------------------------------------------
// Quadrants (rows 0–3 are the top half, cols 0–3 the left half):
//   Atmos | Lead
//   Drums | Bass
const QUADRANTS = {
  atmos: { rest: COLOR.amberDim, hit: COLOR.amber, baseDegree: 7 },
  lead: { rest: COLOR.off, hit: COLOR.yellow, baseDegree: 14 },
  drums: { rest: COLOR.redDim, hit: COLOR.red },
  bass: { rest: COLOR.greenDim, hit: COLOR.green, baseDegree: 0 },
};

function quadrantOf(row, col) {
  if (row < 4) return col < 4 ? 'atmos' : 'lead';
  return col < 4 ? 'drums' : 'bass';
}

// Within a 4x4 quadrant, pad 0 is bottom-left, counting left-to-right then upward (MPC-style).
const padIndex = (row, col) => (3 - (row % 4)) * 4 + (col % 4);

const restColor = (b) => (b.type === 'grid' ? QUADRANTS[quadrantOf(b.row, b.col)].rest : COLOR.off);
const hitColor = (b) => (b.type === 'grid' ? QUADRANTS[quadrantOf(b.row, b.col)].hit : COLOR.amber);

// Computer keyboard covers the bottom half of the grid (drums + bass).
const KEY_ROWS = [
  ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8'],
  ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI'],
  ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK'],
  ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma'],
];
const KEYMAP = new Map();
KEY_ROWS.forEach((codes, r) => codes.forEach((code, col) => KEYMAP.set(code, { row: 4 + r, col })));

// ---- State --------------------------------------------------------------------
let engine = null;
const els = {
  device: document.getElementById('device'),
  start: document.getElementById('start'),
  midi: document.getElementById('status-midi'),
  audio: document.getElementById('status-audio'),
  amen: document.getElementById('status-amen'),
  last: document.getElementById('status-last'),
  avg: document.getElementById('status-avg'),
};
const padEls = new Map();
const recentWaits = [];

const launchpad = new Launchpad({
  onButton: (b, timeStamp) => handleButton(b, timeStamp, 'Launchpad'),
  onLed: (b, color) => renderLed(b, color),
  onStatus: (text, ok) => setStatus(els.midi, text, ok),
});

// ---- On-screen device ---------------------------------------------------------
function buildDevice() {
  const add = (b, cls, label) => {
    const el = document.createElement('button');
    el.className = cls;
    el.type = 'button';
    if (label) el.dataset.label = label;
    if (b.type === 'grid') el.dataset.quadrant = quadrantOf(b.row, b.col);
    el.setAttribute('aria-label', label ? `Button ${label}` : `Pad row ${b.row + 1} column ${b.col + 1}`);
    const press = (e) => {
      e.preventDefault();
      el.setPointerCapture?.(e.pointerId);
      handleButton({ ...b, pressed: true }, e.timeStamp, 'screen');
    };
    const release = (e) => {
      if (!el.classList.contains('held')) return;
      handleButton({ ...b, pressed: false }, e.timeStamp, 'screen');
    };
    el.addEventListener('pointerdown', press);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    els.device.appendChild(el);
    padEls.set(buttonKey(b), el);
  };

  for (let col = 0; col < 8; col++) add({ type: 'top', col }, 'round top', String(col + 1));
  els.device.appendChild(Object.assign(document.createElement('span'), { className: 'corner' }));
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) add({ type: 'grid', row, col }, 'pad');
    add({ type: 'side', row }, 'round side', 'ABCDEFGH'[row]);
  }
}

function renderLed(b, color) {
  const el = padEls.get(buttonKey(b));
  if (!el) return;
  const red = color & 3;
  const green = (color >> 4) & 3;
  const level = Math.max(red, green);
  if (level === 0) {
    el.style.removeProperty('--led');
    el.dataset.level = 0;
    return;
  }
  // Red → amber → green, like the real LEDs.
  const hue = red && green ? 100 * green / (red + green) - 25 : green ? 120 : 0;
  const light = [0, 30, 42, 55][level];
  el.style.setProperty('--led', `hsl(${hue} 95% ${light}%)`);
  el.dataset.level = level;
}

function paintAll() {
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const b = { type: 'grid', row, col };
      launchpad.setLed(b, restColor(b));
    }
    launchpad.setLed({ type: 'side', row }, COLOR.off);
  }
  for (let col = 0; col < 8; col++) launchpad.setLed({ type: 'top', col }, COLOR.off);
}

// Diagonal green sweep — confirms the LEDs respond, then settles to the layout colours.
function lightChase() {
  for (let d = 0; d < 15; d++) {
    setTimeout(() => {
      for (let row = 0; row < 8; row++) {
        const col = d - row;
        if (col >= 0 && col < 8) launchpad.setLed({ type: 'grid', row, col }, COLOR.green);
        const prev = col - 2;
        if (prev >= 0 && prev < 8) {
          const b = { type: 'grid', row, col: prev };
          launchpad.setLed(b, restColor(b));
        }
      }
    }, d * 35);
  }
  setTimeout(paintAll, 16 * 35 + 60);
}

// ---- Input handling -----------------------------------------------------------
function handleButton(b, timeStamp, source) {
  const el = padEls.get(buttonKey(b));
  el?.classList.toggle('held', b.pressed);
  if (!b.pressed) {
    launchpad.setLed(b, restColor(b));
    return;
  }
  launchpad.setLed(b, hitColor(b));
  if (!engine) return;

  // How long the event waited between arriving and being handled.
  const waited = Math.max(0, performance.now() - timeStamp);

  if (b.type === 'grid') {
    const quadrant = quadrantOf(b.row, b.col);
    const index = padIndex(b.row, b.col);
    if (quadrant === 'drums') {
      if (!engine.playSlice(index)) engine.blip(index);
    } else {
      engine.blip(QUADRANTS[quadrant].baseDegree + index);
    }
  }
  reportLatency(waited, source);
}

function reportLatency(waited, source) {
  const out = engine.outputLatencyMs();
  els.last.textContent = `${source}: handling ${waited.toFixed(1)} ms + audio out ${out.toFixed(1)} ms ≈ ${(waited + out).toFixed(0)} ms`;
  recentWaits.push(waited + out);
  if (recentWaits.length > 20) recentWaits.shift();
  const avg = recentWaits.reduce((a, b) => a + b, 0) / recentWaits.length;
  els.avg.textContent = `${avg.toFixed(0)} ms over last ${recentWaits.length} presses`;
}

function setStatus(el, text, ok) {
  el.textContent = text;
  el.dataset.ok = ok === undefined ? '' : String(ok);
}

window.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const pos = KEYMAP.get(e.code);
  if (!pos) return;
  e.preventDefault();
  handleButton({ type: 'grid', ...pos, pressed: true }, e.timeStamp, 'keyboard');
});
window.addEventListener('keyup', (e) => {
  const pos = KEYMAP.get(e.code);
  if (pos) handleButton({ type: 'grid', ...pos, pressed: false }, e.timeStamp, 'keyboard');
});

// ---- Start-up -----------------------------------------------------------------
// Browsers only allow audio after a click, so everything starts from the Start button.
async function start() {
  els.start.disabled = true;
  engine = new Engine();
  await engine.resume();
  setStatus(els.audio,
    `${engine.ctx.sampleRate} Hz, browser reports ${engine.outputLatencyMs().toFixed(1)} ms output latency`, true);
  document.body.classList.add('started');

  setStatus(els.amen, 'Loading…');
  engine.loadAmen('samples/amen.wav')
    .then(() => setStatus(els.amen, `Loaded: ${engine.slices.length} slices, ${engine.amen.duration.toFixed(2)} s`, true))
    .catch((err) => setStatus(els.amen,
      `Couldn't load samples/amen.wav (${err.message}). Are you running a local server? Drum pads will blip instead.`, false));

  await launchpad.connect();
  lightChase();
}

buildDevice();
paintAll();
els.start.addEventListener('click', start);
