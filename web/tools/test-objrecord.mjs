// tribesfi -- every 32-bit word of the 0x1c0 object record, rebuilt from the archive and compared with the demo's own
// frames, so the fields 0x13083c reads and writes are each either measured exact or named as still ignored.
//
// The capture is re/objphase.py FLIPS=1 (same file test-rebuild.mjs uses): each flip holds every object's whole 0x1c0
// record as 112 dwords.  test-rebuild compares only the working matrix +0x168..+0x1a4; this tool compares all of them,
// per offset, over every flip the phase actually ran in (time != 0), and prints:
//
//   * for each dword the port writes, the exact count and the worst ULP when it differs;
//   * for each dword neither side touches, whether the archive's copy equals the capture's;
//   * the two pointer fields +0xa4/+0xa8, which the port keeps as separate arrays instead of addresses;
//   * how often [obj+0x1b9] bit 4 (the looping warp) is set anywhere in the capture, since the warp's arithmetic is
//     ported from the listing but has never fired in a capture.
//
// usage: node web/tools/test-objrecord.mjs ~/tmp/claude/tribes-agent/objframes.json
import fs from 'node:fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene } from '../js/data/scenefill.js';
import { buildScene } from '../js/render/scenebuild.js';
import { objectPhase } from '../js/render/objphase.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const cap = JSON.parse(fs.readFileSync(process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/objframes.json', 'utf8'));
const flips = cap.flips || [];
if (!flips.length) throw new Error('capture has no flips - run re/objphase.py FLIPS=1');

const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));
const [nm, no] = flips[0].counts;
let parsed = null;
for (const e of tp7.entries.values()) {
  if (!/\.EXP$/i.test(e.name)) continue;
  try {
    const p = parseUexp(tp7.open(e.name));
    if (p.counts.meshes === nm && p.counts.objects === no) { parsed = p; break; }
  } catch { /* not a scene */ }
}
if (!parsed) throw new Error(`no .EXP with ${nm} meshes / ${no} objects`);
const scene = buildScene(fillScene(parsed), cap.consts || {}, 0);

const F32 = new Float32Array(1), U32 = new Uint32Array(F32.buffer);
const f32of = (u) => { U32[0] = u >>> 0; return F32[0]; };
const bits = (v) => { F32[0] = v; return U32[0]; };
const ulps = (v, u) => {
  const ia = bits(v), ib = u >>> 0;
  const ma = (ia >>> 31) ? (~ia >>> 0) : ia, mb = (ib >>> 31) ? (~ib >>> 0) : ib;
  return Math.abs(ma - mb);
};

// the fields 0x13083c touches, from the listing's [ecx+..] operands (0x13083c..0x130c0f)
// kind: 'exact' (must be bit-identical), 'drift' (inherits the rebuilt scene's documented matrix drift, bound in ULP),
// 'pointer' (an address the port keeps as an array reference or does not model; 0 expected on the port's side)
const TOUCHED = ([
  [0x044, 'read  +0x44 the input orientation (m44)', { kind: 'exact' }],
  [0x084, 'read  +0x84.. (dead: the matrix built from it is never multiplied)', { kind: 'exact' }],
  [0x090, 'read  +0x90..0x98 the scale triple', { kind: 'exact' }],
  [0x0a4, 'read  +0xa4 the position key array pointer', { kind: 'pointer' }],
  [0x0a8, 'read  +0xa8 the quaternion key array pointer', { kind: 'pointer' }],
  [0x0ac, 'write +0xac key i quaternion', { kind: 'exact' }],
  [0x0bc, 'write +0xbc key i+1 quaternion', { kind: 'exact' }],
  [0x0cc, 'write +0xcc key index', { kind: 'exact' }],
  [0x0d0, 'write +0xd0 position index', { kind: 'exact' }],
  [0x0d4, 'write +0xd4 key span', { kind: 'exact' }],
  [0x0d8, 'write +0xd8 key end time', { kind: 'exact' }],
  [0x0dc, 'write +0xdc key start time', { kind: 'exact' }],
  [0x0e0, 'write +0xe0 fraction', { kind: 'exact' }],
  [0x0e4, 'write +0xe4 stamp', { kind: 'exact' }],
  [0x0e8, 'write +0xe8 = +0x44 * +0x168 the pose', { kind: 'drift', max: 1022 }],
  [0x128, 'write +0x128 inverse(+0xe8)', { kind: 'drift', max: 4974 }],
  [0x168, 'write +0x168 the working/pose matrix', { kind: 'drift', max: 1278 }],
  [0x198, 'write +0x198..0x1a4 the position row', { kind: 'drift', max: 8 }],
  [0x1ba, 'read  +0x1ba publish class (low word)', { kind: 'exact' }],
  [0x1bc, 'read  +0x1bc update class (high word)', { kind: 'exact' }],
]);

const D = 0x1c0 / 4;
const stats = new Array(D);
for (let d = 0; d < D; d++) stats[d] = { cmp: 0, ok: 0, worst: 0, first: null };

let flipsUsed = 0, poses = 0, loopFlags = 0, counts = new Set();
for (const f of flips) {
  const time = f32of(f.objs[0].rec[0xe4 / 4]);
  if (time === 0) continue;                    // the phase has not run at this frame
  flipsUsed++;
  for (let i = 0; i < scene.objects.length; i++) {
    const o = scene.objects[i];
    counts.add(o.count);
    if (o.loops) loopFlags++;
    objectPhase(o, time);
    const want = f.objs[i].rec;
    if (!want || want.length !== D) throw new Error(`flip ${f.flip} object ${i}: bad record dump`);
    poses++;
    for (let d = 0; d < D; d++) {
      const s = stats[d];
      s.cmp++;
      const got = o.u32[d];
      const w = want[d] >>> 0;
      if (got === w) s.ok++;
      else {
        const u = ulps(f32of(got), w);
        if (u > s.worst) s.worst = u;
        if (!s.first) s.first = `flip vt ${f.vt} object ${i}: 0x${(4 * d).toString(16)} got 0x${got.toString(16)} want 0x${w.toString(16)}`;
      }
    }
  }
}

let bad = 0;
console.log(`${process.argv[2].split('/').pop()}: ${flips.length} flips, ${flipsUsed} with a time, ${poses} object poses`);
console.log(`${scene.objects.length} objects, key counts ${[...counts].join('/')}, +0x1b9 bit 4 set on ${loopFlags} poses`);
console.log('\noffset  field                                              exact / compared');
for (const [off, what, expect] of [...TOUCHED].sort((a, b) => a[0] - b[0])) {
  // a multi-dword field is reported as a block: +0x84..0x8c, +0x90..0x98, +0x198..0x1a4, +0x168..+0x1a7
  const span = off === 0x84 ? 3 : off === 0x90 ? 3 : off === 0x198 ? 4 : (off === 0xe8 || off === 0x128 || off === 0x168) ? 16 : 1;
  let cmp = 0, ok = 0, worst = 0;
  for (let k = 0; k < span; k++) {
    const s = stats[(off >> 2) + k];
    cmp += s.cmp; ok += s.ok; worst = Math.max(worst, s.worst);
  }
  let mark, fail = false;
  if (ok === cmp) mark = 'exact';
  else if (expect.kind === 'pointer') mark = `${cmp - ok} differ (pointer, kept as an array on the port's side)`;
  else if (expect.kind === 'drift' && worst <= expect.max) mark = `${cmp - ok} differ, worst ${worst} ULP (bound ${expect.max})`;
  else { mark = `${cmp - ok} differ, worst ${worst} ULP`; fail = true; }
  if (fail) bad++;
  console.log(`0x${off.toString(16).padStart(3, '0')}  ${what.padEnd(56)} ${ok}/${cmp}  ${mark}`);
}

// everything else: untouched by the phase on either side
const quiet = [];
for (let d = 0; d < D; d++) {
  const off = d * 4;
  if (TOUCHED.some(([o]) => o === off)) continue;
  // part of a touched block?
  let inBlock = false;
  for (const [o, span] of [[0x84, 3], [0x90, 3], [0x198, 4], [0xe8, 16], [0x128, 16], [0x168, 16]]) {
    if (off >= o && off < o + 4 * span) inBlock = true;
  }
  if (inBlock) continue;
  const s = stats[d];
  if (s.ok !== s.cmp) quiet.push({ off, ok: s.ok, cmp: s.cmp, first: s.first });
}
if (quiet.length) {
  console.log('\ndwords the phase does not touch, and where the rebuilt record differs from the capture:');
  for (const q of quiet) {
    // +0x0 is the loader's pointer to the object's own 0x1c0 record tail (a heap address); the port does not model it
    const pointer = q.off === 0;
    console.log(`  0x${q.off.toString(16)}  ${q.ok}/${q.cmp}  ${pointer ? 'pointer, not modelled' : 'UNEXPECTED'}  ${q.first}`);
    if (!pointer) bad++;
  }
} else {
  console.log('\nevery dword outside the phase\'s fields is identical in the rebuilt record');
}

console.log(bad ? `\n${bad} field(s) outside their expected state` :
  '\nall fields 0x13083c reads or writes are exact, within their documented drift, or a pointer the port keeps elsewhere');
process.exit(bad ? 1 : 0);
