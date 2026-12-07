# Tribes (Melon Dezign & Pulse) - reverse engineering / web port (in progress)

> **Change of approach (2026-12-03):** a static recompile is not accepted as the port (it is a mechanical translation of the machine code). The recompile in `re/rc/` stays as an offline reference; the web port will be readable JavaScript written per effect. The uncommitted `re/rc/x86js.py` changes are a stopped experiment.

DOS4GW (Watcom) demo, 320x200 16 bit, music by the USS XM player, 3D scenes driven by `SCRIPT.UNR` (XM order/row timeline). Original files (`Tribes.exe`, `TRIBES.TP7`, NFOs) are untouched. Display at 4:3 (pixels are not square) when it gets a player; the player must have pause and seek.

## Status: not playable; the readable port has its data layer and the renderer's animation stage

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
- Renderer: **the animation stage is ported and checked; the polygon stage is not.** The scene 1 loop (0x119338, 167
  instructions) runs a scene clock from the EXP header float (`time = 0x1a1288 * 0x190c11 * counter`, ending at
  `[0x1a1484] + 0x190c15`), then the scene evaluation (0x115496), the particles (0x1167d8), one call per mesh to the 3D
  renderer 0x130434(mesh, time), the light lists (0x13110c), the 2D/background pass (0x132608) and the palette/dither pair
  (0x132e04/0x132e82).
- `web/js/render/anim.js` - the three routines 0x130434 interpolates with, written from the assembly: `keySearch` (0x12f90c:
  walk a 0x34-byte key array to the pair around a time, return the factor and the index), `slerpQuat` (0x12f180: the
  shortest-arc quaternion slerp, dot sign flip when it is negative, linear blend when `1 - dot < 1e-5`, weights
  `sin(t*theta)/sin(theta)` through the Watcom `acos` at 0x140c12) and `quatToBasis` (0x134aa0: the 3x4 basis, whose nine
  stores put the rotation's terms transposed and mirrored - it is a world-to-view basis, not the object's rotation).
  Reference: `re/animref.py` calls those three routines under Unicorn on fixed inputs (no demo boot needed) and dumps the
  results (`~/venv/bin/python -I re/animref.py /tmp/tribes-agent/anim.json`, seconds); `node web/tools/test-anim.mjs`
  compares against that file. Result 2026-12-07: **slerp 38/38 cases bit-exact in float32** (the 76
  references with a non-zero `phase` argument are dumped but not claimed - no call site passes one), **keySearch 30/30
  factors and 30/30 indices**, **quatToBasis 2/12 matrices bit-exact, every value within 1e-6 relative** - the three diagonal
  slots are one float32 ULP out in 5..9 of the 12 cases because the original squares each component into a float32 stack slot
  and works from that in x87 extended precision, while the port computes the exact product in double and rounds once.
- Camera: **located.** `SetCam` (0x111ef0) parses its three numbers and stores them at 0x19efe0 / 0x19ebe0 / 0x19e7e0 + 4*i,
  i = [0x194314]; the scene-start callback it registers (0x1100c8) then sets **[0x1a13e8] = [0x1a144c] + 0x138 * index** (the
  camera record, stride 0x138 bytes - the pointer 0x130434 reads), `[0x1a1288]` = the second number when it is non-zero, and
  `[0x19437c]` = `int(third * [0x190004] / [0x1a1288])`, the frame count the scene clock above multiplies by. `re/camref.py`
  boots the demo and dumps every camera record it reaches plus a change log (`changes.json`: time, pointer, index, speed,
  count, header float).
- **Not ported: the polygon stage** inside 0x130434 (the transform, projection, clipping and rasteriser, plus 0x132608 for
  the background), so there is still **no golden-checkable frame**; `node web/tools/still.mjs out.ppm` remains an
  orthographic wireframe of SCENE1's meshes from the port's own data, checked against nothing. Details: `re/NOTES.md`
  session 19.
- Not ported yet besides the renderer: the timeline and the player.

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

Next steps for the port: the renderer's polygon stage for scene 1 (the transform/projection, clipping and the
rasteriser inside 0x130434, and the 0x132608 background pass), then the timeline and the player; the camera those read is
now located and dumped (`re/camref.py`). The recompile's remaining gaps (colder snapshots, part 2) only matter where they are the oracle for something the port
needs, and the texture oracle's stream path is still unfinished (`re/NOTES.md` session 16).
