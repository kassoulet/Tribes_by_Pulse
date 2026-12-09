// tribesfi -- what the scene walk 0x132606 decides for one object: which of the drawing entries 0x131f80..0x132518
// gets it, and what colour the flat entry 0x131f80 fills with.
//
// The walk builds a display chain (one node per visible object, bucketed by a 10-bit depth key) and then walks it
// front to back; per node it reads the object kind byte at [list+0x6c] and switches (0x132afa..0x132b6a):
//
//   kind 1      [list] == 0 -> 0x131f80 (flat fill)        [list] != 0 -> 0x132038 (level + affine)
//   kind 2      [list] == 0 -> 0x132490 (0x14ac82, no prep) [list] != 0 -> 0x132408 (0x149fa6)
//   kind 3, 4   [list+0x10] == 0 -> 0x132118 (perspective) [list+0x10] != 0 -> 0x1322ac (affine)
//   kind 0x12   0x132518 (0x14b6e6)
//   kind 0x23, 0x24  0x13236c (0x1494e2)
//   anything else: nothing is drawn (0x132b6f, the jump target of every skipped case)
//
// 0x13220e (the byte-texture immediate entry) has **no call site anywhere in the code object**: it is dead code in
// this build, so no frame can exercise it.  0x1325b4 (the display-list insert) is what puts the node in the chain and
// is ported in dispatch.js.
//
// The flat colour (0x131f8b..0x131fcf): the level at [list+8] is clamped to 255.0 (0x191100), rounded by 0x11338e -
// which sets the control word's rounding to truncate, does `frndint` and puts the word back - and the result indexes
// a table of 16-bit entries at [ [list] + 0x14 ] (0x131fbb, `mov ax,[edx+eax*2]`, then `and eax,0xffff`).  The table
// is the object's palette: it differs from list to list (in the post-credit frame 68156008, 68154808, ...), so the
// colour is scene data, not a constant.

/** The entry addresses (the same numbers `dispatch.js` uses). */
export const KIND_ENTRY = {
  1: [0x131f80, 0x132038],
  2: [0x132490, 0x132408],
  3: [0x132118, 0x1322ac],
  4: [0x132118, 0x1322ac],
  0x12: [0x132518, 0x132518],
  0x23: [0x13236c, 0x13236c],
  0x24: [0x13236c, 0x13236c],
};

/**
 * The entry the walk calls for one object.  `kind` is [list+0x6c], `at0` is [list] and `at10` is [list+0x10] -
 * the dword the switch tests (0x132b29 / 0x132b43) or the count it tests (0x132b56).  Returns 0 when the object is
 * skipped, which is what every unmatched kind does.
 */
export function entryFor(kind, at0, at10) {
  const pair = KIND_ENTRY[kind];
  if (!pair) return 0;                                   // kinds 0, 5..0x11, 0x13..0x22, 0x25.. -> nothing
  if (kind === 3 || kind === 4) return at10 ? pair[1] : pair[0];
  return at0 ? pair[1] : pair[0];
}

/** 0x191100: 255.0f, the level clamp.  `fcomp` + `jbe` keeps a NaN, and `>` does too. */
export const LEVEL_MAX = 255;

/** 0x11338e: the round-to-integer helper with the rounding mode forced to truncate (it writes 0x1F into the control
 *  word's high byte, i.e. precision extended, rounding toward zero, then `frndint`). */
export const roundToInt = (v) => Math.trunc(v);

/**
 * 0x131f8b..0x131fcf: the flat fill's colour.  `table` is the 16-bit palette at [ [list] + 0x14 ].
 * The index is masked to 16 bits (`and eax,0xffff`, 0x131fca), so a level below zero - the clamp only works upwards
 * - reads whatever follows the palette.  `tableOf` gives the index; a caller that only has the palette's first
 * entries should check `idx < table.length`.
 */
export function flatColourIndex(level) {
  const clamped = level > LEVEL_MAX ? LEVEL_MAX : level;
  return roundToInt(clamped) & 0xffff;
}

export function flatColour(level, table) {
  const idx = flatColourIndex(level);
  return table ? table[idx] : 0;
}
