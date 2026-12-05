# Cyberwitch Groovebox

A browser groovebox for the Novation Launchpad Mini (MK2): dark 80s synths over
a slowed amen break. See [PLAN.md](PLAN.md) for the roadmap.

**Current version: v0.3** — all four quadrants. Drum loops in two banks (the amen as recorded and
chopped, plus a synthesised 80s drum machine), a synth bass in A minor (four
patches, with a pattern generator for driving dark-synth/goth basslines), and an atmos section: chord pads and stackable drones/textures that
sweep open the longer you hold them, with slow LFOs on the side buttons, and a
Gunship-style arpeggiator lead whose chords you change under a steady pulse.
The page explains the controls; it also works with mouse and keyboard.

## Running it

It needs a local web server (browsers won't load the audio files or JS modules
from a plain `file://` page). From the project folder:

```bash
python3 serve.py
```

(`serve.py` is Python's built-in server with browser caching turned off, so a
`git pull` always shows up on the next reload. `python3 -m http.server 8000`
also works, but then press **Ctrl+Shift+R** after pulling.)

Then open <http://localhost:8000> in **Chromium**, plug in the Launchpad, click
**Start**, and allow MIDI access when asked.

## Troubleshooting

- **Page shows the title but no grid, or new features are missing after a
  `git pull`:** Chrome is mixing new files with stale cached ones. Press
  **Ctrl+Shift+R** (or, with DevTools open, right-click reload → "Empty cache
  and hard reload"). Running `python3 serve.py` instead of `http.server`
  prevents it.
- **"The browser couldn't start MIDI (InvalidStateError)":** you're almost
  certainly running the **snap** version of Chromium (check with
  `snap list chromium`), which can't reach MIDI devices. Try
  `sudo snap connect chromium:alsa` and restart Chromium; if that doesn't fix
  it, install a non-snap browser such as Google Chrome's `.deb` from
  google.com/chrome.
- **"No MIDI devices found":** check Linux can see the Launchpad with
  `amidi -l` (from the `alsa-utils` package). If it's listed there but not in
  the browser, Chromium may be a snap without MIDI access;
  `snap connections chromium` shows what it's allowed to reach.
- **Drums silent, "Couldn't load samples/amen.wav":** make sure
  you opened the `localhost` address, not the `index.html` file directly.

## Files

- `index.html`, `style.css` — the page
- `serve.py` — local web server with caching off
- `js/main.js` — layout, controls, LEDs
- `js/patterns.js` — the drum patterns, two banks of 16 (plain data: edit to make your own)
- `js/amen.js` — measured bar and hit positions in the amen recording
- `js/audio.js` — master bus, amen playback
- `js/bass.js` — bass synth and its four patches; `js/ladder-worklet.js` — its Moog-style ladder filter
- `js/drumsynth.js` — synthesised drum kit and its gated reverb
- `js/atmos.js` — atmos chords and layers
- `js/lead.js` — lead synth patches and arpeggiator patterns
- `js/fx.js` — shared hall reverb and tempo-synced echo
- `js/util.js` — small audio helpers
- `js/clock.js` — tempo clock; `js/launchpad.js` — Launchpad MIDI protocol
- `samples/amen.wav` — the amen break (4 bars, ~138 BPM, break ends at 6.957 s)
- `samples/amen.mid` — a 45-slice map of the amen (doesn't line up with this
  recording, so it's unused for now)
