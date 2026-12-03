import { Engine } from './audio.js';
import { Clock } from './clock.js';
import { Launchpad, COLOR, buttonKey } from './launchpad.js';
import { DRUM_BANKS, patternBars, BASS_PATTERNS, BASS_STEPS } from './patterns.js';
import { ATMOS_PADS } from './atmos.js';
import { BASS_PATCHES } from './bass.js';
import { LEAD_PATCHES, ARP_PATTERNS } from './lead.js';

// ---- Layout -----------------------------------------------------------------
// Quadrants (rows 0–3 are the top half, cols 0–3 the left half):
//   Atmos | Lead
//   Drums | Bass
//
// Atmos: top 8 pads = chords (one at a time), bottom 8 = layers (stack freely).
//   Press = on (and sweeps open while held). Tap a playing pad = off.
//   Bass and atmos pads both brighten the longer they're held.
// Lead: an arpeggiator. Top 8 pads = chords (same as atmos; press = arp plays it,
//   hold = brighter, tap = stop; atmos chord pads also steer it while it runs),
//   then 4 arp patterns, then RATE / OCT / GATE / ECHO.
// Drums: 16 loop pads per bank (js/patterns.js); round button 4 flips AMEN / MACHINE.
// Bass: 16 notes of the scale, bottom-left lowest. With a bass pattern on (side F),
//   a pad sets the pattern's note instead and latches; tap it again to stop.
// Top round buttons: 1 play/stop, 2 tempo −, 3 tempo +, 4 drum bank.
// Side buttons: A atmos LFO, B atmos all off, C lead LFO, D lead patch, F bass pattern (off → 8THS → … → off),
//   G bass LFO (LFOs: off → slow → fast), H bass patch (BRASS → PLUCK → REESE → FM).

const quadrantOf = (row, col) => (row < 4 ? (col < 4 ? 'atmos' : 'lead') : (col < 4 ? 'drums' : 'bass'));

// Within a 4x4 quadrant, pad 0 is bottom-left, counting left-to-right then upward (MPC-style).
const padIndex = (row, col) => (3 - (row % 4)) * 4 + (col % 4);

// Drum and atmos pads are numbered in reading order: top-left of the quadrant is 0.
const atmosIndex = (row, col) => row * 4 + col;
const leadIndex = (row, col) => row * 4 + col - 4;
const TAP = 300; // ms: a press shorter than this on a playing atmos pad turns it off

const SIDE = { atmosLfo: 0, atmosOff: 1, leadLfo: 2, leadPatch: 3, bassPattern: 5, bassLfo: 6, bassPatch: 7 };
const PATCH_COLORS = [COLOR.green, COLOR.amber, COLOR.red, COLOR.yellow]; // side H, per bass patch
// Patterns have a global id: bank * 16 + pad.
const drumId = (row, col) => state.bank * 16 + (row - 4) * 4 + col;
const patternAt = (id) => (id === null || id === undefined ? null : DRUM_BANKS[id >> 4]?.pads[id & 15] ?? null);

const BPM = { min: 60, max: 140, step: 5, start: 80 };

// A natural minor from A1. Key/scale selection comes later (one global setting).
const SCALE = [0, 2, 3, 5, 7, 8, 10];
const ROOT_HZ = 55; // A1
const LEAD_ROOT_HZ = 220; // arp chords sit an octave above the atmos voicings (A3)
const LEAD_SETTINGS = ['RATE', 'OCT', 'GATE', 'ECHO']; // lead pads 12–15
const NOTE_NAMES = ['A', 'A#', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#'];
const degreeSemis = (d) => { const n = SCALE.length, o = Math.floor(d / n); return SCALE[d - o * n] + 12 * o; };
const degreeHz = (d) => ROOT_HZ * 2 ** (degreeSemis(d) / 12);
const degreeName = (d) => NOTE_NAMES[degreeSemis(d) % 12];

const TOP = { play: 0, slower: 1, faster: 2, bank: 3 };
const TOP_LABELS = ['▶', '−', '+', 'B', '5', '6', '7', '8'];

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
KEYMAP.set('Enter', { type: 'top', col: TOP.bank });
KEYMAP.set('KeyP', { type: 'side', row: SIDE.bassPattern });
KEYMAP.set('KeyO', { type: 'side', row: SIDE.bassPatch });

// ---- State --------------------------------------------------------------------
const state = {
  bpm: BPM.start,
  bank: 0,            // which drum bank the pads show (0 AMEN, 1 MACHINE)
  playing: false,
  beatFlash: false,  // true for the first 16th of each beat
  blink: false,      // toggles every 8th, for queued loop pads
  position: null,    // { bar, beat } of what you're hearing
  loop: {
    active: null,      // pattern id (bank * 16 + pad), or null
    queued: undefined, // undefined = no change pending, null = stop, n = switch to n
    startBar: 0,
  },
  held: new Set(),     // buttonKeys currently held (Launchpad, mouse or keyboard)
  atmos: {
    chord: null,         // index into ATMOS_PADS, or null
    layers: new Set(),   // indexes into ATMOS_PADS
    press: new Map(),    // pad index → { at, wasOn } for the press in progress
  },
  lfo: { atmos: 0, bass: 0, lead: 0 }, // 0 off, 1 slow, 2 fast
  lead: {
    chord: null,       // index into ATMOS_PADS (0–7), or null = arp off
    pattern: 0,        // index into ARP_PATTERNS
    rate: 1,           // 1 = 16ths, 2 = 8ths
    octaves: 1,        // 1–3
    long: false,       // gate: short and punchy, or long and smooth
    echo: true,
    patch: 0,          // index into LEAD_PATCHES
    press: new Map(),  // chord pad → { at, wasOn }
  },
  bassPatch: 0,              // index into BASS_PATCHES
  bassSeq: { pattern: 0, root: null }, // pattern: 0 off, n = BASS_PATTERNS[n - 1]; root: pad index
};

let engine = null;
let clock = null;

const els = {
  device: document.getElementById('device'),
  start: document.getElementById('start'),
  midi: document.getElementById('status-midi'),
  amen: document.getElementById('status-amen'),
  bpm: document.getElementById('bpm'),
  pos: document.getElementById('position'),
  loop: document.getElementById('loop'),
  bank: document.getElementById('bank'),
  latency: document.getElementById('status-latency'),
  bassPatch: document.getElementById('bass-patch'),
  bassPattern: document.getElementById('bass-pattern'),
  lead: document.getElementById('status-lead'),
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
      case TOP.bank: return state.bank === 0 ? COLOR.amber : COLOR.red;
      default: return COLOR.off;
    }
  }
  if (b.type === 'side') {
    const lfoLed = (mode, dim, bright) => [COLOR.off, dim, bright][mode];
    if (b.row === SIDE.atmosLfo) return lfoLed(state.lfo.atmos, COLOR.amberDim, COLOR.amber);
    if (b.row === SIDE.atmosOff) return atmosAnyOn() ? COLOR.redDim : COLOR.off;
    if (b.row === SIDE.bassLfo) return lfoLed(state.lfo.bass, COLOR.greenDim, COLOR.green);
    if (b.row === SIDE.bassPatch) return PATCH_COLORS[state.bassPatch];
    if (b.row === SIDE.leadLfo) return lfoLed(state.lfo.lead, COLOR.redDim, COLOR.red);
    if (b.row === SIDE.leadPatch) return PATCH_COLORS[state.lead.patch];
    if (b.row === SIDE.bassPattern) {
      const n = state.bassSeq.pattern;
      return n ? PATCH_COLORS[(n - 1) % PATCH_COLORS.length] : COLOR.off;
    }
    return COLOR.off;
  }

  const q = quadrantOf(b.row, b.col);
  if (q === 'atmos') {
    // Chords amber, layers red. Bright = on, yellow = being held.
    const i = atmosIndex(b.row, b.col);
    const isChord = !!ATMOS_PADS[i].chord;
    if (held) return COLOR.yellow;
    if (atmosPadOn(i)) return isChord ? COLOR.amber : COLOR.red;
    return isChord ? COLOR.amberDim : COLOR.redDim;
  }
  if (q === 'drums') {
    // Amen pads are amber, drum-machine pads red. Lit = playing, blinking = waiting for the bar.
    const i = drumId(b.row, b.col);
    const pattern = patternAt(i);
    if (!pattern) return COLOR.off;
    const amen = pattern.type !== 'machine';
    const { active, queued } = state.loop;
    const pending = queued === i || (queued !== undefined && active === i);
    if (pending) return state.blink ? (amen ? COLOR.amber : COLOR.red) : COLOR.off;
    if (active === i) return amen ? COLOR.amber : COLOR.red;
    return amen ? COLOR.amberDim : COLOR.redDim;
  }
  if (q === 'bass') {
    if (held || state.bassSeq.root === padIndex(b.row, b.col)) return COLOR.green;
    return padIndex(b.row, b.col) % SCALE.length === 0 ? ROOT_GREEN : COLOR.greenDim;
  }
  if (q === 'lead') {
    // Chords green (bright = the arp is playing it), patterns red, settings amber.
    const i = leadIndex(b.row, b.col);
    const L = state.lead;
    if (i < 8) return held ? COLOR.yellow : L.chord === i ? COLOR.green : COLOR.greenDim;
    if (i < 12) return L.pattern === i - 8 ? COLOR.red : COLOR.redDim;
    const on = [L.rate === 2, L.octaves > 1, L.long, L.echo][i - 12];
    if (i === 13 && L.octaves === 3) return COLOR.yellow;
    return on ? COLOR.amber : COLOR.amberDim;
  }
  return COLOR.off;
}

const atmosPadOn = (i) => (ATMOS_PADS[i].chord ? state.atmos.chord === i : state.atmos.layers.has(i));
const atmosAnyOn = () => state.atmos.chord !== null || state.atmos.layers.size > 0;

const ALL_BUTTONS = [
  ...Array.from({ length: 8 }, (_, col) => ({ type: 'top', col })),
  ...Array.from({ length: 64 }, (_, i) => ({ type: 'grid', row: i >> 3, col: i & 7 })),
  ...Array.from({ length: 8 }, (_, row) => ({ type: 'side', row })),
];

function render() {
  for (const b of ALL_BUTTONS) launchpad.setLed(b, ledFor(b));
  els.bpm.textContent = state.bpm;
  els.pos.textContent = state.playing && state.position
    ? `${state.position.bar + 1}.${state.position.beat + 1}` : '—';
  const { active, queued } = state.loop;
  let loopText = active === null ? 'off' : patternAt(active).label;
  if (queued !== undefined) loopText += ` → ${queued === null ? 'off' : patternAt(queued).label}`;
  els.loop.textContent = loopText;
  els.bassPatch.textContent = BASS_PATCHES[state.bassPatch].name;
  const L = state.lead;
  els.lead.textContent = `${L.chord === null ? 'off' : ATMOS_PADS[L.chord].label} · ${ARP_PATTERNS[L.pattern].name} · ${LEAD_PATCHES[L.patch].name} · ${L.rate === 1 ? '16ths' : '8ths'}, ${L.octaves} oct, ${L.long ? 'long' : 'short'}, echo ${L.echo ? 'on' : 'off'}`;
  const seq = state.bassSeq;
  els.bassPattern.textContent = seq.pattern ? `${BASS_PATTERNS[seq.pattern - 1].name}${seq.root === null ? ' (press a bass pad)' : ` on ${degreeName(seq.root)}`}` : 'off (live)';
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
  if (q === 'drums') return patternAt(drumId(b.row, b.col))?.label ?? '';
  if (q === 'bass') return degreeName(padIndex(b.row, b.col));
  if (q === 'atmos') return ATMOS_PADS[atmosIndex(b.row, b.col)].label;
  if (q === 'lead') {
    const i = leadIndex(b.row, b.col);
    if (i < 8) return ATMOS_PADS[i].label;
    if (i < 12) return ARP_PATTERNS[i - 8].name;
    const L = state.lead;
    return [L.rate === 1 ? '16TH' : '8TH', `OCT${L.octaves}`, L.long ? 'LONG' : 'SHRT', 'ECHO'][i - 12];
  }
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
      el.append(Object.assign(document.createElement('span'), { textContent: label }));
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

// Drum pad labels change with the bank; lead setting labels show their value.
function refreshLabels() {
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const b = { type: 'grid', row, col };
      const el = padEls.get(buttonKey(b));
      const label = padLabel(b);
      el.querySelector('span').textContent = label;
      el.setAttribute('aria-label', `${quadrantOf(row, col)} ${label || 'empty pad'}`);
    }
  }
  els.bank.textContent = DRUM_BANKS[state.bank].name;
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
  if (loop.active !== null) {
    const pattern = patternAt(loop.active);
    const patternBar = (bar - loop.startBar) % patternBars(pattern);
    // Amen and chop patterns are scheduled a whole bar at a time.
    if (pattern.type === 'amen') {
      if (step === 0) engine.playAmenBar(pattern.bars[patternBar], time, state.bpm);
    } else if (pattern.type === 'chop') {
      if (step === 0) engine.playChopBar(pattern.bars[patternBar], time, state.bpm);
    } else {
      for (const [sound, track] of Object.entries(pattern.tracks)) {
        engine.kit.play(sound, track[(patternBar * 16 + step) % track.length], time);
      }
    }
  }
  engine.atmos.onStep(step, time);
  playBassStep(bar * 16 + step, time);
  playArpStep(bar * 16 + step, time);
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

// Bass pattern generator: one note per non-rest step, held through any '-' after it.
function playBassStep(n, time) {
  const { pattern, root } = state.bassSeq;
  if (!pattern || root === null) return;
  const { steps, gate } = BASS_PATTERNS[pattern - 1];
  const i = n % steps.length;
  const ch = steps[i];
  if (!(ch in BASS_STEPS)) return;
  let len = 1;
  while (len < steps.length && steps[(i + len) % steps.length] === '-') len++;
  const degree = Math.max(0, root + BASS_STEPS[ch]);
  engine.bass.playNote(degreeHz(degree), time, len * (60 / state.bpm / 4) * gate);
}

// Arpeggiator: on every pulse (16th or 8th), the next chord tone in the pattern.
// It counts from the clock, so changing chord never breaks the pulse.
function playArpStep(n, time) {
  const L = state.lead;
  if (L.chord === null || n % L.rate) return;
  const chord = [...ATMOS_PADS[L.chord].chord].sort((a, b) => a - b);
  const tones = [];
  for (let o = 0; o < L.octaves; o++) tones.push(...chord.map((s) => s + 12 * o));
  const semis = tones[ARP_PATTERNS[L.pattern].index(n / L.rate, tones.length)];
  const pulse = (60 / state.bpm / 4) * L.rate;
  engine.lead.playNote(LEAD_ROOT_HZ * 2 ** (semis / 12), time, pulse * (L.long ? 0.95 : 0.5));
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
  state.bassSeq.root = null;
  state.lead.chord = null;
  state.beatFlash = false;
  render();
}

function setTempo(bpm) {
  state.bpm = Math.min(BPM.max, Math.max(BPM.min, bpm));
  if (clock) clock.bpm = state.bpm;
  engine?.setTempo(state.bpm);
}

// Loop pads take effect on the next bar line, so they always land in time.
function pressLoop(i) {
  if (!patternAt(i)) return; // empty pad
  const loop = state.loop;
  if (loop.queued === i) loop.queued = undefined;          // cancel a pending switch
  else if (loop.active === i && loop.queued === undefined) loop.queued = null; // stop at next bar
  else loop.queued = i;
  if (!state.playing) play();
}

// Lead pads. Chords work like atmos pads: press = the arp plays it (starting the
// clock if needed), hold = brighter, quick tap on the playing chord = stop.
function pressLead(i, pressed) {
  const L = state.lead;
  if (i < 8) {
    if (pressed) {
      L.press.set(i, { at: performance.now(), wasOn: L.chord === i });
      L.chord = i;
      engine.lead.holdStart();
      if (!state.playing) play();
      return;
    }
    const press = L.press.get(i);
    L.press.delete(i);
    if (!L.press.size) engine.lead.holdEnd();
    if (press?.wasOn && performance.now() - press.at < TAP && L.chord === i) L.chord = null;
    return;
  }
  if (!pressed) return;
  if (i < 12) L.pattern = i - 8;
  else if (i === 12) L.rate = L.rate === 1 ? 2 : 1;
  else if (i === 13) L.octaves = (L.octaves % 3) + 1;
  else if (i === 14) L.long = !L.long;
  else if (i === 15) engine.lead.setEcho((L.echo = !L.echo));
  refreshLabels();
}

// Atmos pads: press turns a pad on and sweeps it open while held; release eases
// it back. A quick tap on a pad that was already playing turns it off.
function pressAtmos(i, pressed) {
  const pad = ATMOS_PADS[i];
  const key = pad.chord ? 'chord' : pad.layer;
  const a = state.atmos;
  if (pressed) {
    const wasOn = atmosPadOn(i);
    a.press.set(i, { at: performance.now(), wasOn });
    if (!wasOn) {
      if (pad.chord) {
        engine.atmos.chord(pad.chord);
        a.chord = i;
        if (state.lead.chord !== null) state.lead.chord = i; // the arp follows atmos chords
      } else {
        engine.atmos.layer(pad.layer, true);
        a.layers.add(i);
      }
    }
    engine.atmos.holdStart(key);
    return;
  }
  const press = a.press.get(i);
  a.press.delete(i);
  engine.atmos.holdEnd(key);
  if (press?.wasOn && performance.now() - press.at < TAP && atmosPadOn(i)) {
    if (pad.chord) {
      engine.atmos.chord(null);
      a.chord = null;
    } else {
      engine.atmos.layer(pad.layer, false);
      a.layers.delete(i);
    }
  }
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
      if (b.col === TOP.bank) {
        state.bank = (state.bank + 1) % DRUM_BANKS.length;
        refreshLabels();
      }
    } else if (b.type === 'side' && b.pressed) {
      if (b.row === SIDE.atmosLfo) {
        state.lfo.atmos = (state.lfo.atmos + 1) % 3;
        engine.atmos.setLfo(state.lfo.atmos);
      }
      if (b.row === SIDE.bassLfo) {
        state.lfo.bass = (state.lfo.bass + 1) % 3;
        engine.bass.setLfo(state.lfo.bass);
      }
      if (b.row === SIDE.bassPattern) {
        const seq = state.bassSeq;
        seq.pattern = (seq.pattern + 1) % (BASS_PATTERNS.length + 1);
        if (!seq.pattern) seq.root = null;
      }
      if (b.row === SIDE.leadLfo) {
        state.lfo.lead = (state.lfo.lead + 1) % 3;
        engine.lead.setLfo(state.lfo.lead);
      }
      if (b.row === SIDE.leadPatch) {
        state.lead.patch = (state.lead.patch + 1) % LEAD_PATCHES.length;
        engine.lead.setPatch(state.lead.patch);
      }
      if (b.row === SIDE.bassPatch) {
        state.bassPatch = (state.bassPatch + 1) % BASS_PATCHES.length;
        engine.bass.setPatch(state.bassPatch);
      }
      if (b.row === SIDE.atmosOff) {
        engine.atmos.allOff();
        state.atmos.chord = null;
        state.atmos.layers.clear();
      }
    } else if (b.type === 'grid') {
      const q = quadrantOf(b.row, b.col);
      if (q === 'drums' && b.pressed) pressLoop(drumId(b.row, b.col));
      if (q === 'atmos') pressAtmos(atmosIndex(b.row, b.col), b.pressed);
      if (q === 'lead') pressLead(leadIndex(b.row, b.col), b.pressed);
      if (q === 'bass' && state.bassSeq.pattern) {
        // Pattern mode: pads latch the pattern's note; tap the playing one to stop.
        const index = padIndex(b.row, b.col);
        const seq = state.bassSeq;
        if (b.pressed) {
          seq.root = seq.root === index ? null : index;
          if (!state.playing) play();
        }
      } else if (q === 'bass') {
        const index = padIndex(b.row, b.col);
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
  await engine.init();
  clock = new Clock(engine.ctx, onStep);
  engine.setTempo(state.bpm);
  engine.atmos.onAutoOff = (layer) => { // RISE ends by itself after 4 bars
    state.atmos.layers.delete(ATMOS_PADS.findIndex((p) => p.layer === layer));
    render();
  };
  document.body.classList.add('started');

  setStatus(els.amen, 'Loading…');
  engine.loadAmen('samples/amen.wav')
    .then(() => setStatus(els.amen, `Loaded: 4 bars, ${engine.amenBpm.toFixed(1)} BPM original`, true))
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
