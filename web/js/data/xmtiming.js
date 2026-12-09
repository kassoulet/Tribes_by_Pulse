// tribesfi -- the XM's row clock: when each (order, row) of BEGIN.XM plays, so a time can be turned into the music
// position the script's commands wait for.
//
// This is not a player.  It decodes the pattern stream (the demo's own loader 0x177e.. does the same, cell by cell at
// 0x178188) and walks it with the two rules that move the clock: the speed/tempo effect 0x0F and the pattern break
// 0x0D, plus the position jump 0x0B and the extended 0xE6x loop / 0xEEx delay.  A row lasts `speed` ticks and a tick
// 2.5 / BPM seconds (the rule the USS player implements at 0x173c66), so t(order, row) is a pure function of the
// module and seeking is arithmetic rather than a replay.
//
// The cell packing (0x178188): a first byte with bit 0x80 set is a mask, and each *field* reads its own byte when its
// bit is set - note 0x01, instrument 0x02, volume 0x04, effect 0x08, parameter 0x10.  Reading the effect and the
// parameter as one two-byte pair is what made an earlier version of this file report the module as undecodable: with
// the bits separate, every one of the 34 patterns consumes exactly the packed size its header declares (measured,
// 34/34; `test-timeline.mjs` re-measures it), and the effect columns hold real data.
//
// The effects found in BEGIN.XM (34 patterns, 20 channels, 64 rows): 1 (porta up) 170, 2 (porta down) 507, 3 (tone
// porta) 510, 4 (vibrato) 23, 9 (sample offset) 203, 10 (volume slide) 1193, 12 (set volume) 169, 13 (pattern break)
// 18, 14 (extended) 301, 15 (speed/tempo) 156, 16 (global volume) 9, 21, 25, 32 (100).  Only 0x0B, 0x0D, 0x0F and
// the 0xE6x/0xEEx of 0x0E can move this clock; the rest change the mix, not the row timer - except a non-zero 0x0EEx
// row delay, which the walk below adds to the row's length.
//
// Fxx follows FastTracker: a parameter of 0x20 or more sets the tempo in BPM, anything smaller the speed in ticks.
// That is why the constant-rate model fitted only inside short stretches: pattern 0 already asks for BPM 122 at row 5,
// and patterns 1, 24 and 33 ask for BPM 108 and speed 6 at their first row.

/** The module starts this long before the demo's clock: the median of `vt - t(order,row)` over the 385 sampled row
 *  changes of the 76 s capture (range 14.761..14.968, median 14.790), i.e. the demo enters its script's first line
 *  (0,0 `init scene1.exp`) while the module is already 14.79 s in.  Measured, not derived: `re/scriptref.py` samples
 *  the demo's own position words and `test-timeline.mjs` takes the median.  Independent corroboration: with this
 *  offset the three `showcredit` lines land at 18.73 / 22.52 / 26.97 s, and `re/creditref.py` measured the credit
 *  pictures being loaded at vt 18.77 / 22.53 / 26.99. */
export const MUSIC_START = 14.79;

const XM_SIGNATURE = 'Extended Module: ';

/** The k-th cell of a packed XM pattern row stream, the way 0x178188 reads it. */
function unpackPattern(bytes, p, rows, channels) {
  const cells = [];
  let q = p;
  for (let r = 0; r < rows; r++) {
    const row = [];
    for (let c = 0; c < channels; c++) {
      const b = bytes[q];
      if (b & 0x80) {                                     // a mask: each field is present only if its bit is set
        q++;
        const cell = { note: 0, ins: 0, vol: 0, eff: 0, par: 0 };
        if (b & 0x01) cell.note = bytes[q++];
        if (b & 0x02) cell.ins = bytes[q++];
        if (b & 0x04) cell.vol = bytes[q++];
        if (b & 0x08) cell.eff = bytes[q++];
        if (b & 0x10) cell.par = bytes[q++];
        row.push(cell);
      } else {                                            // five bytes: note, instrument, volume, effect, parameter
        row.push({ note: b, ins: bytes[q + 1], vol: bytes[q + 2], eff: bytes[q + 3], par: bytes[q + 4] });
        q += 5;
      }
    }
    cells.push(row);
  }
  return { cells, end: q };
}

/** Parse just enough of an XM to time its rows.  Returns { orders, patterns, speed, bpm, channels } where
 *  `patterns[i]` is { rows, size, used, cells }. */
export function parseXm(bytes) {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = new TextDecoder('latin1').decode(bytes.subarray(0, 17));
  if (tag !== XM_SIGNATURE) throw new Error('not an XM: ' + JSON.stringify(tag));
  const headerSize = d.getUint32(60, true);
  const orderCount = d.getUint16(64, true);
  const channels = d.getUint16(68, true);
  const patternCount = d.getUint16(70, true);
  const speed = d.getUint16(76, true);
  const bpm = d.getUint16(78, true);
  const orders = [];
  for (let i = 0; i < orderCount; i++) orders.push(bytes[80 + i]);

  // The pattern block starts right after the 276-byte song header (there are no instrument headers in this file: 336
  // holds the first valid pattern header, and each declared packed size lands on the next header exactly).
  let p = 60 + headerSize;
  const patterns = [];
  for (let i = 0; i < patternCount; i++) {
    const hlen = d.getUint32(p, true);
    const rows = d.getUint16(p + 5, true);
    const size = d.getUint16(p + 7, true);
    const { cells, end } = unpackPattern(bytes, p + hlen, rows, channels);
    patterns.push({ rows, size, used: end - (p + hlen), cells });
    p = end;                                             // the stream is self-framing: `used` == `size` (34/34)
  }
  return { orders, patterns, speed, bpm, channels };
}

/** FastTracker's Dxx parameter is decimal-coded, not a plain number: 0x36 means row 36. */
const bcd = (p) => (p >> 4) * 10 + (p & 15);

/** The row clock: `rows[k] = { order, row, t, speed, bpm }` in play order, plus `timeAt(order,row)` and
 *  `positionAt(t)` (the row that is sounding at time t).  A row's effects take effect from the *next* row on, which is
 *  what the measured samples agree with: the current row finishes at the old speed. */
export function rowClock(xm) {
  let speed = xm.speed, bpm = xm.bpm;
  let t = 0;
  const rows = [];
  const seen = new Set();
  let order = 0, row = 0;
  while (order < xm.orders.length) {
    const pattern = xm.patterns[xm.orders[order]];
    if (!pattern) break;
    const key = order + ':' + row;
    if (seen.has(key)) break;                            // a jump loop: the clock is not a pure function of time
    seen.add(key);
    const cells = pattern.cells[row] || [];
    let brk = -1, jump = -1, extraTicks = 0;
    for (const c of cells) {
      if (!c) continue;
      if (c.eff === 0x0f) {                              // 0x173c66: speed below 0x20 ticks, tempo from 0x20 up
        if (c.par >= 0x20) bpm = c.par;
        else if (c.par) speed = c.par;
      } else if (c.eff === 0x0d) {
        brk = bcd(c.par);                                // break to row `brk` of the next order
      } else if (c.eff === 0x0b) {
        jump = c.par;                                    // position jump
      } else if (c.eff === 0x0e && (c.par >> 4) === 0x0e) {
        extraTicks = Math.max(extraTicks, c.par & 0x0f); // EEx: delay the row by x extra ticks
      }
    }
    rows.push({ order, row, t, speed, bpm });
    t += (speed + extraTicks) * (2.5 / bpm);
    if (jump >= 0) { order = jump; row = 0; }
    else if (brk >= 0) { order += 1; row = brk; }
    else if (++row >= pattern.rows) { row = 0; order += 1; }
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
