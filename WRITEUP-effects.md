# Tribes — how the effects work

This file explains each effect of the original and how the readable port reproduces it. It covers the object
animation stage and the first frame composed from it. The other effects are ported too (`web/js/render/`, `web/porting.html`),
but not described here.

Addresses are the original's, in the unpacked program (the listing is `re/rc/code.dis`); every number below was
measured from the original, not guessed, and the file names are the port's.

## The per-object animation stage (0x13083c)

Every animated object is a 0x1c0-byte record that the scene walk hands to 0x13083c once per frame, with the frame's
time as its only argument. The routine turns "this object is between two keyframes" into a position, a 3x4 rotation
basis, a model-to-world matrix and its inverse. The port splits the four steps over `web/js/render/objectinst.js`
(this file), `web/js/render/anim.js` (the maths the original shares with the camera path), `web/js/render/matrix.js`
(0x1334dc / 0x133b2c / 0x1339b0 and friends) and `web/js/data/exp.js` (0x13416c).

### Key records

A key track is an array of 13-float (0x34-byte) records:

| offset | meaning |
|---|---|
| +0x00 | time (float32 seconds) |
| +0x04 | position x, +0x08 y, +0x0c z |
| +0x10 | in tangent x, +0x14 y, +0x18 z |
| +0x1c | out tangent x, +0x20 y, +0x24 z |

The record holds two arrays: the rotation keys at `[rec+0xa8]` (count in `[rec+0x9c]`) whose records are 0x40 bytes
with the quaternion at +0x10, and the position keys at `[rec+0xa4]`. Each array opens with a sentinel copy of key 0
and closes with two sentinels whose times are 65534 and 65535, so the search free-runs.

### Step 1 — the cursor (0x130248)

Before any interpolation the routine asks where the object sits on its rotation track. 0x130248 takes the frame time
and the record and:

1. searches the key array from `[rec+0xd0]` (the object's own cursor, so consecutive frames cost nothing): step back
   while `key[i].time > time`, step forward while `key[i].time < time && key[i+1].time < time` (0x12f90c);
2. remembers the pair: `[rec+0xd8] = trunc(key[i+1].time)`, `[rec+0xdc] = trunc(key[i].time)` — both narrowed by
   0x11338e, an `frndint` under control word 0x1f3f, i.e. truncation — then `[rec+0xd4] = (d8 - dc)` and
   `[rec+0xe0] = (time - dc) / d4`, both float32;
3. stores the new index back into `[rec+0xd0]` and into the global 0x1c3c98, which is how the routine's callers read
   it: the search returns its factor on the x87 stack and leaves the index in memory.

There is a second path: if bit 4 of `[rec+0x1b9]` is set, 0x140c42 wraps the factor with a `fprem` loop. It never
fired in the 45 captured calls (the flag was 0 in all of them), so the port does not guess at it.

`keyCursor(state, keys, time)` in `objectinst.js` is the port; the test compares the index and the factor bit for bit
on those 45 calls, plus the three span stores.

### Step 2 — the rotation: two slerps and a blend (0x1308b9..0x130973)

The record's quaternion is not simply read from a key; four keys are involved. Writing `i` for the cursor's index and
`t = [rec+0xe0]`:

* 0x12f180(key i's quaternion, key i+1's quaternion, t) → A (0x1308b9);
* the same pair with `t = [rec+0xe0]` over the *next* span, i.e. keys i+1 and i+2 → B (0x1308fc);
* a third slerp between A and B with the blend weight `t*(2-2t)` (0x130973), which is symmetric about the middle of
  the span and so keeps the quaternion continuous across key boundaries.

0x12f180 is a shortest-arc slerp: it flips one quaternion into the other's hemisphere when the dot product is
negative, then interpolates with `sin`/`cos` (0x12f180 calls into the Watcom maths wrappers). Closely dot products
where `sin` underflows are clamped. `anim.js`'s `slerpQuat` is the port; the reference dump checks 40 calls of each
of the three slerps, the blend weight separately.

### Step 3 — quaternion to 3x4 basis (0x134aa0)

The blended quaternion goes through 0x134aa0, which writes a 12-float basis (three rows of four, the fourth column
being zero) at `[rec+0x168]`: `0x1334dc` first clears it to the identity and the routine then overwrites the nine
rotation slots. The arithmetic runs in x87 double-extended precision and the products are subtracted in a fixed order,
so `quatToBasis` in `anim.js` reproduces the nine slots bit for bit on all 45 captured calls (a separate test of the
0x130fd0 track evaluation pinned the same routine's constants).

### Step 4 — the position and the matrices (0x1309b3..0x130bc6)

Each record either takes the class call at the start of this step or skips it; both paths are ported.

* The position track's search (0x12f90c) fills `[rec+0xd0]` and leaves its factor on the stack. The evaluation then
  builds four coefficients from that factor; the routine itself stores them at `[esp+0xcc..0xd8]` and dumping them at
  0x130a73 measured them directly: **at t = 0.048 the four are 0.99331, 0.00669, 0.0435 and -0.00219**, which is the
  textbook Hermite basis `1 + 2t³ - 3t²`, `3t² - 2t³`, `t + t³ - 2t²`, `t³ - t²`. The constants that build it are
  0x191074 = 2.0f, 0x191078 = 3.0f and 0x19107c = −2.0f.
* The four keys are key i's position (+0x04), key i+1's position, key i's out tangent (+0x1c) and key i+1's in tangent
  (+0x10), weighted in that order; the stores narrow to float32. `anim.js`'s `trackPosition(keys, i, time, 2, 3, -2)`
  is the same shape of evaluation, used by the object phase (0x130fd0) where it is verified.
* After the position, two 0x1334dc identities are built on the stack: one with `-[rec+0x84..0x8c]` in its translation
  slot, one with `[rec+0x90]`, `[rec+0x94]`, `[rec+0x98]` on its diagonal (the object's scale). Then 0x133b2c
  (`out = B * A`, eax = A, edx = B, ebx = out) computes `[rec+0xe8] = [rec+0x44] * [rec+0x168]` first (0x130b7d) and
  then `[rec+0x168] = scale * [rec+0x168]` (0x130b8a) — e8 is the product with the matrix *before* the scale, which
  matters as soon as the scale is not 1; 0x1339b0 copies the record's basis into the class table at
  `[0x1a145c] + ([rec+0x1ba] >> 16) * 0x4d + 5` (index 32 on every captured record); 0x13416c writes
  `[rec+0x128] = inverse([rec+0xe8])`; and `[rec+0xe4]` gets the frame stamp, which is also the early-out test at
  0x13085a (a second call in the same frame returns immediately).
* The coefficients and the field pairing are confirmed by logging the four loads with their effective addresses
  (`re/objstack.py`, hooks at 0x130a4c / 0x130a6e / 0x130a82 / 0x130a9c): key i's position x, key i+1's in tangent x,
  key i+1's position y and key i's out tangent y, exactly the pairing above. `tailPosition` reproduces all three
  coordinates of all 45 captured calls bit-exactly, read back at the stores (0x130a79 for x, 0x130ae1 for all three).
* **The matrix's last row is the position.** `[rec+0x168]` is a row-major 4x4 whose last row is written by the position
  store at 0x130a73 into `[rec+0x198]` — the two fields are the same memory. The scale product then leaves that row
  alone (the scale's last row is 0,0,0,1) and zeroes row 2 whenever `[rec+0x98]` is 0, which is why some captured
  matrices have a zero third row. `tailMatrices` reproduces +0x168, +0xe8 and +0x128 bit-exactly (all 16 floats) on
  all 45 captured records that reach this step.
* **The class call (0x130b53..0x130b65).** When `[rec+0x1bc] >> 16` is not -1 (38 of the 45), the routine calls
  `[slot+0x49]([slot+0x45], time)` on the class table's slot, then multiplies: `[rec+0x168] = [rec+0x168] * [slot+5]`.
  The slot is re-read after the call returns, so the product uses the matrix the *update* left there — it differs from
  the one the call found in 5 of the 38 captured records. Every captured call resolves through the table to fn
  0x130434, the mesh animation (0x130434 is ported as `meshanim.js`; the object phase and the mesh animation are the
  only two functions this demo's class slots point at). `tailMatrices` takes that post-call matrix as
  `rec.classMatrix` and applies the product before the two 0x133b2c products; with it, +0x168, +0xe8 and +0x128 match
  **38/38**, and the working matrix the call receives is the port's basis + position row in 38/38. Without a class the
  product is skipped (7/7).

## What is exact, and what is not

| piece | status |
|---|---|
| 0x130248 cursor (index, factor, span stores) | 45/45 captured calls bit-exact (`re/objstack.py`, `web/tools/test-objinst.mjs`) |
| the three slerps, the blend weight, the blended quaternion | 45/45 bit-exact each |
| 0x134aa0 basis | 45/45 calls, nine written slots bit-exact |
| tail position 0x1309b3..0x130adb | **45/45** captured records, all three coordinates bit-exact at the stores |
| +0x168 / +0xe8 / +0x128 | **45/45** records (7 with no class call, 38 with one), 16 floats each, bit-exact |
| the class product at 0x130b65 (0x130b53's call, then `+0x168 * [slot+5]`) | **38/38** bit-exact; the slot's fn is 0x130434 on every captured call, the update itself being `slotCall`'s |
| `[rec+0x1b9]` bit-4 warp of 0x130248 | never taken in the captured calls, not ported |

## The frame those values feed (0x119338..0x132b7a)

The port now composes a whole frame from the archive (`render/sceneframe.js`): the mesh animation 0x130434, the camera
0x1312d4, per mesh 0x14c3d0 (the view matrix mesh . camera, the eight-corner cull, the light chain moved into the mesh's
frame), the object pass 0x15a824 over each mesh's own 0x3c triangle list, the 0x14c5b8 bucket split and the 0x132a73
chain walk. What each node then draws is decided by the material the 0x3c record points at: `[material+0x6c]` is the
kind, `[material]` the texture base and `[material+0x10]` the palette, so a kind-3 object with a texture takes the
affine entry 0x1322ac (raster 0x1438da), one without takes the perspective entry 0x132118 (0x145386), and a kind-1
object with no texture takes the flat fill 0x131f80 (0x142876). Scene 1 at scene time 5.351 stages 25 of its 32 meshes,
inserts 254 objects and draws 95 + 95 + 64 of those three cases with no unported rasteriser. Against the demo's own
frame at that time, in this early measurement (later frames are identical in all 64000 pixels, see the README), all **62950 lit reference pixels are covered (0 missed)**, 1050 pixels are painted that the
reference leaves black, and **5282 of the 64000 pixels are bit-identical** - the rest differ because the rebuilt
scene's vertices drift 1-2 ULP (moving every textured sample) and because the driver's picture setup 0x115496 and fade
0x11952c are not applied. The camera record is an input, not a derivation: seven are in the scene and the current-shot
state 0x1154d7 is not ported, so record 6 was picked because it misses no reference pixel.

The numbers above come from the original running under Unicorn (`re/objstack.py 24 …`), whose replay delivers the timer
ticks at a fixed point in the frame-wait loop, so the captured times are one valid schedule of the demo rather than
what a real PC interleaves.
