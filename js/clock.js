// Sample-accurate 16th-note clock using the "lookahead" pattern:
// a timer wakes up often and schedules any steps that fall in the next ~120 ms
// at exact AudioContext times. The timer runs in a Worker so it isn't throttled
// as hard as page timers when the tab is in the background.

const LOOKAHEAD = 0.12; // seconds scheduled ahead
const INTERVAL = 25;    // ms between timer wakeups

const workerSource = `let t; onmessage = (e) => { clearInterval(t); if (e.data) t = setInterval(() => postMessage(0), ${INTERVAL}); };`;

export class Clock {
  // onStep({ step, bar, time }) is called once per 16th note, slightly ahead of time.
  constructor(ctx, onStep) {
    this.ctx = ctx;
    this.onStep = onStep;
    this.bpm = 80;
    this.running = false;
    this.worker = new Worker(URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' })));
    this.worker.onmessage = () => this.tick();
  }

  get secondsPerStep() { return 60 / this.bpm / 4; }

  start() {
    if (this.running) return;
    this.running = true;
    this.step = 0;
    this.bar = 0;
    this.next = this.ctx.currentTime + 0.05;
    this.tick();
    this.worker.postMessage(true);
  }

  stop() {
    this.running = false;
    this.worker.postMessage(false);
  }

  tick() {
    if (!this.running) return;
    const horizon = this.ctx.currentTime + LOOKAHEAD;
    while (this.next < horizon) {
      this.onStep({ step: this.step, bar: this.bar, time: this.next });
      this.next += this.secondsPerStep;
      if (++this.step === 16) {
        this.step = 0;
        this.bar++;
      }
    }
  }
}
