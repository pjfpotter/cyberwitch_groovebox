// Drum patterns, in two banks of 16 pads. Edit freely — this file is just data.
// Pad order: top-left of the drums quadrant first, reading left to right.
//
// Three kinds of pattern:
//
// 1. amen(label, bars) — whole bars of the break as recorded (bars 0–3).
//
// 2. chop(label, ...bars) — the break re-chopped from single hits, the way
//    Five Dot Loft's "Chopping the Amen Break" video does it: a simple
//    kick/snare template, filled with amen slices. One 16-character string
//    per bar, one character per 16th note:
//      K kick   k kick 2   S snare   s snare 2   g / h ghost snares
//      c ride   C kick + crash   . let the previous hit ring   - silence
//    Each hit starts exactly on its 16th and rings until the next hit
//    (or until its natural end in the recording, whichever comes first).
//    Counting the 16ths:  1 e + a 2 e + a 3 e + a 4 e + a
//                         0 1 2 3 4 5 6 7 8 9 . . . . . 15
//
// 3. machine(label, tracks) — the synthesised drum kit. One string per sound:
//    X accent, x normal, o soft, . rest. 16 characters = 1 bar, 32 = 2 bars.
//    Sounds: kick, snare (gated reverb), clap, chat (closed hat),
//    ohat (open hat), rim, clank (metallic), tom.

const amen = (label, bars) => ({ type: 'amen', label, bars });
const chop = (label, ...bars) => ({ type: 'chop', label, bars });
const machine = (label, tracks) => ({ type: 'machine', label, tracks });

export const DRUM_BANKS = [
  {
    name: 'AMEN',
    pads: [
      // Row 1: the break as recorded (bars 1 and 2 are identical, so no BAR2).
      amen('FULL', [0, 1, 2, 3]),
      amen('BAR1', [0]),
      amen('BAR3', [2]),
      amen('BAR4', [3]),

      // Rows 2–4: chopped. P1–P10 follow the video's ten templates.
      //                        1   2   3   4
      chop('P1', 'K.c.S.cgc.k.s.c.'), // two-step: kicks 1, 3+; snares 2, 4
      chop('P2', 'K.c.S.k.c.k.s.cg'), // + kick on 2+ ("rolling")
      chop('P3', 'C...S.k.c.k.s.k.'), // kick-crash on 1, kicks 2+ 3+ 4+
      chop('P4', 'K.k.S.k.g.k.s.cg'), // kicks 1, 1+, 2+, 3+
      chop('P5', 'C...S..g.gc.s.cg'), // one kick-crash up front, ghosts
      chop('P6', 'K.c.S..Sc.c.s.k.'), // extra snare on 2a, kick on 4+
      chop('P7', 'K.c.S.k.c.k.s..S'), // snare on the last 16th pushes forward
      chop('P8', 'K.k.S.c.c.s.c.cg'), // second snare moved to 3+
      chop('P9', 'K.c.S.c.k.s.c.cg'), // kick moved to 3, snare 3+
      chop('P10', 'K.c.S.k.c.s.c.k.'), // kicks 1, 2+, 4+; snares 2, 3+
      chop('HALF', 'K.c.c.c.S.c.c.hg'), // half-time: kick 1, snare 3
      chop('FILL', 'K.c.S.cgc.k.s.c.', 'K.c.S.c.gShSsSss'), // two-step, then a snare roll
    ],
  },
  {
    name: 'MACHINE',
    pads: [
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
      // Pads 9–16 of this bank are free for more patterns.
    ],
  },
];

export const patternBars = (p) => (p.type === 'machine'
  ? Math.max(...Object.values(p.tracks).map((t) => t.length)) / 16
  : p.bars.length);

// ---- Bass patterns ------------------------------------------------------------
// Side button F (or P on the keyboard) picks one; then a bass pad sets the note
// the pattern plays from, and it keeps running on the clock until you tap that
// pad again. Press another pad to move it (it changes on the next 16th).
//
// One character per 16th (16 = 1 bar, 32 = 2 bars), in scale steps from the pad:
//   R the pad's note   m a third up   f a fifth up   o an octave up
//   b one step below   - keep holding the previous note   . rest
// gate = how much of each note's length actually sounds (short = punchy).
export const BASS_STEPS = { R: 0, m: 2, f: 4, o: 7, b: -1 };

export const BASS_PATTERNS = [
  { name: '8THS', steps: 'R.R.R.R.R.R.R.R.', gate: 0.5 },   // post-punk / goth drive
  { name: '16TH', steps: 'RRRRRRRRRRRRRRRR', gate: 0.55 },  // darksynth rolling 16ths
  { name: 'OCTV', steps: 'RoRoRoRoRoRoRoRo', gate: 0.6 },   // synthpop octave pump
  { name: 'GALP', steps: 'R.RRR.RRR.RRR.RR', gate: 0.6 },   // gallop: da-dada
  { name: '332', steps: 'R--R--R-R--R--R-', gate: 0.85 },   // 3+3+2 push
  { name: 'OFFB', steps: '..R...R...R...R.', gate: 0.7 },   // offbeat pulse
  { name: 'RIFF', steps: 'R-RRf-m-R-RRo-f-', gate: 0.8 },   // a moving goth riff
  { name: 'DARK', steps: 'R.R.R.RbR.R.R.Rf' + 'R.R.R.Rbm.m.f.o.', gate: 0.6 }, // two bars, climbs at the end
];
