// tribesfi -- the two tables the colour pass 0x132e82 reads, built here instead of being taken from the emulator.
//
// The pass addresses both as `level << 8 | <byte>`: one 256-byte row per fade level, 256 rows, 64 KiB per table.  The
// rows are not built per frame - the emulator writes them once, before the first frame, and never again (a write hook
// over the whole range sees nothing after vt 18 in scene 1) - and both are plain ramps:
//
//   colour[L][v]  = (v * L) >> 8          the level scales each channel down; row 255 is (v*255)>>8, row 0 all zero
//   dither[L][i]  = (i * (256 - L)) >> 8  the complementary ramp the pass adds back
//
// Checked over the emulator's own dump of the two tables (re/fbwr.py stores the pair): 131072/131072 bytes identical,
// 0 mismatches, every level and every index - see web/tools/test-tables.mjs.
//
// Layout.  The two tables sit 0x10020 bytes apart, so there is a 32-byte gap between them, and the colour pass's
// skipped-pixel shift bug makes its dither index run up to 0x7f8 past the end of the dither table: such a lookup reads
// the gap and then the first 472 bytes of the colour table.  Those 5 pixels in the captured frame depend on the gap, so
// it is reproduced here as the constant the emulator's heap leaves there (an allocator header: the 0x87654321 and
// 0x12345678 guards, a size word and two pointers).  It is bookkeeping, not something the demo computes.

export const TABLE_BYTES = 0x10000;   // 256 levels x 256 entries
export const GAP_BYTES = 0x20;        // the space between the two allocations
export const T1_OFFSET = TABLE_BYTES + GAP_BYTES;   // 0x10020, where the colour table starts in the buffer

/** The 32 bytes between the dither and colour tables, as the emulator's heap left them. */
export const GAP = Uint8Array.from([
  0x21, 0x43, 0x65, 0x87, 0x21, 0x00, 0x01, 0x00,   // 0x87654321 guard, 0x00010021
  0xf8, 0x9b, 0x06, 0x04, 0x80, 0x06, 0x12, 0x04,   // pointers into the table's neighbourhood
  0x08, 0x00, 0x19, 0x00, 0x88, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x01, 0x00, 0x78, 0x56, 0x34, 0x12,   // 0x12345678 guard
]);

/** `colour[level][v] = (v * level) >> 8` -- the fade ramp the pass adds as `T1[channel]`. */
export function colourTable(out = new Uint8Array(TABLE_BYTES)) {
  for (let level = 0; level < 256; level++)
    for (let v = 0; v < 256; v++) out[(level << 8) | v] = (v * level) >> 8;
  return out;
}

/** `dither[level][i] = (i * (256 - level)) >> 8` -- the complementary ramp, `T2[index]`. */
export function ditherTable(out = new Uint8Array(TABLE_BYTES)) {
  for (let level = 0; level < 256; level++)
    for (let v = 0; v < 256; v++) out[(level << 8) | v] = (v * (256 - level)) >> 8;
  return out;
}

/**
 * One buffer in the emulator's own layout (dither, the 32-byte gap, colour), which is what the colour pass walks when a
 * skipped pixel sends its dither index past the end of the table.
 */
export function buildFadeBuffer() {
  const buf = new Uint8Array(T1_OFFSET + TABLE_BYTES);
  ditherTable(buf.subarray(0, TABLE_BYTES));
  buf.set(GAP, TABLE_BYTES);
  colourTable(buf.subarray(T1_OFFSET));
  return buf;
}
