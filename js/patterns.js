// Drum patterns for the 16 drum pads. Edit freely — this file is just data.
//
// Two kinds:
//
// 1. type: 'amen' — built from the amen recording. Each bar of the pattern is a
//    list of 16 sixteenth-note steps, each taken from [sourceBar, sourceStep]
//    of the break (bars 0–3, steps 0–15), or null for silence. Neighbouring
//    steps that follow on in the source play as one smooth chunk.
//
//    Amen bar 1 (source bar 0), step by step:
//      step:  0 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15
//      kick:  K . K . . . . . . . K  K  .  .  .  .
//      snare: . . . . S . . s . S .  .  S  .  .  S
//      ride on every even step.
//
// 2. type: 'machine' — the synthesised drum kit. One string per sound, one
//    character per 16th step: X = accent, x = normal, o = soft, . = rest.
//    16 characters = 1 bar, 32 = 2 bars.
//    Sounds: kick, snare (gated reverb), clap, chat (closed hat), ohat (open hat),
//    rim, clank (metallic hit), tom.

// steps(bar, from, n): n consecutive steps of a source bar.
const steps = (bar, from, n = 1) => Array.from({ length: n }, (_, i) => [bar, from + i]);
const wholeBar = (bar) => steps(bar, 0, 16);

const amen = (label, ...bars) => ({ type: 'amen', label, bars });
const machine = (label, tracks) => ({ type: 'machine', label, tracks });

// Pad order: top row of the drums quadrant first, left to right.
export const DRUM_PADS = [
  // Row 1: the break as recorded. (Bars 1 and 2 are identical, so bar 2 is skipped.)
  amen('FULL', wholeBar(0), wholeBar(1), wholeBar(2), wholeBar(3)),
  amen('BAR1', wholeBar(0)),
  amen('BAR3', wholeBar(2)),
  amen('BAR4', wholeBar(3)),

  // Row 2: re-edits of bar 1, built from its beats.
  // Half-time: kick on 1, snare on 3.
  amen('HALF', [...steps(0, 0, 4), ...steps(0, 8, 4), ...steps(0, 4, 4), ...steps(0, 8, 4)]),
  // 3+3+2 syncopation.
  amen('SYNC', [...steps(0, 0, 3), ...steps(0, 0, 3), ...steps(0, 4, 2),
    ...steps(0, 0, 3), ...steps(0, 4, 3), ...steps(0, 12, 2)]),
  // Double kick, double snare.
  amen('EDIT', [...steps(0, 0, 4), ...steps(0, 0, 4), ...steps(0, 4, 4), ...steps(0, 12, 4)]),
  // One bar straight, then a bar ending in a snare roll.
  amen('FILL', wholeBar(0), [...steps(0, 0, 8), ...steps(0, 12, 2), ...steps(0, 12, 2),
    ...steps(0, 12), ...steps(0, 12), ...steps(0, 12), ...steps(0, 12)]),

  // Row 3: drum machine.
  machine('PULS', { // driving four-on-the-floor
    kick: 'X...X...X...X...',
    snare: '....X.......X...',
    ohat: '..x...x...x...x.',
  }),
  machine('GATE', { // 80s backbeat, big gated snare
    kick: 'X.......X.x.....X.......X.....x.',
    snare: '....X.......X.......X.......X...',
    chat: 'x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.',
  }),
  machine('SLOW', { // half-time
    kick: 'X.........x.....',
    snare: '........X.......',
    chat: 'x.o.x.o.x.o.x.oo',
  }),
  machine('DRIV', { // darksynth drive
    kick: 'X.....X.X.....X.',
    snare: '....X.......X...',
    chat: 'xoxoxoxoxoxoxoxo',
  }),

  // Row 4: drum machine.
  machine('CLNK', { // metallic, Terminator-ish
    kick: 'X.....X...X.....',
    clank: 'X..x..X.x..x..x.',
    tom: '..............o.',
  }),
  machine('332', { // 3+3+2 kick march
    kick: 'X..X..X.X..X..X.',
    snare: '....X.......X...',
    rim: '..o.....o....o..',
  }),
  machine('AMBI', { // sparse, lots of space
    kick: 'X.........................x.....',
    rim: '..........o...............o.....',
    clap: '............................X...',
    chat: 'o.......o.......o.......o.......',
  }),
  machine('BRKS', { // the amen groove played on the drum machine
    kick: 'X.X.......XX....X.X.......X.....',
    snare: '....X..o.o..X..o....X..o.o....X.',
    chat: 'x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.',
  }),
];
