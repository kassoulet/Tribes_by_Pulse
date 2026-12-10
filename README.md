# Tribes (Melon Dezign & Pulse) - reverse engineering / web port (in progress)

> **Change of approach (2026-12-03):** a static recompile is not accepted as the port (it is a mechanical translation of the machine code). The recompile in `re/rc/` stays as an offline reference; the web port will be readable JavaScript written per effect. The uncommitted `re/rc/x86js.py` changes are a stopped experiment.

DOS4GW (Watcom) demo, 320x200 16 bit, music by the USS XM player, 3D scenes driven by `SCRIPT.UNR` (XM order/row timeline). Original files (`Tribes.exe`, `TRIBES.TP7`, NFOs) are untouched. Display at 4:3 (pixels are not square) when it gets a player; the player must have pause and seek.

## Status: not playable; the readable port has its data layer, the renderer up to the pixel writers, the whole 0x14437e perspective path and both affine rasterisers (0x145386 / 0x1438da) from the vertex records, the polygon clipper (0x142370) that produces those records from an object's vertex list, and the ten-entry drawing dispatch (0x131f80..0x132518) that turns an object's polygon lists into the rasteriser calls. The player runs the demo's own timeline (SCRIPT.UNR driven by the XM's order/row, effect columns included) and paints the frames the port proves exact (4:3, pause, seek)

### Readable port (`web/js/`, started 2026-12-07)
Nothing is drawn yet: what exists is the archive and its packing, written from the original's own code and checked against it.
- `web/js/data/tp7.js` - TRIBES.TP7, the single data file: a chain of 95 entries (no directory), each a type byte + name + data,
  where the type byte is the loader class the original dispatches on ('0' stored, '2' LZSS, '3' arithmetic coded, 'j'/'p'
  textures).
- `web/js/data/lz.js` - the LZSS decoder at 0x11db00 (entries of type '2': the EXP scenes, the RAW pictures, TRIBES.PIC), with
  the bit/length/offset encoding of the original and its two asymmetries (the bit buffer refills eagerly at the 16th bit, so refill
  words interleave with the offset/length bytes; the offset byte is loaded after the second flag bit is shifted).
- `web/js/data/arith.js` - the arithmetic decoder at 0x11dc41 (type '3': both XM modules and the seven RGB/RAW credit pictures).
  Five adaptive models (literal-run length, literal byte, match/literal flag, match-length high, distance low), kept as the
  original's flat 16-bit word array addressed by byte offsets so the tree/sift/rescale code is a direct transcription. Two details
  found by diffing the original's own output: the bit after a match is **1 = literal run, 0 = another match** (the `jb` at
  0x11dd6f goes to the literal path), and the rescale happens **after** the symbol is decoded with the old tree (the root-frequency
  test at 0x11df74), not before it.
- Check: `node web/tools/test-data.mjs`, with references from `python3 re/lzref.py /tmp/tribes-agent/lzref` and
  `python3 re/acref.py /tmp/tribes-agent/acref` (each runs the original decoder by itself under Unicorn). Result 2026-12-07:
  **95 entries, 32 exact byte for byte (18 LZSS + 5 stored + 9 arithmetic-coded), 0 differing bytes, 1.2 s**; the 63 textures
  are decoded and compared separately (see the texture bullets below). The arithmetic entries: BEGIN.XM 1 033 504 bytes and ALEX.XM 899 852 decoded from 555 110 / 638 190, the seven
  192 000-byte RGB/RAW pictures, all 0 differing bytes; per-entry sizes are in `re/NOTES.md` sessions 12-13.
- `web/js/data/exp.js` - the UEXP scene parser (0x12b7a0): header (six counts + one float), materials, meshes, objects,
  scenes and keyframe (light) lists, read in file order and then put through the loader's own transforms: the 4x4 matrix
  helpers (identity 0x1334dc, copy 0x1339b0), quaternion normalisation (0x134c70), the relative turn keys (each key composed
  with the one before it, first time zeroed), the mesh matrix's inverse (0x13416c: adjugate over the determinant, the matrix
  the vertex stage actually reads), the vertex transform (0x12bf13: dot of (x, y, z, 1) with that inverse's columns), the UV
  scales (256.0 and -256.0, 0x190f83 / 0x190f8b) and the scene value tracks (2400/(v*180/pi), 0x12ceaa). Record
  layouts, all derived from the disassembly and then checked against memory, are in the file header.
  Reference: `re/uexpref2.py` runs the original parser on a scene file without booting the demo (it fakes the file read and the
  Watcom allocator) and dumps its structures; `PTRACE=1`/`BTRACE=1` hook its record stores when a layout needs pinning down.
  Check: `node web/tools/test-exp.mjs` - **14/14 EXP entries exact** on the header, every material field (except byte +0x6c,
  which the original overwrites with a loader value, 2 instead of the file's 3, for SCENE8's `KID TORSE`), every mesh's names,
  counts, fifteen floats, triangle indices, every object (matrix, two vectors, u16, both key counts), every scene's four track
  counts and every key list's name, colour, energy and key count.
  **The transform stage is bit-exact as of 2026-12-07:** the +0x1a8 mesh matrix (0x13416c) **10480/10480 floats**, the
  vertices **94338/94338**, the UVs **59616/59616**, the composed turn keys **20840/20840**, the objects' rotation keys
  **2960/2960** and their position keys **1536/1536**, all 0 differing bits (`ref.mat`
  in the dumps is the inverse caught at 0x12be8f, the call's return, because the loader resets +0x1a8 to the identity right
  after the vertex loop). Two things were needed: the x87 stages have to be replayed in double-double (plain doubles left 12 of
  94338 vertices and 3711 of 20840 key floats one ulp out), and the turn keys are composed in a second pass (0x12d85a) that was
  not in the record loops: its product is 0x134894's exact association, `((aw*bw - ax*bx) - ay*by) - az*bz` and the three
  vector analogues, stored without renormalising (only the file's own keys go through 0x134c70). Those numbers are printed by
  the same test; they are measured, not estimated. **Not ported:** the three fields at +0x10..+0x18 of each 0x34-byte object
  position key (525 floats). Their store site is not pinned down and no fitted rule reproduces them (central difference
  matches 390 of the 585 interior floats, the time-scaled variants fewer), so they are left out rather than guessed; the test
  skips them and says so. The scene tracks' values and the light keys' seven floats are not compared either (only their
  counts).
- `web/js/data/exp.js`, the light records - the last stage of the same loader: **the 0xf4-byte records the frame walk
  iterates are now built from the scene file**, not taken from a capture. The fill is 0x12d283..0x12d4d9, right after the
  material loop: 16-byte name at +0x04, the file's third float at +0x2c, the second at +0x34 (the first is stored at
  0x12d2f4 and overwritten at 0x12d301), colour at +0x38/+0x3c/+0x40, key count at +0x58, a (n+3)*0x34-byte key array at
  +0x60, 0xffff at +0xf2 and the chain pointer at +0x30 (the last record's is zeroed after the loop, 0x12d4db; the head
  goes to 0x1a1424).  Each key holds six floats at +0x00/+0x04/+0x08/+0x0c/+0x28/+0x2c and a dword at +0x30; key 0 is a
  copy of key 1, keys n+1 and n+2 copies of key n, the first two times are zeroed and the last two take 65534 / 65535 -
  the same sentinels the mesh and object key arrays use.  `lightStores` replays the fill's stores in the original's order
  and `lightRecords` chains the records.
  Check: `re/keyrec.py` logs every store into the array from its allocation to the first walk, and `re/lightref.py` dumps
  the finished array plus every key array at 0x12d4e3 and the records again as the walk reads them.  `node
  web/tools/test-keyrec.mjs CAPTURE.json` on scene 1: **29/29 stores in order** (name, colour, both energies, 0xffff, the
  third float, the key count, the chain) and **888/888 bytes** of the two records and their two 208-byte key arrays exact;
  the six walk dumps agree on every field the fill owns (500/500 bytes each).  The two heap pointers cannot be compared by
  value, so they are checked structurally: an 8-byte-aligned block of (n+3)*0x34 bytes, and the array's own next record.
  **What changes between the fill and the walk, measured with the same two dumps:** the light's position (+0x14..+0x1c,
  which the fill leaves zero - the record's own key at time 0 appears there), the chain at +0x30 (record 0 points at
  record 1 after the fill, record 1 at record 0 by the walk: something reverses the list, and it is not identified) and
  +0x5c (0 then 1); the key arrays are unchanged.  Two probe findings worth keeping: the walk's entry as executed is
  **0x132608**, not 0x132606 (that is a 2-byte `mov eax,eax` pad, and no `call 0x132606` exists in the code object - the
  walk is reached through a pointer), and 0x1136cc/tag 0x273 leaves the 24 bytes at +0x10..+0x27 of each key at zero.
- `web/js/data/jpeg.js` - baseline JPEG, for the 45 photographic textures (and the four `GRD6*.PNG` entries, which are JPEGs
  with a misleading extension). It reproduces the decoder the executable links (IJG libjpeg 6a; its error strings are in the
  binary and the loader builds a `jpeg_decompress_struct` with version 61) rather than merely "a" JPEG: the same integer IDCT
  (`j_idct_islow`), the same fancy chroma upsampling (triangle filter, including its +8/+7 and +1/+2 rounding biases and the
  `*4 + 7` last-column bias), the same canonical Huffman walk and the same fixed-point YCbCr->RGB tables.
- `web/js/data/png.js` - the 18 palette textures (`KIDBODY.PNG`, the `GRD*`, the `TPL*`): 8-bit colour type 3, no interlace.
  Inflate (RFC 1951/1950), the five PNG row filters and palette expansion are implemented here; zlib/libpng are what the
  original links.
- Check: `node web/tools/test-tex.mjs` against references from `python3 re/texref_pillow.py /tmp/tribes-agent/texref`
  (Pillow = libjpeg-turbo's IJG-compatible integer decoder + libpng). Result 2026-12-07: **63/63 textures exact in RGB** - 45 JPEG
  (25 are 4:4:4, 20 are 4:2:0; 256x256, 320x200 and one 640x480) and 18 PNG (17 of 256x256, one 128x128), 0 differing bytes.
  Two mismatches were found and fixed this way: the IDCT's second pass wrote its eight results in linear order instead of IJG's
  0,7,1,6,2,5,3,4, and the 4:2:0 upsampler used libjpeg's `*4 + 8` last-column bias where the source has `*4 + 7`.
  **Caveat, measured not inferred:** this is exactness against libjpeg-turbo/libpng, the libraries the original links, not against
  the 1997 binary itself. `re/texref.py` runs the original texture loader under Unicorn but its archive stream comes up empty
  (the TP7 entry never reaches libjpeg's source manager), so the binary's own decoded pixels have not been compared yet; what is
  proven is that the port implements the same documented integer pipeline the linked libjpeg 6a uses. The wrapper's stream
  path is traced now: 0x1358a3 is `lseek` (int 21h ah=0x42, whence in BL, offset in EDX), 0x1358e6 is `tell` (lseek whence 1),
  0x1358fd adds the buffered position at +0x4, and the read still has to be found - no int 21h ah=0x3f for the archive fd is
  reached, so the stream object handed to the JPEG loader is not the one the harness opens (details: `re/NOTES.md` session 16).
  Session 18 got past the archive lookup (the fake entry is used and the loaders run) but the wrapper's stream reaches libpng
  with a **NULL read function** (`Call to NULL read function`, then `Read Error`, then an int 0d at 0x1511e6), so the object
  built at 0x1362e0 is still not the one the decoders are supposed to read.
- Renderer: **the animation, matrix and vertex stages are ported and checked; the polygon and span stages are not.** The scene 1 loop
  (0x119338, 167 instructions) runs a scene clock from the EXP header float (`time = 0x1a1288 * 0x190c11 * counter`, ending at
  `[0x1a1484] + 0x190c15`), then the scene evaluation (0x115496), the particles (0x1167d8), one call per mesh to the 3D
  renderer 0x130434(mesh, time), the light lists (0x13110c), the 2D/background pass (0x132608) and the palette/dither pair
  (0x132e04/0x132e82).
- **What a frame actually runs, measured** (`re/frameprof.py SECS OUT.json [FROM_VT]`, which boots the demo and histograms the
  executed EIPs and call targets of one flip-to-flip frame): the frame at vt 20.005 is **1 864 145 instructions**, and 51 % of
  them are two span loops (0x1451b7 37.6 %, 0x145eb7 13.8 %), then the matrix multiply 0x133b2c 8.1 %, the span clip 0x145380
  8.0 %, the flip memcpy 5.2 %, span init 0x144378 4.6 %, span setup 0x15a824 4.5 %. Per frame it draws **298 triangles**
  (0x131b00), inserts 276 spans in the depth queue (0x12e07c), updates 53 meshes (0x130434), multiplies 207 matrices
  (0x133b2c) and slerps 117 times (0x12f180). `re/frametrace.py SECS OUT.json [FROM_VT]` gives the path from the traced
  stacks: frame loop -> light 0x13110c -> **0x130fd0** -> the depth-bucket walk 0x132ae7 (bucket list 0x1c3cf0, 0x400
  entries) -> dispatch on the material's `+0x6c` byte (1 -> 0x131f80/0x132038, 2 -> 0x132490/0x132408, 3/4 -> 0x132118/
  0x1322ac, 0x12 -> 0x132518, 0x23/0x24 -> 0x13236c) -> **0x131b00** (clip, then the span function) -> span library
  (0x144378 / 0x142870 / 0x145380) -> the two loops above. So the per-mesh 0x130434 only builds matrices (world +0x268, its
  inverse +0x2a8, basis +0x2e8, eye position +0x318); it emits no geometry. Numbers and the vertex-record dump: `re/NOTES.md`
  session 20.
- `web/js/render/anim.js` - the three routines 0x130434 interpolates with, written from the assembly: `keySearch` (0x12f90c:
  walk a 0x34-byte key array to the pair around a time, return the factor and the index), `slerpQuat` (0x12f180: the
  shortest-arc quaternion slerp, dot sign flip when it is negative, linear blend when `1 - dot < 1e-5`, weights
  `sin(t*theta)/sin(theta)` through the Watcom `acos` at 0x140c12) and `quatToBasis` (0x134aa0: the 3x4 basis, whose nine
  stores put the rotation's terms transposed and mirrored - it is a world-to-view basis, not the object's rotation).
  Reference: `re/animref.py` calls those three routines under Unicorn on fixed inputs (no demo boot needed) and dumps the
  results (`~/venv/bin/python -I re/animref.py /tmp/tribes-agent/anim.json`, seconds); `node web/tools/test-anim.mjs`
  compares against that file. Result 2026-12-07: **slerp 38/38 cases bit-exact in float32** (the 76
  references with a non-zero `phase` argument are dumped but not claimed - no call site passes one), **keySearch 30/30
  factors and 30/30 indices**, **quatToBasis 11/12 matrices bit-exact** as of 2026-12-10 (the twelfth is the test's
  documented 1-ULP case, every value within 1.19e-7).  It was 2/12 until the diagonals were written the way the original
  computes them: each is `1 - 2*(two of the rounded squares)` (`1-2*(zz+ww)`, `1-2*(yy+ww)`, `1-2*(yy+zz)`), not the
  algebraically identical `2*(a^2+b^2)-1`, which rounds one float32 ULP differently in the square and ~128 ULP in the
  near-zero diagonal.  The first version's note blamed the port for not rounding the squares; the object phase's capture
  showed the roundings were already right and only the expression's shape was wrong.
  `trackPosition` (0x130fd0) is the position track the object phase 0x13110c runs before its model matrix: key i's
  position at +0x4 and out tangent at +0x1c, key i+1's in tangent at +0x10 and position at +0x4, and four coefficients
  from the factor - with the constants [0x19109c] = 2, [0x1910a0] = 3, [0x1910a4] = -2 the first three are the Hermite
  basis, while the fourth is `t^3 - t^2` (the `fsubrp` order at 0x131097; a first port with the other sign changed
  every non-zero h3), so the in tangent is added as in the textbook form.  Every store is float32.  `re/objref.py` hooks
  0x130fd0 itself, its argument at **[esp+4]** (the earlier probe read [esp+0x18] and printed denormals, because a code
  hook fires before the pushes), the key pair keySearch settled on (0x131009, index in 0x1c3c98), the coefficients at
  0x13109f and the stored position: **156 calls over vt 17.13..20.1, positions 156/156 bit-exact in float32,
  coefficients 124/156 exact with the other 32 one ULP out (max 1.14e-13), always h0** - the factor is a 64-bit x87
  quotient, the port's a double.  Those 156 tracks are every one a static pose, so they cannot test the weighting; a
  252 s sweep (`re/sweep2.py 252 OUT`) finds **0 of 4313 animation calls whose key pair has a differing pose**, i.e. the
  production never moves an object with this track.  The check therefore forces it: `re/objref.py 21 OUT 17.0 40`
  overwrites both key records before the routine reads them (positions, both tangents, and the next key's time so the
  factor lands at 1/2) and dumps the patched pair - **40/40 positions and 40/40 coefficient sets bit-exact in float32**,
  which is what pins down which key field each coefficient multiplies.  The object phase 0x13110c itself, with the right
  time, now runs on **56 of the 60 captured calls** (the other 4 have `[obj+0x6c] == time` and take the early return at
  0x13111d): each copies the position to +0xa0..+0xa8 and the animation stamps +0x6c, **56/56 copies equal to the
  captured +0xa0**, and both records are kind -1, so the model-matrix branch (0x131157..0x131224) is skipped and the
  position is unchanged.
- Camera: **located.** `SetCam` (0x111ef0) parses its three numbers and stores them at 0x19efe0 / 0x19ebe0 / 0x19e7e0 + 4*i,
  i = [0x194314]; the scene-start callback it registers (0x1100c8) then sets **[0x1a13e8] = [0x1a144c] + 0x138 * index** (the
  camera record, stride 0x138 bytes - the pointer 0x130434 reads), `[0x1a1288]` = the second number when it is non-zero, and
  `[0x19437c]` = `int(third * [0x190004] / [0x1a1288])`, the frame count the scene clock above multiplies by. `re/camref.py`
  boots the demo and dumps every camera record it reaches plus a change log (`changes.json`: time, pointer, index, speed,
  count, header float).
- `web/js/render/matrix.js` - the renderer's matrix helpers, ported from their own routines and checked against
  `re/matref.py` (a unit-call oracle: these are pure maths, so it calls each function under Unicorn on random inputs without
  booting the demo, ~5 s): 0x1334dc identity, 0x1339b0 copy, 0x133258/0x133298 zero, 0x13354c embed a 3x3 into a 4x4,
  0x133cd8 and 0x133ee4 rotations from a (sin, cos) pair, 0x133e50 a rotation from an angle (a whole 4x4, not a 3x3 - the
  oracle corrected my first reading), and the two products 0x133b2c (`out = B*A`, 4x4) and 0x1339f4 (3x3). Both products
  accumulate in **float32** (`fadd [ebx]` / `fstp [ebx]` after every product), which is why a double accumulator would not be
  the same function. Layouts: a 3x3 is **9** floats, a 4x4 is 16, both row-major. Check: `node web/tools/test-mat.mjs` -
  **every case bit-exact, 0 differing bits** (zero 9/9 and 16/16, identity and copy 16/16, embed 16/16 x4, rotX and rotZ 9/9
  x6 each, the angle rotation 16/16 x6, the 4x4 product 16/16 on all 24 aliasing cases, the 3x3 product 9/9 x4).
- `web/js/render/project.js` - the vertex stage, ported from the per-vertex body of the polygon projector
  (0x15a894..0x15aa97). A vertex record (0x60 bytes) is transformed and projected at most once per pass: the pass id is
  stamped into +0x40 from 0x1a13ec, which moves on by 4 per object (`0x100`, `0x104`, ...) rather than per frame, and a
  record already carrying it is skipped. The view matrix is the 3x4 at **0x1c61b0**, column-major *by output* (M[o],
  M[4+o], M[8+o] and the translation M[12+o] - the same shape the loader's inverse has, so a 16-float row-major array
  works unchanged): +0x18 = x*M0 + y*M4 + z*M8 + M12, +0x1c with the row-1 coefficients, +0x28 with row 2, each stored
  float32 (0x15a8ac..0x15a92e). Then +0x5c = 1/[+0x28] (0x15a9d4), **+0x20 = 160 + (x_view*238.5324)/w** and
  **+0x24 = 100 + (y_view*198.777)/w** (0x15a9ee / 0x15a9f1) - a **320x200** drawing buffer, not 640x480 - and +0x3c the
  frustum flags: 1 right, 2 left, 4 bottom, 8 top, 0x10 behind the eye (`w < 0.5`, the branch at 0x15a9f9, which only
  flags and leaves +0x20/+0x24/+0x5c alone). The two focal lengths are copies of the camera record's own +0x38/+0x3c; the
  near plane is 0.5.
  **This corrects the session-20 notes:** +0x20/+0x24 are the projected screen coordinates, and +0x2c/+0x30 are not screen
  coordinates at all - the material drawer copies them out of the triangle's uv pair (0x132134/0x132140, from
  `[[tri+0x24+4i]]`), three pairs per triangle.
  The whole record, with the writers and readers measured per record by `re/vfields.py` (2026-12-08, one frame,
  362 827 field writes on the 382 records the draw stage hands to the span bodies):

  | field | meaning | written by | read by |
  |---|---|---|---|
  | +0x00, +0x04, +0x08 | world x, y, z | **once per instance** by the object->world transform 0x12bf83/0x12bfb4/0x12bfe1 (3x4 matrix on the caller's stack, `add eax,0x60` per vertex; scene 1 at vt 14.92).  No store of it happens in a draw frame | the projector, 9 times per vertex (0x15a8ac/0x15a8b4/0x15a8bd, then 0x15a8c6/0x15a8d8/0x15a8e1 and 0x15a8ea/0x15a8f6/0x15a907) |
  | +0x0c, +0x10, +0x14 | **smooth vertex normal** (unit length) | **the face normals first**: 0x13fa6a computes `unit((v1-v0) x (v2-v0))` in x87 and stores it at tri+0x14/+0x18/+0x1c (0x13fb63/0x13fb6e/0x13fb76, 1e-6 divisor when the length is 0); then 0x13fbc5/0x13fbd0/0x13fbdf zero the three dwords, 0x13fc41..0x13fcd0 adds the face normal of every triangle to its three vertices (three float32 adds each), and 0x13fd30..0x13fd98 normalises; once per instance | **only those loops** - the projection, the clip and every span body read other offsets, so an unlit mapper never consumes it |
  | +0x18, +0x1c, +0x28 | view-space x, y, w | 0x15a92b / 0x15a928 / 0x15a92e (projection), or interpolated by the clip 0x15a735 / 0x15a738 / 0x15a789 | the projection itself, the clip, the span bodies |
  | +0x20, +0x24 | screen x, y (320x200) | 0x15a9ee / 0x15a9f1, or 0x14c842 / 0x14c845 plus the clamps 0x14c850 / 0x14c861 / 0x14c87b / 0x14c891 | the span bodies (scanline walk, `fld [v+0x24]`) |
  | +0x2c, +0x30 | the triangle's uv pair, copied in by the drawer | 0x132134 / 0x132140 (0x1322c8 / 0x1322d4 for material 4) | the span setup (u/w, v/w) |
  | +0x3c | frustum flags | 0x15a9d9 (or 0x15aa8a behind the eye), 0x14c894 (forced 0) | the polygon tail (`and edi,[eax+0x3c]`) |
  | +0x40 | pass stamp | 0x15a8a9 | the projector's skip test |
  | +0x44, +0x54, +0x58 | 1/w, u/w, v/w | the span prologue, 0x14439c / 0x1443a4 / 0x1443aa and the 0x1443b6 / 0x1443be / 0x1443c4 copies | the span walk |
  | +0x5c | 1/w | 0x15a9d4, or 0x14c837 | the depth key and the span setup |

  **Who builds the matrix 0x12bf83 consumes** (traced per record, 32 meshes of scene 1, `re/xfmref.py`): it is the mesh
  record's own 4x4, not a per-frame object matrix.  The loader writes the mesh's twelve file floats at 0x12bd82..0x12be4b
  into +0x168 (rows 0-2 = the rotation, row 3 = the translation, last column (0,0,0,1)) - that is the file's
  **world->object** matrix - calls 0x13416c at 0x12be8a to invert it into +0x1a8 (object->world: the sampled scene-1
  mesh `KID LEG U L` goes from rows (-0.248605, 0.966504, -0.0637637 / -0.956644, ...) to their transpose with
  translation (-142.192, -644.264, 87.0651)), and 0x1339b0 copies those 16 floats to `esp` at 0x12bf07 (`edi=4` rows).
  So the "3x4 matrix on the stack" is [mesh+0x1a8] verbatim (32/32 meshes equal), and +0x00..+0x08 are **world**
  coordinates, which is what the projection's view matrix expects.  The object records' own matrices at +0x04..+0x40 are
  built by the same twelve-float rule at 0x12c5ab but do not feed this stage; the per-frame per-object inverses are
  0x13081b / 0x130bb4, a different life (they write +0x268/+0x2a8 of the renderer's own record).

  Two record families share this layout: a **mesh/instance record** carries object-space coordinates, so it goes through
  the 0x15a894 transform (and, earlier in the frame, through 0x14c7fc as well); a **clip-generated record** (allocated at
  [0x1c2bd4], 0x60 bytes per clip) only ever receives view-space values interpolated by 0x15a6f0 and is projected by
  0x14c7fc, so its +0x00..+0x14 keep the allocator's 0xEEEEEEEE fill for good - proof that a clipped vertex never needs
  world space or a normal.  Two kinds of hit in the writer lists are not vertex writes at all: [tri+0x30/34/38] can point
  0x20 or 0x40 *into* a 0x60-byte record (then a neighbour's +0x44 is seen at +0x04), and the triangle queue's
  `rep movs` at 0x142411/0x142420 copies whole blocks across the same arenas.  Filtering by the instruction's own
  displacement leaves 111 of the 2232 apparent +0x00..+0x14 writes, which is why the table is stated per record.
  Check: `re/projref.py` boots the demo, hooks the per-vertex loop head 0x15a898 and dumps, per vertex, the record before
  the transform, the 3x4 view matrix, the scene constants (0x1a13f4..0x1a1404) and the eight stores; `node web/tools/test-proj.mjs`
  compares the port against it. Result 2026-12-08: **158/158 vertices, 0 differing values** - +0x18 158/158, +0x1c
  158/158, +0x28 158/158, +0x3c flags 158/158, +0x40 stamp 158/158, +0x20/+0x24/+0x5c 153/153 each (the other five are
  behind the eye, where those three fields are not written). The demo's frame contains **no** behind-the-eye vertex, so the
  oracle forces five: it solves the view matrix for an input that lands at w = 0.25 just outside the right and top planes,
  and the original then reports flags 0x19 (right|top|behind) - matched in all five. 258 of the 416 dumped cases were
  dropped as belonging to a later pass (a record revisited after the stamp moved on); the test says so.
- `web/js/render/span.js` - the span rasteriser's **pixel loops** (0x145276, 0x145308, 0x145364 and 0x145eb7), which are
  51 % of a scene-1 frame's instructions. Each pixel is one lookup in a 256x256 table of 16-bit texels indexed by `u | v
  << 8`; the two texture coordinates are 40-bit values split between a register and half of ecx, with the fraction in
  bits 16..31 because the setup stores them as the double `x + 1.5*2^36` (1.5*2^40 in the restart blocks). 0x145eb7
  adds patched immediates; 0x145276 folds the texel it just read into the low half of the step register, so the low 16
  bits of the accumulator carry the texel (dead bits, but the carry into bit 16 is real and is reproduced).
  Check: `re/fbwr.py` captures one frame's framebuffer through the row table at 0x1c4cf0 and `node web/tools/test-span.mjs`
  replays every loop iteration: **pixel 92750/92750, address 92750/92750, accumulator 88310/88310, 0 differing values**
  (2026-12-08; 0x145308's blocks were missing from the earlier capture, 88593 -> 92750 iterations).
- `web/js/render/walk.js` + `node web/tools/test-walk.mjs` - the frame-level part of the walk 0x132606: the projection
  constants and clamps it derives from the frame context, the row table its rasterisers index, and **the light loop**, the
  first producer of chain nodes the port owns end to end.  0x13274b..0x1327c4: focal x/y are [ctx+0x38]/[ctx+0x3c], the x
  and y centres are 0.5*width / 0.5*height (0x191104 = 0.5, 0x19110c = 2.0), the clamps are width-0.5 / height-0.5
  (0x191114 = -0.5), with width/height loaded by `fild`, i.e. integers.  0x132652: row i of 0x1c4cf0 = [ctx+0x04] +
  2*i*[ctx+0x2c].  0x13284f: each light's +0x14/+0x18/+0x1c goes through the view matrix at [ctx+0xa8] (column-major by
  output, the layout project.js's `viewDot` uses), the projection 0x14c718 puts x/y at +0x44/+0x48 and focal*[0x1a1464]/w
  at +0x4c/+0x50, a light behind the eye (`w > [0x1a1404]` fails) or with +0x4c >= the max-x clamp is dropped, and the
  depth key `(w*3 + [rec] + [0x1a1498]) * [0x1a149c]` becomes a 10-bit bucket through the `not`/`or 0x80000000`, `sar 22`
  fold.  0x14c5b8 (the bucket split) is ported too: it clears 0x1c3cf0 and pushes every node of 0x1c2c30 onto its own
  bucket's head, so each bucket chain comes out **reversed**; the check below compares the resulting 1024 chains, not just
  the walk.
  `chainWalk` is the chain phase 0x132a73..0x132bf2: **two streams merged by bucket, highest first** - the bucket table
  0x1c3cf0 (the object nodes, with their context's frame stamp at +0x20 as the staleness test at 0x132aef and the kind
  switch objectkind.js ports) and the sorted list of light/particle nodes whose +0x0 is 1 or 2.  For bucket index i =
  0x3ff down the walk draws object buckets while `i >= headBucket`, otherwise one list node; once i goes negative the
  rest of the list is drained.  That order is what decides which writer covers which, so it is the composition frame.js
  needs; the leaves (the flare 0x129808 and the particle 0x116ae4 draws) are still not ported, so `chainWalk` reports
  each visit instead of painting.
  Check: `re/lightref.py` hooks the loop's insert (0x13298f) and dumps, per light per frame, the record's position, the
  four fields the loop writes, the projection's stack work, the flags, the node's kind and bucket, the constants and the
  16 floats of the view matrix.  `node web/tools/test-walk.mjs CAPTURE.json` on scene 1, 47 frames: **94/94 light records
  exact** - x, y, +0x4c, +0x50, bucket and kind, 0 differing bits, and the projection re-run on the captured view-space
  values gives max |dx| = max |dy| = 0; the constants reproduce the frame's own (centre 160/100, clamps 319.5/199.5) and
  the row table its 200 rows of 640 bytes from 0x408a5f8.  `re/chainref.py` dumps a walk's two tables, every node and
  the visit order; `node web/tools/test-chain.mjs CAPTURE.json` replays the merge on the same nodes: **3 frames, 1309 /
  1307 / 1307 visits in the same order** (1024 bucket drains, 282 / 280 object nodes, 3 list nodes each), 0 differing.
  The bucket table is checked the same way: `re/chainref.py` keeps each node's +0x8 (its successor in 0x1c2c30), so the
  port rebuilds those chains and runs 0x14c5b8 over them - **3 frames, all 1024 chains identical**, 282 / 280 / 280
  object nodes, 0 differing.
  `particleNode` + `insertNode` are the particle phase 0x1329af and the insertion it shares with the lights, 0x1325b4: the
  record's +0x28/+0x2c/+0x30 is depth-keyed with the same third matrix row and the same `(w*3 + [rec] + [0x1a1498]) *
  [0x1a149c]` fold as the lights (0x1329d0..0x132a4b), and the node is kind 2, record at +0x4, bucket at +0x8.  The list
  is **descending by bucket and stable**: an equal bucket goes after the nodes already there.
  What is **not** ported on this path, so a frame is still not built from the scene alone: the camera 0x1312d4 and the
  eleven begin-frame resets, the object phases that fill 0x1c2c30 (the per-object transform 0x13110c and the kind's draw
  function it calls through [0x1a145c] + kind*0x4d, the lighting 0x14c3d0), the flare draw 0x129808 and the sprite
  blitters behind the billboard - which is why frame.js still replays the captured lists (the node set and the order are
  now computed, the polygons are not).
- `web/js/render/billboard.js` + `node web/tools/test-part.mjs` - **0x116ae4**, the draw a kind-2 node reaches
  (0x132bd2). The record is a point cloud: +0x88 count, +0x8c vertices of 0x1c bytes ({+0,+4,+8} camera-space xyz,
  +0x18 a row), +0x94 pixel base, +0x98 the sprite size N (3 or 5, selecting the blitter 0x129a98 / 0x129b6f), +0x9c
  the mode. Each vertex takes the frame matrix's three rows; `w <= [0x1a1404]` drops it at the near plane, otherwise
  `sx = fistp(focalX*X*float32(1/w) + centreX)` and `sy = fistp(focalY*float32(Y)*float32(1/w) + centreY)` - the
  reciprocal and Y are narrowed to float32 by stores the original does mid-expression (0x116c1d, 0x116c3f), X is not -
  and `fistp`'s default control word rounds half to even, not toward zero (0x11338e is the truncation helper the row
  uses, which is why the row can be truncated and the coordinates cannot).  A vertex is then clipped to `0..width-N`,
  `0..height-N` and blitted with `(x, y, 640, base)`; mode 2 offsets the base by `2*N^2*round(+0x18)`.
  Check: `re/partref.py` finds the demo's one particle - [0x1a1490] is 0 except for vt 35.340..44.289 - and dumps three
  walks of it, with every vertex iteration, the two ints the projection stores, the reciprocal and Y it narrowed, and
  every blitter call. `node web/tools/test-part.mjs CAPTURE.json`: **3 frames, 9569 vertices each, 8154 / 8154 / 8199
  blits with identical arguments (x, y, row bytes, pixel base), 0 differing**; the node's bucket is 805 against the
  original's 805 and the list comes out [2:805, 1:802, 1:800], matching.  Scene 1 has no particles, so this path's
  numbers come from that one particle only; nothing else in the demo was checked.
- `web/js/render/objtable.js` + `node web/tools/test-objtable.mjs` - **where the walk's object nodes come from**, which
  the earlier notes had wrong: the table 0x1c2c30 is filled inside the walk itself, not by the object phase.  The walk
  calls 0x12e058 at 0x132634, which zeroes the 0x400 heads and resets the node arena `[0x1c3c30] = [0x1c3c34]`; the only
  insert is 0x12e07c, called from 0x15ad14 in the scene loop, with `eax` = the object's depth key and `edx` = the payload:
  bucket = key & 0x3ff, depth = key >> 10 (arithmetic), a 16-byte node `{+0 payload, +4 depth, +8 the old head}` pushed
  onto the bucket's head.  The key is the object's depth through the same `not` / `or 0x80000000` fold as the lights but
  then **`shr 0xc`** (logical), so the table's bucket is bits 12..21 of the folded depth and the node's +4 is bits 22..31
  - which is why 0x1c2c30 has ~108 non-empty heads while the split's 0x1c3cf0 has 12.
  Check: `re/fillref.py` dumps a frame's insert sequence and the table 0x14c5b8 then reads; `node
  web/tools/test-objtable.mjs CAPTURE.json` replays it: **3 frames, 282 / 280 / 280 inserts reproduce all 1024 heads and
  every node (payload, depth, next) exactly**, arena end 0x40e9430 / 0x40e9410 / 0x40e9410, 0 differing.
  `objectDepth` answers the question the earlier notes left open: the depth is **not** a captured key but the sum of the
  object's three sub-records' view-space z (`+0x28`) added last-first onto [0x196c74], plus the bias [0x196c8c] (which
  the caller sets to `[ecx] + [0x1a1498]` at 0x14c59d..0x14c5aa), times [0x1a149c] (200.0), stored as a float32 at
  0x196c88.  That `+0x28` is not a mystery either: it is the same function's vertex stage (0x15a8ac..0x15a928, stored at
  0x15a92e), i.e. `projectVertex`'s `V.w` in `web/js/render/project.js` over the record's world xyz and the matrix
  0x1c61b0.  Check: `re/depthref.py` dumps the three sub-records' world xyz and their own +0x28 / +0x3c, the matrix, the
  base/bias/scale and the stored float32 at 0x15acfb and the key at the call site 0x15ad12; `node
  web/tools/test-depth.mjs CAPTURE` rebuilds the w values through `projectVertex` and then sums them: **1200/1200
  sub-record +0x28 bit-exact and 1200/1200 flag words reproduced, 400/400 depths bit-exact in float32 and 400/400 keys
  exact** at vt 17.135 - so the depth runs from the scene geometry the port has, not from captured numbers.  The base and
  the bias are 0 in every one of those 400 (the camera is at the origin and [0x1a1498] is 0 there), so their place in the
  sum is read from the listing; the w values, the 200.0 scale and the insert test are exercised.  That insert test is
  0x15aa9c: the three flag words ANDed (0x15aa90) and any object with a non-zero result never reaches the depth store, so
  it is never inserted - all 400 dumped objects pass it.
- `web/js/render/scene.js` + `node web/tools/test-scene.mjs` - **the object stage as a builder**: 0x15a824 takes a
  frame's object list and leaves the 0x1c2c30 table.  `buildObjectNodes(objects, frame)` runs, per object and in the
  routine's own order, the plane test (0x15a83a), the vertex pass (project.js `vertexStage`), the frustum AND that drops
  an object at 0x15aa9c, the material's tail (objshade.js), the depth (objtable.js `objectDepth` over the three w's,
  added last record first), its key and the insert 0x12e07c.  What it does not derive is the object list itself - the
  world position, the three vertex records and the material come from the scene's instancing (0x12bf83 and friends),
  which is not ported - so the caller passes the list; everything from that list to the nodes is computed here.  Check:
  `re/tailsref.py` also dumps the finished table of every pass that starts from an empty one (the walk clears
  0x1c2c30 once per frame, so only the first pass after a clear can be checked alone): the 0x400 heads, the arena's base
  and next pointer, every 16-byte node, and the key each object inserted with.  `node web/tools/test-scene.mjs CAPTURE`
  rebuilds each pass.  At vt 17.9: **8 passes, 112 objects, 58 insertions - 0 keys differ, 0 of 8192 bucket chains
  differ, 448/448 object fields (the tails' +0x2c / +0x30 / +0x44 / +0x48 and the light sum at +0x8) equal, no arena or
  count mismatch**; single passes at vt 17.62 (7 inserted of 14), vt 18.52 (8 of 14) and vt 60.02 (30 objects, all
  culled) are also exact.
- `web/js/render/modelmat.js` + `node web/tools/test-modelmat.mjs` - **the model-matrix block 0x131157..0x131224** of the
  object phase 0x13110c.  `[obj+0xf0] >> 16` is a class index into the same 0x4d-stride table the walk uses for
  materials; -1 ends the phase there, which is what every object the production has does (**732 of 732 phases over
  vt 15..40**), otherwise the class's update `[slot+0x49]` runs and the object's position then goes through the 3x4 the
  class keeps at `[slot+0x45]+0x2e8` - columns at 0x2e8 / 0x2f8 / 0x308, translation at 0x318..0x320 - each output
  `((x*M0 + y*M1) + z*M2) + T` in the x87's extended precision, stored float32 to +0x14/+0x18/+0x1c.  The products are
  exact either way, so the sums are done in double-double (dd.js) and rounded once, like the edge walk.  All eleven
  slots point their update at the same function, 0x130434: the per-class animation, only part of which is ported (see the
  classanim.js bullet below), so `modelBlock` still takes the update as a callback.  Check:
  `re/modelref.py SECS OUT FROM_VT MAX CLASS` rewrites the class word at 0x131137 (the dword's low half untouched) and
  the block runs on the frame's own objects; `node web/tools/test-modelmat.mjs CAPTURE` rebuilds each position from the
  captured pre-transform copy (+0xa0..+0xa8, which is what the block transforms) and the matrix after the update -
  **class 1, 20/20 positions bit-exact in float32**.  Not covered: the matrix 0x130434 produces, and classes whose
  update would not accept an object it was not written for (only class 1 was forced).
- `web/js/render/classanim.js` + `node web/tools/test-classseek.mjs` - **the class animation's two key searches**, the
  first pieces of 0x130434.  `classSeek` (0x1300f8) brackets the time in the class's 16-float key records: back while
  `key[i].time > t`, forward while `key[i+1].time < t`, and when the index moves it recaches the two key quaternions
  (+0x220 from `key+0x04`, +0x230 from `key+0x44`) and the truncated pair (+0x254 `t1`, +0x258 `t0`, +0x250 the span)
  before storing `(t - t0)/span` to +0x25c.  `trackSearch` (0x12fa88) is the same bracket search over the 9-float
  records at +0x21c, returning the fraction and writing +0x240; it returns 0 when the bracket's two tag dwords (+0x04)
  match.  The production never runs the class animation at all (every object phase has class -1), so both are checked
  the same way the model block was, by forcing: `re/classref.py` forces the class word at 0x131137 and, with `CTIME`,
  rewrites the class animation's time argument at entry, then dumps the block's fields and both quaternions right after
  0x1300f8 returned.  `node web/tools/test-classseek.mjs CAPTURES` re-runs `classSeek` from each call's pre-state and
  compares index, span, t0, t1, the fraction and both quaternions, and `trackSearch` against each 0x12fa88 call:
  **50 class animations (40 at forced times 3.7 / 11.2 / 27.5 / 45.9 s, 10 at the production's own t = 0): 350/350
  fields bit-exact, and 1000/1000 0x12fa88 calls agree**.  What is *not* measured: every
  captured class block has a 0-count track, so `trackSearch` is only checked on its immediate-return path, and its
  bracket loop is a port of the evident intent - the original's second compare (0x12fb1f) adds the record base pointer
  a second time and reads `rec + 2*recs + 9i + 9` instead of `rec[i+1].time`, and its divisor (0x12fb77) subtracts the
  *bit patterns* of the two key times rather than the times.  Neither path is reached in any capture.
- `web/js/render/morph.js` + `node web/tools/test-morph.mjs` - **the per-vertex morph 0x12fbb8**: for each of the
  record's `+0x10` vertices it blends two mesh records' 6-float source arrays (0x18 stride) into the record's `+0x8`
  buffer at a 0x60-byte stride, `dest.xyz = (A + T) - (A - B)*t` with the record's `+0x1e8..+0x1f0` translation added
  *before* the blend, and `dest.3/4/5 = A - (A - B)*t` without it.  Nothing in the production reaches it: the caller
  (0x1305b8) is behind a non-zero track scalar and every record's track has count 0, and the loader never writes the
  meshes' `+0xc` source pointer (all 32 meshes of scene 1 have `+0xc = 0` at vt 18.5).  So `re/morphref.py` runs the
  demo to 18.5 s and then calls the original's routine itself from a scratch stack, on copies of two real mesh records
  whose `+0xc` points at their own `+0x210` array and a fabricated 2-record track; `node web/tools/test-morph.mjs
  CAPTURE` re-runs the port: **48 calls, 432 vertices, 10368 values (the six written floats of every vertex plus the
  eighteen untouched ones) bit-exact**.  The capture also measured a quirk worth recording: the second record's tag is
  read at `records + 9*(i+1) + 4` *bytes* (0x12fbf2 `lea eax,[edx*8]` then `add eax,edx`, unscaled), so the two tags sit
  9 bytes apart - with them at a 36-byte stride the routine read 0 twice and blended a mesh with itself, which is how
  the probe found it.  The port takes the two meshes from its caller and leaves that indexing to the track search.
- `web/js/render/meshanim.js` + `node web/tools/test-meshanim.mjs` - **the whole of 0x130434**, the mesh animation the
  per-frame loop at 0x1196d4 calls for all 32 meshes and the object phase 0x13110c calls through `[slot+0x49]`: the key
  search, the three `0x12f180` slerps (`key[i]+0x04..`/`+0x44..`, `+0x30..`/`+0x60..`, then the two results blended by
  `frac*((1-frac)*2)`), `0x134aa0` into `+0x2e8`, the position track over the 13-float keys at `+0x210` (the same four
  Hermite terms as `anim.js` `trackPosition`, constants 2 / 3 / -2) into `+0x318..+0x324` and `+0x2c..+0x34`, and the
  composition `+0x268 = (frame) * basis`, `basis = (frame+0x40) * basis`, `+0x268 = [+0x1a8] * +0x268`, the class slot's
  copy and `+0x2a8 = inverse(+0x268)`.  Note `+0x324` *is* the basis's last element (+0x2e8+0x3c): that one store is
  what carries a class matrix's row-3 translation into the products.  Measured on `re/classref.py` captures (widened to
  28 floats per key, the 52-float `+0x210` array, `+0x1f4`, the class word and its slot, and a stage at 0x1307ab):
  **3 records, 189 values, 0 differ** as of 2026-12-10 (the three slerp outputs, both position slots, the basis,
  `+0x1a8` and `+0x2a8`).  It was 188 of 201 earlier the same day, and both causes of the gap are now fixed rather than
  explained away: `quatToBasis` built its diagonals as `2*(a^2+b^2)-1` instead of the original's `1-2*(c^2+d^2)` (see
  the `anim.js` bullet), and **`+0x318` is the basis's 4th row** (`+0x2e8+0x30`), so the class and `+0x1a8` products
  rewrite the position - a record model with a separate `at318` array leaves the basis's row 3 at whatever the previous
  frame held, which cost the three translations ~0.1 each.  The count is 189 and not 201 because `+0x318` is no longer
  compared separately (it is `basis`'s row 3) and `at2c` still is.  `matrixInverse` and `mul4` had already been cleared
  (`test-inv.mjs` 432/432 against 0x13416c; `mul4`'s accumulation is the original's on both of its paths,
  `fadd [ebx]`/`fstp DWORD [ebx]` at 0x133b9f/0x133ba4 and `fadd [esp+ebx]`/`fstp DWORD [esp+ebx]` at 0x133c28/0x133c2e).
  The class's own update (`[slot+0x49]`) is still not ported - it also rewrites the basis's 4th row with the record's
  position - so the test feeds the state captured right after it and takes the update as a callback: the shape is
  `rec.classUpdate(rec, time)` (the record pushed at 0x1307a0), which is the same slot the object phase calls, so
  `objphase.js`'s `objectTick` and `meshClass` are the two directions of it.
- `web/js/render/objphase.js` + `node web/tools/test-objphase.mjs` - **the object phase, 0x130018 (load) and 0x13083c
  (pose)**, the 0xdc-byte record the scene fill leaves at +0xa4/+0xa8 and +0x1bc.  `initObject` is the load: key index 1,
  position index 1, stamp -1, the two cached quaternions (chunk 1's +0x04.. and +0x84..), the key span from chunks 1 and
  2's times, the orientation reset to the identity, then one pose evaluation at the given time.  `objectPhase` is
  0x13083c, in the original's order: the stamp test; the quaternion key search 0x130248 (which caches key i's and i+1's
  quaternions in +0xac/+0xbc, the truncated key times in +0xd8/+0xdc and the factor in +0xe0, with the `[+0x1b9] & 4`
  `fmod` path for the looping keys); three 0x12f180 slerps (chunk `i*0x40`'s +0x04/+0x44, its +0x30/+0x60, then those
  two blended by `frac*((1-frac)*2)`); 0x134aa0 into +0x168; the 13-float position search 0x12f90c and the Hermite track
  into row 3 of +0x168; the scale matrix at esp+0x40; the +0x1bc class's `[slot+0x49]` update and
  `+0x168 = +0x168 * slotMatrix`; `+0xe8 = +0x44 * +0x168`; `+0x168 = scale * +0x168`; the copy of +0x168 to
  `[0x1a145c] + ([+0x1ba]>>16)*0x4d + 5` (unconditional - no -1 test); `+0x128 = inverse(+0xe8)`; the stamp.
  Reference: `re/objphase.py`, which hooks the two entries, the 20-ish stage points, the 0x130248 calls (both ends, with
  the callee's own argument slots), the nested-call stack at 0x130bc6 and the class call at 0x130b53, and dumps the whole
  0xdc record at each stage:
  `cd tribesfi && TIMES=1.3,4.7,9.9,2.5,6.1,11.4 ~/venv/bin/python -I re/objphase.py 18.0 /tmp/tribes-agent/objphase.json 14.0 12 4`
  (~150 s; `TIMES` forces the time argument of the first calls and clears the stamp so that a capture holds several
  distinct times per object).  Check: `node web/tools/test-objphase.mjs /tmp/tribes-agent/objphase.json` -> **12 phases
  (all 16 stages) + 4 loads, 1944 values, 0 differ** on 2026-12-10: the whole record at the `stamp` stage (+0xe4 checked
  against the time, since that stage sits one instruction before the store), the three slerp outputs, the class matrix,
  the number of class updates, and the load's own fields.  Two things the capture settled: 0x133b2c's operands are
  **edx * eax** (its loop multiplies `[edx+0x10k]` by `[eax+4k]`, which the class product's translations proved), and
  0x130b65 multiplies +0x168 by the class's matrix *after* the class update rewrote it.  What is not ported: the
  0x130ae1 matrix (`identity(esp)` with row 3 = `-[+0x84..+0x8c]`), which is built and never read - no multiply in the
  routine takes `esp` - so it is documented and skipped, and the two class halves are one dword (`+0x1ba` is its low
  word, `+0x1bc` its high word), both read with `sar 0x10`.
- `node web/tools/test-inv.mjs` + `re/invref.py` - **0x13416c on its own**, input/output pairs rather than a downstream
  effect.  The probe hooks the routine's entry (eax = the source matrix) and its `ret` at 0x1345fd (edx still holds the
  output pointer), runs the demo to 16.5 s past the scene load and records every distinct pair - **27 pairs, and the
  x87 control word at entry is 0x127f, PC 64** (extended, as everywhere else in this demo).  `exp.js matrixInverse`
  compares **432/432 values bit-exact**.  That measurement also settled the model: the reciprocal determinant is rounded
  to float32 before the elements are multiplied (`fstp DWORD [esp+4]` at 0x1341cc) and each element is one float32
  store, and the variants tried on the way - cofactor sums and determinant in double-double, the cofactor rounded before
  the multiply, float32 chains - are each *worse* (432 -> 343 / 297 / 258 of 432), so the plain double version is the
  one that stays.
- `web/js/data/scenefill.js` + `node web/tools/test-fill.mjs` - **the object fill 0x12b900..0x12c568**: the scene's UEXP
  records as the runtime keeps them - 16 materials of 0xb9 bytes at [0x1a1450] (the name, texture 0 upper-cased by 0x11d487,
  the two more texture names, the three trailing bytes, the nine floats, 224.0 at +0x99, the index at +0x6e) and the 32
  meshes of 0x358 bytes at [0x1a1444] (name at +0x344 with its 16th byte cleared, the flags' alternate name at +0x334,
  the counts at +0x10/+0x1c/+0x20 and +0x200/+0x204/+0x208/+0x20c, the twelve file floats as a 4x4 at +0x168, the next
  three as the translation at +0x1e8, the three after the triangle uv array as the scale at +0x1f4, the mesh's index at
  +0x354).  Beyond the layout it is the derived data that costs: the 0x60-stride vertex buffer (`meshVertex` with the
  0x168 inverse, 0x12bf13), the uvs (`meshUV`, x*256 / -y*256, 0x12c013), the triangles (four file dwords that become a
  material pointer and six links, so the record itself holds no indices - only the 3 at +0x10), and the two key arrays,
  `(count + 3)` slots of 0x34 / 0x40 whose slot 0 repeats the first key, whose two trailing slots repeat the last and
  whose times are 0 / 0 / 65534.0f / 65535.0f.  Reference: `re/fillref.py` hooks **0x12c56e**, the instruction after the
  mesh loop, because the per-frame animation later rewrites the record's +0x1a8 (identity by vt 18), the 0x2c..0x140
  block and the class fields at 0x240..; it dumps both arrays raw plus the buffers they point at, on the first fill with
  16 materials (SCENE1: 32 meshes, 7 objects, 7 scenes).  The oracle now dumps **every** scene load (one dump per
  distinct counts tuple, `{'dumps': [...]}`), and the test names each dump's scene by its counts and compares it with
  that `.EXP`.  `node web/tools/test-fill.mjs /tmp/tribes-agent/fills5.json` -> **SCENE1..SCENE6 (318 materials, 294
  meshes, 95 objects): 400786 values, 1 differ**, 45205 pointer bytes skipped.  The one difference is a single vertex
  in SCENE6's mesh 47 (`vert7[0]`: `-1.3566424286e-06` against the capture's `-1.3566423149e-06`, one float32 ulp in a
  value of that size, produced by the record's inverse and vertex transform) - measured and left as it is.
  For SCENE1 alone the same test on the single-dump capture gives **16 materials, 32 meshes and 7 objects: 40977
  values, 0 differ** (every byte of the three records except 4410 bytes of pointer
  fields, and every vertex, uv, triangle index and key float the dump holds).  The objects (`fillObject`, the loop
  0x12c56e..0x12cac6) are records of 0x1c0 bytes: a 4x4 at **+0x04** whose twelve file floats fill rows 0-3 columns 0-2
  (the last column stays the identity's, so the stores land at +4/+8/+0xc, +0x14/..., i.e. one skipped slot per row),
  `v1`/`v2` at +0x84..+0x98, the two counts at +0x9c / +0xa0, the position and turn key arrays at +0xa4 / +0xa8 (0x34 /
  0x40 strides, same slot scheme and 0/0/65534/65535 sentinels as the mesh keys - and the *turn* keys are again only
  normalised, not chained: `rec.rotraw`), the file's u16 at **+0x1be** (its store is `+0x1ba` *after* `add eax,4`) and
  +0x1bc = **meshCount + object index**, the word the object phase reads as its class.  The file's two leading dwords
  are written to +0x9c/+0xa0 first and then overwritten by the counts the arrays are allocated from.  Three findings worth recording: the mesh keys are *not* chained -
  the fill only calls 0x134c70 (normalise) per key, so `exp.js` now keeps `rec.k2raw` and the fill normalises those
  itself; the record's **+0x1a8 is the identity when the fill ends** in all 32 meshes of two captures, even though the
  vertex pass transforms with the 0x168 inverse, so the port keeps the inverse local and writes the identity.  The
  word at **+0x356** looked like an unreproduced leftover (the fill writes 0xffff at 0x12bc18) but is not: 0x12bd47
  stores the file's u16 there as `[eax+0x1ee]` with `eax = record + 0x168`, so it is the same instruction that fills the
  matrix's tail, and a write hook (`re/mesh356.py`) shows it firing for all 32 meshes with nothing else writing the
  field (the 0x148746 store in the 0x147xxx block never runs here).  Nothing is excluded from the mesh comparison.
  Not done: `scene.js` still takes its object list from the capture.
  The instances now exist as data (`fillScene(parseUexp(...)).objects`), but the 0x3c records scene.js consumes are built
  from them by the per-object instancing (0x12bf13's loop and friends), which is the next port.
- `web/js/render/objshade.js` + `node web/tools/test-shade.mjs` - **0x15a824's plane test and its per-material tails**,
  the half of the object routine that is neither the vertex stage nor the depth.  Before the vertex loop an object whose
  `[ctx+0x6b]` bit 0 is clear takes a plane test on its +0x30 record against the camera at 0x1c61f0..+8; a non-negative
  `((v - camera) . normal)` sends it home at 0x15ad19, so that object gets no tail, no depth and is never inserted.
  Otherwise `[ctx+0x6c] & 0xf` picks: 4 -> 0x15aad4 (the three records' normals through the view matrix's first two
  outputs, times [0x196c78] = 127 plus [0x196c7c] = 128, into +0x2c / +0x30), 1 -> 0x15ab54 (the object's light sum into
  +0x8 over the chain at 0x1a1460), 2 -> 0x15abca (a point-light term at +0x44 built with a 7-bit reciprocal-square-root
  table at 0x195a0c), 3 and anything else -> no tail.  `re/tailsref.py` dumps the objects, records, normals, lights,
  matrix, constants and each visit's result.  Scene 1, 400 objects from vt 18.0: **kind 1 174/174 exact** (91 of them
  plane-test early exits) and **kind 3 226/226 untouched**, matching the original.  A 252 s sweep finds only kinds 1 and
  3 - **3.19M kind-1, 3.71M kind-3 objects and no other value** - so the 4 and 2 tails are checked with the kind byte
  forced (`re/tailsref.py 19 OUT 18.0 120 4`, and `... 2`): **kind 4 120/120 and kind 2 120/120 exact** (60 early exits
  each), on the scene's own records, normals and lights.  The loop also loads `[obj+0x2c]` on its last pass, but that
  load runs before `dec ecx` / `jns` with ecx already 0, so the value is discarded: there are three records, not four.
  Not ported here: the model-matrix block 0x131157..0x131224 that the object phase runs for a non-negative kind.
- `web/js/render/driver.js` + `node web/tools/test-driver.mjs` - the frame driver **0x119338**, which is where the
  walk's "no call site" ends: 0x1194c0 loads [0x1a13e8] into eax, zeroes edx and calls 0x132608 (0x1194c7). It is not
  the scene loop that fills the chain - it advances the demo's clock, chains the 0xf4 light records onto [0x1a1460]
  (0x119413), runs the particle update 0x1167d8, the 0x358 records through 0x130434, the objects through 0x13110c, then
  the walk, then the palette fade and the scene's own update 0x1154d7.  What is ported here is the arithmetic it owns:
  `t = tick * (rate * float32(0.01))` stored **narrowed to float32** at [0x1a122c] (0x119360..0x1193a0), the pending test
  `t < limit - 0.5` (0x119396), and the fade's raw level `trunc(([0x194380] - [0x1c2bc0]) * 2.0)` (0x11952c..0x11954e,
  truncated, not rounded).
  The two animation phases are wired now: `animationPhases({meshes, objects, time, consts})` runs 0x11946c (every
  0x358 record through 0x130434, `meshanim.js frameMeshes`) and then 0x11949d (every 0xf4 object through 0x13110c, whose
  class half is `modelmat.js modelBlock`), in the driver's order, and passes the routine's constant block through - a
  caller that leaves `consts` out gets `CONSTS`'s zeros, which is why the wiring test failed until it was threaded.
  `node web/tools/test-wiring.mjs CAPTURE` checks the wiring on a real captured record: the mesh pass updates once and
  the stamp makes the second call at the same time a no-op (**so the pass may run unconditionally**), the pass produces
  exactly what a direct `animateRecord` call produces, `modelBlock`'s default tick reaches 0x130434 on the class record
  (`[slot+0x45]`; all eleven slots point at that one function), an explicit `tick` still wins and leaves the class
  record alone, class -1 skips the block as every production object does, and a second frame at the same time is free:
  **14/14 checks**.
  Check: `re/drivref.py` dumps 120 driver frames (tick, rate, limit, the stored float32, the fade's counters and raw
  level): **clock 120/120 bit-exact, pending 120/120, fade 77/77**, 0 differing.  The mirror `if level > 0xff: level =
  0x1fe - level` and the clamp at 0 that the listing shows after the raw level are **not ported**: the original hands
  0x132e82 0 for every captured frame whose raw level is above 0xff (198..238), which the listing's arithmetic does not
  give, and the code around 0x11957c..0x119588 does not disassemble consistently - so that tail is read, not measured.
- `web/js/render/edge.js` + `node web/tools/test-edge.mjs` - the **setup half of the span edge walk** (0x14437e, the
  routine every span entry leads into). It reads three vertex records (in eax/edx/ebx: +0x20 x, +0x24 y, +0x28 w,
  +0x2c u, +0x30 v) and does four things, in this order: **divide** (1/w into +0x44, `u/w` into +0x54, `v/w` into
  +0x58, each stored narrowed to float32 while the multiply still uses the double); **edges** (the three pairwise
  screen-y differences at 0x1962ec/0x1962f0/0x1962f4); **sort** the vertices into (top, mid, bottom) by y; **edge**
  parameters: `1/(y_d - y_a)` at 0x1962e4 and `t = (y_b-y_a)/(y_d-y_a)` at 0x1962f8.  The sort is a three-element
  sorting network that never compares two y values - it tests the sign *bit* of a difference it already has, so a
  negative zero counts as ordered, and each swap negates the differences it can no longer trust (this is why `cmp`/`js`
  on the stored dword is reproduced with bit tests and not with `< 0`).
  Check: `re/edgeref.py` boots the demo and, for every walk of the frame at vt 21, dumps the three vertex records at
  entry and after the divide, and the workspace 0x1962c0..0x1963d0 after the y differences, after the sort and at
  the scan setup; `node web/tools/test-edge.mjs` re-runs the port on the same records: **50 walks, 1/w 150/150,
  u/w and v/w 100/100, both probes' differences 50/50, the sorted esi/edi/ebp order 50/50, the three sorted
  differences 50/50, 1/(y_d-y_a) 50/50, t 50/50, 0 differing** (2026-12-08).
  The coefficient block (0x1445fb..0x144695, mirror 0x144860..0x1448f4) is ported too: it writes the crossing x's
  reciprocal at 0x1962e8 and six float32 coefficients, and they turn out to be ratios of "how far across the triangle
  the b vertex sits": `X = (x_b-x_a) - (x_d-x_a)*t` and the same for u/w, v/w and 1/w, so the per-pixel coefficients
  are `XU/X`, `XV/X`, `XW/X` (0x1962fc, 0x196304, 0x19630c) and the per-scanline ones leave the scanline step out of the
  edge's own slope first (`XD = (u/w_d-u/w_a) - (x_d-x_a)*(XU/X)`, then `XD/(y_d-y_a)` at 0x196300, and 0x196308 /
  0x196310 likewise).  These are the first numbers in the walk that need `web/js/render/dd.js`: the x87 keeps a 64-bit
  significand, and computing them in a JS double then narrowing rounds twice - one walk in ten landed an ulp away.  The
  block is replayed in double-double with a single rounding per store, and the stack's *unnarrowed* per-pixel product
  is what the later multiply uses (only the store narrows), which was the last 1-ulp discrepancy.
  Check (same capture): **crossing x 50/50, the six coefficients 50/50 each, all fifteen quantities of the walk exact,
  0 differing** (2026-12-08).
  The row loop that consumes these coefficients is the next bullet. Two vertices on the same scanline take the x
  tie-break (0x144562..0x1445f5) between this block and the walk: when a y gap is degenerate (|d| <= 0x3cb851ec =
  0.0225) the two vertices are ordered by x instead, compared as raw unsigned dwords, and the degenerate slot is *not*
  negated but overwritten with **-x of the vertex being moved** (0x144582 -> 0x1962f4, 0x1445cf -> 0x1962ec). That slot
  is therefore not a y gap any more, and the row loop divides an x difference by it - the original's huge mid->bottom
  slopes are that division, not a bug of ours. And a triangle whose *height* is degenerate (|y_d - y_a| <= 0.0225,
  tested at 0x14443f) leaves the walk at 0x144445 for a second entry point at 0x14469a (`scanCoefficientsB`): the
  parameter becomes dx = x_d - x_a (1/255.52 = 0.0039136 for the vt 30 sliver), t comes from b.x - a.x, the three
  "how far across is b" ratios are taken on **y** instead of x, and the six stores are **permuted** - 0x144860..0x1448f4
  is the normal tail byte for byte, with 0x196300/0x196308/0x196310 taking what 0x1962fc/0x196304/0x19630c gets on the
  other path, and vice versa.  The sort and the x tie-break are the same code there (0x1447c7), so `sortByY` is reused
  unchanged; only a zero dx (0x1446aa) makes the original return without drawing.
- `web/js/render/rowLoop.js` + `node web/tools/test-rows.mjs` + `node web/tools/test-triangles.mjs` - the **row loop**
  (0x14491a..0x1451a5), the part of the walk that turns one triangle into scanlines. For every row it finds the two
  edge columns and the span's width, moves the perspective attributes to the span's start, and hands the row to the
  pixel loops. What it reproduces, all of it load-bearing:
  - **scanlines and columns.** A y (or an edge's x) becomes a row (or a column) by adding 1.5*2^36 and keeping the
    *low* dword of the double -- that dword is the 16.16 fixed value -- then `(lo + 0xfff0) >> 16`. The 0xfff0 is the
    original's "one scanline down, round up", so a vertex at y = 116.0 lands on row 116, not 115.
  - **which edge is which.** Which of the two edges is walked first, i.e. whether the attributes ride on 0x196384 as
    the top->mid edge (configuration 1) or as the general top->bottom edge (configuration 2). The test compares two
    *sign-stripped float32 bit patterns* (a y gap under 0.0225 counts as degenerate) and otherwise takes the side the
    mid vertex's crossing x falls on. 0x1962dc is only ever set to 1 or 2 anywhere in the program; there is no third
    path.
  - **attributes.** u/w, v/w and 1/w are planar in screen space, so a scanline step is (per-pixel step)*(dx/dy) +
    (per-scan step) -- and only the edge the attributes ride on is scaled that way.
  - **the corner correction.** A span is painted from the integer column the edge rounds to, not from the exact x, so
    the attributes are moved by (column - x) * per-pixel step before the row is emitted (0x144d03, 0x144fb4).
  - **the second half.** Below the mid vertex one edge is replaced by mid->bottom and the other carries on; which is
    which is the same configuration test, re-run at 0x144ef8 with the roles swapped.
  - **blocks.** A span is painted in 16-pixel blocks, each with its own exact step: (U16 - U) encoded against
    1.5*2^40, which the loops' `shl` turns into the per-pixel step (there is no divide by 16 in the code, the encoding
    is the divide). Every block *re-derives* its accumulator from the coordinate at its start -- 0x1451b7 reloads
    `[0x19633c]`/`[0x196344]`, and the last block does the same at 0x1452a3 -- so blocks do not hand a running walker
    to one another: the pixels inside a block are a continuous walk and that is all. A span is therefore only as
    exact as its last full block and its tail.
  Check 1 (rows): `re/rowref.py` dumps, for every triangle of one frame, the three vertex records and the registers +
  x87 stack + workspace at 0x144e39/0x144e91 (first half) and 0x1450ea/0x145142 (second half), plus the drawing page
  at the entry and at both exits. `node web/tools/test-rows.mjs` re-walks the same 32 triangles: **544/544 rows, the
  scanline counter, the span width, the left column, the row address and u/w and v/w at the span start exact, 0
  differing** (2026-12-08). One subtlety the dump settled: for a span of at most 16 pixels the original leaves
  u16/w16 and v16/w16 on the stack (the two ends of its only block), and the test compares that instead of u/w.
  Check 2 (pixels): `node web/tools/test-triangles.mjs` paints each of those 32 triangles from its vertices alone
  (edge setup, row walk, pixel loops, the material's texel table) into the page the emulator dumped at the walk's
  entry and compares all 64000 words with the page it dumped at the exit: **2048000/2048000 words identical, 54820
  pixels changed by the original, 0 differing**. Two wrong models were caught this way, not by reading the listing:
  a span is not two blocks (the driver loops 16 pixels at a time and re-encodes, 703 pixels of 2048000 differed), and
  the tail block re-derives its accumulator rather than continuing the last one's (1 pixel differed).
  **The x tie-break is ported and checked**: `sortByY` applies 0x144562..0x1445f5 after the sorting network and returns
  both states - `before` (what the 'sorted' probe sees) and the stored values after it. `test-edge.mjs` compares the
  pre-break order and diffs with the 'sorted' probe and the post-break ones with the 'scan' probe: **50/50 walks, all
  fifteen quantities exact**. On the vt 30 frame (`/tmp/tribes-agent/rows30.json`) the tie-break plus the
  degenerate-height entry point above make it **ALL EXACT**: 57/57 captured rows with the scanline counter, span
  width, left column, row address, u/w and v/w all exact (`test-rows.mjs`), and `test-triangles.mjs` paints that
  frame's 20 triangles from their vertices alone: **1280000/1280000 pixels identical, 5858 changed by the original,
  0 differing** (before: 736 differing and 174 written that the original left alone).
- `web/js/render/frame.js` + `node web/tools/test-frame.mjs` - the whole frame, pixel by pixel: every writer the
  original executed is painted through the ported code, in capture order, into a 320x200 word buffer, and the result
  is compared with the frame the flip copied out (**all 64000 words, none sampled**). Four kinds of writer: the four hot
  loops (one pixel each), the flat run fill of 0x142876, the byte-texture span of 0x1438da (next bullet) and the colour
  pass 0x132e82, which converts the page in place and is the frame's last writer. Result 2026-12-08 on the captured
  frame (`fb12.json`, vt 22.006): **64000/64000 pixels exact, 0 differing** - 92964 pixels painted by the rasteriser
  (92750 loop iterations + 121 flat runs of 1..4 pixels + 11 affine spans of 1 pixel) and then 5630 of them
  re-quantised by the colour pass.
  Since the row loop is ported, the perspective family no longer replays its pixels: the **41 spans that reach the
  pixel loops through 0x14437e** are handed to `edge.js` + `rowLoop.js` as three vertex records and the material's
  texel table, and paint **55699 of the frame's 92750 loop iterations (60 %)** from the vertices alone - no captured
  per-pixel or per-block state is involved. (`NO_TRIANGLES=1` replays their captured blocks instead and paints the
  same image, which is how the claim is checked.) The other nine of the 50 spans that enter 0x14437e are entirely
  clipped, so they paint no pixels and produce no loop iterations.
  **Nineteen frames** are captured and every one of them is **64000/64000 exact**: `fb12` (vt 22.0, level 250,
  picture 0), `fb13` (vt 25.6, level 172, picture 1), `fb14` (vt 30.0, level 150, picture 2), `fb15` (vt 44.5, the
  first post-credit frame), five more from vt 44.21 to 44.30 (the full-screen quad part of the credit), six from
  vt 45.32 to 45.60 (the post-credit sequence proper), two at vt 25.59/25.66 and one each at vt 22.05 and 19.32.  `fb14` went 962 -> 953 (x
  tie-break) -> 175 (degenerate-height path) -> **0**, and `fb15` 5068 -> **0**, both by the same fix: the
  byte-texture span's per-span step immediates were read at the wrong offsets (see the affine-span bullet).
  `re/fbwr2.py` captures several consecutive frames in one run (one record set per flip, the row-address table
  re-read at every frame start, so a page flip moves the hooked window) and `re/splitframes.py` splits the result
  into the single-frame format, so every frame is checked by the same `test-frame.mjs`.  The colour pass's fade
  level is now **computed** from the ported curve (`creditFade.js`) out of the capture's counter `r` and the step's
  `t0`, and only then compared with the original's `eax`: it agrees on the two vt 25.6 frames and on vt 22.05 (level
  0, clamped) and on vt 19.32, where the ramp is mid-way - **level 116 from r 447, t0 389**, the frame still
  64000/64000.  The ramp over its whole range is the 263-call check in `test-fadecurve.mjs`.  `fb14` is also a much busier frame (1176 flat
  runs, 246 byte-texture spans against 121 and 11), which is why the triangle rows are emitted as one event per
  scanline: a whole triangle at its first pixel's position would paint over runs that came later in the original.
  What this does **not** yet mean: the flat run fill of 0x142876 still starts from captured states (its 121 runs),
  and so does everything above the pixel writers (the triangle-record builder, the clip/lerp, the camera).  The two
  affine families 0x145386 / 0x1438da no longer do (see the affine bullet below). The
  colour pass reads no captured data (its tables and its picture are built by the port), but which of the three
  credit pictures a given frame uses is not ported, so `test-frame.mjs` always feeds it `crdalx.rgb`.
  The capture logs 4-byte stores with their EIP as well, so every write in this frame is attributed; the earlier "byte
  stores 67" bucket was the run fill's 42 dword stores, and it is empty.
  The **post-credit frame** (`fb15`, vt 44.5 -> 46.0, 23257742 bytes of capture) is where that span family dominates:
  all 80461 of its block events are the byte-texture immediate loop 0x145eb7, on top of 1727 affine spans of up to 51
  pixels and 2097 flat runs.  Its 5068 differing pixels were the affine spans' **step immediates read one byte out**:
  the capture records the four patched immediates in code order, 10 bytes (`du` at 0x14434e, `duc` at 0x144354, `dv`
  at 0x144357, `dvc` at 0x14435d), i.e. offsets 0/4/5/9, while the port read 0/8/9/13.  A one-pixel span never uses a
  step, which is why the three earlier frames (11, 14 and 246 affine spans) never showed it; the post-credit frame's
  runs are up to 51 pixels long.  With the offsets fixed the frame is **64000/64000**, and `fb14`'s last 175 pixels go
  with it (137 of them were those spans, 38 the colour pass reading what they had painted).
  **Both affine rasterisers are now ported from the vertex records** (`web/js/render/affine.js`, 2026-12-09).  0x145386
  and 0x1438da are the same routine, with the second one's globals 0x19c lower, no mip block and the byte-texture span
  loop 0x144346 at the end instead of the 16-bit one 0x145eb7, so one module serves both (`{mipmapped:false}` for the
  second).  A record here has no w: `+0x20` x, `+0x24` y, `+0x2c` u, `+0x30` v, interpolated linearly in screen space.
  The walk: the y differences and the sort with its x tie-break (shared with `edge.js`); `t = 1/(d.y-a.y)`,
  `tb = (b.y-a.y)*t`, then `X = (b.x-a.x) - (d.x-a.x)*tb` and, per attribute, `kPx = (b.k - (a.k + (d.k-a.k)*tb))/X` and
  `kScan = ((d.k-a.k) - (d.x-a.x)*kPx)*t`; the mip level from `|uPx|+|vPx|` and `|uScan|+|vScan|` summed, biased to
  16.16 and compared with 2/4/8 texels per pixel (a coarser level also scales u, v and all four coefficients by
  1/2/4/8, `MIP_SCALE`); the general slope `(top.x-bottom.x)/dTopBot`, the mid vertex's x from it for the
  configuration test, and one slope per edge `(mid.x-top.x)/-dTopMid` / `(bottom.x-mid.x)/-dMidBot`; two per-scan
  steps `kPx*slope + kScan`; then the row loop, which carries the first slot's x and both attributes with the 16.16
  bias (`0xfff0`) and the second slot's x without it (`0xffe0` is added only for the column conversion), restarts the
  attributes from the mid vertex on the mid->bottom edge in configuration 1, and per row sets
  `u = uPx*(left column - x2) + uAcc` - the corner is the *integer* left column, not the edge.
  Verified against the emulator (`node web/tools/test-affine.mjs CAPTURE ENTRY`), row by row:
  - 0x1438da (`fb15`, 108 spans, 1693 rows): **ALL EXACT** - scanline, both edge columns, the 40-bit u and v start
    states and the four per-pixel step immediates, every one of the 1693 rows.
  - 0x145386 (`fb15`, 485 spans, 7253 rows): **ALL EXACT** - row count, scanline, start and end column, the 40-bit u
    and v start states and the four step immediates, every row.  The tie-break below is what closed the last 65 rows.
  The tie-break (0x145414..0x145587 in the affine copy, 0x144562..0x1445f5 in the perspective one) is **not
  symmetric**, and `sortByY` had the wrong model for one of its two branches: when two vertices share a scanline
  (|y gap| <= 0.0225) the pair is ordered by *x* (raw unsigned dwords, so a negative x counts as larger), the other
  two y differences swap, and the degenerate slot is overwritten with
  - **-x of the mid vertex** in the mid-against-bottom branch (0x144582 `mov [0x1962f4],ecx` from `[edi+0x20]`), but
  - **-its own value** in the top-against-mid branch (0x1445c6/0x145558 reload the slot, `xor 0x80000000`, store it
    back) - not `-x` as the port assumed, which is what made 11 of `fb15`'s spans and 23+5+5 of `fba.json`'s per-span
    slopes/configurations differ.
  A row that runs off one side of the page is compared as a linear pixel *range*: the original really does write
  the neighbouring scanline's memory there, and a span that ends exactly on a row boundary ends at the next row's
  column 0 - both matter when attributing captured blocks to rows.
  In the whole-frame check a span's derived rows replace its captured blocks, so `fb12`..`fb15` stay **64000/64000
  exact** with `7253 + 1693` rows painted from the vertices; what is still replayed is `1826` block iterations and
  `34` byte-texture runs - the 17 flat/edge-on slivers that enter 0x1455e0 instead of the walk - plus the flat run
  fills: `node web/tools/test-frame.mjs /tmp/tribes-agent/fb15.json`.
  The x87 detail that took the longest: the per-scan steps are built from the **unrounded** slope, while the row loop
  advances by the float32 copy stored at 0x1963ec/0x196434 (`fst DWORD` at 0x145a27) and the entry x's read those
  stored float32s back (`fld DWORD` at 0x145b9c).  Using the rounded slope in both places left 258 of 660 span
  coefficients one float32 ulp out.  The accumulators are plain doubles: a double-double emulation of the x87 (PC=64)
  made the row states *worse* (2606 of 3576 rows wrong instead of 68), so the emulator's fadd/fmul round to a double
  here, unlike the coefficient chain where the double-double results agree better with the stored float32s.
- `web/js/render/builder.js` + `node web/tools/test-builder.mjs` - the **polygon dispatch**, in progress.  The region
  0x131f00..0x132600 holds eleven entry points, one per kind of object; each picks a rasteriser, walks the object's
  polygon list and calls the shared prep at 0x131b00 with the three vertex records of one triangle (eax = a triangle
  struct whose +0x30/+0x34/+0x38 are the three vertex pointers, ebx = flags, ecx = the rasteriser, edx = the
  context).  The rasterisers it installs, by entry point: 0x131f80 -> 0x142876 (the flat fill, once for a single
  polygon and once per fan triangle); 0x132038 -> 0x142e32 / 0x1414de / 0x1438da; 0x132118 -> 0x14437e / 0x145386;
  0x13220e -> 0x145eea; 0x1322ac -> 0x142e32 / 0x1438da; 0x13236c -> 0x1494e2; 0x132408 -> 0x149fa6; 0x132518 ->
  0x14b6e6 (the entry point for 0x13220e makes its calls at 0x132258/0x132284).  Two functions in the range install no
  rasteriser through 0x131b00 at all (0x132490..0x132514 and 0x1325b4..0x1325d6).  A frame's census (two flips at 25 fps, `re/builderref.py`): 284 polygons -
  0x145386 98, 0x142876 93, 0x1438da 61, 0x14437e 32.
  Ported so far, and measured: the fan split (0x142ddc) and 0x131b00's texture-coordinate front end.  The fan is a
  zigzag anchored on the last vertex: triangle i is (p[i/2], p[i/2+1], p[count-1-i/2]) for even i and
  (p[i/2+1], p[count-2-i/2], p[count-1-i/2]) for odd.  The front end wraps each of the six u/v **copies** into
  [0,255) by subtracting 255.0 (0x1910ec/0x1910f0) when they are at or above it; then, only if all three wrapped v's
  are equal, it compares the u's and nudges the *other* vertex's v down by 1.0 (0x1910f4) for each equal pair; and if
  bit 3 of [context+0x6b] is set it scales u by [context+0xb1] and v by [context+0xb5] for the duration of the
  rasteriser call, putting all six back afterwards from the wrapped copies.  The records themselves are not wrapped.
  Check: `node web/tools/test-builder.mjs` against `re/builderref.py`'s dump of a frame - **u 284/284 and v 284/284
  exact as the rasterisers saw them, the fan split 50/50 exact** (2026-12-08).  The scale branch did not fire in that
  window (0 of 284), so it is ported from the listing but **not exercised** by a capture yet.  The prep also has two
  tails that are not ported: the 2D branches at 0x131d2c (the u/v min/max and the 0x13a044 subtract for a wrapped
  texture) belong to that scale path.
- `web/js/render/dispatch.js` + `node web/tools/test-dispatch.mjs` - the **ten drawing entry points 0x131f80..0x132518**
  and the display-list insert 0x1325b4.  Each entry sets the flag bits the clipper needs on the list (+0x04: 0x20
  interpolate u/v, 0x40 compute 1/w), optionally copies the polygon's texture coordinates into the three vertex
  records (the k-th pointer at list+0x24+4k names a (u, v) pair, the k-th vertex pointer is at list+0x30+4k), calls the
  clipper, and then either draws the list as one triangle from its first three vertex pointers (when nothing survived)
  or fans the clipped list with 0x142ddc, handing each triangle to the shared prep 0x131b00 with the rasteriser it
  picked.  Entry 0x132408 always fans (never the single call), entry 0x132490 skips the prep entirely and calls
  0x14ac82 with the three pointers, and 0x1325b4 draws nothing: it inserts a list into the sorted chain at +0x0c by its
  level.  The ten differences are in the table at the bottom of the module - level/colour, whether u/v are copied,
  which flag bits are added, and which rasteriser is chosen (0x132e32 / 0x1414de / 0x1438da for 0x132038 and 0x1322ac by
  [ctx+0x6d] == 1 and [ctx+0x6b] & 0x10; 0x14437e / 0x145386 for 0x132118 by [0x194370] and the same bit).
  Check: `re/dispref.py` (new) hooks the ten entries, 0x131b00 and 0x14ac82, and dumps for every entry call the list
  header, its pointer tables, every vertex record, the frame's projection constants and the calls it went on to make;
  `node web/tools/test-dispatch.mjs CAPTURE` replays each captured list through the port.  Three frames:

  | frame | entry calls | draw calls | kinds | differing |
  |---|---|---|---|---|
  | vt 44.45 post-credit | 936 | 1002 | perspective 616, flat 218, affine 101, insert 1 | **0** |
  | vt 21.85 scene 1 | 266 | 284 | perspective 110, flat 93, affine 61, insert 2 | **0** |
  | vt 25.59 credits | 255 | 272 | perspective 105, flat 90, affine 58, insert 2 | **0** |
  | vt 62.00 scene 3/4 | 518 | 571 | perspective 427, flat 58, affine 32, insert 1 | **0** |
  | vt 92.01 scene 5 | 382 | 415 | perspective 253, flat 128, insert 1 | **0** |
  | vt 23.01 scene 1, `[ctx]` forced | 262 | 280 | perspective 110, **level+affine 87** (forced), affine 63, insert 2 | **0** |
  | vt 23.01 scene 1, kind forced to 0x12 | 261 | 279 | **0x132518 259** (forced), depth 2 | **0** |
  | vt 23.01 scene 1, kind forced to 0x23 | 261 | 279 | **0x13236c 259** (forced), depth 2 | **0** |
  | vt 23.01 scene 1, kind forced to 0x24 | 262 | 280 | **0x13236c 260** (forced), depth 2 | **0** |
  | vt 23.01 scene 1, kind forced to 2 | 261 | 279 | **0x132408 172 + 0x132490 87** (forced), depth 2 | **0** |
  | vt 23.01 scene 1, kind forced to 2, `[material]` zeroed | 262 | 280 | **0x132490 260** (forced), depth 2 | **0** |

  Rasteriser, call order and all three records of every call agree, on the fields the pipeline owns.  Five frames over
  0-92 s exercise only four of the eleven functions (flat, perspective, affine, the insert):
  **0x13220e has no call site anywhere in the code object** (dead in this build), and 0x132038, 0x13236c, 0x132408,
  0x132490 and 0x132518 are reachable from the walk's kind switch but never taken in these frames.  A sweep of the whole
  252 s production (`re/sweep2.py 252 OUT`) finds the same: 1,570,161 flat, 1,026,264 perspective, 40,357 affine and
  2,512 insert calls, and **0 for 0x132038, 0x13236c, 0x132408, 0x132490, 0x132518 and 0x13220e**.  The level+affine
  entry 0x132038 is guarded by `[ctx] != 0` for a kind-1 material (0x132b29) and no material in the production has one,
  so it was exercised by forcing that single dword (`re/dispref.py 22.5 OUT 21.0 1` writes 1 there right before the
  test): the frame then makes **262 entry calls including 87 to 0x132038**, and `node web/tools/test-dispatch.mjs` gives
  **0 differing over 280 draw calls**, so that path is checked against real lists, not only the listing.  The other four
  entries are forced the same way, by rewriting the material kind the switch reads at 0x132afa: 0x12 -> 0x132518,
  0x23 or 0x24 -> 0x13236c, and kind 2 -> 0x132408 when the dword at [material] is non-zero, 0x132490 when it is zero
  (`re/dispref.py 22.5 OUT 21.0 0x12 | 0x23 | 0x24 | 2 | 2z`, where `2z` also zeroes that dword).  Each captured frame
  makes 261-262 entry calls with 259-260 of them on the forced entry - the kind-2 run splits 172 to 0x132408 and 87 to
  0x132490 - and `node web/tools/test-dispatch.mjs` reports **0 differing on all five** (279-280 draw calls each).
  0x13220e (byte-immediate) stays dead code: it has no call site anywhere in the code object.
  A new record's unset +0x44 (1/w) is pool residue, so it is compared only when the list asks for it (flag 0x40) -
  the clipper's check carries the same caveat.
- `web/js/render/clip.js` + `node web/tools/test-clip.mjs` - the **polygon clipper 0x142370**, the new-vertex
  interpolator it calls (0x15a6f0) and the projection of a clipped vertex (0x14c7fc).  This is the step between an
  object's polygon list (a record with a flag word at +0x04, a count at +0x10 and the vertex pointers at +0x30) and
  the triangle records the rasterisers receive: 0x142370 clips the list against five view planes, projects what
  survives and leaves the resulting list at `[list+0x0c]`.  Both early exits are reproduced - a list whose own flag
  word has bit 0x10 is dropped, and a list with no frustum flag on any vertex is not clipped at all (the caller keeps
  it and draws from it directly, which is 821 of the 935 calls in the post-credit frame).
  The five passes, in the original's order, are the near plane (bit 0x10, `w = 0.5`), left (0x02, `fx*x + 160*w = 0`),
  right (0x01, `fx*x - 160*w = 0`), top (0x08, `fy*y + 100*w = 0`) and bottom (0x04, `fy*y - 100*w = 0`), with
  `fx = 130.8` and `fy = 109` in that frame (the scene's 0x1a13f4/0x1a13f8, which are copies of the camera record's
  +0x38/+0x3c).  Each pass walks the list cyclically: a vertex carrying the plane's bit is dropped, and a *change* of
  that bit between a vertex and the next inserts the interpolated record between them.  A pass that does not run
  leaves the previous gate alone, so the flags accumulate across skipped passes - that is why `clipList` only updates
  its gate when a pass runs.
  **0x15a6f0** writes x, y and w always, u and v (+0x2c, +0x30) under bit 0x20 of the *list's* flags and 1/w (+0x44)
  under bit 0x40, and computes the frustum code at +0x3c itself; everything else keeps the allocator's bytes (a
  recycled block's leftovers, not a fill this port can predict - the check compares only the fields the routine owns).
  The code is four tests on the *stored float32* bit patterns, read as signed integers: `x*fx >= 160*w` -> 1,
  `-x*fx >= 160*w` -> 2, `y*fy >= 100*w` -> 4, `-y*fy >= 100*w` -> 8, with the negation done as `xor 0x80000000` on
  the bits (0x15a7fa/0x15a7ff).  A clipped vertex is on a plane, so it never gets 0x10.
  **0x14c7fc** then walks the finished list: +0x5c = 1/w, +0x20 = 160 + (x*fx)/w, +0x24 = 100 + (y*fy)/w, each
  clamped into the page (+0x20 to 0..0x1a13e0, +0x24 to 0..0x1a13dc - 319.5 and 199.5 in this frame) and +0x3c = 0.
  Check: `re/clipref.py` (new) hooks 0x142370, its five pass boundaries, 0x15a6f0 and the four rasterisers of the
  captured frame, and `node web/tools/test-clip.mjs` replays every list through the port:

  | capture | lists | passes | finished lists | interpolated | rasteriser calls -> records | differing |
  |---|---|---|---|---|---|---|
  | `clip15` vt 44.45 (post-credit) | 935 | 123 | 114 | 244 | 1002 -> 3006 | **0** |
  | `clip22` vt 21.85 (scene 1) | 264 | 46 | 30 | 90 | 284 -> 852 | **0** |
  | `clip25` vt 25.59 (credits) | 253 | 51 | 33 | 98 | 272 -> 816 | **0** |

  A pass's output is compared as its whole pointer list: a surviving record must be bit-identical in all 96 bytes,
  an interpolated one in the fields 0x15a6f0 owns (x, y, w, u, v under the list's flag, and the frustum code).  The
  rasteriser link is the answer to "do the triangles come from the scene": for **every** call of the frame, the three
  records the rasteriser was handed are the ones the port derived from that list - the capture's copy of the triangle
  is only the thing being compared against.  A record that passes through unchanged is compared on every dword except
  u, v (0x131b00 hands the rasteriser scaled copies for the call) and 1/w, u/w, v/w (which 0x14437e writes itself),
  because those five belong to other modules (`test-builder.mjs`, `test-edge.mjs`).
  **Not ported**: the eleven dispatch entry points that decide *which* lists are drawn and in what order (0x131f00..
  0x132600 through 0x130fd0's depth buckets), so the capture still supplies the lists and their order; and the
  allocation itself (`0x11a2f0` bump-allocates 20 dwords from [0x1c2bd4], 12 for the header and 8 for the pointers,
  which is exactly the 8 vertices five planes can ask of a triangle) - the port models the record array, not addresses.
- `web/js/render/creditFade.js` + `node web/tools/test-fadecurve.mjs` - the **fade level the credit sequence ramps
  between steps** (0x11952c..0x119588): `fild [0x194380]` (the demo's own frame counter `r`), `fsub f32 [0x1c2bc0]`
  (the value the step started at, `t0`), `fmul dbl [0x190c25]` (exactly **2.0**), `frndint` with the control word
  forced to truncate, `fistp`, then a two-sided clamp: a level above 255 folds back as `510 - level` and anything still
  below 0 becomes 0. So the level is a triangle wave of period 510 counter ticks. The counter is not the flip count
  (it advances by 6 or 7 per frame, which is where the ramp's 12/12/14 steps come from).
  Check: `node web/tools/test-fadecurve.mjs /tmp/tribes-agent/cr46.json` - `re/creditref.py` recorded every one of the
  263 calls the emulator made to 0x11952c across three credit steps: **263/263 exact** (2026-12-08). `test-frame.mjs`
  still feeds the pass the level the capture recorded; wiring it to this function needs the counter dumped with each
  frame.
- `web/js/render/colour.js` + `node web/tools/test-fade.mjs` - the colour pass 0x132e82 (one caller, 0x119588, with
  ebx = 0xfa00 pixels and edx = the video page). Per pixel, left to right: a 24-bit source image says what goes there,
  and its middle byte 0xc1 is a transparency key - those pixels keep the rasteriser's colour, which is why this pass
  only owns the 5630 pixels the 3D scene left alone. Elsewhere the pixel is rebuilt from two 64 KiB tables addressed
  as `level << 8 + index` (one 256-byte row per fade level): one holds the source channel's colour, the other an
  ordered-dither term taken from the pixel's own components, packed as RGB565
  (`red = (T1[R]+T2[d]) & 0xf8`, `green = (T1[G]+T2[g<<2]) >> 2`, `blue = (T1[B]+T2[lo<<3]) >> 3`).
  The red channel's dither index is the only one that is not simply a field of the pixel: it is carried in `bl` from one
  iteration to the next.  The setup loads it from `[page+1]` - the **first** pixel's high byte, unmasked - and then
  - a **store** iteration ends with `mov bl,[page+2i+3]` / `and bl,0xf8` (0x132f21/0x132f33), so a stored pixel's
    index is its own high byte masked (`shr ebx,3` at 0x132f04 having emptied the rest);
  - a **skipped** iteration ends with the same two instructions (0x132f5e/0x132f72) but without that `shr`, so the
    index keeps part of the skipped pixel's green field: `mov bl` overwrites the whole low byte, so only bits 8..10
    survive - `(pixel & 0x700) | (high_next & 0xf8)`.
  That last mask is the subtle one.  `re/dithref.py` (new) dumps the loop's registers at every pixel of one call, and
  the rule above reproduces the emulator's `ebx` at **64000/64000** pixels of the level-172 frame; the `0x7e0` variant
  (bits 5..7 included) matches 26128 and plain "own high byte" 15154.  The earlier version of this file used `0x7e0`
  and passed, because the frame it was checked on had level 250: the dither row is then 6, so `T2[i] = (i*6) >> 8`
  is 0..5 for every index and the wrong index was invisible.  At level 172 it cost 253 pixels - which is what a second
  and third captured frame were needed to find.  Every index stays inside the dither table, so the pass never reads
  past it (the 32-byte gap below is where the tables sit, not something the pass walks through).
  Check: `node web/tools/test-fade.mjs` replays the call from the captured state (page before the pass, source image,
  fade level) and compares every store: **5630/5630 stored pixels exact, 58370/58370 skipped pixels unchanged, the
  transparency test owning exactly the same set** on the level-250 frame, and **ALL EXACT** on the level-172 and
  level-150 frames as well (2026-12-08).
  The two tables are **built rather than captured** (`web/js/render/fadeTables.js`): each is 256 rows of 256 bytes, one
  row per fade level, and the rows are two ramps - `colour[L][v] = (v*L) >> 8` and `dither[L][i] = (i*(256-L)) >> 8`.
  A write hook over the pair (new `re/tabprobe.py`) shows the emulator fills them once before the first frame and never
  again, so they are static, not per-frame.  Check: `node web/tools/test-tables.mjs` compares the built layout with the
  emulator's own dump - **131104/131104 bytes identical, 0 mismatches** (dither 65536, the 32-byte gap 32, colour
  65536) - and `test-fade.mjs`/`test-frame.mjs` now feed the pass the built tables and still report 5630/5630 and
  64000/64000, so the colour pass reads nothing captured.  The 32-byte gap is an allocator header (the 0x87654321 /
  0x12345678 guards), not something the demo computes; it matters only because the over-read above walks through it,
  and it is reproduced as that constant.
  The **source picture** the pass composites is also loaded here rather than captured (`web/js/render/creditImages.js`):
  the start-up routine at 0x110e8c loads three TP7 entries - `crdalx.rgb`, `crdcml.rgb`, `crdfln.rgb`, all type '3'
  (arithmetic coded, `web/js/data/arith.js`) and 192000 bytes each - and keys them by renaming the key: every pixel that
  is pure green (0,255,0) gets its green byte set to 0xc1 (0x110edf..0x110eef), which is exactly the byte the colour
  pass's `cmp dl,0xc1` skips.
  **Which picture a frame composites is a step counter**: the credit sequence increments [0x194308] and
  0x1194d9..0x119509 uses `step = [0x194308] - 1` as an index into the pointer array at 0x19d7c0 (`edx = [eax*4 + 0x19d7c0]`,
  then 0x132e04 patches the pass with it; the pass is only re-patched when the step changes, 0x1194ed).  So the loader's
  order *is* the sequence: step 0 -> `crdalx.rgb`, 1 -> `crdcml.rgb`, 2 -> `crdfln.rgb`.  `re/creditref.py` (new) hooks
  the select and the pass over 44 s of the demo and saw exactly three steps: 0 from vt 18.77, 1 from vt 22.53,
  2 from vt 26.99.  Check: `node web/tools/test-credit.mjs` decodes and keys the three entries and compares each
  against the emulator's own 192000-byte copy of the source the pass read, in the frames captured for each step:
  **step 0 `crdalx` 192000/192000, step 1 `crdcml` 192000/192000, step 2 `crdfln` 192000/192000**, each against
  150783 / 143879 / 154790 for the two pictures it is not; the level-250 frame's **58370 keyed pixels are the pass's
  58370 skipped pixels**.  `test-frame.mjs` takes the picture from the step the capture recorded, so a frame needs
  neither table nor source data from the capture.  A fourth step would read [0x19d7cc], which the 44 s observed never
  reached and the loader never fills, so steps above 2 are not verified.
- **The two small span variants**, both in `web/js/render/span.js` and both part of the whole-frame check:
  - 0x142876 fills horizontal runs of a single colour; in this frame they are short (1..4 pixels, 121 of them, 203
    pixels).  The block is inlined twice (A at 0x142c5d, B at 0x142d4c): `lea edi,[ebx+edx*2]` gives the run's start, ecx its
    length (1..1000; `jbe`/`jg` around 0x142c53 reject the rest), ax the colour. It stores one word when the address
    is not dword aligned, then `mov [edi],eax` dwords with the colour duplicated into both halves, then one last word
    if the count was odd - `fillRun` keeps that shape. 121 runs in this frame of 1..4 pixels; 203 pixels painted, 155
    still the frame's last writer (the rest are covered by later spans).
  - 0x1438da's *backwards* textured span calls 0x144346, which is the same 40-bit walk as 0x145eb7 but with a byte
    texel and a palette: `al = [ecx+texBase]`, `ebp = [eax*4+palBase]`, `[edi+edx*2] = bp`, so the pixel is
    `pal[tex[cl | ch << 8]] & 0xffff` out of a 256x256 byte map and 256 dword palette entries. The texture base, both
    40-bit steps and the palette base are patched into that loop per span (0x143d4d..0x143dd3 write 0x144348/0x14434e/
    0x144354/0x144357/0x14435d/0x144361), which is why the listing's 0xbc614e and 0xf423f are placeholders and the
    capture reads the patched bytes instead. Those four immediates are 10 bytes in code order - `du` (0x14434e, 4),
    `duc` (0x144354, 1), `dv` (0x144357, 4), `dvc` (0x14435d, 1), offsets 0/4/5/9 in the captured string - and reading
    them one byte out is invisible on a one-pixel span: 11 of those in this frame, which is what hid it until the
    post-credit frame's runs of up to 51 pixels. edx is a dword count running up to 0, i.e. the run walks right to
    left. `drawAffineByteSpan`.
  Check: `fbwr.py` records one entry per run fill (121) and per call of 0x144346 (11) with its registers, the run's
  start address and, for the affine spans, the patched immediates plus its texture and palette; `test-frame.mjs`
  replays the run fills in capture order (their pixels are exact, see the numbers above) and now **derives** the
  0x144346 spans' starting states from the vertex records instead (`affine.js`, `{mipmapped:false}`): on `fb15` all
  108 such spans, 1693 rows, with scanline, both columns, u, v and the four step immediates exact.
- **Timing: `node web/tools/perf-span.mjs`** - the ported span code against the 25 fps budget (40 ms/frame).  It
  replays the captured frame's own work: the 92750 loop iterations grouped into the 4440 runs of consecutive pixels one
  span draws (92750 pixels), 121 flat runs, 11 byte-texture spans, the colour pass over 64000 pixels, and the 50
    edge-walk setups.  Six runs on 2026-12-08 (three before the coefficient block was ported, three after), node
  v22.22.1, 21 trials x 20 frames each after a 200-frame warm-up: hot loops **0.81-1.05 ms** (min) / **1.02-1.37 ms**
  (median), colour pass 0.23-0.30 / 0.36-0.51 ms, flat runs + byte spans 0.02-0.06 ms, edge setups 0.24-0.48 / 0.24-0.97
  ms (the median rose once the coefficient block's double-double work was in); **the loops plus the colour pass are
  1.42-1.86 ms of the 40 ms budget, 3.6-4.6 %**, about **11-15 ns per painted pixel** over 92964 pixels, leaving
  38.1-38.6 ms.  Adding the edge walk makes a whole triangle-to-pixels frame about **2.6 ms, 6-7 %**.  A min-to-median
  spread of 1.05-1.44x on the whole frame says the medians carry node's GC pauses and the machine's load; the mins are
  the steady-state figures.
  What this is not: it is node on this machine with a reused `Uint16Array` frame buffer - no browser, no canvas, no
  block copy to the screen, and none of the frame the port cannot generate yet (the edge walk's scanline coefficients,
  the fade-table builder, the image loader) or scene 1's transform/clip work besides the edge setup.  The check
  harness is *not* measured here: `frame.js` builds one state object per pixel, which costs 21-31x the per-span figure
  (24-34 ms per frame), and that shape is `test-frame.mjs`'s replay, not how a player would call the loops.  The
  grouped replay is verified to paint the same image as the per-pixel replay (64000/64000 words identical).
- `web/js/render/normals.js` - the smooth-normal pass (0x13fa30..0x13fdda), which fills a vertex record's
  +0x0c/+0x10/+0x14: a face normal per triangle, `unit((v1-v0) x (v2-v0))`, stored at tri+0x14/+0x18/+0x1c; the three
  vertex dwords zeroed; the face normal of every triangle added to its three vertices (float32 adds, in triangle
  order); and the result normalised (length in double, reciprocal multiply, 1e-6 when the length is 0).  The face
  normal formula is measured, not read off the listing: plain double arithmetic reproduces **767/767** triangles of
  scene 1 to the bit, and a double-double emulation of the x87 extended path is one *worse* (766/767), so the two
  roundings cancel where it matters.  Check: the same run that traces the matrix chain dumps the vertex records before
  and after the pass (`re/xfmref.py`) and `node web/tools/test-normals.mjs` compares, per mesh of SCENE1.EXP:
  **object->world matrix 512/512 floats, vertex +0x00/+0x04/+0x08 1740/1740, normals 1740/1740, 0 differing** (2026-12-08).
- **The object->world matrix, per mesh** - `re/xfmref.py` also answers where the 3x4 the vertex loop consumes comes
  from: the loader stores the mesh's twelve file floats at +0x168 (world->object), inverts them into +0x1a8 at
  0x12be8a (0x13416c) and copies that 4x4 to the stack at 0x12bf07; all 32 meshes of scene 1 match the port's
  `matrixInverse(meshMatrix(floats))` bit for bit (512/512 floats), so +0x00..+0x08 really are world coordinates.
  The object records' matrices (0x12c5ab) do not feed this stage; the per-frame per-object inverses are
  0x13081b/0x130bb4.
- `web/js/render/flatsetup.js` - the flat polygon filler 0x142876: three screen-space vertices in, horizontal runs
  out (span.js's `fillRun` paints them).  It is reached through the prep 0x131b00's rasteriser register, not a direct
  call.  Ported as a literal transcription on a small x87 stack model, because the second half writes into `st(2)` -
  the slot below the live pair - in one of its two modes.  Against the emulator's own runs: **2097 runs of the
  post-credit frame and 134 of scene 1, dst/count/scanline all equal, 0 differing**; and the whole-frame check paints
  that frame's flat polygons from these vertices rather than from the capture, still **64000/64000 pixels exact**.
- `web/js/render/objectkind.js` - what the scene walk decides for one object: `entryFor` is the kind switch
  0x132afa..0x132b6a (kind 1 -> flat 0x131f80 or level+affine 0x132038 by [[list]] != 0; kind 2 -> 0x132490 or
  0x132408; kinds 3/4 -> perspective 0x132118 or affine 0x1322ac by [[list]+0x10] != 0; kind 0x12 -> 0x132518;
  kinds 0x23/0x24 -> 0x13236c; everything else is skipped), and `flatColour` is 0x131f8b..0x131fcf: the level at
  [list+8] clamped at 255.0, rounded by 0x11338e - which forces the control word's rounding to truncate and does
  `frndint` - then used as a 16-bit index into the palette at [[list]+0x14].  That palette is the *object's* and
  differs list to list, so the colour is scene data; feeding it the captured table reproduces **218/218 flat fills'
  colours exactly**, and the entry choice matches **all 935 calls** of the post-credit frame (and every call of the
  four other frames).
- **Not ported: what feeds the dispatch** - the scene walk 0x132606, which is the function that calls the entries (its
  call sites are 0x132b3a flat, 0x132b61 affine, 0x132b68 perspective, measured from the capture's return addresses).
  It is one dense x87 function: it updates the camera and its matrix chain (0x1312d4), derives the frame's projection
  constants into 0x1a13f4..0x1a1404 and its screen clamp into 0x1a13dc/0x1a13e0, walks the object arrays at 0x1a1470
  (stride 0x358) and 0x1a147c (stride 0xf4) plus a particle list at 0x1a1490, lights them, inserts them into the
  sorted display chain (0x1325b4), and finally walks that chain calling the ten entries.  Its *decision* layer is
  ported (`objectkind.js`), but the arrays it walks are not built by the port: so a frame's *lists* are still the
  capture's (which objects, and their vertex records), while everything from a list onward - clip, fan, prep, the
  entry choice and the flat fill's colour - is computed.  `node web/tools/still.mjs out.ppm` remains an orthographic wireframe of
  SCENE1's meshes from the port's own data, checked against nothing. Details: `re/NOTES.md` sessions 20-21, 26-27, 35
  and 44-45.
- `web/js/data/script.js` + `web/js/data/xmtiming.js` + `node web/tools/test-timeline.mjs` - **the demo's timeline**.
  SCRIPT.UNR is text, `order row command arguments`, read by the loader 0x112bba with `sscanf("%d %d %s ...")`
  (format at 0x190370) and a case-folding strcmp chain (0x11a1d0 against the strings at 0x19043c..); `;` lines are
  comments and the file ends with `@`.  The port parses the 63 commands of the file into (order, row, command, args)
  and keeps the scene state each one leaves behind (which `.exp` is loaded, which camera record, how long `Play` runs,
  which credit step), so any moment of the demo can be described without a renderer.
  The dispatcher is 0x111368, and the port reproduces its two rules: it compares the XM player's order word (0x172a46)
  and row word (0x172a4a) with the **next** table entry at 0x198790 (stride 20: +0 order, +4 row, +8 start, +0xc loop,
  +0x10 end) and moves on by at most **one entry per call** (0x1113cc / 0x111420), which matters because two script
  lines can share a row (`3 64 DeInit` / `3 65 Init scene2.exp`); a `loop` pointer of 0x111310 is the end of the demo.
  The table's own last entry is a sentinel at (640, 60), and the loader stores the script's rows verbatim.
  The clock is the module's: a pattern row lasts `speed` ticks and a tick 2.5/BPM seconds, so t(order,row) is a pure
  function of the module (order table, pattern row counts, and the speed/tempo the rows ask for) and seeking is
  arithmetic rather than a replay.  **The effect columns are read**: BEGIN.XM's cells decode with the packed XM
  layout the demo's own loader uses at 0x178188, where a mask byte opens a cell and each *field* reads its own byte
  (note 1, instrument 2, volume 4, effect 8, parameter 16) - and the proof that the packing is right is that all 34
  patterns now consume exactly the packed size their header declares (34/34; reading effect and parameter as one
  two-byte pair is what made an earlier version of this port report the module as undecodable, and that claim in the
  2026-12-09 note was wrong).  The columns hold real data: effects 1 (170), 2 (507), 3 (510), 4 (23), 9 (203), 10
  (1193), 12 (169), 13 (18 - pattern break), 14 (301), 15 (156 - speed/tempo), 16 (9), 21, 25, 32 (100).  The clock
  applies 0x0F (a parameter of 0x20 or more is a tempo in BPM, below that a speed in ticks), 0x0D (break to a BCD
  row of the next order), 0x0B (position jump) and 0xEEx (row delay); nothing else in this file moves the row timer.
  The header's speed 6 / BPM 108 are only the starting values - pattern 0 asks for BPM 122 at row 5, and patterns 1,
  24 and 33 reset to BPM 108 / speed 6 at their first row.
  Check (`re/scriptref.py` hooks 0x111368 and samples the position once per call, 146 016 calls over 76 s):
  **the 63 (order,row) pairs match the loader's table 63/63**, the dispatcher's entry index agrees on **146 013 of
  146 016 calls** (the three that differ are consecutive calls at vt 71.92, where the emulator's index is one ahead),
  and the clock's residual `vt - t(order,row)` over the 385 sampled music positions is **constant at 14.79 s**
  (range 14.761..14.968, +-0.02 s around the median for the whole 57 s of music; before the effect columns were
  decoded it ranged 2.910..14.448 s, with a 32-row jump at order 3).  That constant is the music's own start, and the
  player uses it as `MUSIC_START`: with it the script's three `showcredit` lines land at 18.73 / 22.52 / 26.97 s, and
  `re/creditref.py` measured the credit pictures being loaded at vt 18.77 / 22.53 / 26.99 - a 0.04 s agreement from an
  independent probe.  The label at 35.60 s reads `(2,32) TitleParticles` in `scene1.exp`, which is the line the
  emulator was on at vt 35.40.
- **The player** (`web/index.html` + `web/js/player.js`): pause, seek, the original's 320x200 frame laid out at 4:3
  (the DOS pixel is 1.2x taller than wide) and, now, the timeline - the clock runs the demo's 252.0 s, and the label
  under the picture is the script line for the time (`order 2 row 32 titleparticles - scene scene1.exp`).  What it
  *draws* is still only the frames `web/tools/export-frames.mjs` exports, i.e. the ones the port paints 64000/64000
  exact - four of them (`fb12` vt 22.0, `fb13` 25.6, `fb14` 30.0, `fb15` 46.5; `web/frames/`), so seeking holds the
  last verified frame and the demo cannot be watched between them: the renderer has no scene-level draw yet.
  `web/tools/export-timeline.mjs` extracts SCRIPT.UNR and BEGIN.XM from the archive with the port's own decoder
  (`web/assets/timeline/`), so the page does not download the 5.4 MB archive.  Check: `node web/tools/fftest.mjs URL`
  in headless Firefox (no Chrome on this machine) - canvas backing store 320x200, displayed box 1056x792 = 1.3333,
  each manifest frame's canvas pixels hashing to the FNV-1a of the RGBA the port rendered in node (4/4), the timeline
  loaded (63 lines, ends at 252.0 s) and its line at 35.60 s equal to the one the emulator was on, pause freezing
  the clock, play advancing it, seek clamping to the end: **11/11 checks pass, 2026-12-09**.  Not checked: any
  browser other than that build of Firefox; the frames are stills, so timing and audio are not exercised; and the
  clock's one skipped pattern break is not visible in these checks because they sample one moment.

### Offline reference: static recompile (`re/rc/`, not shipped in `web/`)
A static recompile of the whole x86 code object to JS (same pipeline as acme_303), kept to check the port against the emulator:
it can dump any intermediate state per frame. Details and the full log: `re/NOTES.md`.

What is bit-exact in the recompile today (honest list):
- **Scene snapshot K=20 (one scene sequence, started from a memory snapshot of the emulator):** all **1001 captured golden frames (flips 0..1000, ~40 s of the demo, including a TRIBES.PIC load and two scene loads) have 0 differing bytes** against the golden. The flip-466 failure was a 64-bit x87 `fild/fistp qword` copy losing bits in a double, then a chain of unplaced timer ticks (details: `re/NOTES.md` session 9). The golden was captured for 1001 flips only, so exactness beyond is untested. Re-run in session 11: still 1001/1001.
- **Second snapshot (K=300, 500 golden flips):** also **0 differing bytes** (re-run in session 11 with the regenerated goldens and the new tick rule).
- **Third snapshot (K=1020, 2000 golden flips):** **all 2000 flips (0..1999) have 0 differing bytes** (session 11). The old failure at flip 1397 was tick bookkeeping, not maths: in a fast part (about 3.6 flips per 140 Hz tick, emulator flips 1397..1563) every tick landed inside the native flip memcpy, and the drain in the flip hook consumed all consecutive in-memcpy ticks at once instead of one per flip. Tick records now carry the flip index they were recorded in, and both the drain and the register-match only fire a tick in its own flip. (Earlier, the flip-144 stall was the DS limit returned by `lsl`, see `re/NOTES.md` session 10.)
- **Golden is flip-locked:** the golden frames and tick positions come from the Unicorn emulator (one tick injected after a fixed instruction count, i.e. at an arbitrary EIP); the recompile replays the ticks at the recorded EIP/register state, so it only reproduces *that* run, not a free-running demo. A player needs a deterministic tick model (e.g. 140 Hz per frame budget) and is not implemented.
- Nothing else: no cold start (loader/JPEG/DOS calls unrecompiled), no other scene or snapshot (the self-modifying-code sites are found from the K=20 snapshot plus a static scan of stores into the code image), no audio, no web player, no seek.
- The match depends on emulating what the *emulator* did, not the ideal maths: sin/cos/atan2 are correctly rounded (`re/rc/js/crmath.mjs`, BigInt) because Unicorn calls glibc, whose results differ from V8's Math.* in the last bit ~1.5 % of the time (the slerp's acos is ill-conditioned, so that tipped the camera/rotation after one frame).

Next steps for the port: the polygon setup (the triangle record builder 0x1423xx, the clip 0x1425ee and the
new-vertex lerp 0x15a6f0), the 0x132608 background pass, the affine tie-break's substituted divisor, then the
timeline and the real player. The camera those read is located and dumped (`re/camref.py`); the matrix helpers they
compose with are ported and exact (`web/js/render/matrix.js`), and so is the projection they call (`web/js/render/project.js`). The recompile's remaining gaps (colder snapshots, part 2) only
matter where they are the oracle for something the port needs, and the texture oracle's stream path is still unfinished
(`re/NOTES.md` session 16).
