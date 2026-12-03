// Launchpad Mini (MK1/MK2 — the pre-RGB models) over Web MIDI.
//
// Protocol (Novation "Launchpad Programmer's Reference", X-Y layout):
//   - 8x8 grid + side buttons A–H are notes: note = row * 16 + col
//     (row 0 = top, col 0 = left, col 8 = the round side button on that row).
//   - Top round buttons 1–8 are CC 104–111.
//   - Press = velocity 127, release = velocity 0.
//   - LED colour is sent as the velocity: 16 * green + red + 12,
//     where red and green are brightness 0–3 and 12 sets the "copy + clear" flags.
//   - CC 0 value 0 resets the device (all LEDs off, X-Y layout).

const led = (red, green) => 16 * green + red + 12;

export const COLOR = {
  off: led(0, 0),
  redDim: led(1, 0),
  red: led(3, 0),
  greenDim: led(0, 1),
  green: led(0, 3),
  amberDim: led(1, 1),
  amber: led(3, 3),
  yellow: led(2, 3),
};

// A button is { type: 'grid', row, col } | { type: 'side', row } | { type: 'top', col }.
export const buttonKey = (b) =>
  b.type === 'grid' ? `g${b.row}${b.col}` : b.type === 'side' ? `s${b.row}` : `t${b.col}`;

export function decode([status, d1, d2]) {
  const kind = status & 0xf0;
  if (kind === 0x90 || kind === 0x80) {
    const row = d1 >> 4;
    const col = d1 & 0x0f;
    if (row > 7 || col > 8) return null;
    const pressed = kind === 0x90 && d2 > 0;
    return col === 8 ? { type: 'side', row, pressed } : { type: 'grid', row, col, pressed };
  }
  if (kind === 0xb0 && d1 >= 104 && d1 <= 111) {
    return { type: 'top', col: d1 - 104, pressed: d2 > 0 };
  }
  return null;
}

export function encode(b, color) {
  if (b.type === 'top') return [0xb0, 104 + b.col, color];
  return [0x90, b.row * 16 + (b.type === 'side' ? 8 : b.col), color];
}

const RESET = [0xb0, 0x00, 0x00];

// Holds LED state and keeps the hardware and any listeners (the on-screen grid) in sync.
export class Launchpad {
  constructor({ onButton, onLed, onStatus }) {
    this.onButton = onButton; // (button, timeStamp) => void
    this.onLed = onLed;       // (button, color) => void
    this.onStatus = onStatus; // (text, connected) => void
    this.leds = new Map();
    this.input = null;
    this.output = null;
    this.access = null;
  }

  async connect() {
    if (!navigator.requestMIDIAccess) {
      this.onStatus('This browser has no Web MIDI — use Chromium', false);
      return;
    }
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
    } catch (err) {
      this.onStatus(err.name === 'NotAllowedError'
        ? 'MIDI permission refused — allow it via the icon in the address bar, then reload'
        : `The browser couldn't start MIDI (${err.name}). On Ubuntu this usually means `
          + 'snap Chromium, which is sandboxed away from MIDI devices — see the README', false);
      return;
    }
    this.access.onstatechange = () => this.scan();
    this.scan();
  }

  scan() {
    const find = (ports) => [...ports.values()].find(
      (p) => /launchpad/i.test(p.name) && p.state === 'connected');
    const input = find(this.access.inputs);
    const output = find(this.access.outputs);

    if (input !== this.input) {
      if (this.input) this.input.onmidimessage = null;
      this.input = input || null;
      if (this.input) {
        this.input.onmidimessage = (e) => {
          const b = decode(e.data);
          if (b) this.onButton(b, e.timeStamp);
        };
      }
    }
    if (output !== this.output) {
      this.output = output || null;
      if (this.output) {
        this.output.send(RESET);
        // Push the current state back to the freshly connected device.
        for (const [, { button, color }] of this.leds) this.output.send(encode(button, color));
      }
    }

    if (this.input) {
      this.onStatus(`Connected: ${this.input.name}`, true);
    } else {
      const names = [...this.access.inputs.values()].map((p) => p.name);
      this.onStatus(names.length
        ? `No Launchpad found (MIDI inputs: ${names.join(', ')})`
        : 'No MIDI devices found — plug in the Launchpad', false);
    }
  }

  setLed(button, color) {
    const key = buttonKey(button);
    const prev = this.leds.get(key);
    if (prev && prev.color === color) return;
    this.leds.set(key, { button, color });
    if (this.output) this.output.send(encode(button, color));
    this.onLed(button, color);
  }
}
