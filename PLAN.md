# Cyberwitch Groovebox — Plan

**Vision:** a live-performance groovebox in the browser, built around a
Novation Launchpad Mini (MK2, red/green/amber LEDs). Dark 80s synths —
Terminator-style brass and drones, Gunship-style leads — over a slowed amen.

## Decisions

- **Tech:** one web page, plain JavaScript, Web Audio + Web MIDI. No build step.
  Google Chrome (`.deb`) on Xubuntu — snap Chromium can't do Web MIDI.
  Hosted on GitHub Pages.
- **Pads play live** (v0.0 test: latency is fine for finger drumming on wired
  speakers; Bluetooth is too laggy). Loop launches snap to the next bar, as on
  any groovebox.
- **Playable without a Launchpad:** on-screen 8×8 grid that mirrors the
  Launchpad's LEDs; mouse and keyboard work too.
- **Global:** 4/4 time, 80 BPM default (range 60–140), one key and scale for
  everything (default A minor pentatonic; more keys/scales later).
- **Modulation (no pots):**
  - **Hold:** the longer you hold a pad, the further the filter/sweep goes;
    release eases it back.
  - **Slow LFO:** toggled per quadrant, keeps sounds moving on their own.
- **Drums:** the real amen break (`samples/amen.wav`), played **tape-style only**
  (slower = lower, like a record). Slice mode was tried and dropped — it sounded
  bad. Bar and hit positions are measured from the audio; `samples/amen.mid`
  turned out not to match this recording.
- **Drums are for loops, not finger drumming:** the aim is to let beats run
  while jamming on the synths.

## Layout (bottom rows are nearest your hands)

|            | Left   | Right |
|------------|--------|-------|
| **Top**    | Atmos  | Lead  |
| **Bottom** | Drums  | Bass  |

- **Drums:** top row of the quadrant loops amen bars 1–4 / the full break;
  other pads fire single slices.
- **Bass:** 16 scale notes, mono synth with glide, saw + filter.
- **Atmos:** pads latch drones on/off; hold to sweep.
- **Lead:** Gunship-style arpeggiator — a steady 16th pulse; pads change the
  chord under it.
- **Round buttons:** top 1–8 global (play/stop, tempo −/+, key, scale,
  slice/tape). Side A–H per quadrant (LFO on/off, mute).

## Milestones

- [x] **v0.0 — latency test:** Launchpad connects; pad press makes a sound and
      lights up. **Decided:** pads play live.
- [ ] **v0.1 — shareable 🎯:** drums (amen loops + slices) and bass, play/stop,
      tempo, on-screen grid, live GitHub Pages link.
- [ ] **v0.2:** atmos quadrant, hold gesture, slow LFO.
- [ ] **v0.3:** lead quadrant with Gunship-style arpeggiator → all four quadrants.

## Ideas parking lot

New ideas go here, not into the current milestone.

- Recording output to a file
- Saving / loading setups
- Odd meters (13/16, Terminator-style)
- Use the groove in `samples/amen.mid` to trigger a different (synthesised) drum kit
- Dedicated finger-drumming mode
- Gated reverb
- Support for the newer RGB Launchpad (Mini MK3)
