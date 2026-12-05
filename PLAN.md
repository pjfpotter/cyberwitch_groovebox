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
  everything (default A natural minor; pentatonic was tried and dropped; more keys/scales later).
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

- **Drums:** 16 loop pads per bank (defined in `js/patterns.js`); round
  button 4 flips banks.
  - **AMEN:** the break as recorded (full, bars 1/3/4), then chopped
    patterns built the Five Dot Loft way: a kick/snare template filled with
    single amen hits, each starting exactly on its 16th (P1–P10, HALF, FILL).
  - **MACHINE:** synthesised 80s drum machine (8 patterns, 8 free pads).
  - Loops switch on the next bar.
- **Bass:** 16 scale notes, mono synth with glide through a Moog-style ladder
  filter (AudioWorklet); four patches on side button H: BRASS, PLUCK, REESE, FM.
  Pattern generator on side button F: 8 driving patterns (8ths, 16ths, octaves,
  gallop, 3-3-2…); a pad latches the pattern's note (`BASS_PATTERNS` in `js/patterns.js`).
- **Atmos:** top 8 pads are chords (Am C Dm Em F G Asus E, one at a time,
  detuned-saw brass pad); bottom 8 are stackable layers: SUB, DRONE,
  STRINGS (follows the chord), METAL, SWEEP (auto filter sweep), CHOIR (vowel pad), BELLS (random notes in
  key), RISE (4-bar noise riser). Press = on, hold = sweep open, tap = off.
- **Lead:** Gunship-style arpeggiator — a steady pulse; pads change the chord
  under it. Top 8 pads: the atmos chords (atmos chord pads steer it too while
  it runs). Row 3: UP, UPDN, PEDL, SKIP. Row 4: 16TH/8TH, OCT1–3, SHRT/LONG,
  ECHO. Side C lead LFO, D lead patch (GHOST, JUNO, GLASS, SOFT).
- **Round buttons:** top 1–4: play/stop, tempo −/+, drum bank (5–8 free:
  key/scale later). Side: A atmos LFO, B atmos all off, C lead LFO, D lead patch,
  G bass LFO,
  F bass pattern, H bass patch (LFOs cycle off → slow → fast).
- **Shared effects:** hall reverb and a tempo-synced dotted-8th echo.

## Milestones

- [x] **v0.0 — latency test:** Launchpad connects; pad press makes a sound and
      lights up. **Decided:** pads play live.
- [x] **v0.1 — jam-ready 🎯:** drums (16 loops: amen + re-edits + drum
      machine) and bass, play/stop, tempo, on-screen grid.
- [x] **v0.2:** atmos quadrant, hold gesture, slow LFOs; new bass synth (ladder
      filter, 4 patches) and bass pattern generator.
- [x] **v0.3:** lead quadrant with Gunship-style arpeggiator → all four
      quadrants. **The instrument is complete.** 🎉
- [ ] **Share it:** live GitHub Pages link — whenever you're ready (not blocking
      any milestone).

## Ideas parking lot

New ideas go here, not into the current milestone.

- Recording output to a file
- Saving / loading setups
- Odd meters (13/16, Terminator-style)
- Use the groove in `samples/amen.mid` to trigger a different (synthesised) drum kit
- Reversed amen slices (the video uses them for variety)
- More breaks from your own WAVs, measured like the amen
- Dedicated finger-drumming mode
- Gated reverb
- Support for the newer RGB Launchpad (Mini MK3)
- Playable lead melody (notes, not just the arp)
- Port a real open-source synth to the browser (e.g. OB-Xd or Dexed as WebAssembly)
