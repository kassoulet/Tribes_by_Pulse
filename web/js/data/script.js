// tribesfi -- SCRIPT.UNR, the demo's timeline, as the loader (0x112bba) reads it.
//
// The file is plain text, one command per line, `order row command arguments`:
//
//   0 0 Init scene1.exp
//   0 1 SetCam 5 0 12.0
//   2 10 SetCam 6 250 31.0
//   0 32 showcredit
//
// `order` and `row` are the position in the XM module the command waits for (0x172a46 / 0x172a4a, the USS player's
// order and row words); `;` starts a comment line, a blank line is skipped, and the file ends with a `@` line.  The
// loader reads each line with sscanf("%d %d %s", ...) (format at 0x190370) and dispatches on the command word with a
// strcmp chain, so a command's arguments are whatever its own parser's sscanf takes.
//
// What the port keeps is what the timeline needs: for each command, the change it makes to the *scene state* - which
// scene file is loaded, which camera record, how long the scene clock runs, which credit step is up.  The word
// `Setcam` appears in lower case twice in the file and the loader folds case (0x11a271), and `KidToGirlDof1` is one of
// the Dof effects; the command table below is the vocabulary the file actually uses, read off the file itself.
// Commands that only switch a renderer feature (particles, morphs, hands, flares) are recorded by name and leave the
// scene state alone.

const SCENE_COMMANDS = {
  init: 'scene',            // Init <file>.exp: the scene the 3D renderer draws
  deinit: 'scene',          // DeInit: end it
  play: 'play',             // Play <seconds>: how long the scene clock runs
  setcam: 'camera',         // SetCam <index> <speed> <length>
  showcredit: 'credit',     // showcredit: advance the credit step (0x194308)
};

/** One parsed line: { order, row, cmd, args, line }.  `cmd` is lower-cased, as the loader's case fold gives it. */
export function parseScript(bytes) {
  const text = typeof bytes === 'string' ? bytes : new TextDecoder('latin1').decode(bytes);
  const entries = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(';') || trimmed.startsWith('@')) continue;
    const m = /^(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/.exec(trimmed);
    if (!m) continue;
    entries.push({
      order: parseInt(m[1], 10),
      row: parseInt(m[2], 10),
      cmd: m[3].toLowerCase(),
      args: m[4].trim() ? m[4].trim().split(/\s+/) : [],
      line: i + 1,
    });
  }
  return entries;
}

/** The entries sorted the way the dispatcher walks them: by (order, row), stable in file order - which the table at
 *  0x198790 is, because the loader appends as it reads. */
export function tableOf(entries) {
  return entries.slice().sort((a, b) => (a.order - b.order) || (a.row - b.row));
}

/** The scene state each entry leaves behind, so a moment of the demo can be described without running a renderer:
 *  { scene, camera, cameraStart, cameraRate, play, credit, effects }.
 *
 *  `SetCam <record> <start> <rate>` (0x111ef0, start fn 0x1100c8): `record` selects the 0x138-byte camera record,
 *  `rate` is copied to [0x1a1288] (when non-zero), and the scene's tick counter [0x19437c] is set to
 *  trunc(start * [0x190004] / rate) - so `start` is the scene time the camera runs from and `rate` the scene time units
 *  per second (`sceneTime`).  `Play <rate>` (0x1119e0) is parsed at script load into the same [0x1a1288], appends an
 *  entry whose loop is 0x1187dc, and pushes the value into the list at 0x1a0720 (with the Dof commands 0x111c0c /
 *  0x111cb0 / 0x111d54); the loader then resets the read index [0x1a12a0] to 0, and each `Init` (0x117c7a) pops the
 *  next list value into [0x1a1288] (scene 1..6 get 12, 27, 40, 3, 44, 42).  A Play entry at runtime does not
 *  change the rate: scene 6's `Play 42.0` after `SetCam 0 48 28.0` leaves 28 in [0x1a1288] (clocksr142: cam 0/28).
 *  `showcredit` (0x1126bc, start fn 0x110f0c) increments [0x194308]; the colour pass shows the picture for step =
 *  count - 1 (0x1194d9). */
export function statesOf(entries) {
  const FLOAT_CMDS = new Set(['play', 'camtonormaldof1', 'normaltokiddof1', 'kidtogirldof1']);
  const queue = entries.filter((e) => FLOAT_CMDS.has(e.cmd)).map((e) => parseFloat(e.args[0]));
  let qi = 0;
  const state = { scene: null, camera: null, cameraStart: null, cameraRate: null, play: null, rate: null,
                  credit: 0, effects: [] };
  return entries.map((e) => {
    const kind = SCENE_COMMANDS[e.cmd];
    if (kind === 'scene') {
      state.scene = e.cmd === 'deinit' ? null : (e.args[0] || null);
      // a loaded scene's clock starts from zero at its first frame (Init's start zeroes the tick counter, and so
      // does the driver's first-frame reset), so an earlier SetCam's start time no longer applies.  The camera
      // record the scene begins with is the previous entry's; the rate is the next value of the Play/Dof queue
      // (0x117c7a), which SetCam may overwrite at the same row.
      if (e.cmd === 'init') {
        state.cameraStart = null;
        if (qi < queue.length) state.rate = queue[qi++];
      }
    } else if (kind === 'play') { state.play = parseFloat(e.args[0]); }
    else if (kind === 'camera') {
      state.camera = parseInt(e.args[0], 10);
      state.cameraStart = parseFloat(e.args[1]);
      state.cameraRate = parseFloat(e.args[2]);
      state.rate = state.cameraRate;
    } else if (kind === 'credit') state.credit += 1;
    else state.effects = state.effects.concat(e.cmd);
    return { entry: e, ...state, effects: state.effects.slice() };
  });
}

/** One dispatcher call (0x111368): move on to the next table entry when the music position has reached it, and at
 *  most one entry per call - the original tests only the *next* entry (0x1113c3, 0x1113fe/0x111411), so a script with
 *  two entries a row apart takes two frames to cross them.  `state` is { cur, changed }; `changed` is what the
 *  original keeps at 0x1a12c9, set when an entry is entered (its end and start functions run on that call). */
export function dispatch(table, state, order, row) {
  const next = table[state.cur + 1];
  let changed = false;
  if (next) {
    const passed = order > next.order ||
      (order === next.order && row >= next.row && !changed);   // `!changed` is the 0x111415 test
    if (passed) { state.cur += 1; changed = true; }
  }
  state.changed = changed;           // 0x1114fd clears it at the end of every call
  return state;
}

/** The entry the dispatcher settles on at a music position, for a table in (order, row) order: the last entry at or
 *  before it.  This is `dispatch` repeated until it stops moving, i.e. what the demo reaches a frame or two later when
 *  two entries share a row; a position before the first entry is entry 0, which is (0,0) - the file starts there. */
export function entryAt(table, order, row) {
  let i = 0;
  for (let k = 0; k < table.length; k++) {
    const e = table[k];
    if (e.order < order || (e.order === order && e.row <= row)) i = k;
    else break;
  }
  return i;
}
