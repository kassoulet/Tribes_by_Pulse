// The four camera tracks' roles, checked against ~/tmp/claude/tribes-agent/camtrack.json (re/camtrack.py dumps it).
//
// Each 0x1312d4 call is one camera record (0x138 bytes, five of them 0x138 apart in the scene, one per frame here):
//
//   track A  record +0x88 array, +0x78 index, +0x68 count   28-byte keys [time, value, tangent-in, tangent-out]
//            -> the field of view in degrees -> the focals +0x38 = 160/tan(K/t), +0x3c = 133.3333/tan(K/t)
//   track B  record +0x8c array, +0x7c index, +0x6c count   same 28-byte keys -> the roll angle +0x40
//   track C  record +0x80 array, +0x74 index                52-byte (13-float) keys -> the camera position +0x98
//   track D  record +0x84 array, +0x70 index                the same keys -> the look-at target, only used to build
//                                                          the forward axis +0x128 = unit(D - C)
//
// usage: node re/camtracks.mjs
import fs from 'node:fs';

const txt = fs.readFileSync(process.env.HOME + '/tmp/claude/tribes-agent/camtrack.json', 'utf8').replace(/-?(Infinity|NaN)/g, 'null');
const { frames } = JSON.parse(txt);
const f32 = Math.fround;
const K = 15 * 160 * 0.5 * Math.PI / 180;      // [0x1910bc] / [0x1910c4] * [0x1910cc] * [0x1910d4] * [0x1910dc]
const FV = 160, FH = 133.3333333333334;        // [0x1910c4], [0x1910e4]

let posOk = 0, posN = 0, axisOk = 0, axisN = 0, fovN = 0, fovExact = 0, fovWorst = 0, rollN = 0, rollZero = 0;
for (const fr of frames) {
  const C = fr.ev.find((e) => e.at === 'C'), D = fr.ev.find((e) => e.at === 'D');
  const A = fr.ev.find((e) => e.at === 'A'), B = fr.ev.find((e) => e.at === 'B');
  const fo = fr.ev.find((e) => e.at === 'focal');
  // The probe reads C as [+0x1a0, +0x1a8, +0x1ac] and the record stores (x, y, z) as (+0x1a8, +0x1a0, +0x1ac);
  // D as (+0x18c, +0x190, +0x194) i.e. (x, z, y).
  if (C && fr.out) {
    posN++;
    if (f32(C.pos[1]) === f32(fr.out.pos[0]) && f32(C.pos[0]) === f32(fr.out.pos[1]) &&
        f32(C.pos[2]) === f32(fr.out.pos[2])) posOk++;
  }
  if (C && D && fr.out) {
    const P = [C.pos[1], C.pos[0], C.pos[2]], T = [D.pos[0], D.pos[2], D.pos[1]];
    const d = [T[0] - P[0], T[1] - P[1], T[2] - P[2]];
    const len = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
    axisN++;
    if (d.every((v, i) => Math.abs(v / len - fr.out.axis[i]) < 2e-6)) axisOk++;
  }
  if (A && fo && A.keys && A.keys.s7) {
    const t = A.keys.s7[0][1];                 // the value slot (+4) of the key the search landed on
    if (t > 1e-3) {
      fovN++;
      const a = f32(FV / Math.tan(K / t)), b = f32(FH / Math.tan(K / t));
      if (a === fo.f38 && b === fo.f3c) fovExact++;
      for (const [got, k] of [[fo.f38, FV], [fo.f3c, FH]]) {
        fovWorst = Math.max(fovWorst, Math.abs(k / Math.tan(K / t) - got) / got);
      }
    }
  }
  if (B && fr.out) { rollN++; if (fr.out.f40 === 0) rollZero++; }
}

console.log(`position: track C's value == the record's +0x98..+0xa0   ${posOk}/${posN} calls bit-exact`);
console.log(`look-at:  unit(track D - track C) == the record's +0x128..+0x130   ${axisOk}/${axisN} calls within 2e-6`);
console.log(`fov:      160/tan(K/t) and 133.3333/tan(K/t) vs +0x38/+0x3c   ${fovExact}/${fovN} calls bit-exact, ` +
  `worst rel ${fovWorst.toExponential(2)}`);
console.log(`roll:     +0x40 is 0 in ${rollZero}/${rollN} calls (track B's keys are 0 through this segment)`);
const p = frames.slice(0, 5).map((x) => x.ptr);
console.log(`records:  ${p.map((x) => '0x' + x.toString(16)).join(' ')} - ${p.slice(1).map((x, i) => x - p[i]).join(' ')} bytes apart`);
const r = frames[0].rec;
console.log(`layout:   +0x60 ${r[0x60 / 4]} +0x64 ${r[0x64 / 4]}, counts A/B ${r[0x68 / 4]}/${r[0x6c / 4]}, ` +
  `arrays C/D/A/B ${[0x80, 0x84, 0x88, 0x8c].map((o) => '0x' + r[o / 4].toString(16)).join(' ')}`);
