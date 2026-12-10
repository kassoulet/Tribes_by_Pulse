// node web/tools/test-wiring.mjs CAPTURE : the frame loop's wiring, not the animation's arithmetic.
//
// test-meshanim.mjs measures animateRecord against the capture; this test checks the three things that make it part of
// the frame:
//
//   0x11946c  frameMeshes runs every 0x358 record through 0x130434 and the per-record stamp makes the second call at the
//             same time a no-op (so the pass can run unconditionally).
//   0x13115d  modelBlock's class update defaults to 0x130434 on the class's own record (`[slot+0x45]`), i.e. the record's
//             basis is what animateRecord produces - and an explicit `tick` still wins.
//   0x11949d  animationPhases runs both passes in the driver's order and counts what entered the class block.
//
// The record is built from a re/classref.py capture row the same way test-meshanim.mjs builds it, so the object is a
// real one rather than a stub.
import fs from 'node:fs';
import { frameMeshes, animateRecord } from '../js/render/meshanim.js';
import { modelBlock, classTick } from '../js/render/modelmat.js';
import { animationPhases } from '../js/render/driver.js';

const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);
const bits = (v) => { F32[0] = v; return U32[0]; };
const fromBits = (u) => { U32[0] = u >>> 0; return F32[0]; };

let pass = 0, fail = 0;
const bad = [];
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; bad.push(`${name}${detail ? ': ' + detail : ''}`); } };

const file = process.argv[2] || '/tmp/tribes-agent/m3.json';
const cap = JSON.parse(fs.readFileSync(file, 'utf8'));
const k = cap.consts;

function buildRow(row) {
  const f = row.fields;
  return {
    flag4: (row.flag29 & 4) !== 0,
    count: f['0x204'] | 0,
    keys: row.keys.map((x) => Float32Array.from(x.f)),
    index: f['0x248'] | 0,
    span: fromBits(f['0x250']),
    t0: f['0x258'] | 0, t1: f['0x254'] | 0,
    frac: fromBits(f['0x25c']),
    quatA: Float32Array.from(row.quats[0]), quatB: Float32Array.from(row.quats[1]),
    posKeys: Float32Array.from(row.arr), posIndex: f['0x24c'] | 0,
    at1e8: Float32Array.from(row.at1e8), at1f4: Float32Array.from(row.at1f4),
    basis: Float32Array.from(row.mat0), at268: Float32Array.from(row.at268),
    at1a8: Float32Array.from(row.at1a8), at2a8: Float32Array.from(row.at2a8),
    at318: new Float32Array(4), at2c: new Float32Array(3),
    stamp: fromBits(f['0x264']),
    cls: (f['0x354'] | 0) >> 16,
    clsMat: null,
    track: { count: f['0x20c'] | 0, recs: [], index: f['0x240'] | 0, flag8: (row.flag29 & 8) !== 0 },
    morph: null,
  };
}

const row = cap.rows.find((r) => r.keys && r.arr && r.stages.find((s) => s.at === 'end'));
if (!row) throw new Error('no usable row in ' + file);
const time = row.time;

// ---- 0x11946c: the mesh pass, and the stamp that makes it idempotent
{
  const rec = buildRow(row);
  const n1 = frameMeshes([rec], time, k);
  const basis1 = Array.from(rec.basis);
  ok('frameMeshes first call updates one record', n1 === 1, `got ${n1}`);
  ok('the record is stamped', bits(Math.fround(rec.stamp)) === bits(Math.fround(time)));
  const n2 = frameMeshes([rec], time, k);
  ok('frameMeshes at the same time is a no-op', n2 === 0, `got ${n2}`);
  ok('the second pass leaves the basis alone',
     Array.from(rec.basis).every((v, i) => bits(v) === bits(basis1[i])));

  // a different time does run, and produces what a direct call produces
  const a = buildRow(row), b = buildRow(row);
  frameMeshes([a], time + 1, k);
  animateRecord(b, time + 1, k);
  ok('the pass agrees with a direct animateRecord call',
     Array.from(a.basis).every((v, i) => bits(v) === bits(b.basis[i])));
}

// ---- 0x13115d: modelBlock's default tick is 0x130434 on the class record
{
  const classRec = buildRow(row);
  const direct = buildRow(row);
  animateRecord(direct, time, k);
  // the class matrix is the 3x4 at +0x2e8: columns 0..2 at 0/4/8 with the translation at +0x318 (indices 9..11)
  const mx = new Array(14).fill(0);
  mx[0] = mx[4] = mx[8] = 1;
  const obj = { position: [1, 2, 3], cls: 3, mx, classRec, consts: k };
  const out = modelBlock(obj, time);
  ok('modelBlock runs for a class object', out !== null);
  ok('the class record is animated through the default tick',
     Array.from(classRec.basis).every((v, i) => bits(v) === bits(direct.basis[i])));
  ok('the transform is the class matrix applied to the position',
     out && out[0] === 1 && out[1] === 2 && out[2] === 3, out && Array.from(out).join(','));

  // an explicit tick wins and the class record is left alone
  const untouched = buildRow(row);
  let called = 0;
  modelBlock({ position: [0, 0, 0], cls: 1, mx: new Array(14).fill(0), tick: () => { called++; }, classRec: untouched },
             time);
  ok('an explicit tick is used instead', called === 1, `called ${called}`);
  ok('and the class record is not animated then',
     bits(Math.fround(untouched.stamp)) === bits(Math.fround(fromBits(row.fields['0x264']))));

  // class -1 skips the block entirely, which is what every object in the production has
  ok('class -1 returns null', modelBlock({ position: [0, 0, 0], cls: -1, mx: [] }, time) === null);
}

// ---- 0x11949d: the driver's two passes, in order
{
  const meshes = [buildRow(row)];
  const classRec = buildRow(row);
  const objects = [
    { position: [0, 0, 0], cls: -1, mx: [] },                     // the demo's own case: nothing to do
    { position: [0, 0, 0], cls: 2, mx: new Array(14).fill(0), classRec },
  ];
  const r = animationPhases({ meshes, objects, time, consts: k });
  ok('animationPhases ran the mesh pass', r.meshes === 1, JSON.stringify(r));
  ok('animationPhases counted one class object', r.classes === 1, JSON.stringify(r));
  const again = animationPhases({ meshes, objects, time, consts: k });
  ok('a second frame at the same time is free', again.meshes === 0 && again.classes === 1, JSON.stringify(again));
}

console.log(`${file.split('/').pop()}: ${pass} pass, ${fail} fail`);
for (const b of bad) console.log('  ' + b);
process.exitCode = fail ? 1 : 0;
