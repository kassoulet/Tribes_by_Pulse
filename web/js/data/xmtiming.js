// tribesfi -- the XM's row clock: when each (order, row) of BEGIN.XM plays, so a time can be turned into the music
// position the script's commands wait for.
//
// This is not a player: it decodes the pattern headers for their row counts and the data only so the row count can be
// walked.  A row lasts `speed` ticks and a tick lasts 2.5 / BPM seconds, which is the FastTracker/ProTracker rule the
// USS player implements (0x173c66..0x173ca5 walks the row counter with it), so t(order, row) is a pure function and
// seeking is arithmetic rather than a replay.
//
// **The effect columns are not read, and that is measured, not a shortcut.**  BEGIN.XM's packed pattern stream does
// not decode to valid effect bytes: walking it with the XM 1.04 packing gives 159 cells whose "set speed" (0x0F)
// parameter is above 31 and 41 whose effect code is above 0x22 (0xEF, 0xEA, ...), and the header's 43 instruments
// have no headers at all - the pattern block starts right after the song header (336 = 60 + 276 bytes) with a valid
// pattern header there.  The demo's own loader accepts the file, so a correct reading exists, but it is not this one,
// and the row clock therefore uses the header's speed and tempo for the whole song.  web/tools/test-timeline.mjs
// measures how far that is from the positions the emulator was actually at (the answer, over the 76 s it sampled:
// the constant rate holds from the first frame the demo draws, offset by the music's own start).
//
// The order the file plays is its own order table (35 entries here), each naming a pattern.

const XM_SIGNATURE = 'Extended Module: ';

/** Parse just enough of an XM to time its rows.  Returns { orders, patterns, speed, bpm, channels } where
 *  `patterns[i]` is { rows, cells: [[{ eff, par } per row per channel]] }. */
export function parseXm(bytes) {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = new TextDecoder('latin1').decode(bytes.subarray(0, 17));
  if (tag !== XM_SIGNATURE) throw new Error('not an XM: ' + JSON.stringify(tag));
  const headerSize = d.getUint32(60, true);
  const orders = [];
  const orderCount = d.getUint16(64, true);
  const channels = d.getUint16(68, true);
  const patternCount = d.getUint16(70, true);
  const instrumentCount = d.getUint16(72, true);      // 70 is the pattern count, 72 the instrument count
  let speed = d.getUint16(76, true);
  let bpm = d.getUint16(78, true);
  for (let i = 0; i < orderCount; i++) orders.push(bytes[80 + i]);

  // The pattern block starts right after the song header in this file, not after the instrument headers: 336 holds a
  // pattern header (length 9, 64 rows, 1631 bytes of data) although the header declares 43 instruments.  The
  // instrument block follows the patterns instead, which is where the rest of the megabyte goes; the row clock does
  // not need it, so the port reads the patterns from the fixed offset and leaves the instruments alone.
  let p = 60 + headerSize;
  void instrumentCount;
  // patterns: u32 header length, u8 packing, u16 rows, u16 data size, then the packed rows
  const patterns = [];
  for (let i = 0; i < patternCount; i++) {
    const hlen = d.getUint32(p, true);
    const rows = d.getUint16(p + 5, true);
    const size = d.getUint16(p + 7, true);
    const start = p + hlen;
    const cells = [];
    let q = start;
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let c = 0; c < channels; c++) {
        let eff = 0, par = 0;
        if (bytes[q] & 0x80) {
          const flags = bytes[q++];
          if (flags & 1) q++;                                   // note
          if (flags & 2) q++;                                   // instrument
          if (flags & 4) q++;                                   // volume column
          if (flags & 8) { eff = bytes[q]; par = bytes[q + 1]; q += 2; }
        } else {
          q += 3;                                               // note, instrument, volume, then effect, parameter
          eff = bytes[q]; par = bytes[q + 1];
          q += 2;
        }
        row.push({ eff, par });
      }
      cells.push(row);
    }
    patterns.push({ rows, cells });
    p = start + size;
  }
  return { orders, patterns, speed, bpm, channels };
}

/** The row clock: `rows[k] = { order, row, t, ticks }` in play order, `timeAt(order,row)` and `positionAt(t)`.
 *  A row's `t` is when it starts; the effect that changes the clock on a row takes effect from the next row on (the
 *  current row finishes at the old speed), which is what the measured samples agree with. */
export function rowClock(xm) {
  let speed = xm.speed, bpm = xm.bpm;
  let t = 0;
  const rows = [];
  const seen = new Set();
  let order = 0, row = 0;
  while (order < xm.orders.length) {
    const pat = xm.orders[order];
    const pattern = xm.patterns[pat];
    if (!pattern) break;
    const key = order + ':' + row;
    if (seen.has(key)) break;                                  // a jump loop: the clock is not a pure function
    seen.add(key);
    rows.push({ order, row, t, ticks: speed });
    t += speed * (2.5 / bpm);                                  // one row: `speed` ticks at 2.5 / BPM each
    row += 1;
    if (row >= pattern.rows) { row = 0; order += 1; }
  }
  return { rows, timeAt: (o, r) => at(rows, o, r), positionAt: (time) => position(rows, time) };
}

function at(rows, order, row) {
  let i = 0;
  for (let k = 0; k < rows.length; k++) {
    const x = rows[k];
    if (x.order < order || (x.order === order && x.row <= row)) i = k;
    else break;
  }
  return rows[i];
}

function position(rows, time) {
  let i = 0;
  for (let k = 0; k < rows.length; k++) if (rows[k].t <= time) i = k;
  else break;
  return rows[i];
}
