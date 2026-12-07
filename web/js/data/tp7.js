// TRIBES.TP7 (5.2 MB), the demo's single data file. It is opened by name at start-up and then walked entry by entry; there is no
// separate directory and no index. Layout, as the archive itself shows:
//   ... up to `end` the current entry's data, then 8 bytes, then the next entry's 16 bytes of bookkeeping ([u32 data offset]
//   [u32 ...] [u32 ...] [u32 end]), then the type byte, then the NUL-terminated name, then the data, up to `end`.
// So from a type byte at p: end = u32(p-4), name = C string at p+1, data = [p+1+len(name)+1, end), and the next type byte is at
// end+0x18. The last entry's `end` is 0xffffffff (EOF). 95 entries, verified against re/extract_tp7.py and the loader's own reads.
//
// The type byte is the loader class: the scene/picture loader (0x114fd7 dispatches on it) knows
//   '0' stored as-is (the two SCRIPT.UNR timelines, the unpacked EXP scenes),
//   '2' LZSS packed (lz.js) - the other EXP scenes, the RAW pictures, TRIBES.PIC,
//   '3' arithmetic coded (arith.js) - the two XM modules, the RGB credits pictures,
// and '1'/'4' exist in the dispatch but not in the archive. Textures ('j' JPEG, 'p' PNG) are loaded by the JPEG library path.
import { unlz } from './lz.js';
import { arithDecode } from './arith.js';

export class Tp7 {
  constructor(bytes) {
    this.bytes = bytes;
    this.entries = new Map();                      // lower-case name -> entry: the loader compares names case-insensitively
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let p = 0x18; ;) {
      const type = String.fromCharCode(bytes[p]);
      let e = p + 1, name = '';
      while (bytes[e]) name += String.fromCharCode(bytes[e++]);
      const end = dv.getUint32(p - 4, true);
      this.entries.set(name.toLowerCase(), { name, type, start: e + 1, end });
      p = end + 0x18;
      if (end >= bytes.length - 1) break;
    }
  }
  get(name) { const e = this.entries.get(name.toLowerCase()); if (!e) throw new Error('no ' + name + ' in TRIBES.TP7'); return e; }
  packed(name) { const e = this.get(name); return this.bytes.subarray(e.start, e.end); }
  open(name) {                                     // the entry's bytes as the demo's loader would hand them on
    const e = this.get(name);
    const data = this.bytes.subarray(e.start, e.end);
    if (e.type === '0') return data;
    if (e.type === '2') return unlz(data);
    if (e.type === '3') return arithDecode(data);
    throw new Error(name + ': entry type ' + e.type + ' is not decoded by this port yet');
  }
}
