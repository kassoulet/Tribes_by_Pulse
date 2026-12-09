// tribesfi -- the scene setup 0x12b7a0: the five object arrays, sized from the scene's own struct.
//
// 0x114f64 hands the setup a pointer to the scene's parsed struct.  From struct+4 onwards the setup reads one dword
// per object kind, keeps them as counts, multiplies each by its record size and allocates the array through the arena
// 0x1136cc (tag in ebx, arena 0x190f78).  The counts live at 0x1a1470 / 0x1a1478 / 0x1a1474 / 0x1a147c / 0x1a1480 in
// that read order, the arrays at 0x1a1444 / 0x1a1448 / 0x1a144c / 0x1a1458 / 0x1a1450, and the float at struct+28 goes
// to 0x1a1484:
//
//   read at      count           size                       array      tag
//   0x12b7cc     [struct+4]      0x358 * n   (0x12b82f)      0x1a1444   0x4c
//   0x12b7db     [struct+8]      -> count 0x1a1478
//   0x12b7ea     [struct+12]     0x1c0 * n   (0x12b85d)      0x1a1448   0x4d
//   0x12b7f9     [struct+16]     0xf4 * n    (0x12b8ae)      0x1a1458   0x4f
//   0x12b808     [struct+20]     -> 0x1a1490 (a pointer field, later replaced by the fill loop)
//   0x12b813     [struct+24]     0xb9 * n    (0x12b8d7)      0x1a1450   0x50
//   0x12b828     [struct+28]     float       (0x12b822..)    0x1a1484
//
// plus 0x138 * [struct+8] into 0x1a144c (tag 0x4e, 0x12b883..).  The walk 0x132606 then iterates [0x1a147c]
// records of 0xf4 bytes at the array 0x1a1458 - the object list this module sizes from the scene data.

/** The record size and arena tag of each array the setup allocates, in the order it reads its counts. */
export const SCENE_ARRAYS = [
  { field: 4, size: 0x358, tag: 0x4c, at: 0x1a1444, count: 0x1a1470 },
  { field: 8, size: 0x138, tag: 0x4e, at: 0x1a144c, count: 0x1a1478 },
  { field: 12, size: 0x1c0, tag: 0x4d, at: 0x1a1448, count: 0x1a1474 },
  { field: 16, size: 0xf4, tag: 0x4f, at: 0x1a1458, count: 0x1a147c },
  { field: 24, size: 0xb9, tag: 0x50, at: 0x1a1450, count: 0x1a1480 },
];

/** The float the setup takes from struct+28 and stores at 0x1a1484. */
export const SCENE_SCALE_FIELD = 28;

/**
 * What the setup derives from the scene struct: one `{count, size}` per allocation in the order the listing makes
 * them (0x358, 0x1c0, 0x138, 0xf4, 0xb9), the count it keeps at 0x1a1490, and the float for 0x1a1484.
 * `fields` is the struct from +4 onwards: `fields[k]` is the dword at struct+4+4k.
 */
export function sceneArrays(fields, floats) {
  const n = (byteOff) => fields[(byteOff - 4) / 4] | 0;
  const counts = {
    a1a1470: n(4), a1a1478: n(8), a1a1474: n(12), a1a147c: n(16), a1a1490: n(20), a1a1480: n(24),
  };
  return {
    counts,
    allocs: [
      { tag: 0x4c, size: (0x358 * n(4)) >>> 0 },
      { tag: 0x4d, size: (0x1c0 * n(12)) >>> 0 },
      { tag: 0x4e, size: (0x138 * n(8)) >>> 0 },
      { tag: 0x4f, size: (0xf4 * n(16)) >>> 0 },
      { tag: 0x50, size: (0xb9 * n(24)) >>> 0 },
    ],
    scale: floats[(SCENE_SCALE_FIELD - 4) / 4],
  };
}
