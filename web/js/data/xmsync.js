// tribesfi -- the music's sync commands: XM effect 32 ('W', MIDAS's music-sync command) in BEGIN.XM.
//
// The XM player's effect table sends effect 32 to 0x1746a0, which stores the parameter in the slot byte [0x172a24]
// (and counts the syncs in [0x172a20]).  The script dispatcher 0x111368, once per main-loop pass, reads the slot
// (0x11142b), clears it, and calls the function pointer [0x1a0e20 + 4 * param] with eax = the tick counter; a
// non-zero return clears the pointer.  The scene loader 0x117924 sets two of them on every Init:
//   param 1 -> 0x118de8: [0x1959ac] = 1 (the eyepeop driver copies yellohnd.jpg into the page instead of clearing
//              it) and sets bit 4 of [mesh+0x28] (skip) on meshes 11..25;
//   param 2 -> 0x118e20: [0x1959ac] = 0 and clears that bit again.
// BEGIN.XM has 100 of them, all in channels 0/1 of orders 26..33 (eyepeop): param 1 on rows 0, 8, 16, ... and param 2
// two rows later, so the hand picture flashes on the beat.

/** Every effect-32 cell in play order: { order, row, t (seconds from the module start), param }. */
export function syncEvents(xm, clock) {
  const out = [];
  for (const r of clock.rows) {
    const pattern = xm.patterns[xm.orders[r.order]];
    const cells = (pattern && pattern.cells[r.row]) || [];
    for (const c of cells) if (c && c.eff === 32) out.push({ order: r.order, row: r.row, t: r.t, param: c.par });
  }
  return out;
}

/** The hand state ([0x1959ac], 0 or 1) after the last sync at or before module time `t` (0 before any). */
export function handAt(events, t) {
  let v = 0;
  for (const e of events) {
    if (e.t > t) break;
    if (e.param === 1) v = 1;
    else if (e.param === 2) v = 0;
  }
  return v;
}

/** 0x118de8 / 0x118e20: the meshes whose skip bit the two handlers set and clear (0x24c8 / 0x358 .. 0x56f0 / 0x358). */
export const HAND_MESHES = [11, 26];
