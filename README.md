# Tribes (Melon Dezign & Pulse) - reverse engineering / web port (in progress)

> **Change of approach (2026-12-03):** a static recompile is not accepted as the port (it is a mechanical translation of the machine code). The recompile in `re/rc/` stays as an offline reference; the web port will be readable JavaScript written per effect. The uncommitted `re/rc/x86js.py` changes are a stopped experiment.

DOS4GW (Watcom) demo, 320x200 16 bit, music by the USS XM player, 3D scenes driven by `SCRIPT.UNR` (XM order/row timeline). Original files (`Tribes.exe`, `TRIBES.TP7`, NFOs) are untouched. Display at 4:3 (pixels are not square) when it gets a player; the player must have pause and seek.

## Status: not playable; the readable port has its data layer only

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
  **95 entries, 32 exact byte for byte (18 LZSS + 5 stored + 9 arithmetic-coded), 0 differing bytes, 63 not ported yet** (the
  textures), 1.2 s. The arithmetic entries: BEGIN.XM 1 033 504 bytes and ALEX.XM 899 852 decoded from 555 110 / 638 190, the seven
  192 000-byte RGB/RAW pictures, all 0 differing bytes; per-entry sizes are in `re/NOTES.md` sessions 12-13.
- `web/js/data/exp.js` - the UEXP scene parser (0x12b7a0): header (six counts + one float), material records (name,
  upper-cased texture name, nine floats, bytes) and mesh records (name/alternate name, counts, fifteen floats, vertices, UVs,
  triangles with their material, and the two keyframe arrays), read in file order. Not yet ported: the object/scene/keyframe
  records, the vertex/UV transform the loader applies after reading (0x1339b0/0x1334dc), and the keyframe normalisation
  (0x134c70); those values are kept raw.
  Reference: `re/uexpref2.py` runs the original parser on a scene file without booting the demo (it fakes the file read and the
  Watcom allocator) and dumps its structures. Check: `node web/tools/test-exp.mjs` - **14/14 EXP entries exact** on the header,
  every material field (except byte +0x6c, which the original overwrites with a loader value, 2 instead of the file's 3, for
  SCENE8's `KID TORSE`), and every mesh's names, counts, fifteen floats, triangle vertex/material indices and post-triangle
  floats. Not compared: mesh vertices/UVs (transformed in place) and keyframe values (normalised by 0x134c70).
- Not ported yet: the object/scene/keyframe records, the transforms above, the JPEG/PNG texture path, the renderer, the timeline
  and the player.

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

Next steps for the port: port the JPEG/PNG texture path, finish the UEXP parser, then scene 1 (the opening logo over the animated
credit strip); the recompile's remaining gaps (colder snapshots, part 2) only matter where they are the oracle for something the
port needs.
