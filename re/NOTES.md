# tribesfi (Melon Dezign & Pulse, "Tribes", The Party 1997 PC demo winner) - RE notes

## Files (originals untouched in ../)
- `Tribes.exe` 613 KB: MZ stub (Watcom C/C++16 + DOS/4GW bind) + **LE at 0x2c90**, 2 objects: code 0x10000 (size 0x769c3), data 0x90000 (size 0x41710), EIP obj1+0xaa2c, ESP obj2+0x41710. Watcom C++ 32 + PTC (Prometheus True Color) + **USS (Useless Sound System v1.05 by FreddyV)**. NOT packed.
- `TRIBES.TP7` 5.2 MB: single data file, opened by name `tribes.tp7` (header: 0x68000168? dir entries then names like `END0.JPG`; JPEG textures/pictures + others). Format still to dissect (`re/` TODO: extract_tp7.py).
- `TRIBES.NFO`, `TECH.NFO`: credits; modes 320x200x16, 640x480x16, 640x480x32 via PTC (VESA); `-bigmem` option; needs 16 MB.

## Emulation (this dir = copy of acme_303/re harness)
`le.py` (LE=0x2c90, reads ../Tribes.exe), `emucore.py` (objects relocated by RELOC=0x100000: data object at 0x90000 would overlap the VGA window 0xA0000, same bug as in acme_303), `tick.py` (70 Hz-ish injected timer, uses the PIT divisor), `run1.py` (text dump), `cap.py` (LFB 640x480x16 -> PNGs).
Real address of a disasm (raw) address: code +0x100000; data +0x100000 (raw as printed by ndisasm already contains obj base).
- Start: USS setup menu in text mode (INT 16h AH=0 polling): choose "No sound" by feeding keys `[0x5000]*10 + [0x1c0d]` into `E.keyq` (menu: 11 entries, No sound last).
- PTC enumerates VBE modes: it reads the mode list from the 4F00 block at pointer-1 (found by seeing byte-swapped mode numbers 0x0e01...); the stub now stores list pointer = list_offset-1 (`di+0x11f`, list at 0x120). Then PTC sets 0x4111 (640x480x16 LFB, `PHYMAP 0x30000000`).
- Text menu wall speed: ~14 s per virtual s while in the busy loop; faster later.

## Next
1. Confirm the first frames at the LFB (cap.py), log INT 21 file reads on TP7 (offsets/sizes) to learn directory layout.
2. Find USS module data in the TP7 (XM/S3M/IT? libopenmpt) and the music position source (USS timer ISR, vector 8).
3. Decide recompile (pls_sqrf x86js route) vs hand port; a 5 MB data file with JPEG textures + 3D parts implies heavy porting - recompile is more realistic.
4. Golden capture per frame (hook the blit to LFB), web player with pause/seek, 4:3.

## Status (end of recon session)
First frames reached: `python3 cap.py 40 /tmp/tr 5` (feeds the USS menu keys itself) writes 640x480 RGB565 LFB (0x30000000) PNGs; at vt 15-30 s: Melon & Pulse logo (b/w face + hand) with an animated strip on top (ALEX credit / orange-green landscape / cartoon head) = the intro. Speed ~10 s wall per 5 s virtual. A leftover cap.py run may still be running (kill by PID, not pkill -f).

## Session 2: TP7 layout, music, flip hook
**TRIBES.TP7 layout** (`extract_tp7.py` -> `re/tp7/NN_NAME`, 95 entries; originals untouched). Chain of entries starting at 0x18 (type byte): `[16 B pre][u32 nameoff][u32 end][type byte][name\0][data...end]`; the next entry's type byte is at `end+0x18`; last `end` = 0xffffffff (EOF). Type byte = loader class: `j` JPEG/PNG textures, `p` PNG, `2`/`3` raw/EXP/RGB/XM, `0` scripts/scene.
The demo walks the whole directory at start (340 reads of 134 B in 60 s, all from 0x135729).
Contents: `*.JPG/PNG` textures (~60), `SCENE1..9.EXP, GIRL, TRAVEL, EYEPEOP, EYETUN, CREDS, END0.EXP` = 3D scene files, `SCRIPT.UNR`/`SCRIPT2.UNR` = **text** timeline, `*.RAW/*.RGB/*.PIC` = 2D images/credits, **`BEGIN.XM` (555 KB) and `ALEX.XM` (638 KB) = standard FastTracker XM** (libopenmpt plays them directly).
**Sync**: `SCRIPT.UNR` lines are `order row command` (e.g. `0 32 showcredit`, `2 10 SetCam 6 250 31.0`, `Init scene2.exp`, `Play 27.0`, `DeInit`), i.e. the demo is driven by the XM **order/row** like inside/303, so seek = set module position and replay the script. The USS position variable is still to find (USS timer ISR, PIT divisor 8522 = 140 Hz).
**Flip**: PTC copies each frame with libc memcpy (entry 0x180880, raw 0x80880 + RELOC); `edi==0x30000000` marks the start of a frame copy (single LFB writer loop 0x1808b5..bd). `re/gold.py SECS OUTDIR N` records every flip time (`flips.json`) and dumps every Nth flip as PNG (RGB565). Sample 45 s: 486 flips (first at 2.1 s, then from 17 s ~18/s), frames show the Melon&Pulse logo with the animated ALEX/credit strip. Runs ~4 s wall per virtual s.
**Recommendation**: static recompile (pls_sqrf `x86js.py` route). 95 assets, JPEG/PNG decoders, 3D scene interpreter (EXP) and a text script engine make a hand port large; but the script + XM structure is clean, so a hybrid is plausible: recompile the renderer for bit-exact frames, play BEGIN/ALEX.XM via libopenmpt, drive by order/row. Memory: needs >=16 MB (code obj + 5 MB TP7 + textures); frames are 640x480x16 with long loading phases (17 s virtual before the first flips).
**Tools**: `probe2.py` (TP7 read log + LFB writer histogram; emucore keeps `TP7LOG`, `FN`).

## Session 3: USS position + long golden capture
**Mode correction**: the demo runs in **320x200x16** (VBE 0x410e, LFB 0x30000000), only the initial PTC probe uses 0x4111 (640x480). Flip memcpy count: ECX=128000 bytes (320x200x2); the first flip (2.1 s) is the 640x480 one (614400). The source buffer of a flip is **ESI** (read it there, not the LFB which still holds the previous frame).
**USS player** (timer 0 = PIT 8522 = 140 Hz; ISR 0x177c29 walks a 4-entry timer table at 0x177ae6, entry = `u32 period,acc,last, u32 callback, u8 enabled`; entry 0 callback = **0x173bf9 = XM/MOD player tick**). The code object is also the data segment (ds base 0 over the code obj), operands in ndisasm of the unfixed image are object-relative: real emu address = operand + 0x10000 (obj base) + 0x100000 (RELOC) = **operand + 0x110000**. Player state:
- `byte 0x172a3b` speed (ticks/row), `byte 0x172a3c` tick counter, `byte 0x172a3d` ticks since row start
- `word 0x172a46` **current order**, `word 0x172a4a` **current row** (incremented at the end of the row processing at 0x173ca5; row compared to `[0x172a4c]` = pattern length, then next order `[0x172a4f]=order+1`), `byte 0x172a4e` pattern delay
Verified against the flips: order 0 row 31 at 18.6 s, order 5 row 44 at 59.3 s (~7.5 rows/s); matches SCRIPT.UNR (`0 32 showcredit`, `2 10 SetCam`...). The script engine thus compares its (order,row) entries against these words; script command dispatch not located yet (look for a reader of 0x172a46/4a outside 0x173bf9..0x174100, and the string table at 0x91xxx: `showcredit` raw 0x9133c).
**Golden capture**: `re/gold2.py SECS OUTDIR` (`nohup python3 gold2.py 1200 golden/g3 > golden/g3.log &`, ~2.5 s wall per virtual s early, 4 s later). Per flip it records `[vt, tick, crc32 of the frame, bytes copied, order, row]` in `flips.json` (checkpointed every 200 flips; tick = 140 Hz tick count, vt = tick/140), a 160x120 RGB565 thumbnail in `thumbs.npy` (320x200 frames are 2x subsampled into the top 100 rows), a full-size PNG every 25th flip in `full/`, and a zlib snapshot of data (0x190000..) + heap (0x10000000, 1 MB) each virtual second in `snap/`. Everything in `golden/` is git-ignored (~42 MB per 1000 flips). `re/montage.py golden/g3 assets/golden_montage.png` makes the contact sheet (labels order:row tSec); `assets/golden_montage.png` = first minute: logo, ALEX/credit strips over the desert, girl face, ships.
Flips come at ~7-25/s (frame rate varies with scene cost; the original is not locked, so a port must resample on (order,row)->time, not on flip index). Caveat: the emulated IPS (50e6, `tick.py`) fixes how many frames the slow-loading parts yield; frame crcs are only meaningful relative to this harness.

## Session 4: scene dispatcher + recompile prototype (re/rc/)
**SCRIPT.UNR is parsed once at load, not interpreted from text per frame.** (Disassembly `re/rc/code.dis` = objdump of the fixed-up code obj at 0x110000; `rc/code.bin`, `rc/data.bin` come from `le.py` with RELOC; `rc/flat.bin` = both at their guest addresses.) Layout of the code (real addresses, RELOC included):
- 0x112bba: script loader. Reads the file (0x114f64 -> buffer 0x1a1230), loops `sscanf(line, "%d %d %s ...")` (fmt strings at 0x190370/0x19039c, line buffer 0x198620), then a **strcmp chain** (strcmp 0x11a1d0, case-fold 0x11a271) of the command word against the name strings at 0x19043c.. and calls the per-command *parser* function.
- Table of scene entries at **0x198790**, 20 bytes each: `{u32 order, u32 row, fnStart(+8, 0x198798), fnLoop(+0xc, 0x19879c), fnEnd(+0x10, 0x1987a0)}`, count in `0x1a1220`; unused slots default to the stub 0x111310. Slot index of the current entry in `0x1a1234`, "advance" flag `0x1a12c9`.
- **Runtime dispatcher = 0x111368** (called from the main loop at 0x113114, `call; test al,al; je` until it returns nonzero = demo end). Per call: if `order > table[cur+1].order`, or `order == table[cur+1].order && row >= table[cur+1].row`, then cur++ and run fnEnd of the previous entry, fnStart of the new one; then every call runs fnLoop of the current entry (0x19879c, one render step; flips happen inside). Reads the XM position `0x172a46/0x172a4a` directly (no 0x110000-offset rule needed: the listing already shows absolute 0x172a46). (The other readers of 0x172a46/4a, 0x173b4c..0x174634, are XM effect handlers inside the player, not the script.)
- `Init <name>.exp` sets fnLoop (and fnStart for GIRL/END/CREDS) from a fixed name->function list: eyepeop 118a30, eyetun 1195a0, scene8 118e54, girl 11995c, scene7 1197b4, end 11909c, scene1 119338, scene9 119fa8, creds 119d98 (loop fns); start fns end.exp 117f8c, creds.exp 119bb4, girl.exp 118194.
- **Command set (name -> parser fn):** warn (sets 0x194374), init 111798 (scene), play 1119e0 (`Play <float>`), deinit 111e74, setcam 111ef0 (`SetCam n a f`), initdof1 111964, camtonormaldof1 111c0c, normaltokiddof1 111cb0, kidtogirldof1 111d54, showhandy1 111df8, hideobjects 111fd8, unhideobjects 1120f0, tatoomorph 112208, crossethno 1122a4, setforestmaterials 112340, particleson 1123dc, theend 112478, inithandy0 1124e8, noflares 112584, yesflares 112620, showcredit 1126bc, kidsays 112758, grlsays 1127cc, white 112840, unwhite 1128b4, freecache 112928, priload 11299c, loadendscreens 112a10, cross 112a84, playfade 112b44, titleparticles 1118dc. Pending per-frame effect commands go through a slot byte `0x172a24` -> function-pointer table 0x1a0e20 (handled at 0x11142b).
**Recompile prototype**: `rc/x86js.py` + `rc/mk_fix.py` copied from acme_303 (mk_fix range widened to 0x187000); `rc/js/x86rt.mjs` copied, MEM raised to 0x14000000 so the heap at 0x10000000 fits. `rc/snap.py K OUT [NF]` = emulator snapshot at the K-th 320x200 flip (code+data pages 0x100000..0x3d1710, heap pages, regs, stack, and the next NF flips' tick numbers + raw RGB565 frames as golden; K=20 -> /tmp/tr/k20.*, ~1 min wall). Generate: `FLAT=flat.bin RANGE=110000-187000 NATIVES='180880=R.H.flip(esi,edi,ecx);' python3 x86js.py js/tribes.gen.mjs code.dis code.fix -- <entries>` (entries: dispatcher 111368, ISR 177c29, scene loops above, and the call chain of the flip). `rc/run.mjs /tmp/tr/k20 N` resumes the chain and diffs each flip.
**Result: 0 bit-exact flips; not yet running a frame.** The generated JS has 120+ functions; blockers found:
1. Unsupported instructions: `repz cmps` (strcmp), TBYTE x87 loads/stores `fld/fstp tbyte` (C runtime float<->int 0x180304/0x18050a, 0x16ef90) = 80-bit values, `verr`, `int 21h/31h`, `lsl`, `les/lss`, `cmc` (the DOS glue and loader only; fine to native-stub, but the TBYTE ops sit in the float->int conversion used by the renderers: needs an 80-bit emulation or a native `R.n_ftol`).
2. Resume chain: the flip runs 9 frames deep (171f86 <- 15932a <- 171eec <- 127053? <- 13a087 <- 1259b3 <- 130fd0 <- 1154d7). The first three frames resume correctly (esp matches the snapshot stack), the 4th fails: "nearest call target below the return address" (0x127053) is not the real function start of the code containing 0x127569 (pc not in generated function). Needs real function starts (find the prologue / add the true entry to mk_fix and ENTRIES). Also `ret N` (callee-cleanup) frames mean the return address cannot be recovered from [esp-4]; the chain is hardcoded from the snapshot stack.
3. Cold start is not an option yet: the loader (TP7 file IO, JPEG decode, DOS int 21h) is unrecompiled; use per-scene snapshots like acme/pls_sqrf, plus: the XM state lives in the code object (0x172a..), which the old golden `snap/*.z` do not contain (they only hold data obj + 1 MB heap), so use `rc/snap.py` snapshots, not `golden/g3/snap`.
4. As in acme: x87 precision (DOS4GW CW) vs JS doubles; ticks must be injected at flip boundaries (ISR 0x177c29 as `esp-=12; FN[0x177c29]()`; run.mjs already does this from the tick deltas); flip rate here is ~5.4 ticks/frame at 140 Hz.

## Session 5: recompile runs scenes; frame 0 bit-exact
**Method** (all in `re/rc/`): `snap.py K OUT [NF]` runs the Unicorn harness to the first dispatcher entry (0x111368) after flip K and dumps every non-zero page 0x100000..0x14000000 (+arena), the registers, the **x87 state (top, CW, 8 physical regs)** and NF following golden frames + their tick numbers (`OUT.ev.json`). `gen.sh` = `mk_fix.py` + `x86js.py` (reads `entries.txt`, `natives.env`, `patches.env`, env `VTP`/`TKF`/`SNAPS`) -> `js/tribes.gen.mjs`. `run.mjs SNAP N` loads the snapshot, loops `FN[0x111368]()` until al!=0 and diffs every flip (the flip is the PTC memcpy 0x180880 with edi==0x30000000, ecx==128000, hooked through `patches.env`) against the golden. `iter.sh` regenerates and adds every "ind to non-function" target to `entries.txt` (indirect calls: scene fns, span loops, callbacks).
**Self-modifying code**: the span loops (0x144346, 0x145276, 0x145308, 0x145364, 0x145eb7 ...) patch immediates/displacements. `x86js.py patch_sites()` diffs snapshot code against `code.bin`, replaces the patched numeric tokens by sentinels 0x7e57xxxx and the generator turns them into `rd32/rd8(field address)`. Without it the first frame was black.
**New instructions/natives**: lss, `jmp fword`, cmc/clc/stc, shrd/shld, lone segment prefixes, `cs:` operands, x87 tbyte/fnstsw/fldcw/fnstcw/fi*/ftst/fxam/fldl2t../f2xm1/fyl2x/fpatan/fprem/fscale/frndint (honours RC); natives: sqrt-with-check 0x15a6b8, kbhit 0x117434 (no key). Heap MEM=0x14000000.
**Bug that cost most time: the x87 stack is a ring of 8.** The original (and the emulator golden) underflows the FPU stack (top drifts 3,3,..,4,5,7,1 in the emulator) and keeps reading the stale register values; JS had `f[sp]` with sp>8 -> undefined -> NaN in polygon vertices (floor/kid/horizon missing). Fix: every `f[S.sp+i]` is `f[(S.sp+i)&7]` (generator + runtime) **and the snapshot's top + 8 regs are restored** (`run.mjs` reads `fpu` from the snapshot json). After this, frame 0 is bit-exact.
**Timer ticks**: Unicorn injects a tick (140 Hz) after a fixed number of instructions, i.e. mid-frame at an arbitrary EIP, so "inject all ticks after the flip" (acme convention) gives only frame 0 right. `tkpos.py K NF OUT` (two passes; pass 2 is slow, ~20 min for 40 flips because it hooks ~150 EIPs) records for each tick `[eip, nth execution since the snapshot]` -> `OUT.tk.json`. `gen.sh` with `TKF=OUT.tk.json` plants `while(R.tk(eip))R.H.isr();` at those instructions; ticks that land inside the native flip memcpy are drained in the flip hook (`R.tkDrain`). The ISR must save/restore flags and temps: `getRegs/setRegs` now include cf/zf/sf/of/a_/b_/t/q_/r_/x_/k_ (they are module globals), otherwise span loops run away.
**Results (scene snapshot K=20, 40 golden frames)**: with exact tick placement flip 0 = 0 differing bytes; flips 1-6 differ by 76-109 bytes (about 50 pixels in a small polygon around (160,84..93), whole-value colour differences, not +-1); from flip 7 the differences grow to 29k+ bytes (state diverged). Without tick placement (all ticks after the flip) flips 1-6 differ by 7265, 76, 88, ... bytes and flips 7-13 stay ~110 bytes, then 7k-19k. So the remaining 50-pixel difference is not the tick placement.
**Open leads**: (1) the 50-pixel cluster is a tiny polygon: suspect x87 transcendental functions (JS Math.* vs QEMU's host long-double libm, results differ in the last bit and tip a float->int tie) or the ISR/tick landing inside a rep string op; find the first differing memory word with `MEMOUT` vs the emulator snapshot at the next dispatcher entry (`/tmp/tr/memdiff.py` approach, see session log) after flip 1. (2) Only the K=20 snapshot is supported (self-modifying patch sites come from it, add other snapshots to `SNAPS`); the loader (TP7 IO, JPEG, DOS int 21h, repz cmps, verr) is still unrecompiled, so there is no cold start and no seek yet.
**Tools added**: `vtrace.py` (registers/memory/FPU top at chosen PCs from the emulator), `bbtrace.py` (block counts), `cmp.py` (side-by-side image + diff mask), `NANTRAP=1` env (stop at the first NaN float32 store), `HIST/VLOG/MEMOUT/DUMP/PRE/NOLAG/NOPC` env of `run.mjs`.

## Session 6: 200 bit-exact frames (K=20 snapshot)
Root causes found and fixed, in the order they showed up (after the fix of each one the first differing flip moved 1 -> 7 -> 23 -> 132 -> none up to 200):
1. **x87 transcendentals** (the lead from session 5, confirmed by memory diff at the dispatcher entry after flip 1 + `fsintrace.py` logs from the emulator): entity world matrices (+0x268) differed by ~5 %; the cause was the key-frame slerp 0x12f180 (acos via 0x140c12 = pi/2 - fpatan(x, sqrt(1-x^2)), then 3 fsin). The emulator's fsin/fpatan are glibc double functions (every logged step reproduces with Python `math`), V8's `Math.sin/atan2` differ in the last bit in ~1.5 % of cases (3/183 sin, 1/61 atan2 on the logged inputs) and the acos amplifies it. Fix: `js/crmath.mjs` (correctly rounded sin/cos/atan2, BigInt fixed point 200 bits, ~30 us/call), used by `x86rt.mjs` and by the generator for fsin/fcos. It matches all 244 logged emulator results. (glibc is not guaranteed correctly rounded; no mismatch seen so far.)
2. **Native stub indexing the x87 ring wrongly**: `natives.env` sqrt-with-check 0x15a6b8 used `f[S.sp]` instead of `f[S.sp&7]` -> sqrt of a stale register when sp was 8 (this made 1-x^2's sqrt wrong in acos). Rule: never write `f[S.sp...]` without `&7` in natives/patches.
3. **Tick queue stalls**: ticks recorded at an EIP inside code that JS does not execute are never matched and block every later tick. Fixed for the PTC memcpy (whole function 0x180880..0x1808e0 drained in the flip hook) and for the sqrt stub (drain 0x15a6b8..0x15a6f0 inside the native). `TKLOG=1 node run.mjs ...` prints ticks consumed vs expected per flip: a plateau = stall; the stalled tick's EIP is `TKQ[n][0]`.
4. **Self-modifying code not yet seen by the snapshot**: the dither/palette loop 0x132e82 gets its displacements patched by 0x132e04 first at frame ~23, so the snapshot-vs-code.bin diff did not find them. `x86js.py static_targets()` now also treats every absolute `mov ds:0x<code addr>,reg/imm` store into the code image as a patch site. (Stores through pointers are still invisible: add the snapshot diff of a later snapshot to `SNAPS` if a loop turns out wrong.)
**Faster tick capture**: `tkpos.py K NF OUT` is now a single pass without per-EIP hooks (~40 s per 200 flips instead of ~20 min per 40): it records `[eip, eax..edi]` for each injected tick; JS (`x86rt.tk`) fires the ISR at the first execution of that eip with equal ecx,edx,ebx,esp,ebp,esi,edi (eax ignored: its low word holds fnstsw bits that the JS x87 does not model, which broke the match in a span loop).
**Reproduce** (all files in /tmp/tr, regenerated in ~3 min): `python3 snap.py 20 /tmp/tr/f20 200 & python3 tkpos.py 20 200 /tmp/tr/f20`, then `cd re/rc; export TKF=/tmp/tr/f20.tk.json SNAPS=/tmp/tr/f20; ./iter.sh /tmp/tr/f20 200` (regenerates, adds missing indirect-call targets to entries.txt, runs) -> `bit-exact flips 200 differing 0`. Debug env of run.mjs added: `WATCH=<hex addr>` (log writes of that dword with the JS call stack), `LGOUT` + `VTP="@@pc=R.lg(0xpc);"` (log st0/st1 at pcs, compare with `fsintrace.py`), `TKLOG`. Memory-diff recipe: snapshot K+n with `snap.py`, `MEMOUT=x.bin node run.mjs SNAP n`, `python3 memdiff.py SNAP x.bin (and memwords.py SNAP x.bin LO HI for words)` (compares pages; ignore the stack at ~0x1d13xx and PTC/flip bookkeeping near 0x176ac0).
**Open**: only the K=20 snapshot (flips beyond 200 untested; captured golden only up to 200); no cold start; no audio/player/seek. A tick whose EIP is a `rep` instruction caught mid-iteration cannot be reproduced (not seen yet).

## Session 7: 262 bit-exact flips (K=20), second snapshot (K=300) started
- `snap.py` now also stores `arena`, `nextfd`, `files` (fd -> name, pos), `dosptr`; `tkpos.py`/`snap.py` captured K=20 x 1000 flips and K=300 x 500 flips (/tmp/tr/g20*, g300*; deterministic, regenerate in ~6 min).
- `gen.sh` writes the per-instruction patches (tick hooks) to `/tmp/tr/patches.all` and passes `PATCHFILE` (the env var overflowed with >1000 hooks: "Argument list too long" made gen.sh silently produce no hooks). `GTKF` = union tick file for generation, `TKF` = the snapshot's own for the run (`iter.sh`).
- New instructions: `fptan` (`crmath.tan`, correctly rounded), `enter N,0` (locals size was ignored: qsort/bsearch comparator pointer was garbage), `lsl` (DS limit constant 0x44a1fff from the emulator), `cwd`, `int N` -> `R.H.int` handled by `js/dos.mjs` (DOS file IO over TRIBES.TP7 + DPMI 0501 arena; first cut, only the calls the K=300 scene needs).
- `run.mjs`: `TKDBG=1` (near-miss tick log), `DUMPK=k` (dump JS frame k to /tmp/tr/jsk.bin); `WATCH` now also traces wr16.
- **K=20: flips 0..261 exact; flip 262 differs in 1087 pixels** (scattered +-1 texel lookups of the textured-polygon span loop 0x145eb7, so a polygon gradient/setup rounding, probably in 0x145800-0x145a00: float32 stores + magic-number `fadd` / `fstp qword` int tricks; not yet traced; ticks stay in sync up to that flip, after it the JS never reaches tick 2254 at 0x128f25 because the state diverged). Next: log st0 at the gradient code in emulator vs JS (`vtrace.py` / `LGOUT`).
- **K=300 (another scene, scene start loads assets mid-run):** flips 0..5 exact, then the scene calls the file loader: now runs through file open/read/seek via `dos.mjs`, ends at an indirect call through `[ebx+0x1c]` = 0x1d10d8 (a stack address: an object/callback field not what the emulator had; unresolved, loader/cold-state territory).

## Session 8: 466 bit-exact flips (K=20)
- **Flip 262 root cause**: not float math. The native flip hook (patches.env 0x180880) must leave the register/flag state of the real PTC memcpy (eax/ebx/edx = last 16-byte chunk, ecx=0, esi/edi advanced, flags of `and ecx,0xf`); with ecx left at 0x1f400 tick 2254 (EIP 0x128f25) never matched. -> 286 flips.
- **int386x (0x11afc4)** uses a ret-into-stub trick (0x11affc pushes cs:[esi*3+0x11b0a2] and rets into `int N; ret`); it is now a native at 0x11affc (natives.env) calling `R.H.int`. Without it esp was off by 4 and the scene-end destructor jumped through a stack address (the old K=300 failure).
- dos.mjs: DPMI 0300 (VBE 4f05-0a ok, else no-op), 0801 no-op, int21/4A sets `R.LIM.v` (the DS limit that `lsl` returns; mem.c asserts on it), default fd table (8 = tribes.tp7) for snapshots lacking `files`. `DOSLOG=1` traces INT 21.
- x86js.py: `repz cmps` (byte), **`lods ax`/`lods al` were translated as 32-bit** (broke the LZ decoder 0x11db00 that unpacks TRIBES.PIC type-2 entries), jump-table targets accepted up to 0x187000, `fixpts.txt` (extra mk_fix re-disassembly points for switch targets in desynced listing; not function entries).
- Gotcha: run.mjs and gen.sh need `TKF`/`SNAPS`/`GTKF` exported, otherwise ticks are not replayed and early flips differ (looks like a regression, is not). Waiting on a background iter.sh: `pgrep -f` matches its own shell; use `ps aux | grep -q "[i]ter.sh"`.
- **Open**: K=20 flip 466 (first after the picture load; check buffer 0x44a1fc8 vs `/tmp/tr/pic_emu.bin`, dlog2/dlog3 scripts in /tmp/tr), K=300 re-test, still no cold start / audio / player.

## Session 9: 1001 bit-exact flips (K=20 snapshot, all golden frames captured)
Flip 466 and everything after, in order of discovery (each hid the next):
- **fild/fistp qword (0x1151ea ring-buffer/texture copy loops)**: the x87 stack holds 64 bits, JS doubles 53. The qword copy lost the low byte of every 8 (zeros at multiples of 8 in a 0x300-stride table at 0x40f6258..). `x86rt.mjs` `fild64/fistp64` keep the exact int64 next to the double (`FI[]`, swapped by `fxch`); `x86js.py` emits them for DF /5 and /7.
- **Ticks inside rep movs/stos**: a tick recorded mid `rep movs` (ecx counting down, 0x16e303) could not be placed. `x86js.py` now re-checks the tick hook after every iteration of a rep movs/stos whose eip is in the tick file (needs `TKF` exported when generating; `iter.sh` passes GTKF).
- **Ticks in the main loop (0x113114 call dispatcher / test al / je)**: not recompiled, so `run.mjs` checks the hooks 0x113119/0x11311b/0x113114 itself after each dispatcher return. Symptom of any unplaced tick: the main loop spins (dispatcher called millions of times, no flip) waiting for a counter only the ISR advances. Diagnose with `TKWATCH=<ti>` (prints `WD ti ...` every 2e7 hook hits, ti = index of the next unplaced tick in the tick file) then look at `t[ti]` of the tick json.
- **Native 0x117434 (kbhit, `eax=0`)** hid a tick at 0x11743b (and clobbered eax). Removed; INT 21h/0Bh is now answered by `dos.mjs` (al=0).
- **fwait + x87 op** (`9b d9 3c 24`) is one instruction for the generator, two for the emulator: a tick at the second byte (0x113390) was never placed. The generator now plants the hook for eip+1.
- Debug helpers: `WATCH8=<addr>` (byte writes), `TKFROM=<ti> TKDBG=1` (tick misses from that index), `FLIPLOG=1` (flips that are not 320x200), `CRDBG=1` (sincos call counter). `crmath.mjs` precision lowered 200 -> 100 bits (same result on 20000 random args, 1.5x faster).
- Memory-diff method that found the first bug: `snap.py 486 /tmp/tr/s486` (K = 20 + flips, snapshot at the same point) vs `MEMOUT=js.bin node run.mjs g20 466` + `memdiff.py`. After the fixes the only differing bytes are uninitialised heap pointers, stack garbage and XM-state counters.
- Gotcha: killing background runs with `pkill -f` / awk on `ps` from a command line that contains the pattern kills your own shell (exit 144); use a script file.
- Run times: the K=20 run to flip 1001 takes ~3 min; every `iter.sh` round restarts from the snapshot.

### Session 9, K=1020 status (not exact yet)
g1020 (2000 golden flips, 17565 ticks) with patch-site snapshots s1150/s1400/s1700/s2000 added to SNAPS now passes flip 121 (earlier spin in span loop f_145eb7 was a missing self-modifying patch site) but stalls at flip 144 (ti about 1203, no flip for minutes). Not yet diagnosed: use TKWATCH=2e7 TKLOG=1 and t[ti] of g1020.tk.json to find the unplaced tick or the unpatched site. Frames of g1020 were not compared past that point. Not started: verr / les..fword / jp, cold start, audio, player.

## Session 10: K=1020 stall solved, 1397 exact flips
- **Flip 144 stall root cause: the DS limit seen by `lsl`.** The C runtime sbrk (0x13f7eb, via 0x13f7d1 `lsl` + 0x1959c8) computes its INT 21h/4A request from the limit; `dos.mjs` started from a constant (0x44a1fff, right for K=20 only). At K=1020 the emulator's limit is 0x4622fff (4A ebx=0x4623 earlier), so JS asked for 2 pages more, every later heap object sat 8 KB higher, and tick 1232 (EIP 0x134c8b, edx=0x46362cc) was never matched. `snap.py` now stores `limit` (flat DS descriptor from the GDT); `dos.mjs` loads it. Old snapshot jsons were patched by hand (g1020/s1150/s1165: 0x4622fff; s1400/s1700/s2000: 0x46effff). Diagnosis recipe: `TKDBG=1 TKFROM=<ti> TKWATCH=<ti> TKWMAX=3e6` prints `tk miss` lines (want vs got registers); memory diff at the flip before the stall was clean, so the difference was DOS traffic: `dlog.py K N` (emulator INT 21/31 log) vs `DOSLOG=1` (JS) showed the 4A sizes differ. NB `TKWATCH=<n>` is a *tick index threshold* and `TKWMAX` (new) the number of hook hits before the watchdog throws; a low TKWATCH with a small TKWMAX just aborts a healthy run.
- Generator: `les reg,fword [m]` (reg = dword, ES ignored), `verr` (ZF=1), parity flag `pf` (set by `sahf` from bit 10, `jp/jnp/jpe/jpo`). Added the targets found by `iter.sh` (loader / scene functions 0x1106cc..0x118e20, 0x1744xx..0x174a23). Snapshot s1165 added to SNAPS.
- Result: K=20 1001/1001, K=300 500/500, **K=1020 1397/2000 exact** (flip 1397 differs in 16,964 bytes, then diverged). `scripts/verify.sh` re-runs all three; `scripts/it1020.sh` regenerates + iterates entries. Scripts of /tmp/tr copied to `re/rc/scripts/` (they expect the /tmp/tr snapshot files, regenerate with `mk1020.sh`, `mksn.sh`).
- Not started: cold start, audio, browser-safe player (no process.env / fs), seek. The run still needs the Unicorn-recorded tick file, so a free-running port is not possible yet.
- **K=1020 flip 1397 lead (TKLOG):** flip 1395 consumed 13164 ticks vs 13159 expected (normal +5 lag), flip 1396 consumed 13216 vs 13164: JS fired ~47 ticks too early inside frame 1396 (the register-match tick placement matched a *later* tick's EIP/registers at an earlier execution, e.g. a loop whose registers repeat), so the scene state diverged at flip 1397. Fix idea: add a discriminator to the tick record (nth execution of that EIP since the previous tick, or the full eax/stack word), as in the old `[eip, nth]` format of `tkpos.py` pass 1 combined with the register match.

## Session 11: K=1020 exact over all 2000 golden flips
- **Root cause of flip 1397: the flip hook drained too many ticks.** `/tmp/tr` had been wiped, so everything was regenerated (`scripts/mkall.sh`, ~1 h wall with all jobs in parallel; K=20 1001/1001 and K=300 500/500 reproduced first with the committed `tribes.gen.mjs`, and `gen.sh` regenerates it byte-identical). `tkpos.py` now appends two diagnostic fields to every tick record: `[.., flips since snapshot flip K, tick number]`. With `TKFLIP=n` (new, x86rt `tk`) JS logs the first n ticks that fire in a different flip than in the emulator: none before tick 13216, which fired in JS flip 1397 but belongs to emulator flip 1564. The tick list shows why: emulator flips 1397..1563 are a fast part (167 flips in 47 ticks, ~3.6 flips per tick) and every one of ticks 13169..13215 landed inside the PTC flip memcpy (EIP 0x1808aa..0x1808cd). `R.tkDrain(0x180880,0x1808e0)` in the flip hook consumed *every consecutive* queued tick in that range at the first flip, i.e. 47 ticks of the next 167 flips at once (the "+47 ticks too early" of the session-10 lead; it was not a register-repeat ambiguity).
- The copy's registers cannot tell the flips apart (same source buffer 0x408a5f8 and destination every flip; the tick's esi-edi offset is the same), so the fix uses the recorded flip index: `run.mjs` drains a memcpy tick only if `q[9] === k+1` (the emulator counts the flip at memcpy entry), and `x86rt.tk` only matches a tick whose `q[9]` equals the current JS flip count (`FK.k`), so a tick can no longer fire in an earlier frame through a register match either. `tkDrain(lo,hi,max=1,ok)` now consumes at most one tick per native call (also the sqrt stub): one call runs far fewer instructions than a tick period (50e6/140 = 357k; a 128000-byte copy is ~80k). Tick files without the extra fields fall back to the old rule (edi inside the destination, max one per flip).
- **Result** (`TR=/tmp/tr-agent`, same commands as `scripts/verify.sh`): `TKF=$TR/g20.tk.json node run.mjs $TR/g20 1001` -> `bit-exact flips 1001 differing 0`; `TKF=$TR/g300.tk.json node run.mjs $TR/g300 500` -> `500 differing 0`; `TKF=$TR/g1020.tk.json node run.mjs $TR/g1020 2000` -> `bit-exact flips 2000 differing 0` (18 min wall with three runs in parallel).
- Scripts: all of them take the scratch directory from `TR` (default `/tmp/tr`), `scripts/mkall.sh` regenerates every golden/snapshot/tick file plus the union tick file `gU2.tk.json` (GTKF for `gen.sh`). Old tick files must be regenerated with the current `tkpos.py` to get the flip index.
- Lesson: a "native" that replaces guest code must account for the ticks of *its own* call only; greedy draining is invisible as long as every frame has several ticks, and breaks in the first part where frames are cheaper than a tick.

## Session 12: readable port started - TP7 + LZSS data layer, byte-exact vs the original's own decoder
The player is now readable JS (the recompile stays an offline reference only). First piece: the archive and its packing, because
every scene, picture and module comes out of TRIBES.TP7 through it.
**Files**: `web/js/data/tp7.js` (the entry chain, `open()` = the loader's type dispatch), `web/js/data/lz.js` (LZSS 0x11db00),
`web/tools/test-data.mjs` (node check), `re/lzprobe.py` (run the original decoder alone under Unicorn and log its codes),
`re/lzref.py` (decode all packed entries with the original into a reference dir).
**The LZSS encoding** (0x11db00, called as eax=buffer, ebx=size, edx=dest, entry header of 0x11 bytes skipped): 16-bit bit buffer,
`lods ax` / `shr bp,1`, LSB first, one flag per item. flag 1 = literal byte. flag 0 = match; the next flag bit is shifted *before*
the offset byte is loaded (0x11dc12 shifts, 0x11dc19 may refill, 0x11dc20 `lods al`); bit 1 = near match, high byte of the offset
starts at 0xff and gets bits by `rcl bh,1` (up to 3 more with a mask subtracted at 0x11db64), then the length code at 0x11db66
(one of four flags = 3..6, else 7/8 from two flags, else 9..16 from three flags or 0x11+byte at 0x11dbd3); bit 0 = far match
(high byte = (0xf8|3 bits)-1, length 2) or, with another 0, length 2 and `bl == 0xff` = end of stream (0x11dc3b). Copies read the
output at a signed 16-bit displacement, byte by byte, so overlapping matches repeat (0x11dbf8).
**Method / what was wrong first**: the first implementation decoded `UEXP` and then derailed. Three details, found by diffing
`re/lzprobe.py`'s log of the original's own (offset, displacement, length) per code against mine:
1. the literal flag is 1 (the `jae` at 0x11dc0d jumps to the *match* path when CF == 0, i.e. bit 0 = match);
2. the bit buffer refills **eagerly**, in the instruction after the 16th bit is shifted, so refill words interleave with the
   offset/length bytes in stream order; a lazy reader (refill at the next bit) decodes the same first codes and then reads the
   wrong bytes - this is what broke SCENE3.EXP after byte 1056 (`byte` reads at ESI 49 vs 47);
3. the offset byte is loaded *after* the second flag bit is shifted (so after its refill), not before.
Per-code comparison after the fixes: ENDGAF.RAW 2167/2167 codes equal (offset, displacement, length), all 128012 bytes equal.
**Result** (`node web/tools/test-data.mjs`, refs from `python3 re/lzref.py /tmp/tribes-agent/lzref`): 95 entries found, **23 exact
(18 type-'2' packed + 5 type-'0' stored), 0 differing bytes, 72 skipped** (type '3' arithmetic coded + 'j'/'p' textures), 204 ms.
Decompressed sizes measured: DOFTXT1/ENDGRL/TOBE/ENDGAF/ENDJAK/DOFTXT2.RAW 128012 each (320x200x2 + 12 header), TRIBES.PIC 32768,
SCENE1 52140, SCENE2 84120 (stored), SCENE3 127106, SCENE4 189898, SCENE5 273222 (stored), SCENE6 257190, SCENE7 286598,
SCENE8 252406, SCENE9 240348, TRAVEL 169828, GIRL 36308, EYETUN 18102, EYEPEOP 102644, CREDS 92534 (stored).
No match of any of the 18 entries reads before the start of the output (lzprobe counts it: 0), so the port never needs the
original's uninitialised heap; it still returns 0 there, said in lz.js.
**Negative result**: the UEXP parser is not located yet - there is no `cmp ...,0x50584555` anywhere in code.dis, and the scene
loader (0x114f64) does not test the magic either (it dispatches on the type byte and reads version/count fields straight after the
decompress). Next session: find the UEXP parser (the structures it fills are in the heap, diffable against a `snap.py` dump),
then the arithmetic coder 0x11dc41 (needed for BEGIN.XM/ALEX.XM and the RGB credits pictures), then the first scene.

## Session 13: arithmetic-coded entries byte-exact; UEXP parser located, reference harness in progress
**Arithmetic coder (0x11dc41) ported** as `web/js/data/arith.js` and wired into `Tp7.open()` for type '3'. Reference:
`re/acref.py` runs the original decoder alone under Unicorn on each type-'3' entry and writes its own output; `SYMLOG=N` also logs
the decoded (symbol, window) sequence and `DUMPTO` dumps one model state, which is how the two bugs were found:
1. the raw bit after a match at 0x11dd48 is **1 = literal run** (`jb 0x11dc99`), 0 = another match; the port had it inverted, so
   BEGIN.XM diverged at output byte 37 (symbol 21 decoded as a match instead of the 18-byte literal run);
2. the rescale test (`cmp rootfreq, window` at 0x11df74) runs *after* the symbol is decoded with the old tree, before its
   frequency bump; the port did it before decoding, and the first 5 334 output bytes differed from the first rescale on.
Model states (all five regions, `freq`/`cum`/`sym`) were compared against the dumps after 2, 3 and 21 symbols: identical once the
tree walk and the bump/sift were transcribed literally (`sym` is child[0x3fe+2s], the leaf encoding aliases the end of `child`).
**Result** (`node web/tools/test-data.mjs`): BEGIN.XM 1 033 504 and ALEX.XM 899 852 bytes, the five RGB pictures and the two EXTRA
RAW pictures (CRDALX.RGB, BEGIN.XM, ALEX.XM, CRDFLN.RGB, CRDCML.RGB, KAG_P1/P2/P3.RAW, ETHNO.RGB) all **0 differing bytes**;
whole archive now **32/32 decodable entries exact**, 63 textures skipped.

**UEXP parser**: found at 0x12b7a0 (`loaduexp.c`), called from the generic scene start 0x117924 after `Init <name>` writes the
name to 0x1a03e0. Header: 'UEXP', six u32 counts at +4..+24 (meshes 0x358, objects 0x1c0, scenes 0x138, keyframe lists 0xf4, an
unhandled sixth count, materials 0xb9), float at +28, then records read sequentially from +32.
`re/uexpref2.py` is the reference harness: it takes the scene's bytes (stored or LZSS-decoded with the original decoder), fakes
the file read at 0x114f64 to return them, and calls 0x12b7a0 without booting the demo. Two stack details were needed because the
Watcom calls pop their argument (`ret 4`): the read/alloc hooks must add 4 to ESP, and the allocator (0x1136cc, size in EAX) is a
bump arena since the C runtime heap is not initialized here. With that the parser reads the header and materials correctly; it
currently stops inside the first mesh vertex loop (0x12bf83 writes through a bad pointer, a float value used as the vertex-array
pointer), so no reference JSON is trustworthy yet and `web/js/data/exp.js` is not written. Record layouts so far (offsets in the
record): materials name +0x34 (16), three 13-byte texture names +0x44/+0x51/+0x5e, 9 floats +0x70..+0x90, bytes +0x6b/+0x6c/
+0x6d/+0x6e/+0x94; meshes name +0x344, alt name +0x334 (16 each, alt only when byte +0x29 has 0x40), counts +0x10/+0x1c/+0x20,
key counts +0x200/+0x204, vertex/tri/uv arrays allocated then partly transformed by a matrix built by 0x1339b0 (derived math, not
raw file data).

### Session 13 addendum: the UEXP reference harness works, materials ported
`re/uexpref2.py` now completes on all 14 `.EXP` entries (0.65 s for two scenes) after four harness bugs, all in calling
conventions that the C startup would normally have set up:
1. the file read (0x114f64) and its callers use `ret 4`; not popping the argument shifted every local by 4 bytes per call
   (the material cursor became 0 and the parser read the IVT);
2. the allocator at 0x1136cc takes its size in EAX (`__watcall`), not on the stack; reading the stack word returned 0 and
   every array shared one block (once that showed up as the vertex array overlapping the record array);
3. 0x1136ac is the calloc wrapper (same ABI) and had to be hooked too;
4. after the scene records, 0x11558b/0x1155bc walk the C++ scene list at 0x1c257c and call `*0x60(%edx)` on its head; the list's
   static constructors never run without a demo boot, so the call landed at 0x1008. The harness skips those two calls (they are
   list bookkeeping after the record is built, and their return values are unused). Also `__chkstk`'s stack-limit global is
   initialized to 0x200000.
The dumps now resolve the mesh triangle's pointers: +0x00 = material, +0x24/+0x28/+0x2c = uv entries, +0x30/+0x34/+0x38 =
vertex entries; against all 14 scenes, **every triangle's vertex, uv and material index is in range** (0 bad of 41 000+, seen in
the per-file summary printed by the check below). Mesh keyframes are read at stride 0x40, element i at base+(i+1)*0x40, fields
+0x00..+0x14 and +0x18/+0x1c.
`web/js/data/exp.js` parses the header and the materials (16-byte name, three 13-byte texture names of which the first is
upper-cased by 0x11d487, nine floats, three bytes in file order +0x94/+0x6c/+0x6b, +0x99 = 224.0 in memory). `test-exp.mjs`
compares it field by field with the dumps: **14/14 EXP entries exact** on counts, float and every material field except +0x6c,
which the original leaves at 2 instead of the file's 3 for SCENE8's `KID TORSE` (a loader-computed value, not file data; the
reason is not identified yet). Next: port the mesh reader from the same disassembly and dump, then objects/scenes/keys.

### Session 13 addendum 2: mesh records ported and checked
`exp.js` now reads the whole mesh record in file order: name (the loader forces byte 15 to NUL, 0x12bc11), eight u32 (verts,
uv, tris, two header counts the loader later overwrites, two unused, flags), the optional 16-byte alternate name (which also
clears the primary name, 0x12bd12), a u16 in a 4-byte slot, fifteen floats, then vertices (3 floats each), UVs (2 floats), one
triangle per 4 u32 (three vertex indices + material index), UV indices (3 u32 per triangle when the mesh has UVs), three floats,
and the two keyframe arrays (K2: count + 8 floats per entry; K1: count + 6 floats + one u32 per entry, 28 bytes on disk).
Two layout traps were found by comparing against the dumps: the header has **eight** u32 (not seven), and the K1 entries are
28 bytes in the file although the memory stride is 0x34 (the loader writes element i at base+0x34*(i+1)).
`test-exp.mjs` now also compares the meshes: **14/14 EXP files exact** on mesh names, alternate names, vertex/triangle/UV counts,
key counts, all fifteen floats, the three post-triangle floats and every triangle's vertex and material indices. Vertices and
UVs are excluded because the loader transforms them in place from the fifteen floats; keyframe values are excluded because
0x134c70 rewrites the quaternions after the read (k2[0] happens to match, k2[1] does not) and k1's time field is zeroed for the
first entry. Both are the next stage, not part of the file parse.

### Session 14: the texture decoders (JPEG and PNG) ported and checked
The executable links two stock libraries: `strings Tribes.exe` shows IJG libjpeg's error messages ("Not a JPEG file: starts
with 0x%02x 0x%02x", "Huffman code size table overflow", ...) and libpng + zlib ("Incompatible libpng version", "zlib memory
error"). The version is visible in the loader: 0x11d628 passes `edx = 0x3d` (61) to the create call at 0x135c9c, and 61 is
`JPEG_LIB_VERSION` for **libjpeg 6a** (6b is 62). The loader then runs `jpeg_read_header` / `jpeg_start_decompress` and
writes one output row at a time through 0x136820 (the destination allocated with 3 bytes per pixel) or 0x136728 (2 bytes per
pixel, only when the caller asks for a 16-bit buffer; scenes load 24-bit). The PNG path (0x11d8d0) builds a C++ png reader,
tests the IHDR colour type (`[eax+0x19] & 3`) and bit depth (`[edx+0x18]`), and builds a palette table at 0x11d9a4 whose
effect is the palette expansion the PNG port reproduces (the palette bytes are shifted, and the pixel loop writes three bytes
per pixel); the exact arithmetic of that table is not needed by the port because the check is on final pixels.
Formats in the archive: 45 JPEGs, all SOF0 baseline, 3 components, 8-bit - 25 with all sampling factors 1x1 (4:4:4) and 20
with luma 2x2 (4:2:0); sizes 256x256 (34), 320x200 (10), 640x480 (1). 18 PNGs, all 8-bit colour type 3 (palette), no
interlace: 17 at 256x256 and one (FLARE1.UNR) at 128x128. Four entries named `GRD6*.PNG` are JPEGs (type byte 'j').
Port: `web/js/data/jpeg.js` (Huffman walk, dequantise, `j_idct_islow`, fancy h2v1/h2v2 upsampling, jdcolor tables) and
`web/js/data/png.js` (inflate, the five row filters, palette expansion). Two real bugs showed up only in the comparison:
1. the IDCT's second pass assigned its eight results in linear order; IJG writes them as 0,7,1,6,2,5,3,4. Every horizontal
   frequency was therefore interleaved (symmetric images hid it; a single horizontal AC coefficient made it obvious:
   coef[1] output 145,111,143,113... against the float IDCT's 145,143,138,131...);
2. the 4:2:0 upsampler's last column used `(thiscolsum * 4 + 8) >> 4`; the source (jdsample.c) is `(thiscolsum * 4 + 7) >> 4`.
   That was the only difference left: 18 images differed in 1..91 pixels, all of them in column 255 (the last chroma column),
   by at most 2.
After both fixes `node web/tools/test-tex.mjs` (references from `re/texref_pillow.py`, Pillow 13 = libjpeg-turbo's
IJG-compatible integer path + libpng): **63/63 textures exact in RGB, 0 differing bytes**. The four 4:4:4 files with RGB-ish
content were already exact before the second fix.
The check is against the libraries the binary links, not against the binary itself: `re/texref.py` (the Unicorn harness) gets
the loader running - it needed the C runtime's heap, whose 0x13f723/0x13f7eb grow the flat DS through int 21h/4a and a DOS/4G
`int 21h ah=0xed` call, so the harness emulates them as sbrk over a mapped arena - but the C++ stream is constructed from the
archive object (0x1c2570) and the program's TP7 open reaches `_open` (0x1354a1) with an empty name string, so libjpeg's source
manager sees an empty file ("Empty input file", then the error exit). Driving that path (or reading the texture cache out of a
booted demo run) is the remaining step before pixels can be compared to the 1997 binary.

### Session 15: texture harness (still blocked) and the UEXP object records
Texture oracle: `re/texref.py` now opens the real archive. Two things were missing. First, the TP7 file name lives at
0x1c24a8 and is filled by the demo's startup; without it `_open` (0x1354a1) was called with an empty string, which is the
"OPEN " seen earlier. Writing "tribes.tp7" there makes 0x11cac0 open the real 5 429 339-byte file (emucore serves the DOS
reads from the repo copy). Second, the *directory index* is built by startup code that does not run here, so the demo's own
lookup (0x11d4ac, index at 0x194728) finds nothing; the harness therefore runs one real pass to leave the archive object and
its fd in place (that pass exits through the demo's "File not found" path), then serves a fake *entry record* from 0x114ecc
whose +0x0c field is the entry's real offset in TRIBES.TP7, so 0x115174's seek (0x11cd91 -> 0x1358a3) lands on the real bytes.
That still yields libjpeg's "Empty input file": the C++ wrapper built at 0x1362e0 gets the archive object, but no read ever
reaches the DOS layer (emucore's int21/3f log for the tp7 fd stays empty), so the wrapper's source manager is not the C
runtime file calls this harness can see. Next step is to hook 0x1358a3/0x1358e6 (the seek/tell pair) and the wrapper's read
method and log a decode, rather than guessing at 0x1362e0's internals.
UEXP objects: `re/uexpref2.py` now also dumps the raw object (0x1c0), scene (0x138) and keyframe-list (0xf4) records with
their bases, so the port can be written against real memory. The object records' *file* layout is readable from the loop at
0x12c5ab: two u32 (stored at +0x9c/+0xa0), one u16 (+0x1ba), a call to 0x1334dc, then twelve floats written as a 4x3
transform matrix with an implicit fourth column (+0x04..+0x40, the 0x10/0x20/0x30 slots staying zero, +0x40 = 1), three
floats at +0x84, three at +0x90, and per-object arrays whose pointers appear at +0xa4/+0xa8. Objects are also a linked list
through their first dword (+0x00 points at the next object, 0 in the last), built at 0x12c5fc. Scene records hold two floats
at +0x38/+0x3c (camera target), small counts at +0x60..+0x6c and four array pointers at +0x80..+0x8c; keyframe-list records
hold a name/string area and colour floats at +0x34..+0x40 plus pointers at +0x60. The port of these three records, the
transforms 0x1334dc/0x1339b0/0x134c70 and the renderer are the next sessions.

## Session 16: the UEXP object/scene/key records, the loader transforms, the texture stream traced
**Record layouts (from the disassembly, then pinned by running the parser and matching file bytes to memory).** Objects
(0x12c5ab, 0x1c0 bytes in memory; the file record is smaller): u32 A, u32 B, u16, twelve floats (rows 0-2 of a 4x4 matrix,
then the translation row), three floats, three floats, u32 turn-key count, count * 8 floats, u32 position-key count, count *
7 floats.  A and B are written to +0x9c/+0xa0 and then overwritten by the two real counts at the end of the record (the hooks
at 0x12c60e/0x12c61d print edx=0 for every object in SCENE1); the u16 lands at +0x1be and the loader also stores
meshCount+objectIndex at +0x1bc.  Scenes (0x12cafe, count at +0x60/+0x64/+0x68/+0x6c): two tracks of 7-float keys and two of
2-float keys, each `u32 count` followed by its keys - track 3/4's second float is stored as 2400/(v*180*(1/pi))
(0x12ceaa, constants at 0x190fbb/0x190fc3/0x190fd3) and the other slots zeroed.  Keys (light lists, 0xf4 bytes): 16-byte
name, three colour floats, three floats (80, 320, 0 in every record here), u32 count, count * 7 floats; the name lands at
+0x04, the colour at +0x38, the file's 320 at +0x34, the count at +0x58.
**Transforms.** 0x1334dc is a 4x4 identity, 0x1339b0 a 16-float copy, 0x134c70 a quaternion normalisation.  The mesh turn
keys are *relative*: the stored key i is normalise(q(i-1) * q(i)) in (w,x,y,z) Hamilton order (checked by hand against
SCENE1 mesh 0: the product gives 0.98154,-0.14481,-0.03253,-0.12065, the dump has exactly that), and the first key's time is
zeroed.  Vertices: (v - T) dotted with the three matrix rows (0x12bf13; it reads the transpose 0x13416c builds at +0x1a8),
UVs * 256.0.  Object position keys and scene tracks get sentinel copies at both ends with times 0/0/65534/65535.
**Results** (`node web/tools/test-exp.mjs`, dumps from `re/uexpref2.py /tmp/tribes-agent/uexp2 <all 14 .EXP>`): **14/14 EXP
entries exact** on every record field - header, materials, meshes, objects (matrix, vectors, u16, both counts), scenes (all
four track counts) and keys (name, colour, energy, count).  Transform residuals, same run: mesh turn keys 17129/20840
floats equal, max |diff| 3e-7 (one float32 ulp: x87 80-bit vs double); vertices 32524/94338 equal, max |diff| 5.6e6 on the
largest meshes (0x13416c's renormalising copy of the matrix is not reproduced); UVs 31247/59616 equal.  So the transform
semantics are right and the last bits are not, and 0x13416c is the next thing to port.
**Texture stream, traced.** 0x1358a3 is `lseek` (int 21h ah=0x42, whence in BL, 32-bit offset split into CX:DX), 0x1358e6
is `tell` (lseek with whence 1), 0x1358fd adds the buffered byte count at +0x4 to a tell, 0x13593f is the close (ah=0x3e)
path and 0x135974 jumps to 0x14cfe8 (ah=0x41, delete).  The C++ stream at [eax+0x10] holds the DOS fd; 0x1362e0 builds the
libjpeg source manager from it and installs 0x136220/0x13622c/0x1362a8/0x14f63c/0x1362dc as its callbacks.  What the harness
still does not see is the read: no int 21h ah=0x3f for the archive fd is reached, so the stream the wrapper holds is not the
one 0x114ecc/0x114f64 opened, and libjpeg still reports an empty file.  Next: hook 0x136220 (the source manager read) and
follow it to the actual read call instead of hunting for int 21h.
**Also this session:** `re/uexpref2.py` gained `PTRACE=1` (record-loop cursors) and `BTRACE=1` (the object record stores),
`web/tools/still.mjs` writes a wireframe preview of SCENE1.EXP's meshes from the port's data (explicitly not a demo frame).

## Session 17: the UEXP transform stage is bit-exact

Goal was the transform stage the last session left at "structurally right, one ulp off".  It is exact now: `node
web/tools/test-exp.mjs` prints 14/14 records, **10480/10480** inverse-matrix floats, **94338/94338** vertices,
**59616/59616** UV floats, **20840/20840** mesh turn-key floats, **2960/2960** object rotation-key floats and
**1536/1536** object position-key floats, all 0 differing bits.

What each one needed:
- **0x13416c is a matrix inverse, not an orthonormalising copy.** For output element k = 4i + j it stores cofactor C[j][i]
  (delete row j, column i) over the determinant: the 3x3 left over is expanded as the six triple products
  `aei + dhc + gbf - gec - dbi - ahf` in that order, times `1/det` (0x134048 computes the determinant, then fld1/fdivrp and
  a **float32** store of the reciprocal at `[esp+4]`; the cofactor's sign comes from fmul by the negated copy at `[esp]`).
  Verified on a 90-degree example and then on every mesh.  Destination is +0x1a8, source +0x168 (0x12be7e/0x12be8a).
- **The +0x1a8 copy is destroyed right after the vertex loop** (0x12c008 re-initialises it to the identity), so a dump after
  the parse only shows the identity.  `re/uexpref2.py` now records it at the call's return (hook at 0x12be8f, ebx = mesh
  base); `test-exp.mjs` compares it as `ref.mat`.
- **Vertices** (0x12bf13) are the dot of (x, y, z, 1) with the *columns* of that inverse: out_i = y*D[4+i] + x*D[i] +
  z*D[8+i] + D[12+i], accumulated in that order.  The products of float32 values are exact in a double, so the three
  additions are done with error-free transformations (twoSum) and rounded once; plain doubles leave 12 of 94338 one ulp out.
- **UVs:** the second double is not 256.0 but **-256.0** (`0x190f83` = 256.0, `0x190f8b` = -256.0, both fld'd by the loop at
  0x12c013).  That single sign explains the 31247/59616 of session 16.
- **Turn keys are composed in a second pass over all meshes** (0x12d85a..0x12d916), not in the record loops: key i becomes
  q_(i-1) * q_i through 0x134894 and is stored **without** renormalising (only the file's own keys go through 0x134c70, in
  the copy loop at 0x12c315).  The operand order/association of 0x134894 was recovered by simulating its x87 body symbolically
  (a stack machine over fld/fmul/faddp/fsubp/fsubrp/fxch): w = ((aw*bw - ax*bx) - ay*by) - az*bz, x = ((aw*bx + ax*bw) +
  ay*bz) - az*by, y = ((aw*by + bw*ay) + az*bx) - ax*bz, z = ((aw*bz + bw*az) + ax*by) - ay*bx.  Each sum is a ddAdd chain
  in that order; the normalisation of the file's own keys also needs double-double (ddSqrt/ddRecip) or 3711 of 20840 floats
  come out one ulp wrong.  `accumulateQuats` no longer normalises after composing.
- **Object keys:** the same 0x134894 pass runs for objects at 0x12da26, so `accumulateQuats` applies to their rotation keys
  too, and the first real key's time is zeroed in place for both arrays (0x12c8d3 `[base+0x40]`, 0x12ca61 `[base+0x34]`).
  A position key is 0x34 bytes: time at +0x00, xyz at +0x04..+0x0c, the file's 5th..7th floats at **+0x28..+0x30** (0x12c9b2,
  after `add edx,0x34`), and three fields at +0x10..+0x18 that no instruction in the record loops writes.
- **Not ported, measured:** those three per-position-key fields (+0x10..+0x18, 525 floats) hold central differences in the
  dumps - key i has (p_(i+1) - p_(i-1))/2 for keys 1..n-2 and a forward difference for key 0 - but the store site was not
  found (a mem-write watcher over the array saw only the copy loop and the sentinel copies; the values look like they come
  from the pass that builds the 0x13400-byte interpolation table at 0x12db5f).  They are not needed for static geometry and
  the test does not compare them.

Commands: `node web/tools/test-exp.mjs` (14 entries, exit 0), `node web/tools/test-data.mjs`, `node web/tools/test-tex.mjs`,
`node web/tools/still.mjs`.  Dumps: `~/venv/bin/python -I re/uexpref2.py /tmp/tribes-agent/uexp2 <14 .EXP names>` (~2 min).
`re/uexpref2.py` gained `mat` (the inverse per mesh), `objkeys` (rot/pos arrays + the raw 0x34 bytes), and the
`NORMDBG`/`SETDBG`/`WTRACE`/`WPOS` hooks used above.

## Session 18: renderer map, two negative results (tangents, texture oracle)

**Scene 1 loop mapped** (0x119338, 167 instructions, entered by `Init scene1.exp`):
- **Scene clock.** `time = 0x1a1288 * 0x190c11 * (double)0x19437c` (fld/fmul/fild/fmulp, 0x119360..0x11938b); it is compared
  against `[0x1a1484] + 0x190c15` (the EXP file's header float, my parser's `f`, plus a double constant) and the loop returns
  without drawing once `time >= f + c` (0x119391 `fcompp` / `jae`).  So the scene's length comes from the file, not the script.
  `time` is stored to 0x1a1488 and 0x1a122c for the frame.
- **Per frame, in this order:** 0x115496(0x1a128c) evaluates the scene (result -> 0x1c2ba8 and [0x1a13e8+4]); counters
  0x1a12b8/0x1a12b4/0x1a12bc/0x1a12ac/0x1a1460 cleared; the key (light) lists at 0x1a1458 (stride 0xf4) are linked when
  `[+0x2c] == 0`; each particle at 0x1a1494 goes through 0x1167d8(ptr, time*const); **every mesh** at 0x1a1444 (stride 0x358)
  goes through **0x130434(mesh, time)**, the 3D mesh renderer; each light list through 0x13110c(light, time) -> 0x130fd0;
  then 0x132608(scene) (the 2D/background/particle pass, 399 instructions, calls into the 0x14xxxx picture/particle library);
  finally the palette/dither pair 0x132e04 (patches the dither loop) and 0x132e82, with the fade computed at 0x11952c
  (`fistp` to an int, mirrored around 0xff, clamped at 0), and 0x1154d7.
- **0x130434** (277 instructions) is the mesh renderer: it interpolates the two keyframe arrays (0x1300f8 for the header,
  0x12f90c/0x12fbb8 for the keys), builds the world matrix from a quaternion + position pair with **0x12f180** (called three
  times: two 8-float pairs and a third with a scale), then 0x134aa0 (matrix multiply), 0x12fa88 (a scalar, skipped when zero)
  and the same 0x1334dc/0x1339b0/0x13416c matrix helpers the loader uses.  A z-sort/occlusion list lives at 0x1c3c98
  (`[mesh+0x24c] = [0x1c3c98]`, then `edx = +1` indexes a 12-byte record array).
- Not ported: everything from 0x130434 down (the transform/raster core and 0x132608), so there is **no golden-checkable
  frame yet**.  The next slice is 0x12f180 + 0x12f90c + the polygon setup, checked against a dump of the renderer's own
  vertex output; the camera comes from the script's `SetCam` (0x111ef0) and is not located yet.

**Object position tangents: still unported, and the fit failed.** Tried, against the 525 dumped floats at +0x10..+0x18:
central difference `(p[i+1]-p[i-1])/2` (390 of 585 interior floats), the time-scaled `*10/(t[i+1]-t[i-1])` (184), plain
`/dt` (116), forward difference for key 0 (16/69) and backward for the last (19/69), and "zero at the ends" (89/138).  No
candidate is the rule, so the field stays unported rather than guessed.  The values are written by no instruction the
mem-write hook sees in the pos array; the only writers it reports there are the copy loop (0x12c958/68/83/94, 0x12c9b2/c3/d8)
and the sentinel `rep movs` (0x12c9ff/0x12ca35/0x12ca4d).  (The `0x12ee72`/`0x130e00` hits in the first attempt were the rot
array, one allocation inside the 8 KB watch window - false positives.)

**Texture oracle: one diagnostic further, still not decoding.** `FAKEENTRY=1 UDBG=1 python -I re/texref.py OUT KIDBODY.PNG`
now gets past the archive: the first pass opens `tribes.tp7` (fd 5429339) and its directory lookup fails as before, the second
pass hands the loader our fake entry, and libpng then reports **`Call to NULL read function`** followed by `Read Error` before
unmapping into an int 0d at 0x1511e6.  So the C++ stream object exists but its read method is not installed on this path -
the next thing to read is the wrapper constructor at 0x1362e0 (the object libpng is given) and where its read pointer is
supposed to come from, not libjpeg's source manager as the session-16 note guessed. (`WTRACE`, `WPOS`, `SETDBG`, `NORMDBG`).

## Session 19: the animation stage ported and checked, the camera located, 0x136220 identified

**0x12f180 is a quaternion slerp**, 141 instructions, 11 arguments: `(q1[4], q2[4], out, t, phase)`. The dot product is
summed in the order `x1*x2 + y1*y2 + z1*z2 + w1*w2` (0x12f1bc..0x12f1df), flipped to positive with a separate sign when it
is negative (0x12f1f0), and when `1 - dot < 1e-5` (the double at 0x191024) the weights are simply `1 - t` and `t`
(0x12f220..0x12f243 - the two `fstp`s store `t` into `[esp+0x58]`, copy it to `[esp+0x70]`, and store `1 - t` into
`[esp+0x60]`; my first reading had them the other way round). Otherwise `theta = acos(dot)` through the Watcom helper at
0x140c12, `sin(theta)` from `fsin`, `t*(theta + phase*pi)` with pi at 0x19102c, and the two weights are
`sin(t*theta)/sin(theta)` and `sin((1-t)*theta)/sin(theta)`, the second multiplied by the sign. The result is
`a*w1 + b*w2`, four float32 stores at `[edx+4],[+8],[+0xc],[+0]`.
All six call sites in 0x130434 (0x1304ac, 0x1304ef, 0x130560, 0x1308b4, 0x1308f7, 0x13096e) push 0 for `phase`; the first
one interpolates the mesh's own pair of quaternions at `+0x30..0x3c` / `+0x60..0x6c` with `t = [mesh+0x25c]`.

**0x12f90c is the key search** on a 0x34-byte record array (element 0 = sentinel copy of key 0, keys at 1..n, end sentinels
65534 and 65535): `if (keys[i].time > t) { do { i--; } while (keys[i].time > t); }` (0x12f92d..0x12f94a - the test is on the
*new* index, which an obvious `while (keys[i-1].time > t)` gets wrong by one), then `while (keys[i].time < t && keys[i+1].time < t) i++`,
then the index goes to 0x1c3c98 and the factor `(t - keys[i])/(keys[i+1] - keys[i])` is returned in st(0).

**0x134aa0 is the quaternion -> basis builder**, 120 instructions, 5 arguments `(x, y, z, w, out)`: it writes an identity
through 0x1334dc, squares y, z and w into **float32** stack slots (`fstp DWORD PTR [esp+0x48]` etc., so the squares are
rounded), keeps the 2.0 at 0x1911be / 0x1911c6, and stores nine float32s at +0x00..+0x28. The nine expressions are the
rotation's own terms, but placed transposed and mirrored (it builds a world-to-view basis, not the object's rotation). I
fixed the slot table by fitting the oracle's twelve random quaternions to tolerance, then confirmed it against the store
order in the listing.

**0x1100c8 is where `SetCam` puts the camera.** `SetCam` (0x111ef0) parses its three numbers with 0x1177ac and stores them
at `+4*i` in 0x19efe0, 0x19ebe0, 0x19e7e0 with `i = [0x194314]` (incremented per command), then appends a scene entry
whose start function is 0x1100c8. That function, when the entry begins, sets
`[0x1a13e8] = [0x1a144c] + 0x138 * [0x19efe0 + 4i]` (so the **camera record is 0x138 bytes** and the pointer the renderer
reads is 0x1a13e8), copies `[0x19e7e0 + 4i]` into `[0x1a1288]` when its low 31 bits are non-zero, and computes
`[0x19437c] = int([0x19ebe0 + 4i] * [0x190004] / [0x1a1288])` through 0x11338e. With session 18's clock
(`time = [0x1a1288] * [0x190c11] * [0x19437c]`) the third number is therefore the scene's duration and the second its rate.
`re/camref.py` dumps the records and the change log.

**0x1362e0 is not a stream constructor but the buffered reader's initialiser**, and 0x136220 (which sessions 16 and 18
suspected of being the read path) only sets a byte: it stores 1 to `[source+0x24]`, a "refill me" flag.
The reader's pointers are `[+8] = 0x136220`, `[+0xc] = 0x13622c`, `[+0x10] = 0x1362a8` (skip by consuming buffered bytes),
`[+0x14] = 0x14f63c`, `[+0x18] = 0x1362dc`; `[+0x1c]` is the file object the loader passed in EDX (0x115174), `[+0x20]` a
0x1000-byte buffer, `[+0]` the count and `[+4]` the remaining bytes. The actual read is **0x11cb74** called from 0x13622c
with `(fd = [obj+0x1c], buf = [obj+0x20], 1, 0x1000)`. So the libpng "NULL read function" is not this path at all: the
callback libpng complains about is the one the loader registers, and the PNG path builds its stream on the stack
(0x11d534 -> 0x135c9c + 0x135d00) before attaching the reader (0x1362e0) and starting the marker walk (0x135fc0).

## Session 20: what one scene-1 frame actually runs; the matrix helpers ported and checked

Two new harnesses answer the question sessions 18-19 left open (where the polygons are drawn) with measurements instead of
more reading.

**`re/frameprof.py SECS OUT.json [FROM_VT]`** boots the demo like `camref.py`, then histograms every executed EIP (16-byte
buckets) and every `e8` call target of **one complete frame** (from one flip at 0x180880 to the next). Frame at vt 20.005
(scene 1): **1 864 145 instructions**, 1869 buckets. Per-frame cost of the top functions (% of the frame's instructions, so the
rasteriser and the matrix work, not a wall-clock claim):

| address | what | share |
|---|---|---|
| 0x1451b7 | span loop A (self-modifying immediates) | 37.6 % |
| 0x145eb7 | span loop B | 13.8 % |
| 0x133b2c | matrix multiply (see below) | 8.1 % |
| 0x145380 | span clip/prep | 8.0 % |
| 0x180880 | PTC flip memcpy | 5.2 % |
| 0x144378 | span init | 4.6 % |
| 0x15a824 | span setup (palette/shading table) | 4.5 % |
| 0x142370 | 2D/polygon begin | 1.6 % |
| 0x1339b0 | matrix copy | 1.4 % |
| 0x131b00 | triangle entry (clip + dispatch to the span fn) | 1.4 % |
| 0x132608 | 2D/background pass | 1.0 % |

Calls per frame: **0x131b00 298** (triangles drawn), 0x12e07c 276 (queue inserts), 0x142370 276, 0x132118 123, 0x131f80 88,
0x1322ac 65, 0x130434 53 (mesh updates), 0x133b2c 207, 0x1339b0 173, 0x12f180 117 (slerp), 0x134aa0 39, 0x13416c 39,
0x130fd0/0x13110c 2 (lights), 0x1312d4 1 (camera), 0x132608 1, 0x132e04/0x132e82 1 each.

**`re/frametrace.py SECS OUT.json [FROM_VT]`** records, per probe, how often it runs and the return-address chain on the stack,
and at 0x131b00 dumps the triangle record, the three vertex records and the camera record. The draw path, from the traced
stacks (all measured at vt 20.0):

- frame loop **0x119338** -> 0x13110c(light) -> **0x130fd0** -> 0x131009 -> **0x132ae7** (the depth-bucket walk: bucket list at
  0x1c3cf0, 0x400 entries, node `{0: record, 4: bucket, 8: next}`) -> material dispatch on **`[material+0x6c]`**:
  1 -> 0x131f80 (0x132038 when `[mat] != 0`), 2 -> 0x132490 (0x132408), 3/4 -> 0x132118 (0x1322ac when `[mat+0x10] != 0`),
  0x12 -> 0x132518, 0x23/0x24 -> 0x13236c -> **0x131b00** (298/frame) -> span library **0x144378 / 0x142870 / 0x145380** ->
  the two hot span loops 0x1451b7 / 0x145eb7.
- 0x15ad14 is the queue insert (calls 0x12e07c) and sits in the span library's own scanline loop (0x15a82d..0x15ad40, a
  `pusha`/`popa` routine that shades from the table at 0x195a0c, stamps `[0x1a13ec]` as a frame id and queues the span); it is
  not a polygon submit, which is what "0x12e07c 276/frame" first looked like.
- So the mesh update 0x130434 only builds matrices (+0x268 world, +0x2a8 its inverse, +0x2e8 basis, +0x318..+0x324 eye
  position); it does not emit geometry. The vertex records the *draw* stage reads are filled before the bucket walk.

**Vertex records (dumped, 0x60 bytes each).** At 0x131b00 the three records are at `[tri+0x30]`, `[tri+0x34]`, `[tri+0x38]`;
the triangle record's fields seen so far: `+0x00` material pointer, `+0x04` flags (0x20 here), `+0x10` vertex count (4 or 5),
`+0x30/+0x34/+0x38` the vertex records, `+0x3c..` uv pointers. In a vertex record `+0x2c` is x and `+0x30` is y in the 640x480
space the 2D library works in (0x131b00 clips on it; 0x131dd0 compares it with the float 0x43000000 = 128.0), `+0x18/+0x1c/+0x20`
hold the view-space triple (e.g. 2974.56, -1519.49, 319.5), `+0x24` a scalar (31.8896), `+0x28` another (4434.55) and `+0x5c`
is **exactly 1/[+0x28]** (0.000225502 = 1/4434.55). The identity of +0x18..+0x28 is not established yet, so no projection
formula is claimed; the dump exists so the future projection port has a target (`/tmp/tribes-agent/ftrace.json`, and
`tridump` holds the raw hex of 10 triangles / 30 vertex records / the camera record).

**Matrix helpers ported** (`web/js/render/matrix.js`, from `re/matref.py`). Layouts, both row-major: a 3x3 is **9** floats
(0x133258 zeroes exactly nine dwords, 0x13354c reads nine), a 4x4 is 16. 0x1334dc identity, 0x1339b0 copy, 0x133298 zero 16,
0x13354c embed 3x3 -> 4x4 (the source's tail, if any, is never read), 0x133cd8 X from (sin,cos) with rows (1,0,0),(0,c,-s),(0,s,c),
0x133ee4 Z from (sin,cos) with rows **(c,s,0),(-s,c,0)** (the sine's positive copy at +0x04, negated at +0x0c - the oracle caught
my first reading having it the other way), **0x133e50 builds a whole 4x4**, not a 3x3 (sixteen stores at +0x00..+0x3c:
identity with rows (c,-s,0,0),(s,c,0,0) from `fsin`/`fcos` of one angle), 0x133b2c `out = B*A` for 4x4 and 0x1339f4
`out = B*A` for two 3x3s, both with **float32 accumulation** (`fadd [ebx]` / `fstp [ebx]`: every product is added to a value
already rounded to float32) and k = 0..3 in that order; the aliasing cases the callers use (`out == A`, `out == B`) go through a
temporary and give the same result.
Check: `node web/tools/test-mat.mjs /tmp/tribes-agent/mat.json` - `ALL EXACT`: zero3 9/9, zero4 16/16, identity 16/16,
copy 16/16, embed 16/16 (x4), rotX 9/9 (x6), rotZ 9/9 (x6), rot(angle) 16/16 (x6), mul4 16/16 on all 8 case triples
(24 comparisons), mul3 9/9 (x4), 0 differing bits. The angle rotations pass 6/6 with plain `Math.sin`/`Math.cos`, i.e. for these
inputs V8 and the emulator's glibc agree; that is not a proof for all angles (session 6 is why `re/rc/js/crmath.mjs` exists).
Regenerate: `~/venv/bin/python -I re/matref.py /tmp/tribes-agent/mat.json` (~5 s, no demo boot).

**Not done:** the vertex-stage port itself (the projection that produces +0x18..+0x30) and the span rasteriser; the trace
localises both (the span loops take 51 % of the frame's instructions) but neither is ported, so still no frame to diff.

### Session 20 addendum: a first writer trace of the vertex records

`re/vertrace.py SECS OUT.json [FROM_VT]` hooks every 4/2/1-byte memory write in the heap range 0x4000000..0x4200000 for one
frame (the range the vertex records were found in) and groups them by writing EIP and by `addr & 0x3f`. Result for the same
frame: the span loops write the frame buffer 2 bytes at a time (0x145282 51520 writes, 0x145ec8 36672), the matrix functions
write their 4-byte elements (0x133ba4 2560, 0x1339d7 1616, 0x1334dc/0x134b7c/... a few), and the interesting ones are
**0x132134 / 0x132140 with 48 writes each at +0x2c and +0x30** - screen x and y inside 0x132118, the material-3/4 drawer, i.e.
the coordinates are produced (or rounded) by the drawer that 0x131b00 then clips, not by a standalone projection pass;
0x1322d4 (inside 0x1322ac) writes +0x18 31 times and +0x28 83 times. **Caveat, so this is a lead and not a conclusion:** the
`addr & 0x3f` bucket cannot tell a 0x60-byte vertex record from a 16-float matrix (the matrix writers above show up at the
same offsets), so the next step is the same hook with the record base subtracted for one known record address (from
`frametrace.py`'s `tridump`), not another offset histogram.

### Session 21: the vertex stage - projection pinned down, ported, bit-exact

**The session-20 lead was a misread.** `re/vrec.py SECS OUT.json [FROM_VT]` re-ran that write hook keeping the **real**
address (not `addr & 0x3f`), with a register/backtrace snapshot per writing EIP and the triangle records the drawer gets:

- **0x132134 / 0x132140 write +0x2c and +0x30 of the vertex record from `[[tri+0x24+4i]]` / `[[tri+0x28+4i]]`** (339 writes
  each in the traced frame, 3 per triangle; 0x1322c8/0x1322d4 are the same two instructions in the material-4 drawer). They
  are the triangle's **uv pair**, not screen coordinates - the earlier note had it backwards.
- The view-space triple is written by **0x15a735/0x15a738/0x15a789**, i.e. inside 0x15a6f0, the **clip's new-vertex builder**:
  it interpolates +0x18, +0x1c, +0x28 and (under flag 0x20) +0x2c/+0x30 between two records. Clip output is projected
  separately by 0x14c7fc (same formula, viewport clamp, flags forced to 0).
- The projection is **0x15a8a9..0x15a9f1**, the per-vertex body of the polygon projector whose loop head is 0x15a894; its
  three inputs are the records at `[poly+0x30..0x38]`, and it stamps the pass id `[0x1a13ec]` into +0x40 so a record is done
  once per **object pass** (the id moves on by 4: 0x100, 0x104, ...), not once per frame. The view matrix is the 3x4 at
  **0x1c61b0**, column-major by output (M[o], M[4+o], M[8+o], translation M[12+o] - the shape `meshVertex` in exp.js uses).

**The maths, read off 0x15a8ac..0x15aa8a and confirmed numerically:**

| field | value | where |
|---|---|---|
| +0x18 | x*M0 + y*M4 + z*M8 + M12 | 0x15a8ac..0x15a8d0, 0x15a92b |
| +0x1c | x*M1 + y*M5 + z*M9 + M13 | 0x15a92b region, 0x15a928 |
| +0x28 | x*M2 + y*M6 + z*M10 + M14 | 0x15a92e (w) |
| +0x5c | 1/w (stored float32) | 0x15a985 / 0x15a9d4 |
| +0x20 | 160 + (x_view*238.5324)/w | 0x15a9ee |
| +0x24 | 100 + (y_view*198.777)/w | 0x15a9f1 |
| +0x3c | 1 right, 2 left, 4 bottom, 8 top, 0x10 behind | 0x15a9a7..0x15a9d9, 0x15aa45..0x15aa8a |

The constants are the scene's own, set before drawing: **0x1a13f4 = 238.5324402**, **0x1a13f8 = 198.7770386** (both copies of
the camera record's +0x38/+0x3c, seen in `re/frametrace.py`'s camera dump), **0x1a13fc = 100.0**, **0x1a1400 = 160.0**,
**0x1a1404 = 0.5** (near plane), **0x196c6c = 1.0** (the divisor that makes +0x5c a reciprocal) and **0x196c70 = 1.5*2^44**
(the behind branch's monotone-key bias). So the buffer is **320x200** - the notes' "640x480 space" was the 2x display of the
goldens. Behind the eye (`w < 0.5`) the code jumps to 0x15a9f9: it only evaluates the four plane tests (with the bias trick:
float -> low dword of a double -> signed compare) and starts the flag word at 0x10; +0x20/+0x24/+0x5c keep their old values.

**Oracle and port.** `re/projref.py SECS OUT.json [FROM_VT] [NCASES] [PERTURB]` boots the demo, hooks 0x15a898 and closes a
case on its second +0x40 (a record visited again after the stamp moved on would otherwise be paired with the wrong input). It
dumps 416 cases in ~43 s (`~/venv/bin/python -I re/projref.py 23 /tmp/tribes-agent/proj.json 20.0 400 16`).
`web/js/render/project.js` holds `projectVertex` (0x15a894..0x15a9f1 plus the behind branch) and `vertexStage` (the
three-vertex loop with the flag AND at 0x15aa90). Check: `node web/tools/test-proj.mjs /tmp/tribes-agent/proj.json`:

```
ok   +0x18 view x 158/158 exact        ok   +0x3c flags  158/158 exact
ok   +0x1c view y 158/158 exact        ok   +0x40 stamp  158/158 exact
ok   +0x28 w      158/158 exact        ok   +0x20 screen x 153/153 exact
ok   +0x24 screen y 153/153 exact      ok   +0x5c 1/w     153/153 exact
158 vertices (258 cases dropped as belonging to a later pass), 5 behind the eye (5 forced through
that branch on purpose), 0 differing value(s)
ALL EXACT
```

Two things the oracle corrected: (1) the **behind branch sets flag bit 0x10** (`mov ebp,0x10` at 0x15aa45) - the first port
omitted it and five cases failed; (2) the perturbation first patched one input axis, which does not give w = 0.25 because the
camera matrix mixes the axes; solving M*(x,y,z)+T = (200w/fx, -120w/fy, w) does, and the original then reports flags 0x19
(right|top|behind) in all five forced cases. Arithmetic note: the three dot products are plain double sums here - the products
of float32 values are exact and the four terms add exactly in double for every captured case, so the x87 extended-precision
sum rounds the same way (all 158 match bit for bit; there is no double-double code because nothing needed it).

**Honest gaps.** No golden frame is checkable yet (the polygon and span stages are not ported), so this stage is verified
against the original's own stores, not against pixels. The w-sum `vertexStage` returns for the depth key is a plain double
sum; the original accumulates it in x87 extended precision and that is **not** checked. The perturbation is synthetic input.

Commands: `~/venv/bin/python -I re/vrec.py 22 /tmp/tribes-agent/vrec.json 20.0` (77 s), `re/projref.py` as above,
`node web/tools/test-proj.mjs`.

### Session 22: the span rasteriser's pixel loops ported and exact; the frame oracle

**`re/fbwr.py SECS OUT.json [FROM_VT]`** captures one scene-1 frame at the framebuffer. The drawing buffer is not the
PTC window at 0x30000000 (that is only the flip's *destination*): it is reached through the row-address table at
**0x1c4cf0**, `row y = [0x1c4cf0 + 4y]`; in the captured frame it is 0x408a5f8..0x40a9960 with a **stride of 640 bytes**
(320x200 16-bit). The script reads that table at the first flip after FROM_VT, hooks writes into [row0, row199+640), and
records per write the EIP, the byte offset and the value; at each of the six span entries (`0x142876 0x142e32 0x1438da
0x14437e 0x145386 0x145eea`) the three vertex records, the material pointer and the table pointer `[[ecx]]`; per hot loop
iteration (`0x145276 0x145308 0x145364 0x145eb7`) the registers, the pixel written and the immediates patched into
0x145eb7; the frame the flip copies out (crc32 0xe2856ea2 for the frame at vt 20.04) and the texel tables. ~50 s.

**What a frame is made of** (298 spans, 110 flips, vt 23.0): all **64000 pixels** are painted by span bodies - 50 calls
of 0x14437e, 96 of 0x145386, 89 of 0x142876, 63 of 0x1438da, nothing else touches the buffer. Per writing instruction:
0x145282 (loop A) 51008, 0x145ec8 (loop B) 37051, 0x132f36 5630, 0x145314 (A's restart block) 4157, 0x145370 (block
0x145364) 534, and a few dozen bytes from 0x142cxx/0x144365. So the frame is spans, and loops A and B are 94 % of the
pixels: **there is no separate background fill** in this frame.

**The pixel loops, measured.** Every loop iteration carries two 40-bit texture coordinates split between a GPR (low 32
bits) and an 8-bit half of ecx: `u = (esi:cl)`, `v = (ebp:ch)` in loop A, `v = (ebx:ch)` in loop B. The GPR's bits 16..31
are the fraction because the setup stores the coordinate as the double `(x + 1.5*2^36)` ([0x1962d8]; the restart blocks
use 1.5*2^40, [0x1963bc]), so the low dword is the 16.16 value plus 2^31; `mov esi,[acc]; shl esi,16` moves the fraction
up and `mov cl,[acc+2]` takes the integer byte. The pixel is `table[cl | ch << 8]` - a 256x256 16-bit texel table, u as
the column - which is why one material owns 128 KB at 0x80080 stride (11 distinct tables in the frame, dumped).

The two loops differ only in where the step comes from:
- 0x145eb7: `add esi,imm32 / adc cl,imm8`, `add ebx,imm32 / adc ch,imm8` - the steps are **patched into the code** per
  span (0xbc614e = 12345678 is the unpatched filler marker; the values in the captured frame are e.g. 0xf93a0000/0x00 and
  0x12400000/0x00).
- 0x145276: `mov ax,[ecx*2+table]` overwrites the low half of the *step* register, so the step added is
  `(step & 0xffff0000) | texel` - the texel's 16 bits are folded into accumulator bits 0..15 every pixel and the carry
  out of bit 31 goes into `adc cl,bl`. Bits 0..15 are dead (the fraction is in 16..31), so it only ever shows as an
  occasional carry; it is reproduced anyway, because it is what ran.

**`web/js/render/span.js`** ports both loop shapes with named variables (`drawBlockTexelFold`, `drawBlockImmediate`,
`texel`, `fixed`/`fixedByte`, `spanAddress`). Check: **`node web/tools/test-span.mjs /tmp/tribes-agent/fb.json`** -
every captured iteration (88593) reproduced: `pixel = table[cl|ch<<8]` 88593/88593, `address = edi + edx*2` 88593/88593,
`accumulator after one iteration` 84655/84655 (u, cl, v, ch all four), **0 differing values, ALL EXACT**. The one bug the
oracle caught was a signed-32-bit coercion of `(step & 0xffff0000) | texel` in JS (`>>> 0`).

**Not ported yet, and measured so:** the span *bodies* that walk the edges and produce each block's starting state
(0x14437e..0x144910 and 0x145386..0x1458c0, with the sort network, the per-edge slopes and the 16-pixel restart), the two
small variants 0x142876/0x1438da, and the 0x132f36 writer. So no whole frame is checkable yet: the painter is exact, the
edge walk is the next piece, and the frame oracle above is what it will be checked against (frame crc 0xe2856ea2).

### Session 23: the vertex record fields, traced per record

**`re/vfields.py SECS OUT.json [FROM_VT]`** (VFIELDS=1 keeps only offsets below +0x18) discovers the vertex records at
0x131b00 and records every write that lands inside one: (record, offset, size, old value, new value, EIP), plus each
record's contents at the end of the frame. One frame, vt 20.04: 382 records handed to the span bodies, 362827 field
writes, 47 distinct writer EIPs.

**The attribution trap.** `[tri+0x30/34/38]` sometimes point 0x20 or 0x40 *into* a 0x60-byte record (the gap histogram of
the discovered bases has 46 pairs 0x20 apart and 50 pairs 0x40 apart), so a write to a neighbour's +0x44 is seen as +0x04
of the record that contains it. Checking every write against its instruction's own displacement (`re/rc/code.dis`) leaves
111 of 2232 apparent +0x00..+0x14 writes; the per-record histories are the reliable form.

**What the fields are**, measured:

| field | verdict | evidence |
|---|---|---|
| +0x00, +0x04, +0x08 | object-space x, y, z | read by the projector 9x per vertex (0x15a8ac/b4/bd, 0x15a8c6/d8/e1, 0x15a8ea/f6/907); already verified bit-exact by re/projref.py |
| +0x0c, +0x10, +0x14 | **never read** | no `fld/fmul/fadd/fsub/fcomp [+reg+0xc/0x10/0x14]` anywhere in 0x1300000..0x1400000, and neither projection touches them; a mesh record holds (-0.0, -0.0004, 1.0) - a normal is the likely meaning, but nothing consumes it |
| +0x18, +0x1c, +0x28 | view x, y, w | 0x15a92b/928/92e; the clip interpolates the same three at 0x15a735/738/789 |
| +0x20, +0x24 | screen x, y | 0x15a9ee/f1 or 0x14c842/845 + clamps; read by the span walk (`fld [edi+0x24]`) |
| +0x28 | w | 0x15a92e; the clip's 0x15a789; read by the projector's divide |
| +0x5c | 1/w | 0x15a9d4 / 0x14c837 |
| +0x3c, +0x40 | flags, stamp | 0x15a9d9/0x14c894, 0x15a8a9 |

**Two record families.** A *mesh* record (e.g. 0x411e818) carries object space and is projected by 0x15a894 - and also by
0x14c7fc earlier in the same frame (both histories are visible per record: 0x14c842/845 write +0x20/+0x24 first, then
0x15a92b/928/92e and 0x15a9ee/9f1 overwrite them). A *clip* record (0x4006890) is allocated at [0x1c2bd4] in 0x60-byte
steps by 0x15a6f0, receives only interpolated view-space values, is projected by 0x14c7fc, and keeps 0xEEEEEEEE in its
+0x00..+0x14 forever - so those six dwords are *inputs that only the mesh path ever needs*, not part of what the clip
produces.

Nothing was added to `web/` for this: it is a measurement of the record contract the ported stages already implement.

### Session 24: the object-space writer, and what +0x0c..+0x14 really are

Session 23 said that nothing reads +0x0c..+0x14.  **That was wrong**: the grep behind it only matched plain `[reg+disp]`
forms and missed the rest, and 0x13fd35 (`fld DWORD PTR [edx+0xc]`) is a real read.  Session 24 starts the trace at the
beginning of the demo instead of at a drawn frame, so it also answers where +0x00..+0x14 come from at all.

Tools: `re/vpoll.py` (no write hook: poll the watched records once per tick and diff - 20 s of demo in 73 s wall) gives
*when*; `re/vorigin.py` (0x18-byte write hooks per record, armed only inside a vt window) gives *who*.  Both take the
record list from the frametrace capture (`fb.json`: the records that still hold real floats at draw time), because a
record only becomes visible to the draw-stage trace once a span uses it.

**+0x00, +0x04, +0x08 - world position, written once per instance, never per frame.**  0x12bf83 / 0x12bfb4 / 0x12bfe1
store `x*M[o] + y*M[4+o] + z*M[8+o] + M[12+o]` for o = 0,1,2 over `[edx+0x10]` vertices with `add eax,0x60` per step, the
3x4 matrix living on the caller's stack at `[esp+0x00..0x38]` (the `fadd [esp+0x30/0x34/0x38]` is its translation row).
That is the object->world affine transform, applied when the instance is created: for scene 1 it runs at vt 14.92, and
0x12bf83 is **not** among the 47 writers of the vt 20.04 frame.  The per-frame stage only reads those three floats.

**+0x0c, +0x10, +0x14 - the smooth vertex normal.**  One routine, three loops:
  * 0x13fbc5 / 0x13fbd0 / 0x13fbdf zero the three floats for every vertex of every object (`[0x1a1444]+esi` = object,
    `[obj+0x10]` = vertex count, stride 0x60);
  * 0x13fc41..0x13fcd0 walks the object's triangles (`[obj+0x18]`, `[obj+0x1c]` of them, stride 0x3c) and for each of the
    three indices at `[tri+0x30/0x34/0x38]` does `[v+0xc]+=[tri+0x14]`, `[v+0x10]+=[tri+0x18]`, `[v+0x14]+=[tri+0x1c]` -
    the face normal summed into its three corners;
  * 0x13fd30..0x13fd98 normalises: `len = fsqrt(x^2+y^2+z^2)` (stored as a double), and when `len >= 1.0` all three are
    divided by it.
Measured on a real record (0x420bcf0): nine faces take the accumulator to (0.001265, -0.006691, 4.999993), the normaliser
leaves (0.0002895, -0.010844, 1.0).  The **only** readers of those three floats in the program are those two loops; the
projection (0x15a894..0x15aa97), the clip (0x15a6f0..0x15a87f) and every span body read other offsets, because the pixel
mapper is unlit.  That is why a clipped record can be drawn with the allocator's 0xEEEEEEEE still in those dwords: world
space and normals are only ever needed by the mesh path.

**+0x24 and +0x28 keep their writers**: +0x24 from 0x15a9f1 (0x15a894 path) or 0x14c845 (0x14c7fc path) with the clamps
0x14c861 (0) / 0x14c891 ([0x1a13dc]); +0x28 from 0x15a92e, 0x15a789 (clip) and 0x15a702 (first clip output).  The 0x1424xx
"writers" of both are **not scalar stores**: 0x142411 and 0x142420 are `rep movs DWORD` block copies into the triangle
queue at [0x1c61a4] (12 dwords at 0x142420) and 0x142528 is `mov [esi],ebx`, pushing a vertex pointer onto a list.  A
vertex record and the triangle arena overlap, so a block copy landing 0x20 or 0x40 into a record reads as a write to its
+0x04/+0x24/+0x44/+0x58.  Per-record writer counts mean "this record, or a neighbour whose copy covers these bytes".

Negative result: `re/vreads.py` (read hooks on the exact fields) ran vt 19.9..20.4 and saw zero reads of anything,
including +0x24, which the span walk certainly loads - that window was outside any drawing (no flip at 0x180880, 0 flips),
so it proves nothing either way.  The read evidence above is from the disassembly, and `re/projref.py`'s 158/158 exact
projection test is what backs the +0x00..+0x08 reads.

## Session 25: the object->world matrix traced per mesh, the normal stage ported, a whole frame checked
**Question 1: who builds the 3x4 the vertex loop 0x12bf13 consumes.** Not an object matrix: it is the *mesh* record's
own 4x4, and the chain is three instructions apart.
- 0x12bd37 `lea eax,[mesh+0x168]`, `call 0x1334dc` (identity), then the record's twelve file floats are stored
  float32 at +0x168/+0x16c/+0x170, +0x178/+0x17c/+0x180, +0x188/+0x18c/+0x190 and the translation row at
  +0x198/+0x19c/+0x1a0 (0x12bd82..0x12be4b); the fourth column stays the identity's (0,0,0,1).  Three more floats go
  to +0x1e8/+0x1ec/+0x1f0 (0x12be55/0x12be70/0x12be7b).  So the file's twelve floats are the **world->object** matrix.
- 0x12be8a `call 0x13416c` inverts it into +0x1a8 (adjugate/determinant; the rotation comes out transposed, the
  translation becomes -R^T t).  Measured on scene 1's `KID LEG U L`: rows (-0.248605, 0.966504, -0.0637637 /
  -0.956644, -0.234689, 0.172490 / 0.151747, 0.103881, 0.982945), translation (-664.893, -22.8168, 16.4819) become
  the transpose with translation (-142.192, -644.264, 87.0651) - i.e. **object->world**.
- 0x12bef8 `lea eax,[mesh+0x1a8]`, 0x12bf07 `mov edx,esp; mov edi,4; call 0x1339b0` copies those 16 floats to the
  caller's stack; 0x12bf13 then does `x*M[o] + y*M[4+o] + z*M[8+o] + M[12+o]` per vertex.  `re/xfmref.py` hooks all
  three sites: **32/32 meshes** have stack == +0x1a8 exactly, and the port's
  `matrixInverse(meshMatrix(floats))` matches all 512 floats.  That settles the naming: +0x00..+0x08 are world
  coordinates (the README already said so; sessions 23-24 had the builder unattributed).
- Negative result: the object records' matrices (read at 0x12c5ab into +0x04..+0x40) do not enter this stage.  The
  per-frame per-object inverses are 0x13081b / 0x130bb4 (they write +0x268/+0x2a8 of the renderer's record), a
  different life from the +0x00 writes at load time.

**Question 2: the normal stage.** The pass is 0x13fa30..0x13fdda over all meshes ([0x1a1444], count [0x1a1470]):
0x13fa6a computes a face normal per triangle and stores it at tri+0x14/+0x18/+0x1c; 0x13fbc5 zeroes every vertex's
+0x0c/+0x10/+0x14; 0x13fc41 adds the face normal of every triangle to its three vertices (three float32 adds each);
0x13fd30 normalises (sqrt, reciprocal multiply, and the double 0x3eb0c6f7a0b5ed8d = 1e-6 when the length is zero).
The face-normal formula was pinned by numbers, not by reading the x87 stack dance (my hand trace of the fsubp/fmulp
chain got the operand order wrong twice): **plain double `unit((v1-v0) x (v2-v0))` reproduces 767/767 triangles of
scene 1 to the bit**, while modelling the x87 extended-precision path in double-double gets 766/767 - the two
roundings cancel where it matters, so the simpler model is the correct one here.  Accumulate+normalise matches
**580/580** vertices.  Port: `web/js/render/normals.js`; check: `web/tools/test-normals.mjs` against
`re/xfmref.py`'s dump (matrix 512/512, positions 1740/1740, normals 1740/1740, 0 differing).

**Question 3: a whole frame.** Two findings, one of them a bug in the old capture:
1. `fbwr.py` deliberately skipped blocks for 0x145308 (an exclusion written when the four loops were first hooked);
   that loop does run on its own spans - 4157 pixels of the frame - so 88593 was not the whole story.  With it
   captured, `test-span.mjs` replays **92750** iterations, all exact (pixel 92750/92750, address 92750/92750,
   accumulator 88310/88310).
2. `test-frame.mjs` paints every iteration in order into a 320x200 word buffer and compares all 64000 words with the
   flip source.  The frame has more writers than the four loops, so `fbwr.py` now logs the EIP of every 16-bit store
   and the test judges per pixel ownership: **58208 pixels are last written by the ported loops and all 58208 are
   exact, 0 differing**.  The other 5792: 0x132f36 5630 (the palette/colour pass 0x132e82, displacements patched per
   frame), 88 in the small variants 0x142876/0x1438da (0x142c84/0x142c69/0x142d58/0x142d73), 67 byte stores,
   0x144365 7.  A first run looked like 58 mismatches: they were pixels whose last write is a *byte* store, which the
   capture cannot attribute (no EIP on size-1 writes); excluding them by ownership fixed the accounting, the pixels
   were never the port's.  So: the rasteriser is now checkable against a whole frame, but the frame is not 100 %
   exact - 5792 pixels belong to passes not yet ported.
Commands (scratch was wiped by a reboot; regenerate first):
`~/venv/bin/python -I re/xfmref.py 16.5 /tmp/tribes-agent/xfm.json 14.5` (~90 s),
`~/venv/bin/python -I re/fbwr.py 21 /tmp/tribes-agent/fb7.json 20` (~4.5 min),
`node web/tools/test-normals.mjs`, `node web/tools/test-span.mjs /tmp/tribes-agent/fb7.json`,
`node web/tools/test-frame.mjs /tmp/tribes-agent/fb7.json`.

## Session 26: the two small span variants ported, the frame 5630 pixels short of exact
**What they are.** Neither is a 16-pixel block loop; both are the tail end of a span.
- **0x142876** is a *flat* filler: a horizontal run of one colour, inlined twice (A 0x142c5d, B 0x142d4c).
  `lea edi,[ebx+edx*2]` (row base + 2*x from `ds:0x19613c`/`0x196164`), ecx = length from the interpolated x extent
  (`sub ecx,edx` at 0x142c51, accepted 1..1000 by `jbe 0x142c87` / `jg 0x142c87`), ax = the colour `ds:0x196100`
  duplicated into eax at 0x142bff/0x142c07.  The store sequence is Watcom's inline memset: `test 2,edi` -> one word
  (0x142c69) to reach a dword boundary, `shr ecx,1` -> `mov [edi],eax` dwords (0x142c79), `sbb esi,esi` keeping the
  odd bit -> a last word (0x142c84).  121 runs in the scene-1 frame, 1..4 pixels each, 203 pixels, 155 of them still
  the frame's last writer.  Port: `fillRun` in `web/js/render/span.js`.
- **0x1438da** is a textured span, but a different texturing: the loop at **0x144346** (called from 0x14414f and
  0x1442e7) reads a *byte* texel and maps it through a 256-entry palette of dwords -
  `al=[ecx+texBase]`, `ebp=[eax*4+palBase]`, `mov [edi+edx*2],bp` - instead of the 64 KiB table of 16-bit texels the
  four hot loops use.  The accumulator is the same 40-bit form (esi:cl = u, ebx:ch = v, built at 0x1442c0..0x1442e5
  by `shl esi,16` / `shr ecx,16` / `mov ch,al`), and the index really is `cl | ch << 8`: ecx's upper half is zero.  Its
  immediates are patched per span at 0x143d4d..0x143dd3 (texture base -> 0x144348, du -> 0x14434e, duc -> 0x144354,
  dv -> 0x144357, dvc -> 0x14435d, palette base -> 0x144361), so the static listing's 0xbc614e / 0xf423f are
  placeholders - the capture has to read the patched code, not the file.  edx is the x counter and it counts *up to
  0* (`inc edx; jne`), so the textured case is the reversed span (`sub edx,ebx; jae 0x1442ee` sends the normal order
  the other way): x0 = 0xffffffff here, one pixel per call, 11 calls, 7 pixels still on top.  Port:
  `drawAffineByteSpan`.
**Capture changes (`re/fbwr.py`).** Run records: `flat` at 0x142c5d/0x142d4c (dst = ebx+2*edx, ecx, ax), `affine8` at
0x14414f/0x1442e7 (edi, edx, esi, ebx, ecx, the four patched immediates, texture and palette addresses - the loop
head itself runs once per pixel, so the call sites are the once-per-span hook).  Every record and block carries `at`
= the number of framebuffer writes made so far, which is how the test replays the interleaving.  4-byte stores now
keep their EIP too (they were being split into 4 byte stores without one, the old "byte stores 67" bucket): the
frame has 98510 16-bit + 42 32-bit stores and **no** unattributed writes.  Textures (64 KiB) and palettes (1 KiB)
are dumped compressed.
**Numbers (frame at vt 20.005, `node web/tools/test-frame.mjs /tmp/tribes-agent/fb8.json`).** 92964 pixels painted
by the port (92750 iterations + 203 flat + 11 affine); ownership: 0x145ec8 31530, 0x145282 25112, 0x145314 1461,
0x145370 105, flat stores 155 (0x142c79 37, 0x142d68 30, 0x142d73 25, 0x142c84 23, 0x142d58 21, 0x142c69 19),
0x144365 7 -> **58370 pixels owned by the port, all 58370 exact, 0 differing**; the remaining **5630** are last written
by **0x132f36**, the palette/colour pass 0x132e82.  So the frame is now wrong in exactly one place, and that place is
not the span paths.  `test-span.mjs` still passes on the new capture (92750/92750, 88310/88310) and
`test-normals.mjs` is untouched (1740/1740).
Pitfall worth keeping: `x0` is stored as the raw dword (0xffffffff), so the port has to `| 0` it - a JS loop over
4294967295..0 instead of -1..0 hung the first run of the test for 2 minutes.
Commands: `~/venv/bin/python -I re/fbwr.py 21 /tmp/tribes-agent/fb8.json 20` (~5 min),
`node web/tools/test-frame.mjs /tmp/tribes-agent/fb8.json` (1.3 s).
**Still open.** The edge walk, which is what keeps the block/run starting states coming from the capture (and the
fade table builder + 24-bit image loader for the colour pass).  *Session 27 ports that pass: the numbers above stood,
and the frame is now 64000/64000.*

## Session 27: the colour pass 0x132e82, and a frame with every pixel exact
**What it is.** One caller (0x119588) with ebx = 0xfa00 pixels, edx = the video page and eax = a fade level the caller
clamps to 0..255 and mirrors (`510 - level`), so it ramps up and back.  The pass walks the page left to right and, per
pixel, reads a **24-bit source image** (3 bytes per pixel at 0x042b9fe0) whose middle byte 0xc1 means "leave this pixel
alone" - 58370 of 64000 in this frame, which is exactly the set the rasteriser had painted - and otherwise rebuilds the
pixel from two 64 KiB tables at 0x04069c10 and 0x04079c30, both addressed `level << 8 + index`:
  red   = (T1[R] + T2[dither]) & 0xf8,  green = (T1[G] + T2[green<<2]) >> 2,  blue = (T1[B] + T2[lo<<3]) >> 3.
The whole body is patched per call (six displacements at 0x144348-style sites: 0x132eb1/0x132eb7/0x132ec0/0x132ec9 for
the source, 0x132ed0/0x132ede for the two tables, 0x132eed/0x132f3a for the page), so the static listing's 0x33d13 /
0x22fdc are stale; the capture reads the patched body instead.
**How it was pinned.** `re/fbwr.py`'s `dith` probe now fires at the *entry* 0x132e82, dumps the body (0x132e82..0x132f8a),
the arguments, the 24-bit source, the two tables as one contiguous buffer and the page before the call, and only inside
the captured frame (one call, #21, at write 92922 - i.e. after every span).  A first model that read the tables and the
pixel's own bytes per pixel was wrong on **5 of 5630** stores, all one red LSB, all on span edges.  `re/iterdump.py`
(dumps the loop's registers at chosen pixel indices) showed why: `ebx = 0x6c8` where the model had `0xc8`.  On a
**skipped** pixel the `shr ebx,3` at 0x132f04 never runs - it is on the store path, after the `je 0x132f5b` - so the
next pixel's dither index keeps this pixel's green field in bits 8..10: `(pixel & 0x7e0) | (high_next & 0xf8)`, up to
0x7f8.  With `level = 250` the row is 64000, so such a lookup reads at 64000+0x7f8 = 66040, i.e. **504 bytes past the
table's 64 KiB**: through the 32-byte gap at 0x04079c10 and into the first 472 bytes of the colour table at 0x04079c30.
That is why the capture dumps the two tables as one buffer.  A second detail: the first pixel's index is its high byte
**unmasked** (0x132eae has no `and bl,0xf8` yet), every later one is masked.
**Numbers.** `node web/tools/test-fade.mjs /tmp/tribes-agent/fb12.json`: **5630/5630 stored pixels exact** (address and
value), 58370/58370 skipped pixels unchanged, and the 0xc1 test owning exactly the 5630 the original stored.  Then the
whole frame, `node web/tools/test-frame.mjs`: **64000/64000 pixels exact, 0 differing** - the first frame of the port
that is pixel-exact end to end (92964 pixels painted by the rasteriser, then 5630 re-quantised by the pass).
`test-span.mjs` (92750/92750, 88310/88310) and `test-normals.mjs` (1740/1740) still pass on the same capture.
**What this does not mean.** The writers' *starting* state is still captured: the edge walk (0x14437e..0x144a10,
0x145386..0x1458c0), the code that builds the fade tables, and the loader for the 24-bit source image are not ported, so
the port cannot generate this frame by itself yet - it reproduces it when fed the states the original had.
Commands: `~/venv/bin/python -I re/fbwr.py 21 /tmp/tribes-agent/fb12.json 20` (~5 min; the dump includes the page,
source image and both tables), `re/iterdump.py 21 /tmp/tribes-agent/iter.json 20 31460,40351` (~1.5 min),
`node web/tools/test-fade.mjs /tmp/tribes-agent/fb12.json`, `node web/tools/test-frame.mjs /tmp/tribes-agent/fb12.json`.
Pitfall: five captures were spent on this pass because the probe's displacement offsets were one byte off (a `mov r32,[base+disp]` operand starts after `8a 1c 6d`, at `+3`, not `+4`); checking the decoded value against the
known addresses (`0x040a99f8 = framebuffer + 0x1f400`) catches that immediately.

## Session 28: the span edge walk's setup half, checked walk by walk

**What the walk is.** 0x14437e is where every span entry leads (0x142876, 0x1438da and 0x145386 each end in a `jmp`
there), so it is the one place a triangle becomes scanlines.  It takes three vertex records in eax/edx/ebx -- +0x20 x,
+0x24 **y** (the scanline coordinate; the `+0x24` field is the one the sort and the interpolants use, `+0x20` is the
other axis), +0x28 w, +0x2c u, +0x30 v -- and writes back +0x44 = 1/w, +0x54 = u/w, +0x58 = v/w.

**Why a stage probe instead of reading the stack.**  The routine is ~430 instructions of `fxch st(n)` / `fsubp st(i),st`
juggling; sessions 25-26 showed how expensive a mis-read is.  `re/edgeref.py` (new) therefore boots the demo and, for
every walk of the frame at vt 21, snapshots the three vertex records and the workspace 0x1962c0..0x1963d0 at the end of
each stage: entry (0x14437e), after the divide (0x1443e1), after the y differences (0x144407, one instruction *before*
the third store -- the dump shows the previous walk's value there, which is itself how the probe point was confirmed),
after the sort (0x144502), and at the scan setup (0x1448fa).  Reading the x87 stack directly was tried first
(`UC_X86_REG_FP0`..`FP7` after every instruction): this Unicorn build reads those registers back as zero, so the
stage probes are the only route; the tracer was deleted rather than shipped broken.

**Stages, as the numbers settled them.**  (1) `fld w; fdivr 1.0; fst +0x44` keeps the *double* 1/w on the stack, so
`u/w` and `v/w` multiply by the double and only the stores narrow -- modelling them with the narrowed copy was wrong on
53 of 150 fields.  (2) The differences are stored as (a,d), (a,b), (d,b), i.e. `0x1962ec = y_a - y_d`,
`0x1962f0 = y_a - y_b`, `0x1962f4 = y_d - y_b`.  (3) The sort is a three-element sorting network over
esi/edi/ebp that **never compares two y values**: it tests the sign bit of a difference it already has, so `-0` counts as
ordered (`js` after `cmp ecx,0`), and each swap negates the differences it can no longer trust while permuting the
other two.  Written with `>= 0` it matched the differences but not the pointers (50/50 wrong); with bit tests it matched
both.  (4) `1/dyd` is computed *before* the sort from the caller's own a and d (`y_d - y_a`, not the sorted pair) and
stored narrowed at 0x1962e4; the edge parameter is `t = (y_b - y_a) * (narrowed 1/dyd)` at 0x1962f8 -- multiplying by
the narrowed reciprocal, not dividing, is what makes it exact (the plain ratio was 10/50 off).

**Numbers.**  `~/venv/bin/python -I re/edgeref.py 21 /tmp/tribes-agent/edge12.json 19` (~4 min, 250 snapshots, 50
walks); `node web/tools/test-edge.mjs /tmp/tribes-agent/edge12.json`: **50 walks -- 1/w 150/150, u/w 50/50, v/w 50/50,
the two dumped probes' differences 50/50 each, sorted esi/edi/ebp 50/50, the three sorted differences 50/50,
1/(y_d-y_a) 50/50, t 50/50, 0 differing**, exit 0.

**Not ported, and measured as such.**  The per-scanline coefficient block (0x1445fb..0x144695 with its mirror
0x144860..0x1448f4) writes six float32 coefficients (0x1962fc, 0x196300, 0x196304, 0x196308, 0x19630c, 0x196310) and the
crossing x (0x1962e8); the x tie-break for a flat edge is 0x144562..0x1445f5.  A library search over single- and
two-term expressions built from the vertex fields, t, the reciprocal and the narrowed reciprocals matched none of the
six (best 0/50): they are composed from t and the crossing x through a chain of float32-constant multiplies, so they
need the same stage-probe treatment the first four stages got.  All 300 values are in the capture already, and
`test-edge.mjs` prints the coefficients as unmodelled rather than silently passing them.

## Session 29: what the ported span code costs per frame

**Tool.**  `web/tools/perf-span.mjs` (new) times one captured frame's ported work path by path, with the frame buffer
allocated once and 21 trials x 20 frames per path after a 200-frame warm-up.  The loops are driven the way a player would
call them - one call per run of consecutive pixels - by grouping the capture's per-pixel iteration records
(92750 iterations into 4440 runs); the grouping is checked by replaying both shapes and comparing the images, which are
**64000/64000 words identical**, so the faster shape really is the same work.

**Numbers (three runs, 2026-12-08, node v22.22.1, this machine).**  Hot span loops min 0.81-0.97 ms, median 1.02-1.13 ms
for 92750 pixels (**11-12 ns/pixel**); colour pass 0x132e82 min 0.23-0.30, median 0.36-0.49 ms for 64000 pixels; the
121 flat runs and 11 byte-texture spans together 0.02 ms; the 50 edge-walk setups 0.24-0.33 ms.  Loops + colour pass:
**1.42-1.51 ms, 3.6-3.8 % of the 40 ms frame budget at 25 fps**, ~38.5 ms of headroom.

**Why the harness looks slow and the port does not.**  `frame.js`'s `paintFrame` builds a state object per pixel (it is
built for checking one pixel at a time against the capture), so replaying the frame through it costs 24-34 ms - 21-31x
the per-span figure.  That number must not be quoted as the player's cost; it is the test harness's shape.  If
`test-frame.mjs` ever needs to be fast, the fix is to cache the block state per event instead of allocating it.

**What was not measured.**  No browser: no canvas, no `putImageData`, no block copy of the 128000-byte frame.  The parts
of the frame that are still unported (the edge walk's six scanline coefficients, the fade-table builder, the 24-bit image
loader) and the rest of scene 1's transform/clip work are not in these numbers, and the other scenes are untouched, so
"3.8 % of the budget" is the pixel pipeline only - the honest reading is that the ported rasteriser is nowhere near the
budget, not that a whole frame of the finished player will cost 1.5 ms.

## Session 30: the edge walk's coefficient block, and what the row loop still owes

**The block.**  0x1445fb..0x144695 (mirror 0x144860..0x1448f4) is the walk's last x87 block: it writes the crossing x's
reciprocal to 0x1962e8 and six float32 coefficients to 0x1962fc/0x196300/0x196304/0x196308/0x19630c/0x196310.  Read off
the stack, they are all "how far across the triangle vertex b is at its own height":

  X  = (x_b - x_a) - (x_d - x_a)*t          (t = (y_b-y_a)/(y_d-y_a), session 28)
  XU, XV, XW  = the same with u/w, v/w and 1/w
  per pixel:  XU/X, XV/X, XW/X              0x1962fc, 0x196304, 0x19630c
  per scan:   XD = (u/w_d-u/w_a) - (x_d-x_a)*(XU/X), then XD/(y_d-y_a)   0x196300, and 0x196308 / 0x196310 likewise

**Two things had to be right.**  (1) Precision: the x87 runs at its default control word (0x037f = 64-bit significand).
Computed in plain doubles and narrowed, one walk in ten came out one ulp away (5/50 on the crossing x, 15/50 on
0x1962fc, 33/50 on 0x196300).  `web/js/render/dd.js` (new) carries the chain as unevaluated pairs with one rounding per
store, after which everything matched except two coefficients.  (2) The stack keeps the *unnarrowed* product: 0x1962fc
is stored, but the `fmul st(7),st` at 0x144633 multiplies by the extended value still on the stack, not by the stored
float32.  Using the narrowed copy left 24/50 and 11/50 wrong on exactly the two coefficients that use it.

**Numbers.**  `node web/tools/test-edge.mjs /tmp/tribes-agent/edge12.json`: all fifteen checked quantities of the walk
now **exact over 50 walks** - 1/w, u/w, v/w, both y differences, the sort's pointers and three differences,
1/(y_d-y_a), t, the crossing x, the three per-pixel and the three per-scanline coefficients, 0 differing, exit 0.
`test-span.mjs`, `test-frame.mjs` (64000/64000) and `test-normals.mjs` still pass; the edge setup now costs 0.69 ms per
frame in `perf-span.mjs` instead of 0.24-0.33 ms (the double-double work), still under 2 % of the budget.

**What is still captured.**  The user's goal was that block starting states stop coming from the capture, and **that is
not reached**: the row loop (0x14491a..0x144eec, second half 0x144eec..0x1451a5, with the clipping tests at
0x1449e5/0x144a0b) is what walks the scanlines and produces those states, and it is unported - about 300 further
instructions in three edge configurations (0x1962dc = 1/2/3 at 0x144a11/0x144b15/...), plus the x tie-break at
0x144562..0x1445f5.  What the walk *computes* (the fifteen quantities above) is exact, so the row loop starts from
verified numbers rather than from guesses; `re/edgeref.py` already dumps everything it needs, and the capture's per-pixel
block records (which is what fbwr.py stores) are the check for it.

## Session 31: re-measured, now that the edge walk is in the timing

`node web/tools/perf-span.mjs /tmp/tribes-agent/fb12.json 21 20`, three runs, after the coefficient port (session 30):

  hot loops, per span        0.89-1.05 ms min  1.27-1.37 ms median  (92750 pixels)
  colour pass 0x132e82       0.29-0.30     0.47-0.51              (64000 pixels)
  flat runs + byte spans     0.02-0.06     0.02-0.06
  edge setup, one frame      0.36-0.48     0.76-0.97              (50 walks, double-double)
  loops + colour pass        1.79-1.86 ms  = 4.5-4.6 % of 40 ms, 13.7-14.8 ns/pixel, 38.1-38.2 ms left
  whole triangle-to-pixels   ~2.6 ms       = ~6.5 % of the budget

The loop and colour-pass figures are 0.1-0.25 ms above session 29's three runs on the same capture; the edge setup's
median doubled because the coefficient block is now computed (double-double) rather than skipped.  Both are within the
run-to-run spread of this machine (min-to-median 1.05-1.44x), so the honest statement is a range: **1.4-1.9 ms for the
pixel paths, 2.6 ms with the edge walk, i.e. 3.6-6.5 % of the 40 ms budget**.  The grouped replay still paints
64000/64000 words identical to the per-pixel one, so the timing still covers the same work the frame check validates.

## Session 32: the row loop's structure (mapped, not yet ported)

**Where it starts.**  After the coefficient block the walk reaches 0x14491a, which builds the first row's edge
interpolants and the fixed-point conversions, then jumps into the row loop proper at 0x144c24.  The loop runs to 0x144ee7
and is a plain per-scanline loop: it increments the row counter 0x196314 (`inc esi` at 0x144ed2), advances the row base
pointer 0x1963a8 by 0x1962e0 (640 = the row stride) at 0x144ed9, and jumps back to 0x144ca9.  It ends when the row
counter reaches the mid vertex's row (`cmp edx,[0x19631c]; jae 0x144eec` at 0x144cbd), where 0x144eec..0x1451a5 does the
same for the second half with the *other* edge's interpolants (0x196394/0x196398..0x1963a4 instead of
0x196380..0x196390).

**How a row becomes pixels.**  Per row the loop computes the left edge's x and the three perspective attributes as
`top_vertex_value + (row - top.y) * per_scan_step` (0x144c4d..0x144c8d, five `fadd [esi+0x54]`-style terms), converts
each to fixed point by the usual bias trick (`fadd [0x1962d8]` = 1.5*2^36, store the QWORD at 0x19633c/0x196344), and
then lifts the *bits* of that double straight into the pixel loop's accumulators:

    mov esi,[0x19633c]; shl esi,16      ; u: integer part in the high half, fraction in the low 16
    mov cl,[0x19633e]                   ; the fractional byte the texture walk steps from
    mov ebp,[0x196344]; shl ebp,16      ; v, same shape
    mov ch,[0x196346]

and calls the hot loop 0x145364 (0x144e39) - one call per *row*, which is why the capture's per-pixel block records all
share the row's edi.  The clipped case (`cmp edx,0xfffffff0; jl 0x144e5e`) shifts the row start by `lea edi,[edi+edx*2]`
and calls 0x1451b7 instead, the variant that starts inside a 16-pixel block; that is the branch the 0x1963b0..0x1963b8
constants feed.

**The three edge configurations.**  0x144a11 / 0x144b15 / (0x144c24 with 0x1962dc = 1, 2, 3) set which edge is the left
one for the current row, from the sign tests on the sorted differences and on `[0x19637c]` vs the clipping x
(0x1449e5/0x144a0b).  Each configuration is its own ~30-instruction x87 block computing its per-scan steps into
0x196380/0x196384/0x196388/0x19638c/0x196390.

**Why it is not ported yet.**  It is ~300 instructions in three configurations plus two halves plus clipping, and the
approach that worked for the earlier stages (probe each stage, then match) needs the row loop's own probe points: the
per-row left x and attributes, the deltas 0x196380..0x196394, and the emission at 0x144e39.  Guessing the formulas and
fitting afterwards was tried once in session 30 and cost more than probing, so the next step is to extend
`re/edgeref.py` with those points rather than to write the port blind.  Until then the frame is still painted from
captured block states; all fifteen quantities the walk computes *before* the row loop are exact (session 30).

## Session 33: the fade tables are two ramps, built instead of captured

**Finding them.**  Neither table address appears as a displacement in the listing - the colour pass's operands are
*patched* per call, so the search had to go through memory: `re/tabprobe.py` (new) hooks every write into
0x04069c10..0x04089c30 from boot and prints the writing EIPs.  Result: 163868 writes, all before vt 6, none after - the
tables are filled once and never touched again, so they are static for the whole demo (the level selects a *row*, it
does not rebuild anything).  The only bulk writers are 0x1101d3 (65536 byte writes = the dither table) and 0x1101de
(65536 bytes of zero = the start of the colour row 0).

**The formula, from the dump not the code.**  Splitting the emulator's own 0x20020-byte dump at the colour table
(t1Off = 0x10020) and testing the simplest hypothesis over every level and every index:

    colour[L][v] = (v * L) >> 8          dither[L][i] = (i * (256 - L)) >> 8

**0 mismatches of 131072 bytes.**  Row 255 of the colour table is (v*255)>>8, row 0 all zero, row 128 is v>>1; the
dither table is the complement, row 0 the identity ramp and row 255 all zero.  `web/js/render/fadeTables.js` builds
both in the emulator's own layout (dither, gap, colour at 0x10020).

**Numbers.**  `node web/tools/test-tables.mjs /tmp/tribes-agent/fb12.json`: dither 65536/65536, gap 32/32, colour
65536/65536, **131104/131104 bytes identical, exit 0**.  `test-fade.mjs` and `test-frame.mjs` now build the tables
instead of inflating the captured pair and still report **5630/5630** stored pixels and **64000/64000** frame pixels,
so the colour pass no longer reads table data from the capture (the `TABLES_FROM_CAPTURE=1` switch is there to tell a
table bug from a pass bug).

**The 32-byte gap.**  Its content is an allocator header (0x87654321 and 0x12345678 guards, a size word, two pointers),
which the demo never computes.  It only matters because the pass's skipped-pixel bug sends the dither index up to 0x7f8
past the table, i.e. through this gap and into the first 472 bytes of the colour table; those few pixels cannot match
without it, so it is reproduced as that constant and documented as bookkeeping rather than as ported logic.

## Session 34: the credit picture the colour pass composites, loaded and keyed

**Call chain.**  The pass's source comes from `mov edx,[eax*4+0x19d7c0]` (0x119509) - a pointer array, not a constant.
The only writer of the first three entries is 0x110e8c, a start-up routine: three `call 0x114f64` with eax pointing at
the strings at 0x190288/0x190294/0x1902a0 = `crdalx.rgb`, `crdcml.rgb`, `crdfln.rgb`, each stored into
0x19d7c0/0x19d7c4/0x19d7c8.  0x114f64 dispatches on the TP7 type byte (0x114f78, `[eax+0x18]`): 'j' -> libjpeg
(0x11d628), 'p' -> PNG (0x11d8d0), '0'..'4' -> the archive decoders.  All three pictures are type '3', so the port's
existing arithmetic decoder (web/js/data/arith.js) covers them; decoded size 192000 = 320x200x3.

**The keying loop (0x110ed3..0x110f04).**  For five pointers (0x19d7c0..0x19d7d0; only the first three are set here,
0x19d7cc/0x19d7d0 elsewhere), walking 0x2ee00 bytes three at a time: `cmp [eax],0` / `cmp [eax+1],0xff` / `cmp
[eax+2],0` and on a match `mov BYTE [eax+1],0xc1`.  So pure green is the hole key and 0xc1 is its renamed form - the
same byte the colour pass compares against at 0x132eff.

**Numbers.**  `node web/tools/test-credit.mjs /tmp/tribes-agent/fb12.json`: `crdalx.rgb` **192000/192000 bytes
identical** to the emulator's 192000-byte copy of the pass's source, 58370 pixels keyed - which is exactly the
**58370 skipped pixels** test-fade counts for this call.  `crdcml.rgb` and `crdfln.rgb` (the next frames' pictures)
match 150783 and 154790 of 192000, i.e. they are different pictures, as expected.  `test-frame.mjs` now feeds the pass
the port's own decoded+keyed picture instead of the captured one and still reports **64000/64000 pixels exact**, and
`test-fade.mjs` still reports 5630/5630 + 58370/58370.

**Not verified.**  Which of the three pictures goes with which step of the credit animation, and what sets 0x19d7cc /
0x19d7d0 (the two remaining pointers of the keying loop), were not ported - only the picture this frame used is
checked against the emulator.  The load itself happens once at start-up; nothing here was timed.

## Session 35: the row loop 0x14491a..0x1451a5, and a frame painted from triangles

**What was ported.**  `web/js/render/rowLoop.js`: the scanline walk that turns one triangle into rows (`walkRows`), the
block driver that turns a row into pixels (`paintRow`), and `drawTriangle` gluing it to `edge.js`.  Probing rather than
reading: session 30's lesson held again — the x87 stack juggling in that range is not worth hand-tracing, so
`re/rowref.py` (new) dumps, per triangle, the three vertex records and the registers + x87 stack top 8 + workspace
0x1962c0..0x1963d0 at 0x144e39/0x144e91 (first half) and 0x1450ea/0x145142 (second half), plus the drawing page at
the entry and at both exits, and the model was fitted to those dumps and then verified field by field.

**Conventions, confirmed against the dumps** (they were derived in session 30 and are unchanged): 0x19633c/0x196344
hold a sprite coordinate as `BIAS_16 + value` with BIAS_16 = 1.5*2^36, so the low dword of the double *is* the 16.16
fixed form; a row/column is `(lo + 0xfff0) >> 16`; a block step is `(U16 - U)` stored against BIAS_24 = 1.5*2^40, which
`shl 16` turns into a per-pixel step of exactly (U16-U)/16; the walker is esi:cl (u) and ebp:ch (v) with the fraction in
bits 16..31.  Attributes always ride on the edge in slot 0x196384 — top->mid for configuration 1, the general
top->bottom edge for configuration 2 — and 0x1962dc is only ever set to 1 or 2 anywhere in the program (session 32's
"three configurations" was wrong; cfg 3 does not exist).

**Three bugs the probes found, in the order they were found:**
1. `columnOf` read the biased double's low dword twice (double bias) — the column came out one pixel off for every row.
2. The configuration test compared *double* bit patterns because the values had not been narrowed; every triangle fell
   through to configuration 1.  The original compares `mov`ed float32 magnitudes as unsigned integers, so the test now
   does `(f32bits(v) & 0x7fffffff) < 0x3cb851ec` (0.0225).
3. The edge deltas have to be `Math.fround`-narrowed: the original stores them as float32 and the row loop adds
   float32s, so a double-precision `xA` drifts by one column on long edges.

**The block driver, measured not read.**  The first model painted a span as two blocks: 16 pixels with the exact
perspective step, then everything left with the step between pixels 16 and 32.  703 of 2048000 pixels differed, all of
them single pixels in the middle or near the end of long spans.  The driver actually paints **16 pixels at a time** and
loops while more than 16 remain (0x14529d `jl 0x1451b7`), and the last (partial) block is the 0x1452a3 path.  What made
the pixels come out right was a second detail: **every block re-derives its accumulator** from the coordinate at its
start — 0x1451b7 reloads `[0x19633c]`/`[0x196344]` just after storing them, and 0x1452a3..0x1452bb does exactly the
same for the tail before 0x1452db overwrites them with the step — so blocks do not hand a running walker to each other.
With that, 1 pixel of 2048000 still differed — the second pixel of the 4-pixel tail of a 52-pixel span (row 186 of
triangle 29) — and having the tail re-derive its accumulator removed it: **2048000/2048000**.

**Checks.**
- `node web/tools/test-rows.mjs /tmp/tribes-agent/rows15.json`: 32 triangles, **544/544 rows**, scanline counter, span
  width, left column, row address, u/w and v/w at the span start — **all exact, 0 differing**.  Address semantics: a
  long span's `edi` has already been moved to the left end (0x144e7c `lea edi,[edi+edx*2]`), a short one still points
  at the right end (0x144e39), so the test compares `addr + 2*left` and `addr + 2*right` respectively.
- `node web/tools/test-triangles.mjs /tmp/tribes-agent/rows15.json`: paints each triangle from its vertices (edge
  setup + row walk + pixel loops + the material's own 256x256 texel table, read from `u32(material)` at 0x14437f) into
  the page dumped at the entry, and compares all 64000 words with the page dumped at the exit: **2048000/2048000 words
  identical, 54820 pixels changed by the original**.  Reads 0.06 s of JSON + one 77 MB buffer file.
- `node web/tools/test-frame.mjs /tmp/tribes-agent/fb12.json`: the frame is now **partly generated**: the 41 spans of
  the 0x14437e family are handed to `edge.js`/`rowLoop.js` as three vertex records plus their texel table and paint
  55699 of the frame's 92750 loop iterations (60 %), the other three writer families (0x145386: 96 spans, 0x142876: 89,
  0x1438da: 63) still replay captured states.  Result **64000/64000 pixels exact**, and `NO_TRIANGLES=1` (replay the
  old way) paints the same image.  The 9 remaining spans that enter 0x14437e are fully clipped and produce no loop
  iterations at all.
- Overtaken capture files: `fb9`/`fb10`/`fb11` report 59420/64000 with every differing pixel in the colour pass, both
  before and after this work (`NO_TRIANGLES=1` reproduces the old numbers exactly).  They are earlier versions of the
  same frame; `fb12.json` is the current one and the one the README quotes.

**Timing.**  Throwaway script (not committed) driving all 50 spans that enter 0x14437e through `drawTriangle` into one
Uint16Array, node v22.22.1, 200-frame warm-up + 7 trials x 40 frames: **0.99-1.11 ms per frame** (min 0.99, median
1.02) — about 2.5 % of the 40 ms budget, on top of the span loops' 0.81-1.05 ms from session 34's harness.  Not a
browser figure, and the other three families are not painted this way yet.

**Not verified.**  The x tie-break for two vertices on the same scanline (0x144562..0x1445f5) is not ported and no row
of the checked frame needed it.  Only one frame's 32 triangles were checked against the emulator, and the whole-frame
check still starts its other three writers from captured states.  Audio, the player and the timeline are untouched.

## Session 36: which credit step shows which picture, and the dither index the level-250 frame hid

**The selection, from the code.**  `0x1194d9..0x119509`: `eax = [0x194308] - 1`; if it went negative, or [0x19430c]
is set, the credit is skipped; if it equals [0x1959bc] (the step the previous frame used) the pass is not re-patched
either (0x1194ed).  Otherwise `edx = [eax*4 + 0x19d7c0]` - the pointer array the start-up loader filled at 0x110ea4 /
0x110eb7 / 0x110ecc - and 0x132e04 patches the pass with it, before 0x119588 calls 0x132e82 with the fade level.  So
the step index *is* the loader's order: 0 -> `crdalx.rgb`, 1 -> `crdcml.rgb`, 2 -> `crdfln.rgb`.

**Measured, not read.**  `re/creditref.py` (new) hooks the select (0x119509) and the pass (0x119588) and follows the
demo for 44 s: **three step changes**, 0 at vt 18.77 (picture 0x042b9fe0), 1 at vt 22.53 (0x042e8e00), 2 at vt 26.99
(0x04317c20), plus 263 pass calls whose levels ramp 0, 12, 26, 40, 52, 66...  The three 192000-byte buffers behind
those pointers, dumped from the emulator, are `crdalx`, `crdcml` and `crdfln` decoded+keyed, in that order and no other
(192000/192000 vs 150783/143879 and 154790/143879 for the wrong ones).  `web/tools/test-credit.mjs` now checks the
mapping per capture and reports **ALL EXACT (3 captures, 3 pictures)**; `test-frame.mjs` picks the picture from the
step the capture recorded instead of always taking the first.

**Two more frames, and what they found.**  Capturing a frame per step (`re/fbwr.py` now records `step` and `pic` with
the colour-pass call) gave `fb13` (vt 25.6, level 172, picture 1) and `fb14` (vt 30.0, level 150, picture 2).
`fb13` came out 63747/64000 - 253 pixels wrong, every one of them right after a skipped pixel in the colour pass,
and all in the red channel.  `fb12` at level 250 had never shown this because the dither row there is 6: `T2[i] =
(i*6)>>8` is 0..5 for every index, so a wrong index is invisible.  So the pass's dither index had never actually been
tested.

**The index, from the registers.**  `re/dithref.py` (new) dumps the pass's registers at every pixel of one level-172
call; `re/dithref.py` + a per-instruction trace of the loop (0x132ecd..0x132f89) settled it:

- setup: `bl = [page+1]` - pixel 0's high byte, **unmasked** (0x132eae/0x132eb1);
- store path: `mov bl,[page+2i+3]` / `and bl,0xf8` with `shr ebx,3` before it (0x132f04/0x132f21/0x132f33) -> the next
  pixel's index is its own high byte masked;
- skip path: same two instructions (0x132f5e/0x132f72) **without** the `shr`.  `mov bl` overwrites the whole low byte,
  so only bits 8..10 of the skipped pixel's green field survive: `(pixel & 0x700) | (high_next & 0xf8)`.

Scores against the emulator's own ebx over one frame: that rule **64000/64000**, `0x7e0` instead of `0x700` 26128,
"own high byte" 15154.  The earlier model used `0x7e0` *and* the next pixel's high byte, which is what cost the 253
pixels.  Every index stays inside the dither table, so the "reads past the table's gap" story in the old comments was
an artefact of that model; `colour.js` now says so.

**Results.**  `node web/tools/test-frame.mjs` on all three captures: `fb12` **64000/64000**, `fb13` **64000/64000**,
`fb14` **63038/64000 (962 differ)**.  `test-fade.mjs` is ALL EXACT on all three (5630/5630 stored, 58370/58370 skipped
on the first two).

**Not fixed, and not excused.**  `fb14`'s remaining 962: 177 of them also differ with `NO_TRIANGLES=1`, i.e. they are in
this later frame's *replayed* writers (it is a much busier frame: 1176 flat runs and 246 byte-texture spans against
121/11), and the other 785 are inside the 18 triangles painted from vertices - a row-loop case the 22 s frame does not
exercise.  I did not chase it: it needs a `rowref.py`-style dump of that frame, which is the next session's job.
`test-frame.mjs` now emits one event per scanline instead of one per triangle (so runs drawn between a triangle's rows
keep their place); that is more faithful but it is *not* what fixes the 962 - it left the number unchanged.

**Not verified.**  Steps above 2 (the array has five slots; 0x19d7cc/0x19d7d0 are never filled by the loader here and
the 44 s run never selected them); the fade level curve between the steps (only that the level is passed through); and
whether the animation ever returns to an earlier step.

## Session 37 (2026-12-08): vt 30's two slivers, the x tie-break, the fade curve, a post-credit frame

**Why the vt 30 frame failed.** `re/rowref.py 30.0 /tmp/tribes-agent/rows30.json 27.7` captured it: 20 triangles,
57 rows. Two triangles have **two vertices on the same scanline** (t18: y 192.392 / 199.5 / 199.5; t19: 198.927 /
199.5 / 199.5), and each failed differently: t18 got all-NaN coefficients from the port, t19 lost its single row (the
capture emits it with `edx = -9`). Both come from paths the 22 s frame never exercises.

**The x tie-break (0x144562..0x1445f5), now ported.** After the sorting network, if a y gap is degenerate
(|d| <= 0x3cb851ec = 0.0225) the two vertices it separates are ordered by x as **raw unsigned dwords** (a negative x
counts as the larger), and the bookkeeping is odd: the two untouched differences swap, and the degenerate slot is
*not* negated - it is overwritten with **-x of the vertex being moved** (0x144576..0x14458a writes -x(edi) over
0x1962f4; 0x1445bc..0x1445d7 writes -x(esi) over 0x1962ec). That slot is not a y gap downstream: the walk divides an x
difference by it, and the original's -5863751.5 "slope" on t19 is exactly (x_bot - x_mid)/1.09e-5. Modelling that
faithfully (stored values, not recomputed gaps) is what made the row walk exact; `sortByY` now returns both the
pre-break state (`before`) and the stored post-break one.
Checks: `test-edge.mjs` on `/tmp/tribes-agent/edge12.json` - the pre-break order/diffs against the 'sorted' probe and
the post-break diffs against the 'scan' probe: **50/50 walks, ALL EXACT** (before this, the 50/50 held only because
the probe is taken before the tie-break). `test-rows.mjs rows30`: **57/57 rows, scanline counter, span width, left
column and row address exact**; `rows15` still ALL EXACT.

**What is still wrong there: the degenerate-height entry point at 0x14469a.** The walk tests |dy| = |y_d - y_a|
against 0.0225 at 0x14443f and, if it is degenerate, jumps from 0x144445 to 0x14469a, which takes the *next* difference
off the x87 stack (dx = x_d - x_a: 1/255.52 = 0.0039136 for t18's sliver), reciprocates that, sorts again and rejoins
the coefficient tail. Not ported, so t18's 7 rows still carry u/w and v/w (`test-rows` reports 7 rows x 2 values).
`test-triangles.mjs rows30`: **736 pixels differ, 174 written that the original left alone** (were 745 + 174); `fb14`
went from 962 to **953** differing pixels, the 9 being the rows this tie-break fixed.

**The credit fade level, ported.** 0x11952c..0x119588: `fild [0x194380]`, `fsub f32 [0x1c2bc0]`, `fmul dbl
[0x190c25]`, `call 0x11338e` (frndint, CW forced to truncate), `fistp`, then `>255 -> 510 - level`, `< 0 -> 0`. The
multiplier is exactly **2.0** and the counter is the demo's own, not the flip count (it steps 6/7 per frame, hence the
12/12/14 jitter in the ramp). `re/creditref.py 46 /tmp/tribes-agent/cr46.json 16.0` recorded 263 calls over three
steps (r, t0, level): `web/js/render/creditFade.js` + `test-fadecurve.mjs` -> **263/263 exact**. (An earlier dump's
"K ~ 12.75 per frame" was the same law read in frames, not ticks.)

**A frame after the credit ends.** `re/fbwr.py 46.0 /tmp/tribes-agent/fb15.json 44.5` (vt 44.5 -> 46.0).
`test-frame.mjs`: **58932/64000 pixels exact; 5068 differ, every one of them attributed to the byte-texture span
family**, which the port still replays from captured state rather than deriving (families 0x145386/0x1438da). So the
loss is in the replay of those spans, not in the ported rasterisers - not diagnosed yet.

**The triangle builder, mapped but not ported.** 0x142370 is not the vertex builder: it is the **job/object enqueue**
routine (flag test at 0x142385, walks the object's child list ORing [child+0x3c], allocates two 0x14-byte records via
0x11a2f0, `rep movs` copies the 0x30-byte object and a 0xc-dword vertex block, and the child bit 0x10 picks the
0x1424d6 branch). It is called from nine sites, 0x131fda..0x132554, always as `mov eax,edi / call 0x142370`. The span
driver 0x14437e is **installed as a function pointer** - `mov ecx,0x14437e` at 0x132169, 0x132187, 0x1321d3, 0x1321e9 -
so the builder that feeds the edge walk is the region 0x131f00..0x132600 itself (transform, vertex records, material
selection, then the enqueue). That region is what to port next; nothing of it has been ported yet.

## Session 38 (2026-12-08): the degenerate-height entry point 0x14469a

**What it is.** A triangle whose a->d edge is horizontal leaves the walk at 0x14443f..0x144445 for a second entry point
at 0x14469a.  Three differences from the normal path, no others:
- the parameter is **dx** = x_d - x_a instead of dy (0x14469c stores it, 0x1446a2 tests it for zero and returns at
  0x1451af if it is, 0x1446b0 reciprocates it into 0x1962e4);
- t = (x_b - x_a) * inv (0x14477f/0x14478d) instead of (y_b - y_a) * inv, and the crossing quantity 0x1962e8 is taken
  from the **y** differences (0x144785..0x1447ad) instead of the x ones;
- the six coefficient stores are **permuted**: 0x144860..0x1448f4 is the normal tail 0x1445fb..0x14468f byte for byte,
  with 0x196300/0x196308/0x196310 receiving what the normal path stores at 0x1962fc/0x196304/0x19630c and vice versa.
The sort (0x1446bc..0x144767) and the x tie-break (0x1447c7..0x144854) are the same code as the normal path's, so
`sortByY` is reused unchanged; only the coefficient block needed a second form.

**Port.** `edge.js`: the six-value core is factored (`coefficientValues`, parameterised by the across axis) with
`scanCoefficients` (across = x) and `scanCoefficientsB` (across = y, stores permuted) as the two behaviours;
`edgeSetup` branches on |dy| at 0x14443f, returns `path: 'B'`, and `drawTriangle` returns without drawing when the
entry point finds dx = 0. The numbers were checked by hand first against the captured workspace for t18 of the vt 30
frame: 1/255.5188 = 0.0039136 at 0x1962e4, t = 1.0 at 0x1962f8, 1/X = -0.140689 at 0x1962e8, 1.58719 at 0x196300 and
-0.0044974 at 0x1962fc - all six match, including the permutation.

**Results.** `test-rows.mjs rows30`: **ALL EXACT** (57/57 rows, all seven quantities). `test-triangles.mjs rows30`:
**1280000/1280000 pixels identical, 5858 changed by the original, 0 differing** (was 736 differing + 174 extra).
Regressions clean: `test-rows rows15` ALL EXACT, `test-edge edge12` 50/50 ALL EXACT. Whole frames: `fb12`
64000/64000 and `fb13` 64000/64000 unchanged; **`fb14` 953 -> 175 differ** (137 byte-texture span, 38 colour pass -
no triangle pixels at all now); `fb15` unchanged at 5068 (all byte-texture spans, still the replayed family).

## Session 39 (2026-12-08): the polygon dispatch 0x131f00..0x132600, first slice

**Shape of the region.** Eleven entry points (every `ret` in the range), each one object kind. They share one prep at
0x131b00, called as `eax = triangle struct` (its +0x30/+0x34/+0x38 hold the three vertex pointers), `ebx = flags`,
`ecx = rasteriser`, `edx = context`. Rasterisers installed, by entry point: 0x131f80 -> 0x142876 (flat, once for a
single polygon and once per fan triangle, 0x131fe6/0x132012); 0x132038 -> 0x142e32 / 0x1414de / 0x1438da;
0x132118 -> 0x14437e / 0x145386; 0x13220e -> 0x145eea; 0x1322ac -> 0x142e32 / 0x1438da; 0x13236c -> 0x1494e2;
0x132408 -> 0x149fa6; 0x132518 -> 0x14b6e6 (the 0x13220e entry point makes its calls at 0x132258/0x132284).  Two
functions in the range install no rasteriser through 0x131b00 (0x132490..0x132514, 0x1325b4..0x1325d6).  The flat entry also shows the object
model it shares: `[obj+8]` is a float clamped at 255.0 (0x191100), `frndint`ed and used as an index into
`[world+0x14]`, a word table whose entry goes to 0x196100 (the material); `[obj+4]` carries flags (0x20 is set after);
`[obj+0xc]` is a polygon list whose `+0x10` is the vertex count and `+0x30` the vertex-pointer array; the loop runs
`count - 2` triangles.

**Probe.** `re/builderref.py` (new) dumps, for a window of frames: every 0x131b00 call (rasteriser, context
scale/flags, the triangle's three vertex pointers and their screen fields) and every rasteriser entry (the same three
records as the rasteriser really receives), plus the fan split (0x142ddc's arguments, the vertex-pointer array and the
three pointers it leaves behind at 0x142e2b).  A two-flip window at vt 21.85: 284 polygons, 50 fan calls, rasteriser
census 0x145386 98 / 0x142876 93 / 0x1438da 61 / 0x14437e 32.

**Ported (measured).** `web/js/render/builder.js`: `fanTriangle` (0x142ddc) and `prepAttributes` (0x131b00's front).
What the prep does, in order: wrap each of the six u/v **copies** into [0,255) by subtracting 255.0 when the value is
>= 255.0 (0x1910ec/0x1910f0, `fcomp`/`jb` so NaN is not wrapped); then only if all three wrapped v's are equal, compare
the u's and subtract 1.0 (0x1910f4) from the *other* vertex's v for each equal u pair (0x131c20..0x131c71); and if bit 3
of [context+0x6b] is set, scale u by [context+0xb1] and v by [context+0xb5] for the call only (0x131c7e..0x131cd7), the
records being restored afterwards from the wrapped copies (0x131cea..).  The record u/v themselves are *not* wrapped.
Two misreadings were caught by the test and are worth remembering: the wrap reaches only the copies (the rasteriser
sees the raw u, e.g. 415.8777771, not 160.8777771), and the all-v-equal block does not nudge all three v's - it only
runs the u comparisons.
Check: `node web/tools/test-builder.mjs /tmp/tribes-agent/builder22b.json` -> **u 284/284, v 284/284, fan split
50/50, ALL EXACT**.

**Not done.** The entry points' object walk and their choice of rasteriser (the part that turns a scene into the 284
calls) are read but not ported; the prep's two 2D branches from 0x131d2c are not ported; the scale branch is untested
because no polygon in the captured window had bit 3 of [context+0x6b] set (0 of 284).

## Session 40 (2026-12-08): the 5068 post-credit pixels - affine span step offsets

**Symptom.** `fb15` (vt 44.5, after the credit) differed on 5068 of 64000 pixels, every one of them attributed to the
byte-texture span store (EIP 0x144365, the patched loop 0x144346).  `fb12`/`fb13` were exact and `fb14` differed on 175.

**What the frame is.** In `fb15` *all* 80461 block events are the byte-texture immediate loop 0x145eb7 (no
0x145276/0x145308/0x145364 at all), plus 1727 affine spans 0x144346 (lengths 1..51, most of them 1-8) and 2097 flat
runs.  The 5068 differing pixels were all owned by those affine spans.

**Cause.** `frame.js`'s `affineState` read the four patched step immediates at offsets 0/8/9/13 of the captured `step`
string, but the capture (re/fbwr.py:96) stores them in code order, 10 bytes: `du` at 0x14434e (4), `duc` at 0x144354
(1), `dv` at 0x144357 (4), `dvc` at 0x14435d (1) - offsets 0/4/5/9.  So `duc`, `dv` and `dvc` were wrong (dv came out
0 and dvc out of range), which only matters once a span is longer than one pixel: a one-pixel span emits a pixel and
never applies a step.  That is why 11 (fb12), 14 (fb13) and 246 (fb14) affine spans, mostly one pixel, never caught
it, and why the post-credit frame's 1727 spans with runs up to 51 pixels did.

**Fix and result.** Offsets corrected to 0/4/5/9.  `test-frame.mjs` on all four captures: **fb12, fb13, fb14 and fb15
all 64000/64000, ALL EXACT**.  fb14's last 175 pixels went with it (137 of them were these spans, 38 the colour pass
reading what they had painted).  `test-span.mjs` still ALL EXACT (84655/84655 accumulator iterations).

**Limitation.** The affine spans are still *replayed* from captured start states (accumulators, texture and palette
bases, x0); what is verified now is that their loop arithmetic reproduces every pixel the original wrote.  The
0x1438da/0x145386 variants that produce those states are still unported, as is the block that chooses them.

## Session 41 (2026-12-09): multi-frame capture, the derived fade level, and what 0x145386 still needs

**Multi-frame capture.** `re/fbwr2.py` is `fbwr.py` per frame: every flip that copies the page out ends one frame and
begins the next, the row-address table at 0x1c4cf0 is re-read at each frame start (so a page flip moves the hooked
window instead of logging a page-sized gap), and each frame keeps its own spans/blocks/runs/writes/colour pass.  It
also records `r` ([0x194380]), `t0` ([0x1c2bc0]) and the pass's level (eax) per frame and per call.  `re/splitframes.py`
splits the output into the single-frame format `test-frame.mjs` already reads.

**Frames verified (all 64000/64000, ALL EXACT).**
- `fbpost.json`, 5 frames, vt 44.21 / 44.23 / 44.25 / 44.28 / 44.30: 27 spans, ~64000 block iterations, no colour
  pass - the full-screen quad part of the credit, one block per pixel.
- `fbpost2.json`, 6 frames, vt 45.32 / 45.38 / 45.43 / 45.49 / 45.54 / 45.60: ~1000 spans, 77904..80461 blocks,
  3243..3824 runs each - the post-credit sequence proper.
- `fbcred.json`, 2 frames, vt 25.59 / 25.66: 272 and 271 spans, 89188 and 89080 blocks, 204 and 207 runs.
- `fbcred2.json`, 1 frame, vt 22.05: 279 spans, 92013 blocks, 152 runs (level 0, r 720, t0 389).
- `fbcred3.json`, 1 frame, vt 19.32: 295 spans, 92880 blocks, 124 runs (level 116, r 447, t0 389).
That is 19 frames in total with `fb12`..`fb15`, none sampled, all 64000 words.

**Fade level derived, not read.** `test-frame.mjs` now computes the colour pass's level with `creditLevel(r, t0)` from
`creditFade.js` and compares it with the original's eax.  On the vt 25.59/25.66 frames: `r` 1074 and 1081, `t0` 765,
computed level 0 = original's eax (the ramp is already past its peak, so the clamp gives 0); on vt 22.05: `r` 720,
`t0` 389, level 0.  On vt 19.32 the ramp is mid-way: `r` 447, `t0` 389, **computed level 116 = the original's eax**,
and that frame is 64000/64000 exact with the computed level.  The ramp over its whole range is the 263-call check in
`test-fadecurve.mjs`; the frames show the wiring agrees at both ends and in the middle.

**0x145386: geometry yes, texture no.** For every span of `fb15` that enters 0x145386 and paints pixels (485 of the
660; the rest are clipped), the ported `edgeSetup` + `walkRows` reproduces the original's rows: **476 spans and 7393
of 7457 rows identical** (row index, left column, width).  The nine spans that differ are 1-pixel slivers the port's
walk drops (e.g. span 110: captured one pixel per row at x159, port emits no row).  The span body needs no new code:
`edi` is the *right* end of the row and `edx` counts up to 0, so the painted interval is `[right + width, right)` -
which is why an earlier probe that compared against `right` alone saw a one-width shift on every row.

What is missing is the per-row texture state.  On span 0 of `fb15` (vertices x 158.49/158.28/172.60, y 78.21/94.68/
77.38, u 202.70/202.70/178.70, v -201.77/-173.72/-201.77) the captured 40-bit accumulators are exactly the affine
plane of the records' `+0x2c` sampled at `(x, row)` (16/16 rows, max |d| 0.0000) and `256 -` the plane of `+0x30`
(16/16 rows, 256.0000..256.0001); the four patched step immediates are constant per span (`0000764cfe0000b51900`).
That model does **not** generalise: over all 485 spans of the frame it holds for 5519/7457 rows in u and 0/7457 in v
(worst error 511.1), so the walk must apply a per-object texture transform before the interpolation - the record's
`+0` field is a float (e.g. -3.504 for the shared vertex `554860c3...`) and the walk multiplies by it
(`fmul DWORD PTR [eax]` at 0x145a..).  So: geometry ported, span body ported, texture transform not modelled; those
spans still start from captured states.  Next: trace 0x145a..0x145ede (the transform and the fixed-point
conversion) against these per-row accumulators, which the capture already holds for every row and pixel.

## Session 42 (2026-12-09) - 0x145a..0x145ede ported: both affine rasterisers now derive their rows from the vertices

Picking up the "next" from session 41: the interpolation block is ported, and it turned out the "+0 float texture
transform" hypothesis was wrong - the record's `+0` is not read by the walk at all.  What the walk does is plain affine
interpolation of `+0x2c`/`+0x30` in screen space (u is not `256-v`: span 0 of `fb15` has u 202.7 where v is -201.8,
they are independent), plus a **mip level** that I had not looked for.

The same routine, twice.  `0x145386` and `0x1438da` differ by exactly 0x19c in every global they touch (0x1963c4 vs
0x196228 base), by the absence of the mip block in the second, and by the span loop they end in (0x145eb7 16-bit
table vs 0x144346 byte texture + palette).  One port: `web/js/render/affine.js`.

Stages (addresses for the 0x145386 copy):
1. 0x1453e8: `ad = a.y-d.y`, `ab = a.y-b.y`, `db = d.y-b.y` (float32); `|ad| < 0x3cb851ec` (0.0225) leaves for the
   dx-parameterised entry 0x1455e0, which is **not** ported (17 of `fb15`'s spans are these slivers and they fall back
   to their captured blocks).
2. 0x14540c: `t = 1/(d.y-a.y)`; 0x1454bf: `tb = (b.y-a.y)*t`, `X = (b.x-a.x)-(d.x-a.x)*tb`, then per attribute
   `kPx = (b.k-(a.k+(d.k-a.k)*tb))/X`, `kScan = ((d.k-a.k)-(d.x-a.x)*kPx)*t`.
3. 0x1457e5..0x1458bc: mip. `lowDword(|uPx|+|vPx| + BIAS)` and `lowDword(|uScan|+|vScan| + BIAS)` (both 16.16),
   take the larger, `<= 2` texels -> level 0, `<= 4` -> 1, `<= 8` -> 2, else 3; the level swaps the table
   (`mat+4*level`) and scales u, v and all four coefficients by `MIP_SCALE = [1, 0.5, 0.25, 0.125]` (0x196464/68/6c).
   No span of the checked frames takes a level (0 with a mip), so this path is written from the listing and unexercised.
4. 0x1458f4..0x1459b9 + 0x145414..0x145587: the sort (edge.js `sortByY`, same tie-break), then
   `slopeTB = (top.x-bottom.x)/dTopBot` and `xMidLine = f32(top.x - dTopMid*slopeTB)`, the config test
   (`|dTopMid| < 0.0225` -> 1, else `|dMidBot| < 0.0225` -> 2, else `xMidLine < mid.x` -> 2), and the two half slopes
   on the **substituted** diffs: `slopeTM = (mid.x-top.x)/-dTopMid`, `slopeMB = (bottom.x-mid.x)/-dMidBot`.
5. 0x145a13/0x145a4b: per config, `kL = kPx*slope + kScan` for the attribute-carrying edge (`fst DWORD` -> the f32
   step the row loop advances by), and 0x145b93..0x145b70: the entry x's and both biased attribute starts.
6. 0x145bf2..0x145ea8: the row loop, exactly as `edge.js`'s but without w: slot 1 (x1) keeps +BIAS from the entry,
   slot 2 (x2) is bare and gets +0xffe0 only for its column, the attributes ride on the left end and are restarted
   from the mid vertex in config 1, and the row's texture start is `kPx*(left column - x2) + kAcc` where the corner
   uses the **integer** left column (0x145c4b `fild`), not the edge.

Two x87 traps, both measured:
- **The per-scan steps use the unrounded 64-bit slope**, while the row loop advances by the float32 the code stores
  (`fst DWORD [0x1963ec]` at 0x145a27) and the entry x's load that float32 back (`fld DWORD` at 0x145b9c).  Building
  `kL` from the stored f32 slope instead left 258 of 660 span coefficients one float32 ulp out (`cmp_aff.mjs`).
- The **accumulators are plain doubles**: a double-double (PC=64) emulation of the row loop is much worse - 2606 of
  3576 rows wrong against 68 - so Unicorn's fadd/fmul round to a double here even though the coefficient chain
  agrees better with extended precision.  Kept as plain doubles, with the dd experiment in the notes rather than the code.

Results (`node web/tools/test-affine.mjs /tmp/tribes-agent/fb15.json ENTRY`):
- `0x1438da`: **ALL EXACT** - 108 spans, 1693 rows, scanline + both edge columns + the 40-bit u and v + the four step
  immediates, 0 differing.
- `0x145386`: 485 spans, 7194 rows walked of the capture's 7247; u/v exact on 7129 (99.1 %), steps exact on all, and
  the 65 differing rows all inside 11 spans that are the tie-broken triangles (row count differs too).  On `fba.json`
  (the capture that also dumps the per-span setup globals at the row-loop head) 23/660 spans get a different left
  slope, 5 a different right slope, 5 a different config - all tie-broken, all from the substituted divisor.
- Whole frame: `node web/tools/test-frame.mjs /tmp/tribes-agent/fb15.json` = **64000/64000 exact** with
  `7194 affRow + 1693 affine8Row` painted from the vertices and `2083 + 34` iterations replayed; `fb12`..`fb14` also
  64000/64000.  `fb9`/`fb10`/`fb11` are unchanged (4580 colour-pass pixels, a pre-existing credit-picture gap) and
  `fb6`/`fb7`/`fb8` fail for the same pre-existing reasons.

Capture/repro: `~/venv/bin/python -I re/fbwr2.py 46.0 /tmp/tribes-agent/fba.json 44.45 1` (~200 s) records `aff`/`affQ`
per span at 0x145bf2; `re/fbwr2.py` gained `AFF_BASE`/`AFF_OFF` and the `rowstate` hook.  Comparison tools used this
session (scratch, /tmp): `cmp_aff.mjs` (per-span setup globals), `an_aff.mjs` (row keys), `dbg*.mjs`.

Also this session: the player shell (`web/index.html`, `web/js/player.js`, `web/frames/` from
`web/tools/export-frames.mjs`, `web/tools/png.mjs`) and its headless-Firefox check `web/tools/fftest.mjs` - 9/9 checks,
including the canvas at 320x200 laid out 1056x792 (4:3) and each of the four verified frames matching the FNV-1a of the
node-rendered RGBA.

## Session 43 (2026-12-09) - the tie-break, and both affine families go ALL EXACT

Chasing the last 65 rows of `fb15` found two separate mistakes, both mine rather than the demo's.

1. **The tie-break is asymmetric.** The top-against-mid branch (0x1445c6 in the perspective copy, 0x145558 in the
   affine one) reloads the degenerate slot, negates it and stores it back - it does *not* write `-x` of the moved
   vertex, which is what `sortByY` did for both branches. Only the mid-against-bottom branch (0x144576/0x145508) reads
   `[edi+0x20]` and stores `-x(mid)`.  Consequence: with a `y` gap of +-0 the divisor becomes `-+0`, that half has no
   rows, and the *configuration* test (`|dTopMid| <= 0.0225` -> 1) sees a tiny value instead of a large one - which is
   where the 5 flipping configurations in `fba.json` came from.  `edge.js` fixed; the perspective family's checks
   (`test-edge` 50/50 walks, `test-rows` 57/57, `test-triangles` 2048000/2048000 pixels) are still ALL EXACT.

2. **The comparison mislabelled rows.** The span loop's `edi` is one *past* the row's last pixel, so a span that ends
   on a row boundary (the right edge, very common) was attributed to the row below; grouping captured blocks by
   `(edi - page)/640` then merged it with the next row's blocks and broke the pairing.  `test-affine.mjs` now labels a
   row by the row its first pixel is in and compares start/end as linear pixel indices.

Result: `node web/tools/test-affine.mjs /tmp/tribes-agent/fb15.json 0x145386` -> **ALL EXACT**, 485 spans, 7253/7253
rows, row count + scanline + start/end column + u + v + the four step immediates, config 1: 3778 rows, config 2: 3475
rows.  `0x1438da` stays ALL EXACT (108 spans, 1693 rows).  Frames: `fb12`..`fb15` all **64000/64000** with 7253 + 1693
rows painted from the vertices and only the 17 flat/edge-on slivers (1826 blocks + 34 runs) replayed.

Also corrected the earlier note that the affine walk applies "+0 float texture transform": it does not read the
record's `+0` at all; the fields are plain affine u/v plus the mip level.

## Session 44 (2026-12-09) - the clipper, and the demo's timeline

**The clipper 0x142370 is ported and exact on three captured frames.** `web/js/render/clip.js` holds the five
plane passes, the interpolator 0x15a6f0 and the clipped projection 0x14c7fc; `re/clipref.py` hooks the entry, the
five pass boundaries (loop head + the next pass's gate test), 0x15a6f0 and the frame's four rasterisers;
`node web/tools/test-clip.mjs CAPTURE` replays every list through the port.

| capture | lists | passes | finished lists | interpolated | rasteriser calls -> records | differing |
|---|---|---|---|---|---|---|
| `clip15` vt 44.45 | 935 | 123 | 114 | 244 | 1002 -> 3006 | 0 |
| `clip22` vt 21.85 | 264 | 46 | 30 | 90 | 284 -> 852 | 0 |
| `clip25` vt 25.59 | 253 | 51 | 33 | 98 | 272 -> 816 | 0 |

Four things had to be right before it was:
1. **+0x3c and +0x40 are integers, not floats.** A record read into a `Float32Array` gives 1.12e-44 for the flag 8, so
   the OR that decides "does this list need clipping" came out as 0 and 114 lists were reported as unclipped.  The port
   now reads and writes those two dwords through an `Int32Array` over the same bytes (`flagsOf` / `setFlags`).
2. **`fcomp` + `jbe` clamps do not clamp a NaN.** `0x14c850` / `0x14c861` skip when unordered, so `v < 0` and
   `v > max` (both false for NaN) are the faithful tests, not `Math.min`/`Math.max`.
3. **A pass snapshot aliases the records it lists.** `trace.push({recs: cur.slice()})` copies the array, not the
   records, and `clipList` projects them in place afterwards - 125 of 123 pass comparisons "differed" in `sy`.  The
   trace now copies the records.
4. **A new record's untouched bytes are pool residue.** The bump allocator recycles its blocks, so the fields 0x15a6f0
   does not write hold an earlier record (or 0xEEEEEEEE on a virgin block).  The check compares the fields the routine
   owns: vx, vy, w and the frustum code, plus u/v when the list flags say 0x20 and 1/w when they say 0x40.  For a
   surviving record it compares all 96 bytes, except the five fields later stages write (0x131b00's scaled u/v copies,
   0x14437e's 1/w, u/w, v/w).

**The clip code has to be computed from the stored float32s, as four signed-integer comparisons.** 0x15a78e..0x15a7c8
reloads the record and multiplies x and y by the focal lengths and w by the two centres, stores each product narrowed
to float32, then compares the *bit patterns* as signed 32-bit integers - which orders like the floats for positive
values - and flips the sign bit (`xor 0x80000000`) for the left and top tests.  An early version compared float values
with `-x`, which is not the same thing for `-0` and NaN, and it was wrong on exactly the vertices sitting on a plane:
`clip15` found it on the first frame (`record 2 (new) field flags`, 123 of 123 passes differing).

**The lerp needed no double-double.** 90, 98 and 244 interpolated records, all bit-exact with plain doubles: the
quotient `(w-near)/(w-w_next)` (and the four plane quotients `-(fx*x±cz*w)/(fx*dx±cz*dw)`) round to 53 bits here
against the x87's 64, and the following multiply-add rounds once more, but no case in these three frames lands a
float32 store on the wrong side.  That is measured on 432 interpolations, not proved.

**Do the triangles come from the scene?**  For every one of the 1002 + 284 + 272 rasteriser calls in those frames,
the three records the rasteriser was handed are the ones the port produced from the object's polygon list (clipped,
interpolated, projected, and - for a list with nothing to clip - the list's own records). 821 of `clip15`'s 935 lists
carry no frustum flag at all, so they are passed through untouched; that is the common case, and the capture's copy of
each triangle is only what the port is compared against.  What is still the capture's: *which* lists are drawn and in
what order (the eleven dispatch entry points and the depth-bucket walk 0x130fd0), and the scene data above them.

**The timeline.** `web/js/data/script.js` parses SCRIPT.UNR (63 commands) and reproduces the loader's table: the
63 (order,row) pairs match the table at 0x198790, whose 64th entry is a sentinel at (640,60).  `dispatch` is 0x111368:
compare the XM order/row words with the *next* entry, advance at most one entry per call.  `re/scriptref.py` samples
(order, row, entry index, vt) at 0x111368 once per call - 146 016 calls over 76 s - and the port's entry index agrees
on 146 013 of them; the three that differ are consecutive calls at vt 71.92 (the emulator one entry ahead).  Two
off-by-one mistakes were mine: the probe reads the entry index *before* the call can move it (compare first, then
step), and the `changed` flag at 0x1a12c9 is cleared at the end of every call (0x1114fd), so it never carries over.

**The clock, and what is wrong with it.** The row clock is the module's own: 6 ticks per row, 2.5/108 s per tick,
64 rows per pattern, 35 orders -> 302.08 s, plus the 13.06 s the music starts before the demo's clock (the median of
`vt - t(order,row)` over 385 sampled positions).  Inside an order it is good to +-0.05 s over 20 s stretches.  It is
**not** exact: `vt - t` jumps by 3.86 s at order 3 (32 rows), i.e. a pattern break the port does not see, because the
module's effect columns do not decode.  Attempts, all negative, worth recording:
- XM packing as specified: 159 cells whose Fxx parameter is above 31 (`f93d1a200181...` decodes to `eff 0x20`,
  `eff 0x0F par 0x7A`), 578 whose effect code is above 0x22 (0xEF, 0xEA, ...).  Not the file's packing.
- the instrument count at 0x46 instead of 0x48 (i.e. the restart position, 0) made the pattern headers land at the
  right place by accident and hid this for one run; the header says 43 instruments but the pattern block starts at
  336 = 60 + 276, so there are no instrument headers at all and the megabyte after the patterns is presumably them.
- channel counts 1..32 all run out of a pattern's declared data size before the last row except 17 (1603 of 1631
  bytes), which is another sign that the row packing is not what the port walks.

**The player drives the timeline now.** It fetches `web/assets/timeline/{script.unr,begin.xm}` (extracted by
`web/tools/export-timeline.mjs` from TRIBES.TP7 with the port's own decoder), runs the clock over the demo's 315.1 s
and labels the picture with the script line and scene it is in.  What it draws is still the four verified frames.
`node web/tools/fftest.mjs URL` in headless Firefox: **11/11**, including the timeline's line at 35.60 s - `(2,32)
TitleParticles` in `scene1.exp` - which is the line the emulator was on at vt 35.40.

Commands: `~/venv/bin/python -I re/clipref.py 46.0 /tmp/tribes-agent/clip15.json 44.45` (~130 s),
`... 23.8 .../clip22.json 21.85`, `... 27.6 .../clip25.json 25.59`; `re/scriptref.py 75.0 .../script75.json` (~110 s);
`node web/tools/test-clip.mjs CAPTURE`, `node web/tools/test-timeline.mjs`, `node web/tools/export-timeline.mjs`.
Uncommitted by design: `re/rc/x86js.py`, `re/rc/js/tribes.gen.mjs`.  Not pushed.

## Session 45 (2026-12-09) - the drawing dispatch, and the effect columns

**The dispatch is ported and exact on a frame.** `web/js/render/dispatch.js` holds the ten entry points
0x131f80..0x132518 and the display-list insert 0x1325b4; `re/dispref.py` hooks them plus 0x131b00 (the prep) and
0x14ac82 (the no-prep draw), and dumps for every entry call the list header, its pointer tables, the u/v pairs, every
vertex record, the frame's projection constants and the calls the entry made; `node web/tools/test-dispatch.mjs`.

| frame | entry calls | draw calls | kinds | differing |
|---|---|---|---|---|
| vt 44.45 (post-credit) | 936 | 1002 | perspective 616, flat 218, affine 101, display-list insert 1 | **0** |

Three things were wrong before it matched:
1. **0x131d2c is not an entry.** It is the "scale bit clear" tail of the prep 0x131b00: `0x131c78 je 0x131d2c` jumps
   into it and it has no prologue (no `push`), yet it ends with the same `mov esp,ebp` epilogue and its own `ret`. A
   probe that hooks it as a function entry fires on that jump and half-way through the prep. The region
   0x131b00..0x131f7f is *one* function with two returns; the entries start at 0x131f80.
2. **The clipper does not use the 320x200 canvas view.** `project.js`'s `VIEW_320x200` (focal 238.53 / 198.78) is the
   canvas transform; 0x142370 reads the *frame's* constants from 0x1a13f4 (fx = [camera+0x38]), 0x1a13f8 (fy =
   [camera+0x3c]), 0x1a13fc / 0x1a1400 (the two centres, derived from the camera's +0x24/+0x28 and the 0x191104 /
   0x19110c doubles at 0x13274b..0x13277c) and the clamp 0x1a13dc/0x1a13e0. Clipping with the canvas view put every
   x out by a factor of 1.82 and made 484 of 3006 records differ; with the frame's view the same lists are exact.
3. **`or BYTE [list+4],0x20` is not `or WORD`.** The flags are a byte; masking with 0xffff instead of 0xff is harmless
   here but wrong in principle.

**Which fields a call owns, and which are residue.** The prep is called with the three records the clipper produced
(or, when nothing survived, the list's own first three pointers - which is why these lists are triangles). A *new*
record's +0x44 (1/w) is written only when the list's flag word has 0x40; the perspective entries set 0x20 only, so
+0x44 on their interpolated records keeps whatever the bump allocator's recycled block held. 172 of 1002 calls differed
there and nowhere else, e.g. one record holding the 0.166 = 1/6.0 of a triangle from an earlier frame. The check
compares vx, vy, w, sx, sy, flags and invW always, u/v when the list asks for them (0x20) and 1/w when it asks for
that (0x40). Call order, rasteriser and all three records now agree on all 1002.

**The XM decodes after all, and the earlier note was wrong.** The cell mask has *five* independent bits - note 0x01,
instrument 0x02, volume 0x04, effect 0x08, **parameter 0x10** - and the port read the effect and its parameter as one
two-byte pair whenever bit 0x08 was set. That over-consumed by one byte per cell with an effect but no parameter: 199
bytes over pattern 0's 1631, and garbage from there on, which is where "159 Fxx speeds above 31 and 578 effect codes
above 0x22" came from. With the bits separate **all 34 patterns consume exactly the packed size their header declares,
34/34**, which is the check that tells a packing apart from a wrong one (any cell read with the wrong widths
desynchronises the block). The 43 declared instruments still have no headers - the pattern block starts at 336 and
chains pattern to pattern - so the file is pattern data only.

What the columns hold (34 patterns x 20 channels x 64 rows = 43 520 cells): 1 170, 2 507, 3 510, 4 23, 9 203, 10 1193,
12 169, 13 18 (pattern break), 14 301 (extended), 15 156 (speed/tempo), 16 9 (global volume), 21 3, 25 1, 32 100.
Nothing uses 0x0B (position jump), and no 0x0E cell is an 0xE6x loop, so the walk needs 0x0F, 0x0D and 0xEEx only.

**The clock with the effects**: 0x0F with a parameter of 0x20 or more is a tempo in BPM and below that a speed in
ticks (so pattern 0 goes to BPM 122 at row 5 and patterns 1/24/33 reset to 108/6); 0x0D breaks to a BCD row of the
next order; 0xEEx adds ticks. The residual `vt - t(order,row)` over the 385 sampled music positions is now
**14.761..14.968, median 14.791, +-0.02 s for the whole song** (before: 2.910..14.448 with a 32-row jump at order 3).
The song ends at 237.22 s, so the demo's clock runs 252.0 s.

`MUSIC_START = 14.79` (the median) now has independent support: the script's three `showcredit` lines land at
18.73 / 22.52 / 26.97 s and `re/creditref.py` measured the credit pictures loading at vt 18.77 / 22.53 / 26.99.
The player's duration, labels and seek all follow it; `node web/tools/fftest.mjs` re-checks the label at 35.60 s.

**What a frame still takes from the capture.** The function that calls the entries is 0x132606 (the capture's return
addresses are 0x132b3a flat, 0x132b61 affine, 0x132b68 perspective). It updates the camera and its matrix chain
(0x1312d4), derives the projection constants into 0x1a13f4..0x1a1404 and the clamp into 0x1a13dc/0x1a13e0, walks the
object arrays at 0x1a1470 (stride 0x358) and 0x1a147c (stride 0xf4) and a particle list at 0x1a1490, lights them,
inserts them into the sorted chain through 0x1325b4 (key = the float at +0x00 scaled by 0x19111c plus 0x1a1498, times
0x1a149c, folded through `not`/`or 0x80000000` and `sar 22`, i.e. a 10-bit bucket), and then walks that chain calling
the entries. Porting it is what "the polygons come from scene data" needs; until then the lists themselves - which
objects, and every vertex record - are the capture's, and everything from a list onward is computed.

Also still replay: the flat fill's setup 0x142876 (its runs are replayed by frame.js) and the colour path 0x11338e +
the 16-bit table at [ctx+0x14] that sets 0x196100 for it.

Commands: `~/venv/bin/python -I re/dispref.py 46.0 /tmp/disp15.json 44.45` (~150 s), the same at 21.85 and 25.59;
`node web/tools/test-dispatch.mjs /tmp/disp15.json`; `node web/tools/test-timeline.mjs`; `node web/tools/fftest.mjs URL`.
Not pushed. Not committed: `re/rc/x86js.py`, `re/rc/js/tribes.gen.mjs`.

## Session 46 (2026-12-09) - the walk's decision layer, the flat colour, and what no frame exercises

**The kind switch is ported (`web/js/render/objectkind.js`) and it is exact.** The walk 0x132606 reads the object kind
from the *context* record, not from the list: `ebx = [eax]` (eax = the node's list) and then `[ebx+0x6c]` (0x132af8..
0x132afa), where ebx is the context at [list+0]. A first version of the probe dumped `[list+0x6c]`, which is a byte of
a float (16, 24, 32, 88, 120 ... - the observed values are the low bytes of levels), and every call "differed". The
two dwords its cases test are the context's too: `[ebx]` (0x132b29, 0x132b43) and `[ebx+0x10]` (0x132b56).

| kind | [ctx+0] / [ctx+0x10] | entry |
|---|---|---|
| 1 | 0 / - | 0x131f80 flat, else 0x132038 level+affine |
| 2 | - / - | 0x132490 (0x14ac82), else 0x132408 (0x149fa6) |
| 3, 4 | - / 0 | 0x132118 perspective, else 0x1322ac affine |
| 0x12 | - | 0x132518 (0x14b6e6) |
| 0x23, 0x24 | - | 0x13236c (0x1494e2) |
| anything else | - | nothing is drawn |

With the right fields `entryFor` matches **all 935 entry calls of the post-credit frame** and every call of the four
other captures.

**The flat colour is real, and it is the object's palette.** 0x131f8b takes the level at [list+8], clamps it at 255.0
(0x191100: `fcomp` + `jbe`, so a NaN is kept), rounds it with 0x11338e - a helper that saves the control word, writes
0x1F into its high byte (precision extended, **rounding truncated**), does `frndint` and restores the word - then
folds it to 16 bits (`and eax,0xffff`) and reads a word from the table at [[list]+0x14] into 0x196100. That table
pointer differs from list to list (68156008, 68154808, 68155352, ...) and so do the colours (65535, 10368, 4160,
48599, 6240 ...): the palette is the material's, i.e. scene data, not a constant. Feeding the captured table to
`flatColour` reproduces **218/218** flat fills of the frame. (A first check compared against 0x196100 read at the
*entry*, which is the previous polygon's colour - the entry sets it - hence 114/218; the reference has to be the value
at the draw call.)

**Which entries a frame actually uses.** Five captures (vt 21.85, 25.59, 44.45, 62.00, 92.01 - the last two added for
this) exercise exactly four of the eleven functions: flat 0x131f80, perspective 0x132118, affine 0x1322ac and the
display-list insert 0x1325b4, 1002 / 284 / 272 / 571 / 415 draw calls, all exact. `0x13220e` (the byte-texture
immediate entry) has **no call site in the whole code object**; 0x132038, 0x13236c, 0x132408, 0x132490, 0x132518 are
called only from the kind switch and were never taken in 92 s of demo (the kinds 2, 0x12, 0x23, 0x24 do not occur).
So "capture a frame that exercises them" has no answer for this demo: the entries are reachable in the engine but the
production does not use them, and 0x13220e is dead code.

**The flat fill itself (0x142876) is not ported** - 0x142876..0x142db7, 0x541 bytes: a `pusha` triangle filler that
y-sorts the three vertices, works out the slopes, walks the long edge and fills runs, i.e. a sibling of the perspective
rasteriser's row loop. Its runs are what frame.js still replays. Porting it is what a frame painted entirely from the
polygon level needs next.

Commands: `~/venv/bin/python -I re/dispref.py 46.0 /tmp/disp15c.json 44.45` (~150 s), also at 24.0/21.85, 28.0/25.59,
62.0/60.0, 92.0/90.0; `node web/tools/test-dispatch.mjs CAPTURE` on each. Not pushed; `re/rc/x86js.py` and
`re/rc/js/tribes.gen.mjs` remain uncommitted on purpose.

## Session 47 (2026-12-09) - the flat filler 0x142876, from vertices

**It is live, through a function pointer.** `grep "call 0x142876"` finds nothing; the address is loaded at 0x131fe6 and
0x132012 (`mov ecx,0x142876`) and handed to the prep 0x131b00 as the rasteriser. A first pass concluded "dead code"
from the missing call - wrong, and the same shape of mistake as 0x13220e (which really is unreferenced).

**What it does.** Sort the three records by y (three comparisons, the differences swapped and/or negated to stay in
step, then two tie-breaks at |dy| <= 0.0225 that order that pair by x), convert the scanlines - the low dword of
(y + 1.5 * 2^36), then `(fixed + 0xfff0) >>> 16` - pick one of two modes from the A-B edge's x at the mid scanline, and
walk two halves: rows [top, mid) with the A-D and A-B edges, then [mid, bottom) with D-B and A-B. A run's start column
is `(fixed + 0xffe0) >>> 16` and its end `(fixed + 0xfff0) >>> 16`; width 0 or less, or > 1000, paints nothing - the
only clipping in the routine. Colour is 0x196100 (the entry's palette lookup), duplicated into both halves of eax.

**Measured (re/flatref.py, four frames):** bias [0x196154] = 1.5 * 2^36 exactly (103079215104.0, printed by the probe),
stride [0x19615c] = 640, the row table 0x1c4cf0 is linear (checked per capture). Post-credit frame vt 44.45: 231 calls,
2097 runs; scene 1 vt 21.85: 93 calls, 134 runs. `node web/tools/test-flat.mjs CAPTURE` on both: **0 differing, 0 calls
with the wrong run count**.

**Four bugs the data found, in order:**
1. the sort's second block *swaps and negates* the other two differences (0x1428fb..0x142919 reads both, flips both,
   stores them crossed) - plain negation put D and B the wrong way round on every call, 810 runs off;
2. the mode-2 half adds the bias before `fst qword [0x196124]` (0x142ce1) and mode 1 does not - without it the mid
   half's end column came out as a float pattern, 389 runs off;
3. the top-half init pushes the two starting x's left-first (`st0` is the s160 edge, which is the run's *end*) - the
   other order gives a negative width and drops the top row;
4. `flatRuns` read `rowTable[scan]`, so passing a function put every run at offset 0 - visible as `dst` 316 instead of
   67768756 (the frame's row 145 base).

**Wired in.** `re/fbwr.py` already dumps the three vertex records of every 0x142876 call (`spans[].verts` for the
`flat` runs' `sid`), so nothing new is captured: `test-frame.mjs` computes the runs with `flatRuns` and keeps only the
first run of each call for its place in the frame order, and `frame.js`'s `paintFrame` fills those runs through
`ctx.flatRunsOf`. vt 44.5 frame: 219 flat polygons, **64000/64000 pixels exact**; fb12 (vt 20) unchanged, also exact.

Still unported on this path: the byte-texture span 0x1438da and the second perspective walk 0x145386, both still
replayed from the capture; and the whole-frame check's remaining gap is that the *ordering* between writers comes from
the captured write counts.

Commands: `~/venv/bin/python -I re/flatref.py 46.0 /tmp/flat15.json 44.45` and `24.0 ... 21.85` (~150 s each);
`node web/tools/test-flat.mjs /tmp/flat15.json /tmp/flat21.json`; `node web/tools/test-frame.mjs /tmp/fb15.json`.

## Session 47b (2026-12-09) - where the object arrays come from (investigation, not ported)

**The globals the walk reads are counts, not pointers.** 0x1a1470 / 0x1a1474 / 0x1a147c / 0x1a1480 hold the number of
objects of each kind; the arrays are allocated by the scene setup 0x12b7a0..0x12b8f5 and their addresses kept in
0x1a1444 / 0x1a1448 / 0x1a144c / 0x1a1458 / 0x1a1450:

| count | record size | array | derivation in the listing |
|---|---|---|---|
| [0x1a1470] | 0x358 | 0x1a1444 | `imul eax,ebx,0x358` (0x12b82f) |
| [0x1a1474] | 0x1c0 | 0x1a1448 | `(8d - d) << 6` (0x12b85d..) |
| [0x1a1478] | 0x138 | 0x1a144c | `(5d<<3 - d)<<3` (0x12b883..) |
| [0x1a147c] | 0xf4 | 0x1a1458 | `((d*16-d)<<2 + d)<<2 = 0xf4 d` (0x12b8ae..) |
| [0x1a1480] | 0xb9 | 0x1a1450 | `imul eax,ecx,0xb9` (0x12b8d7) |

Each allocation is `call 0x1136cc` with edx = 0x190f78 (the arena descriptor) and a tag in ebx (0x4c..0x50); the counts
are read as consecutive dwords from the struct 0x114f64 returns (`[esp+0x10c]`, +8, then one dword per count at
0x12b7cc..0x12b828), and one float from that struct goes to 0x1a1484 (`fstp dword`, 0x12b847). The fill loop starts at
0x12b900 (`test edi,edi; jle 0x12bb83` with edi = [0x1a1480]).

So "the walk's lists from the scene data" needs three things the port does not have yet: what 0x114f64 returns (the
scene's parsed struct, presumably built from the EXP chunk the port already reads), the allocator 0x1136cc's contract,
and the record fill loop 0x12b900..0x12bb83. Not attempted here; the next pass should start by dumping the struct and
one scene's arrays from the emulator (a probe at 0x12b7ba and 0x12b900 with the arrays' contents) and diffing a ported
fill against them, the same shape as re/dispref.py + test-dispatch.mjs.

**Ported and checked (the sizing half).** `web/js/render/scenearr.js` derives the five counts, the five byte sizes and
the float at 0x1a1484 from the scene struct's fields +4..+28; `re/scenearr.py` records a setup call's struct, counts and
every 0x1136cc allocation. Scene 1's load (vt 14.92, the only setup in 0..26 s): struct fields
[32, 7, 7, 2, 0, 16, scale, ...] -> counts [32, 7, 7, 2, 16], sizes [27392, 3136, 2184, 488, 2960] (0x358*32,
0x1c0*7, 0x138*7, 0xf4*2, 0xb9*16), tags 0x4c..0x50 - **ALL EXACT** (`node web/tools/test-scenearr.mjs`). Two probe
mistakes fixed on the way: the hook fires *before* the instruction, so the struct pointer had to come from eax rather
than from [esp+0x10c] (that slot still held the previous call's value, 0x1f400, whose fields are zeros), and the
record order is 0x358, 0x1c0, 0x138, 0xf4, 0xb9 while the counts are stored in a different order
(0x1a1470, 0x1a1478, 0x1a1474, 0x1a147c, 0x1a1480).

**Still not ported: the fill loop 0x12b900..0x12bb83**, which initialises each record from the scene data - that is what
the walk 0x132606 needs to stop taking its lists from the capture.

**0x12b900 is not the walk's list.** Read in full: the loop runs [0x1a1480] = 16 times and builds the 0xb9-byte records
at 0x1a1450 (tag 0x50) - it copies 0x10, 0xd, 0xd, 0xd-byte blocks from the scene struct cursor ([esp+0x74]) into the
record at +0x34 / +0x44 / +0x51 / +0x5e, sets byte +0x6c = 3 (the walk's kind switch then sends kind 3/4 to 0x132118 /
0x1322ac), +0x6b = 0, +0x6d = 0, +0x6e = a counter, float 0x43600000 (224.0) at +0x99, and calls 0x11d487 and 0x113aa0
twice. So it initialises the 16 sprite/particle records; the 0xf4-byte object records the walk iterates (2 of them in
scene 1) are filled somewhere else - the per-object init is in the 0x117b13 / 0x118044 cluster, which is where the next
pass should look.

Stopping here: this session's context is spent. The next step is a probe at the 0xf4 array's init (dump the two records
after the scene load and diff a port of that init), the same shape as re/scenearr.py + test-scenearr.mjs.

## Session 48 (2026-12-09) - the 0xf4 records: located the fill (0x12d283), not ported yet

**The array is the keyframe/light list and its fill is 0x12d283..0x12d4d9**, inside the scene loader, right after the
material loop.  `re/keyrec.py` hooks 0x12b900 (the allocation has just stored 0x1a1458 = the array and 0x1a147c = the
count), then watches every write into the array until the walk would read it.  Scene 1: array 0x40fce88, 2 records,
**29 writes at vt 14.9276**, all from the 0x12d283 cluster.  (The 0x132606 watch did not fire within 17 s - the first
frame's walk is later than that, or reached another way - so the dump of the records as the walk sees them is still
missing; the two records here are what the fill wrote.)

| offset | value (record 0 / record 1) | write |
|---|---|---|
| +0x04..+0x13 | 16-byte name: `Omin` / `OminYELLO04.7`... | rep movs from the scene cursor, 0x12d2a7 |
| +0x38 / +0x3c / +0x40 | 1, 1, 1 / 0.953, 0.569, 0.2 (the file's RGB) | 0x12d2c7, 0x12d2d8, 0x12d2e5 |
| +0x34 | 80 then **320** (two stores to the same address; 80 is lost) | 0x12d2f4, 0x12d301 |
| +0x2c | 0 (the third of the file's three floats) | 0x12d317 |
| +0x58 | 1 (key count) | 0x12d31d |
| +0x60 | new (n+3)*0x34 array, tag 0x273 (0x1136cc) | 0x12d34a |
| +0xf2 | 0xffff | 0x12d30b |
| +0x30 | next record (base + (k+1)*0xf4); the last record's is 0 (0x12d4db) | 0x12d48e |

The key array per key holds six floats + one dword at +0x00/+0x04/+0x08/+0x0c/+0x28/+0x2c/+0x30, initialised from the
file's 7 floats; then key 0 is copied from key 1, key n+2 from key n, key 0's time is zeroed, and the two end slots get
0x477ffe00 / 0x477fff00 as times (0x12d3f9..0x12d471 - the same sentinel pattern the loader uses for the mesh and object
keys).

**So the record is the light list, and `web/js/data/exp.js` already parses the same file section** - but its comment
"+0x30/+0x34 two energies" describes the *file*: in memory the fill stores the first energy at +0x34 and overwrites it
with the second, and +0x30 is the chain pointer.  Porting the fill therefore means giving `exp.js`'s keyframe records the
in-memory offsets (name at +4, rgb at +0x38, +0x34 = v[1], +0x2c = v[2], +0x58 = n, +0x60 = the 7-float keys with the
sentinels, +0x30 = the next record), which is the next task; the values above are its check data.

Commands: `~/venv/bin/python -I re/keyrec.py 17.0 /tmp/tribes-agent/keyrec.json` (~170 s).

## Session 49 (2026-12-09) - the light fill ported and exact (29/29 stores), the walk's frame constants and light loop exact (94/94)

**The 0xf4 fill is ported (`web/js/data/exp.js`: `lightRecord` / `lightRecords` / `lightStores`) and it matches the
original store for store.** The fill is 0x12d283..0x12d4d9, one iteration per keyframe list, and `lightStores` replays
its stores in the same order: the 16 name bytes as four dword `rep movs` stores (0x12d2a7), colour (+0x38/+0x3c/+0x40,
0x12d2c7/0x12d2d8/0x12d2e5), the file's **first** energy at +0x34 (0x12d2f4) immediately overwritten by the **second**
(0x12d301), 0xffff at +0xf2 (0x12d30b), the third float at +0x2c (0x12d317), the key count at +0x58 (0x12d31d), the key
array's pointer at +0x60 (0x12d34a), and the chain pointer at +0x30 (0x12d48e) - the last record's chain is then zeroed
(0x12d4db) and the array start goes to 0x1a1424.  A key is `[t, f1, f2, f3, f4, f5, dword]` at +0x00/+0x04/+0x08/+0x0c/
+0x28/+0x2c/+0x30; keys 0 / n+1 / n+2 are copies of key 1 / key n / key n, the first two times are zeroed and the last
two become 65534 / 65535.

| check | command | result |
|---|---|---|
| stores, in order | `node web/tools/test-keyrec.mjs /tmp/tribes-agent/keyrec.json` | **29/29**, 0 differing |
| the array + key arrays byte for byte | `... /tmp/tribes-agent/lightref4.json` | **888/888 bytes** (2x0xf4 minus the two pointer fields, plus 2x208 key bytes) |
| the records as the walk sees them, 6 walks | `... /tmp/tribes-agent/lightref4.json` | **500/500 bytes** each (the fill's own fields) |

The two pointer values are heap addresses, so the check is structural: an 8-byte-aligned fresh block of (n+3)*0x34 bytes
(0x420f798 / 0x420f888, 208 bytes each, 0xf0 apart), and the chain must be the array's own next record (record 0 -> 0x40fcf7c
= base+0xf4, record 1 -> base+2*0xf4 and then 0).

**What the walk sees that the fill does not write** (same capture, fill dump vs walk dump): +0x14/+0x18/+0x1c become the
light's key at time 0 (-192.381/-156.541/884.014 and -538.188/-21.9727/-4.83434 - exactly key 1's second, third and fourth
floats), +0x5c goes 0 -> 1, +0x54/+0x5c/+0x68..+0x6b and a pair of pointers every 0x14 bytes from +0x68 get values, and
**the chain at +0x30 is reversed**: after the fill record 0 points at record 1 and record 1 at 0; by the walk record 1
points at record 0 and record 0 at 0.  Who re-links it is not identified.  The key arrays are untouched.

**The walk's entry as executed is 0x132608, not 0x132606.** `grep "call 0x132606"` finds no site (it is called through a
pointer), and a range hook over 0x1325b4..0x132c02 shows the first address of the walk to run is 0x132608: 0x132606 is a
2-byte `mov eax,eax` pad that never executes.  That is why `re/keyrec.py`'s 0x132606 hook never fired in 17 s.  The walk
does run from vt 17.135 (scene 1's first frame), ctx = 0x40fcbf8.

**`web/js/render/walk.js` ports the walk's frame-level part and the light loop; both are exact against the capture.**

| what | ported from | check |
|---|---|---|
| projection constants | 0x13274b..0x1327c4 | centre 160/100, clamps 319.5/199.5, focals 238.532/198.778 = the frame's own |
| row table 0x1c4cf0 | 0x132652..0x13268e | 200 rows of 640 bytes from 0x408a5f8 ([ctx+4], 2*[ctx+0x2c]) |
| light loop | 0x13284f..0x1329a9 | **94/94 records**: x, y, +0x4c, +0x50, bucket, kind - 0 differing bits |
| projection 0x14c718 | 0x14c71f..0x14c77a | re-run on the captured view-space values: max abs dx = max abs dy = 0 |
| bucket split 0x14c5b8 | 0x14c5bf..0x14c616 | ported (node's own +0x4 bucket, chains reversed), not yet exercised by a check |

The constants: [ctx+0x24] and [ctx+0x28] are loaded with `fild`, i.e. they are **integers** (320 and 200 - read as floats
they look like denormals, which is how the first probe dump came out wrong); centreX = 0.5*width (0x1a1400), centreY =
0.5*height (0x1a13fc), maxX = width-0.5 (0x1a13e0), maxY = height-0.5 (0x1a13dc), focalX/Y = [ctx+0x38]/[ctx+0x3c]
(0x1a13f4/0x1a13f8), from the doubles 0x191104 = 0.5, 0x19110c = 2.0 and 0x191114 = -0.5 in rc/flat.bin.  The light loop
then: position (+0x14..+0x1c) through the view matrix at [ctx+0xa8] (16 floats, column-major by output), the projection
0x14c718 (behind when `w > [0x1a1404]` fails; ax = vx*fx and ay = vy*fy are stored float32 first), +0x44/+0x48 = the
projected x/y, +0x4c = fx*[0x1a1464]/w, +0x50 = fy*[0x1a1464]/w ([0x1a1464] = 30.0 in this frame), dropped when +0x4c >=
the max-x clamp, and the depth key `(w*[0x19111c] + [rec+0x00] + [0x1a1498]) * [0x1a149c]` (3.0, 0.0, 200.0) folded to
10 bits.

**Probe pitfalls this session.** A code hook fires *before* its instruction, so at 0x13298f (the light loop's insert)
`ebx` already holds the depth key's bits and the record has to be read from `[ecx+4]` - reading `[ebx+0x14]` raised
`UC_ERR_READ_UNMAPPED` and killed the run; the probe now guards every hook.  A probe that reads a memory value it did not
check is a probe that stops the emulation: guard, print once, continue.

**Still replayed, i.e. what "the frames come from the scene data" still needs:** the camera 0x1312d4 and the eleven
begin-frame resets (0x144378..0x1494dc), the 0x358 loop (0x1327ce: three negated floats into 0x1c5d00..0x1c5d08, then
0x14c3d0), the 0x1c0/0x138 object phases (the scene loop functions such as 0x119338, which build the 0x1c2c30 bucket
table and insert the object nodes), the particle list (0x1a1490/0x1a1494, kind 2 -> 0x116ae4), the flare draw 0x129808
(kind 1 records whose +0x2c has bit 0 set, with [0x194304] as the switch), and the chain walk 0x132a73 itself (buckets
0x3ff down to 0, stamp check at 0x132aef, the kind switch at 0x132af8 - already ported as `objectkind.js` for the object
case - and the list's own nodes at 0x132aa7, dispatched on [node] in {1, 2}).

Commands: `~/venv/bin/python -I re/lightref.py 19.0 /tmp/tribes-agent/lightref4.json` (~3.5 min wall, dumps the fill at
0x12d4e3, the first six walks at 0x132608 and every light insert at 0x13298f); `~/venv/bin/python -I re/keyrec.py 17.0
/tmp/tribes-agent/keyrec.json` (~170 s, store log); `node web/tools/test-keyrec.mjs` and `node web/tools/test-walk.mjs` on
those files; `node web/tools/test-exp.mjs /tmp/tribes-agent/uexp2` after
`~/venv/bin/python -I re/uexpref2.py /tmp/tribes-agent/uexp2 SCENE1.EXP ... CREDS.EXP` (14 entries, END0.EXP is not in
the archive).  Not pushed; `re/rc/x86js.py` and `re/rc/js/tribes.gen.mjs` stay uncommitted on purpose.

## Session 50 (2026-12-09) - the chain walk's order, exact on 3 frames (1309 / 1307 / 1307 visits)

**The chain phase 0x132a73..0x132bf2 is ported (`web/js/render/walk.js`: `chainWalk`) and reproduces a frame's draw
order exactly.** It merges two streams by 10-bit depth bucket, highest first:

* the **bucket table** 0x1c3cf0 (0x400 heads, built by 0x14c5b8 from 0x1c2c30): the object nodes,
  `{ +0 = the object's context, +4 = its bucket, +8 = next in 0x1c2c30, +0xc = next in the bucket chain }`;
* the **sorted list** whose head is the walk's `[esp+0xac]` - the light and particle nodes this function inserts,
  `{ +0 = the kind (1 light, 2 particle), +4 = the object record, +8 = the bucket, +0xc = next }`.

For bucket index i = 0x3ff down: while `i >= headBucket` (the list head's bucket at +8, read as 0 when the list is
empty, 0x132a83) drain object bucket i (0x132ad5), each node skipped unless its context's stamp at +0x20 is the current
frame (0x132aef) and dispatched through the kind at [ctx+0x6c]; otherwise take one list node (0x132aa7) and follow
+0xc (0x132be1).  When i goes negative the first arm can no longer fire, so the rest of the list is drained there - the
`test esi,esi` / `jl` at 0x132ad5 is what makes that happen (esi = i*4 goes to -4).  The last entry of that state has an
empty head, draws nothing and leaves (0x132ab0); the port reports it as a visit with `node: null` so the log matches.

This is the merge that decides which writer covers which, so it is the composition frame.js needs.  The leaves are not
ported and `chainWalk` reports visits instead of painting them: kind 1 goes to the flare draw 0x129808 (gated by
[0x194304] and bit 0 of the record's +0x2c, 0x132ba1..0x132bcb) and kind 2 to 0x116ae4 (0x132bd2); anything else draws
nothing (0x132b16 / 0x132bb8).

**Measured.** `re/chainref.py` hooks 0x132a73 and dumps, for the first three walks, the two tables, every node's fields,
the head and the visit order - one hook per bucket drained (0x132ad9), per object node visited (0x132ae7, *before* the
stamp test, so the port reports `drawn` rather than dropping the node) and per list node (0x132aa7).  Scene 1:

| frame | visits | of which buckets | object nodes | list nodes |
|---|---|---|---|---|
| vt 17.1417, stamp 4 | 1309 | 1024 | 282 of 284 nodes | 3 |
| vt 17.1774, stamp 8 | 1307 | 1024 | 280 of 282 | 3 |
| vt 17.2132, stamp 0xc | 1307 | 1024 | 280 of 282 | 3 |

`node web/tools/test-chain.mjs /tmp/tribes-agent/chain2.json`: **3/3 walks visit the nodes in exactly the original's
order, 0 differing**.  Not checked: `bucketSplit` (0x14c5b8) itself - the port has it, but the probe did not keep each
node's +8 (the 0x1c2c30 successor), so the table it produces is the capture's input rather than the port's output; and
the flare/particle draws.

**Probe bug worth remembering:** at 0x132ad9 `esi` is the bucket index *times four*, a value, and the first version of
the probe passed it to `u32()` - i.e. read memory *at* that address.  Since emucore maps 0..0x40000000, address 0xffc
is mapped and zero, so every bucket visit logged index 0 and the dump looked self-consistent.  `u32()` is for addresses;
registers that hold values must not go through it.

Commands: `~/venv/bin/python -I re/chainref.py 18.0 /tmp/tribes-agent/chain2.json` (~3 min wall); `node
web/tools/test-chain.mjs /tmp/tribes-agent/chain2.json`.  Not pushed; `re/rc/x86js.py` and `re/rc/js/tribes.gen.mjs`
stay uncommitted on purpose.

## Session 51 (2026-12-09) - bucket split, the particle path, and the driver that calls the walk

**1. 0x14c5b8 exact.** The bucket split clears 0x1c3cf0 (0x14c5bf) and then, for each of the 0x400 chains at 0x1c2c30,
pushes every node onto *its own* bucket's head (0x14c5e4..0x14c5f8) - so the bucket chains come out reversed, and each
node's +0xc is rewritten.  The probe now keeps each node's +0x8 (its 0x1c2c30 successor, which the split reads at
0x14c5eb), so `test-chain.mjs` rebuilds those chains and runs the port's `bucketSplit` over them: **3 frames, all 1024
chains identical** (282 / 280 / 280 object nodes), 0 differing.  The visit logs still match (1309 / 1307 / 1307).

**2. The particle path.** There are particles in the demo after all - [0x1a1490] is 0 for every walk of scene 1 and for
most of the run, but `re/scanparts.py` (75 s, 961 frames) found one: **vt 35.340..44.289 has exactly 1**, in the middle
of scene 1, so it is the only particle in the whole demo (the scan ran to vt 75; later frames were not scanned).

Ported `0x1329af` (`particleNode`): the record's +0x28/+0x2c/+0x30 through the frame matrix's third row, the same
`(w*3 + [rec] + [0x1a1498]) * [0x1a149c]` depth key and 10-bit fold as the lights, kind 2, record at +0x4, bucket at +0x8.
The insertion `0x1325b4` (`insertNode`) is shared with the lights: descending by bucket and **stable** - an equal bucket
goes *after* the nodes already there (`jge` at 0x1325c8 sends equals into the scan, and the scan stops at the first next
whose bucket the new node does not beat).

Ported `0x116ae4` (`web/js/render/billboard.js`, `billboardVertices`): the record is a point cloud (+0x88 count, +0x8c
vertices of 0x1c bytes, +0x94 pixel base, +0x98 the sprite size N = 3 or 5 selecting 0x129a98 / 0x129b6f, +0x9c the
mode).  Each vertex takes the matrix's three rows; `w <= [0x1a1404]` drops it; otherwise
`sx = fistp(focalX*X*float32(1/w) + centreX)` and `sy = fistp(focalY*float32(Y)*float32(1/w) + centreY)`, with X left in
extended precision, the reciprocal and Y narrowed to float32 by stores the original does mid-expression (0x116c1d,
0x116c3f), and `fistp` rounding **half to even** (the default control word - 0x11338e is the *truncate* helper, used only
for the row).  Clipped to 0..width-N / 0..height-N (0x116b4c, 0x116b60), then blitted with (x, y, 640, base); mode 2
adds 2*N^2*round(+0x18) to the base (0x116d97..0x116dbc).

**Measured.** `re/partref.py 37.0` captures three walks of that particle (9569 vertices each, size 3, mode 0x6f) with
every vertex iteration, the ints the projection stored, the narrowed reciprocal and Y, and every blitter call
(8154 / 8154 / 8199).  `node web/tools/test-part.mjs`: **3 frames, all 9569 vertices re-projected and clipped with 0
differing x/y, all 24507 blitter calls identical** (x, y, row bytes 640, pixel base), the node's bucket 805 against the
original's 805, and the list [2:805, 1:802, 1:800] reproduced from the original's buckets by `insertNode`.

**3. 0x119338 is the frame driver, not the scene loop.** It advances the clock
(`t = [0x19437c] * ([0x1a1288] * float32 0.01)`, stored float32 at [0x1a122c]), skips the frame when `t >= [0x1a1484] -
0.5`, chains the 0xf4 records onto [0x1a1460] (0x119413), runs the particles (0x1167d8), the 0x358 records (0x130434,
stride 0x358) and the objects (0x13110c, stride 0xf4), **calls the walk at 0x1194c7** (`eax = [0x1a13e8]`, `edx = 0`),
then the palette fade (0x132e82) and the scene's update 0x1154d7.  So the walk's "no call site" is resolved: 0x1194c7.
The object bucket table is not filled here: 0x13110c is the per-object animation/transform phase (it interpolates
+0x14/+0x18/+0x1c at 0x130fd0, calls the kind's function through [0x1a145c] + kind*0x4d and applies a matrix to the
position); whatever builds 0x1c2c30 lives behind that call and the kind's draw.

Ported the driver's own arithmetic (`web/js/render/driver.js`): `sceneTime`, `framePending`, `fadeLevelRaw`.
`node web/tools/test-driver.mjs` on `re/drivref.py`'s 120 frames: **clock 120/120 bit-exact** (1.3199999332427979 etc -
the multiply uses the *float32* 0.01, which is why the double does not reproduce it), **pending 120/120**, **fade raw
77/77**.  The mirror `if level > 0xff: level = 0x1fe - level` and the clamp at 0 are **not ported**: the original hands
0x132e82 0 for every frame whose raw level is above 0xff (198..238 at vt 23.5), the listing's arithmetic would give 312,
and the region 0x11957c..0x119588 does not disassemble consistently - read, not measured.

Commands: `~/venv/bin/python -I re/scanparts.py 75 /tmp/tribes-agent/parts.json` (~2 min), `re/partref.py 37.0 OUT`
(~2 min), `re/drivref.py 24 OUT` (~40 s), `node web/tools/test-{chain,part,driver}.mjs CAPTURE.json`.

## Session 52 (2026-12-09) - who fills 0x1c2c30, and what 0x13110c actually does on scene 1

**The table's filler is inside the walk, not the object phase.** `re/objref.py` hooks every store into 0x1c2c30..0x1c3c30
and summarises by instruction pointer (25 s): three writers, `0x12e060` (142336 = 1024 x the frame count), `0x12e0c2`
(36859 = the insertions) and `0x11ac8b` (1024, once).  Reading them:

* **0x12e058** (`clearObjectTable`) is called by the walk itself at **0x132634**, before the camera 0x1312d4: it zeroes the
  0x400 heads (0x12e060, 0x1c2c30..0x1c3c2c) and resets the node arena `[0x1c3c30] = [0x1c3c34]`.
* **0x12e07c** (`insertObjectNode`) is the only insert, called once from **0x15ad14** inside the scene loop 0x15abcc:
  `eax` = the object's depth key, `edx` = the payload.  bucket = key & 0x3ff (0x12e08b), depth = `sar 10` (0x12e088),
  node = 16 bytes from the arena `{+0 payload, +4 depth, +8 the bucket's old head}` pushed onto the head (0x12e0c2), and
  [0x195e78] / [0x195e74] track the max / min depth (globals: at vt 17.1 they read 256..808 while that frame's own
  inserts span 797..808).
* The key at 0x15acfb..0x15ad14 is the object's depth through the same `not` / `or 0x80000000` fold (0x15ad01..0x15ad0a)
  followed by **`shr 0xc`** (logical, 0x15ad0f) - unlike the light loop's `sar 22` - so the table's bucket is bits 12..21
  of the folded depth and the node's +0x4 is bits 22..31.  That is why 0x1c2c30 has 106..111 non-empty heads while the
  split's 0x1c3cf0 has only 12: the split re-buckets by the node's +0x4.

Ported in `web/js/render/objtable.js` (`clearObjectTable`, `insertObjectNode`, `objectKey`).  `re/fillref.py` dumps a
frame's insert sequence and the table 0x14c5b8 then reads; `node web/tools/test-objtable.mjs` replays it:
**3 frames, 282 / 280 / 280 inserts reproduce all 1024 heads and every node (payload, depth, next) exactly, and the
arena end matches (0x40e9430 / 0x40e9410 / 0x40e9410), 0 differing.**  Not checked: where 0x15abcc gets the depth from.

**0x13110c on scene 1 returns before it does anything.** `re/objref.py` also dumps each call: 60 calls, all on the two
0xf4 records (0x40fce88, 0x40fcf7c), all with kind = -1 (the high half of +0xf0), and every one leaves +0x14/+0x18/+0x1c,
the local copy +0xa0..+0xa8 and the stamp +0x6c unchanged - i.e. they all take the early return at 0x13111d (`[obj+0x6c]
== time`).  The listing's work (0x130fd0's animation, the +0xa0 copy, the kind's model matrix at [0x1a145c] + kind*0x4d,
+0x45 -> +0x2e8..+0x320) **never ran in the captured window**, so there is nothing to port against.  The probe's own
`time` is wrong (it reads [esp+0x18] at the hook, but a code hook fires before the pushes, so the argument is at
[esp+4]), which is why the capture shows denormals there; that has to be fixed before a port of this phase can be
checked, and the animation 0x130fd0 must be captured with it.

**The fade's argument is 0 in every captured frame.** Two probes agree: `re/drivref.py` reads [esp+8] at 0x11954e (the
truncated level: 198 at vt 23.48, growing by 12..14 per frame) and the argument 0x132e82 is handed at 0x119588, which is
**0**; `re/fillref.py` hooks 0x132e82 directly for vt 23..25 and sees eax = 0 in all 60 calls while [0x194380] runs
818..900 against a start of 765.  So the palette fade is not driven by the raw level in the way the listing suggests; the
port keeps `fadeLevelRaw` (measured) and nothing beyond it.  (fillref's own `raw` column is a bug - `i32()` on a value
instead of an address - so drivref's numbers are the ones to trust.)

## Session 53 (2026-12-09) - the animation 0x130fd0, and where an object's depth comes from

**The probe's time argument was the bug.** `re/objref.py` hooked 0x13110c and read `[esp+0x18]`, but a Unicorn code hook
fires *before* the instruction, so at 0x13110c `esp` still points at the return address: the argument is at **[esp+4]**.
Inside the body `[esp+0x18]` is right only after `push ebx / push edx / sub esp,0xc`.  With the fix the captured times
are 0.0, 0.48, 0.84, ... (the frame time [0x1a1488]) instead of denormals.

**The object phase now does its work on scene 1.** Of the 60 captured calls, **56 have `[obj+0x6c] != time`** and take
the full path: they call 0x130fd0 (which stamps +0x6c with the time at 0x1310fa) and copy +0x14/+0x18/+0x1c
to +0xa0/+0xa4/+0xa8 - **56/56 copies equal the captured +0xa0**.  Both records are kind -1 (the high half of +0xf0),
so 0x131157 jumps over the model-matrix block and the position stays what the animation wrote.  The other 4 calls are
the ones where the animation already ran at that time.

**0x130fd0 is the position track, and it is Hermite.** After 0x12f90c finds the key pair and the factor
`(time - key[i].t) / (key[i+1].t - key[i].t)` (extended x87 division, 0x12f9b0..), the routine evaluates key i's
position (+0x4) and out tangent (+0x1c), key i+1's in tangent (+0x10) and position (+0x4), with four coefficients built
from [0x19109c] = 2, [0x1910a0] = 3 and [0x1910a4] = -2 (dumped with the tracks):
`h0 = -2t^3 + 3t^2`, `h1 = 2t^3 - 3t^2 + 1`, `h2 = t^3 - 2t^2 + t`, `h3 = t^3 - t^2`.  The fourth is the one the
listing is easy to get wrong: 0x131097 is `fsubrp` against the *t^3* slot, and the stored value at 0x13109b is
`t^3 - t^2` (measured; a port that follows the literal operand order gets `t^2 - t^3` and every nonzero h3 changes
sign).  The stores at 0x13105a/0x13107d/0x13108d/0x13109b narrow all four to float32, and the position stores
(0x1310aa/0x1310d3/0x1310fd) narrow the three coordinates.

Ported as `web/js/render/anim.js` `trackWeights` + `trackPosition`.  `re/objref.py` also dumps the four coefficients at
0x13109f and the three constants, so `node web/tools/test-animpos.mjs CAPTURE` checks both: on the 21 s capture,
**156 calls, positions 156/156 bit-exact in float32; coefficients 124/156 exact, the other 32 one ULP out (max
1.14e-13) and always h0**.  The cause is the factor: the original divides to 64 bits, the port to 53, and those h0
values sit on a float32 rounding tie.  Every captured key track is a *static pose* (key i and i+1 equal in all 13
fields, tangents zero), so the coefficients are the only part of the evaluation the capture really opens: the
positions would come out right for any weights.

**An object's depth (0x15abcc) is the sum of its three sub-records' view-space z.** `re/depthref.py` hooks 0x15acfb
(where 0x15acf5 stores the depth) and the insert's call site 0x15ad12: 400 keys at vt 17.135.  The routine 0x15a824 keeps
one x87 accumulator from `fld [0x196c74]` (0x15a87c) through the three records at [esi+0x30], [esi+0x34], [esi+0x38],
adding each one's +0x28 at 0x15aa8d (the loop starts at ecx = 2, so +0x38 first); at 0x15ace9 it adds [0x196c8c] - which
the caller sets to `[ecx] + [0x1a1498]` at 0x14c59d..0x14c5aa - multiplies by [0x1a149c] (200.0) and stores the float32 at
0x196c88.  `objectDepth` in `objtable.js` replays exactly that; `node web/tools/test-depth.mjs CAPTURE`:
**400/400 depths bit-exact in float32 and 400/400 keys exact**.  The base and the bias are 0 in all 400 (camera at the
origin, [0x1a1498] = 0), so their placement is read from the listing; only the three z values and the 200.0 scale are
exercised.  What is still not ported is the transform that produces each +0x28 (0x15a8ac..0x15a928).

Commands (all regenerate in /tmp/tribes-agent): `~/venv/bin/python -I re/objref.py 21 OUT` (~4 min, hooks every store
into 0x1c2c30 plus five code hooks), `~/venv/bin/python -I re/depthref.py 18.5 OUT` (~40 s),
`re/fillref.py 25 OUT` (~2 min), `node web/tools/test-{animpos,depth}.mjs OUT`.

## Session 54 (2026-12-09) - the depth runs from scene geometry: +0x28 is the vertex stage's own w

**The "not ported" note was wrong: the transform that produces each sub-record's +0x28 is in the same function as the
depth.**  0x15a824 is both stages.  Its loop at 0x15a894 (ecx = 2, 1, 0) takes eax = [esi+ecx*4+0x30], skips the record if
its stamp +0x40 already equals [0x1a13ec] (0x15a8a3), and otherwise runs the vertex stage 0x15a8ac..0x15a92e - the
`projectVertex` already ported in `web/js/render/project.js` - storing the matrix 0x1c61b0's three outputs at +0x18
(0x15a92b), +0x1c (0x15a928) and **+0x28 (0x15a92e)**, then the frustum flags at +0x3c.  On the skip path (0x15aa8d,
`fadd [eax+0x28]`) the same field is added anyway, so the depth accumulator really is the sum of the three records' w,
stamped or not.

**The other half of the function is the insert test.**  0x15aa90 `and edi,[eax+0x3c]` follows every `fadd`, and
0x15aa9c `test edi,edi / jne 0x15ad2c` drops the x87 accumulator (`fstp st(0)`) and advances esi by 0x3c without
reaching 0x15ace9: an object with any vertex outside the frustum gets no depth and is **never inserted**.  After the loop
the [ebx+0x6c] kind nibble picks the per-kind tail (4 -> 0x15aad4, 1 -> 0x15ab54, 2 -> 0x15abca, anything else straight to
0x15ace9); those tails write +0x2c/+0x30, +0x8 and +0x44 and are not ported.

**Measured.**  `re/depthref.py` now also dumps each sub-record's world xyz (+0x00..+0x08), its own +0x3c, +0x40 and the
view matrix 0x1c61b0.  On 400 objects at vt 17.135 (1200 sub-records), `node web/tools/test-depth.mjs` rebuilds every
+0x28 with `projectVertex` and then sums with `objectDepth`: **1200/1200 w bit-exact, 1200/1200 +0x3c reproduced,
400/400 depths bit-exact in float32, 400/400 keys exact, 400/400 objects with a zero AND** - worst |depth difference| 0.
The base and the bias are still 0 in all 400, so only their placement is read from the listing.

Commands: `~/venv/bin/python -I re/depthref.py 18.5 /tmp/tribes-agent/depth4.json` (~40 s, now needs the matrix), then
`node web/tools/test-depth.mjs /tmp/tribes-agent/depth4.json`.  The dump format changed, so an older capture (no `mat`)
no longer loads.

Still open: the kind tails above (they rewrite +0x2c/+0x30, +0x8 and +0x44 for kinds 4/1/2) and a moving-pose capture for
the Hermite weights.

## Session 55 (2026-12-09) - the shade tails, the forced moving track and the forced level+affine entry

**A 252 s sweep of the whole production settles what the demo never does.**  `re/sweep2.py 252 OUT` (~21 min of
emulation, every drawing entry + the object loop + 0x130fd0 hooked) reports: 1,570,161 calls to 0x131f80, 1,026,264 to
0x132118, 40,357 to 0x1322ac, 2,512 to 0x1325b4, **0 to 0x132038 / 0x13236c / 0x132408 / 0x132490 / 0x132518 /
0x13220e**; object material kinds only 1 (3,189,935 objects), 3 (3,612,224) and 3-with-`[ctx+0x10]` (98,182); and of
4,313 animation calls at 0x130fd0, **none has a key pair whose pose (fields 1..12) differs** - every position track in
the demo is a static pose.  (A first version compared the raw records and counted two "moving" pairs at vt 17.135; they
differ only in the time field, which is the 65534 sentinel.)

**0x15a824's tails: three records, not four.**  The loop that visits `[obj+0x38]`, `[obj+0x34]`, `[obj+0x30]` also
loads `[obj+0x2c]` on its last pass, but the load at 0x15ab48 runs before `dec ecx` and `jns` with ecx already 0, so it
is discarded - a first kind-4 capture showed exactly that (the `[obj+0x2c]` record's +0x48 never stamped).  The three
tails are in `web/js/render/objshade.js` together with the plane test 0x15a83a that decides whether the object runs at
all: `[ctx+0x6b] & 1 == 0` and a non-negative `((record[+0x30] - camera) . normal)` sends it home at 0x15ad19 before any
tail, depth or insert.

Measured with `re/tailsref.py` (per object: the records, normals, lights, matrix, constants, and the fields after):

| capture | kind | objects | early exits | exact |
|---|---|---|---|---|
| scene 1, vt 18.0 | 1 | 174 | 91 | **174/174** |
| scene 1, vt 18.0 | 3 (no tail) | 226 | 118 | **226/226** |
| same window, kind byte forced to 4 | 4 | 120 | 60 | **120/120** |
| same window, kind byte forced to 2 | 2 | 120 | 60 | **120/120** |

Kind 1 needed the plane test to fit at all (the first attempt gave 83/174 because the early-exit objects keep their +0x8);
kind 4's stores put the *first* matrix output at +0x30 and the second at +0x2c (the x87 stack holds them the other way up
when 0x15ab3f/0x15ab42 pop), and its scale/bias are [0x196c78] = 127.0 and [0x196c7c] = 128.0.  Kind 2's term is
`dot * (0.5*f) * (3 - d2*f*f)` with `f` the table approximation of 1/sqrt(d2) built at 0x15ac3e..0x15ac73 from
[0x195a0c]'s 128 bytes (dumped: 6a 67 64 62 ...), then `* [ctx+0x9d]` and an unsigned clamp by `[ctx+0xa5]` - exact on all
120 forced objects, so the table and the bit tricks are right.

**The moving track is forced, and the four-term assignment is now measured.**  Since no production track moves,
`re/objref.py SECS OUT FROM_VT 40` overwrites the two key records at the 0x130fd0 entry (positions, both tangents, and the
next key's time to 2*time so the factor is 1/2) and dumps the pair *after* the patch.  First attempts read the wrong pair:
with patched times, 0x12f90c's keySearch can settle on the next key, so the probe now dumps the pair keySearch chose
(0x131009, index in 0x1c3c98).  Result on the 40 forced calls: **40/40 positions and 40/40 coefficient sets bit-exact in
float32** - a t = 1/2 case with weights 0.5, 0.5, 0.125, -0.125 and the four key fields each matching their term.
Calls after the first patch are marked `contaminated` (tracks are shared) and left out of the plain statistics; the plain
capture from Session 53 still gives 156/156 positions and 124/156 coefficient sets exact.

**The level+affine entry 0x132038 is forced the same way.**  The walk calls it only for a kind-1 material whose `[ctx]`
is non-zero (0x132b29), and the production has none, so `re/dispref.py SECS OUT FROM_VT force` writes 1 into that dword
just before the test.  The frame at vt 23.01 then makes 262 entry calls (87 of them 0x132038, 110 perspective, 63
affine, 2 insert) and `node web/tools/test-dispatch.mjs` reports **0 differing over 280 draw calls** and the entry choice
exact, so the path is checked on real lists.  The other four unused entries (0x13236c, 0x132408, 0x132490, 0x132518)
stay unexercised; 0x13220e is dead code.

Commands: `re/sweep2.py 252 OUT` (whole production, ~21 min), `re/tailsref.py 19 OUT 18.0 400` and
`... 18.0 120 4` / `... 18.0 120 2`, `re/objref.py 21 OUT 17.0 40`, `re/dispref.py 22.5 OUT 21.0 1`, then
`node web/tools/test-shade.mjs OUT`, `node web/tools/test-animpos.mjs OUT`, `node web/tools/test-dispatch.mjs OUT`.

## Session 56 (2026-12-09) - the model-matrix block, the object stage as a builder, and the four remaining entries

**The four dispatch entries the production never reaches are now checked on real lists.**  The walk's switch at
0x132afa reads `dl = [material+0x6c]` and picks: 1 -> `[material] ? 0x132038 : 0x131f80`, 2 -> `[material] ?
0x132408 : 0x132490`, 3..4 -> `[material+0x10] ? 0x1322ac : 0x132118`, 0x12 -> 0x132518, 0x23/0x24 -> 0x13236c, nothing
else.  `re/dispref.py` gained a `kind_force` (`0x12 | 0x23 | 0x24 | 2 | 2z`, where `2z` also zeroes `[material]` so the
kind-2 test goes the 0x132490 way) that rewrites those bytes at 0x132afa; the lists, vertex records and projection
constants are the frame's own.  Five runs at vt 23.01:

| forced kind | entry calls | on the forced entry | draw calls | differing |
|---|---|---|---|---|
| 0x12 | 261 | 0x132518 x259 | 279 | **0** |
| 0x23 | 261 | 0x13236c x259 | 279 | **0** |
| 0x24 | 262 | 0x13236c x260 | 280 | **0** |
| 2 | 261 | 0x132408 x172, 0x132490 x87 | 279 | **0** |
| 2, `[material]` zeroed | 262 | 0x132490 x260 | 280 | **0** |

`node web/tools/test-dispatch.mjs` reports ALL EXACT on all five.  Only 0x13220e (byte-immediate) stays dead code.
A first attempt crashed with `IndexError` because the probe's `state` list had one slot and the forced-switch counter
wrote `state[1]`; widened to `[0, 0]`.

**The model-matrix block 0x131157..0x131224 never runs in the production.**  `re/modelref.py` (new) hooks 0x13110c and
counts the class word `[obj+0xf0] >> 16`: **732 object phases over vt 15..40, every one -1**, which takes the `je
0x131227` at 0x131157.  The 11-slot table at 0x1a145c (stride 0x4d) does exist and each slot's `+0x49` update points at
the same function, 0x130434 - the per-class animation, a kilobyte of key evaluation that is *not* ported; `modelmat.js`
takes it as a callback.  Forcing the class word (`re/modelref.py SECS OUT FROM_VT MAX 1`) makes the block run on the
frame's own objects: 20 phases, **20/20 positions bit-exact in float32** (`test-modelmat.mjs`), rebuilding each from the
captured pre-transform copy +0xa0..+0xa8 and the matrix 0x130434 leaves at `[slot+0x45]+0x2e8`.  The sums are done in
double-double (dd.js) because the x87 keeps 64 bits and a plain double can round.

**0x15a824 is now a builder, not a replay.**  `web/js/render/scene.js` `buildObjectNodes(objects, frame)` runs the
object pass: plane test, vertex stage, the frustum AND, the material tail, the depth over the three w's
(last record first), its key and the insert.  What it does not derive is the object list itself (world position, three
vertex records, material) - that is the scene's instancing, unported - so the caller passes the list.
`re/tailsref.py` now also dumps each pass's finished table, and `node web/tools/test-scene.mjs` replays every pass the
capture holds: **8 passes at vt 17.9, 112 objects, 58 insertions, 0 keys differ, 0 of 8192 bucket chains differ, 448/448
object fields equal, no arena/count mismatch**; single passes at 17.62, 18.52 and 60.02 are exact too.

The three bugs the first runs found, in case they come up again:
- `tailsref.py`'s table dump ignored FROM_VT and dumped the run's very first call (vt 17.13, 6 nodes).
- One table per call only makes sense when the call found the table empty: the walk clears 0x1c2c30 once per *frame*,
  so later calls' heads point into nodes earlier calls inserted.  60 tables gave 4073 differing chains until the dump
  was restricted to passes whose node count equals their own insert count.
- `test-scene.mjs` read the dumped matrix big-endian (the hex is in memory order) and read the constants as hex when
  they are decimal dwords; the first run inserted 4 of the original's 8 objects and every flag word was garbage.

Commands: `re/dispref.py 22.5 OUT 21.0 0x12|0x23|0x24|2|2z`, `re/modelref.py 19 OUT 17.0 20 1`, `re/tailsref.py 18.7
OUT 17.9 6000`, then `node web/tools/test-dispatch.mjs OUT`, `node web/tools/test-modelmat.mjs OUT`,
`node web/tools/test-scene.mjs OUT`.

## Session 56b (2026-12-09) - the class animation, scoped

`re/classref.py` (new) forces a class onto the frame's objects (the same [obj+0xf0] rewrite as `modelref.py`) and dumps
**every stage of 0x130434**: the record's key array around [this+0x248], the caller's whole 0xdc-byte stack frame and the
matrix at +0x2e8 after each call boundary (0x130465 seek, 0x1304b1 / 0x1304f4 / 0x130565 the three slerps, 0x130591
quat->matrix, 0x13059f the scalar track, 0x1305d7 the scale track, 0x13072d the translation stores, 0x130820 the end).
40 calls at vt 17.0-18.4 captured.

What the listing shows it is: not one block but the class animation engine, and most of its helpers are already ported.
0x12f180 (slerp), 0x12f90c (key search) and 0x134aa0 (quat->basis) are anim.js, verified in Session 52; 0x1339b0
(mesh matrix) and 0x13416c (inverse) are exp.js `meshMatrix` / `matrixInverse`; 0x1334dc is an identity fill and 0x13354c
a transpose, both in matrix.js's shape.  Still to port for it: 0x1300f8 (its own key search over the 16-float records at
+0x214, fraction into +0x25c - the same bracket logic as `keySearch` with a 0x40 stride), 0x12fa88 (a second key search
over the 9-float records at +0x21c, index +0x240), 0x12fbb8 (a vertex morph over `[this+0x10]` vertices, blending the
0x358-byte morph records of the two keys), and 0x130434's own 0x400 bytes (three slerps with a scaled third fraction, the
translation from [this+0x210] at index [0x1c3c98], then 0x1334dc / 0x133b2c / 0x1339b0 / 0x13416c composition).

A first run dumped nothing: the hooks had been wrapped twice (`probe(stage(...))` inside the `probe(fn)` registration),
so every callback raised `run() missing 3 required positional arguments` and the entries were skipped silently.  The
capture is the reference for the port; the port itself is not written yet.

## Session 57 (2026-12-09) - the class animation's key searches

Two of the pieces 0x130434 needs are ported and measured: **0x1300f8** (`web/js/render/classanim.js` `classSeek`) and
**0x12fa88** (`trackSearch`).

0x1300f8 is the bracket search over the class's 0x40-stride key records: `while key[i].time > t: i--`,
`while key[i+1].time < t: i++`, then - only when the index moved - `0x134ce4` (a plain 4-float copy, its `ret 0x14`
noted against a putter/effect name that misled at first) caches key[i]+0x04 at +0x220 and key[i]+0x44 at +0x230, and the
*truncated* key times go to +0x254/+0x258 with their difference at +0x250 (0x11338e = round-to-trunc then `frndint`).
The fraction `(t - t0)/span` lands in +0x25c.  The wrap branch (bit 2 of +0x29) is `fmod(t, key[count].time)` - 0x140c42 is
the x87 `fprem` loop, not a libm call.

0x12fa88 is the same search over the 9-float records (+0x21c, count +0x20c, index +0x240) but with two surprises:
the forward loop's second compare (`fild [ecx+esi]`, 0x12fb1f) adds the base pointer a second time and reads
`rec + 2*recs + 9i + 9`, and the divisor (0x12fb70..0x12fb87) is the integer difference of the two times' IEEE bit
patterns.  The port does the evident intent and says so; neither path is reached in the demo (every class track has
count 0).

Capturing this needed two fixes to `re/classref.py`:
- the hooks had been double wrapped (`probe(stage(...))` passed into `probe(fn)`), so every callback raised
  `run() missing 3 required positional arguments` and the run reported 0 rows - the "empty capture" of Session 56b;
- the time had to be forced to exercise the search at all: the production calls the class animation with t = 0 every
  frame, so the index never moves and only the fraction's arithmetic is testable.  `CTIME=` in the environment rewrites
  the stack argument at 0x130434's entry; the routine's own arg layout is (time, this) - `[esp+4]` is the time and
  `[esp+8]` the record, which is the reverse of what the first probes assumed.

Results: `node web/tools/test-classseek.mjs /tmp/tribes-agent/d_{3.7,11.2,27.5,45.9,0}.json` ->
**50 class animations, 350/350 fields (index, span, t0, t1, fraction, both quaternions) bit-exact; 1000/1000 0x12fa88
calls agree** (all on the count-0 path).  The test itself had two bugs worth remembering: +0x254/+0x258 are integers
(`fistp`) while +0x250/+0x25c are float bits, and the comparison has to be against the *post-call* stage dump, not the
row's pre-state.

Still to port for 0x130434: 0x12fbb8 (the per-vertex morph, next), then the routine's own three slerps, the translation
and the 0x1334dc/0x133b2c/0x1339b0/0x13416c composition.

## Session 58 (2026-12-10) - the morph 0x12fbb8 and the rest of 0x130434

**The morph is dead in the production, twice over.**  `0x12fbb8` is called only from `0x1305b8`, behind
`if (0x12fa88(this, time) != 0)`, and every 0x358 record the scene builds has a 0-count track, so the search returns 0.
It also reads each blended mesh's `+0xc` as the 6-float source array, and the loader never writes that field: at
vt 18.5 all 32 meshes of scene 1 have `+0xc = 0` (dumped in `re/morphref.py`).  So the capture drives the routine
itself: run the demo to 18.5 s, then call `0x12fbb8` from a scratch stack with `EAX` = a copy of a real mesh record,
`[0x1a1444]` pointed at two more copies whose `+0xc` points at their own `+0x210` array, and a fabricated 2-record
track.  `re/morphprobe.py` is the diagnostic that got the call convention right.

**The quirk that cost the most time: the track's stride is 9 bytes, not 9 floats.**  `0x12fbf2` does
`lea eax,[edx*8]` then `add eax,edx` and uses the result *unscaled* as a byte offset into the record array
(`0x12fbfb: imul eax,DWORD PTR [edi+eax*1+0x4],0x358`), so the second tag is read at `records + 9*(i+1) + 4`.  With the
tags 36 bytes apart (the evident intent) the routine read 0 twice, resolved both records to index 0 and blended each
mesh with itself - the first 48-trial capture showed `dest = A + T` for every `t`, which is what pointed at the
indexing.  The port takes the two meshes from its caller, so the quirk stays in the track search.

Two smaller facts: the fraction is a **float32** (`0x12fc1a` loads a dword), so the port narrows `t` with `Math.fround`
- without that, 14 of 10368 values were 1-4 ulp off in the `t = 0.999` trials only; and the arithmetic needs no
double-double, a plain double per store is exact here (measured with and without dd.js: same values).

Results: `node web/tools/test-morph.mjs /tmp/tribes-agent/morph.json` -> **48 calls, 432 vertices, 10368 values
bit-exact, 0 differ**.

**0x130434 finished: the slerps, the position and the composition.**  Three things had to be read off the code rather
than guessed:

- `0x133b2c(eax=?, ebx=?, edx=?)`: the *output is ebx* (`0x133b4f: mov eax,ebx; call 0x133298` zeroes it) and the
  product is `out = edx * eax`.  Reading it as (a, b, out) made the frame matrices look like outputs; they are inputs
  (`0x1307d4: at268 = esp * basis`, `0x1307e1: basis = (esp+0x40) * basis`, `0x1307f0: at268 = [+0x1a8] * at268`).
- `+0x324` - the `1.0` stored at `0x13070e` next to the position - **is** the basis's last element (`+0x2e8 + 0x3c`).
  Without it the basis's 4th row is zero and a class matrix's row-3 translation never enters the products; with it,
  `0x1307bd`'s `basis = basis * classMatrix` reproduces the original's `-659.72, -22.82, 16.89` to the bit.
- The class update (`[slot+0x49]`) **also rewrites the basis's 4th row**: at the new `classupd` stage (0x1307ab) the
  basis's row 3 holds the record's position (`0.13693, 0.10277, -0.19751, 1` for mesh 0).  It is class code, so it stays
  a callback; the test feeds the captured post-update basis instead.  The same stage shows the class slot matrix
  (`[0x1a145c] + cls*0x4d + 5`) after its update, which is what the test uses as the branch's input.
- `re/classref.py` was widened for this: keys of 28 floats (the second slerp reads `key+0x60..0x6c`, i.e. into the next
  record), the 52-float `+0x210` array (four 13-float position keys), `+0x1e8`/`+0x1f4`, `+0x352`/`+0x354`, the class
  slot, `+0x268`/`+0x1a8`/`+0x2a8` at every stage, the stage at 0x1307ab, and the four constants (`[0x191058]` = 2 as a
  double, `[0x191060]` = 2, `[0x191064]` = 3, `[0x191068]` = -2).

Results: `CTIME=11.2 ~/venv/bin/python -I re/classref.py 18.0 m3.json 17.0 1 6`, then
`node web/tools/test-meshanim.mjs m3.json` -> **3 records, 188 of 201 values bit-exact**: the three slerp outputs, both
position slots, the basis and `+0x1a8` are exact in all three, and the 13 differences are all in `+0x2a8` (the inverse,
`exp.js matrixInverse`), 1-2 ulp, because that port accumulates the cofactors in double while 0x13416c keeps them in the
x87.  Two probe notes: `mul4` takes **six** arguments, and calling it with five silently writes nothing (it cost an
hour of looking at all-zero products); and `re/classref.py` still registers the 0x1307ab / 0x130820 hooks twice, which
shows up as duplicated `classupd`/`end` stages with identical contents - harmless, but do not read the duplicates as two
calls.

**Still not ported: the scene instancing.**  `0x12bf83` is mid-body: it is one of the six 0x60-stride stores of the
vertex loop that starts at `0x12bf13` (the transform `exp.js meshVertex` already covers) and continues through the UV
scaling at `0x12c013`.  What `scene.js` still lacks is the *object list*: the 0x1c0 records the fill loop at
`0x12b900`..`0x12c568` builds from the scene struct `0x114f64` returns, and their instancing into the 0x358 meshes.
That is the next piece, and it is not started.

## Session 59 (2026-12-10) - the object fill 0x12b900..0x12c568

The fill is the UEXP -> runtime-record loader: 16 materials of 0xb9 bytes into [0x1a1450], then 32 meshes of 0x358 into
[0x1a1444], both from the same parsed scene struct the setup 0x12b7a0 reads (scenearr.js).  `exp.js` already decodes the
file - and `test-exp.mjs` still passes unchanged (10480 inverse floats, 94338 vertices, 59616 uvs, 20840 k2 floats) - so
`web/js/data/scenefill.js` only lays the decoded values out, plus the data the loader derives.

**The capture has to be taken at the end of the fill, not at the end of the run.**  The first attempt dumped at vt 18
and 2663 values "differed": the per-frame mesh animation rewrites +0x1a8 (identity by then), the 0x2c..0x140 block and
the class fields at 0x240.., so that snapshot is not the fill's output.  `re/fillref.py` now hooks 0x12c56e (the
instruction right after the mesh loop) and dumps on the first fill whose material count is 16 (SCENE1).  Same story for
the vertex buffer: its slots are 0x60 bytes = **24 floats** apart, not 6, so the dump reads 6 floats at each slot and the
comparison takes the first three.

Three things the capture settled:

- **The mesh keys are not chained.**  0x12c261's loop calls 0x134c70 per key, which is a plain normalise (sum of the
  four squares, sqrt, reciprocal, multiply - 0x134c70..0x134cb9), not the object keys' quatMul chain.  `exp.js` runs
  `accumulateQuats` over the mesh keys too, so the port uses a new `rec.k2raw` (taken before exp.js normalises) and
  normalises it itself: that alone was 315 of the 315 remaining differences.
- **+0x1a8 is the identity when the fill ends**, in all 32 meshes of two independent captures, even though the vertex
  pass transforms with the inverse of +0x168 (0x12be8a computes it into the record, 0x12bef8 hands it to the vertex
  loop) - and the t=18 capture has the identity there too.  So the port keeps the inverse local for the transform and
  writes the identity into the record; 0x130434 overwrites +0x1a8 per frame anyway.
- **Triangle records carry no indices.**  0x12c06f..0x12c0e9 writes a material pointer at +0, a 3 at +0x10, three uv
  pointers at +0x24..+0x2c and three vertex pointers at +0x30..+0x38; the file's four dwords are (i0, i1, i2, material)
  and exist only as those pointers.  The test therefore decodes the captured pointers back into indices
  (`(p - base) / stride`) and compares them with the port's `tris`.

Results: `node web/tools/test-fill.mjs /tmp/tribes-agent/fill3.json` -> **16 materials, 32 meshes, 36959 values, 0
differ**, 4326 bytes of pointer fields skipped (the records' +0x8 / +0x18 / +0x24 / +0x4c / +0x210 / +0x214, the
materials' +0x14 / +0x24, the triangles' links).

**One value seemed not reproduced**: the word at +0x356, which holds 0x0020 for mesh 0, 0x0000 for mesh 1,
0x0021 for mesh 2, 0x0003 for mesh 4 ... in both captures (agreement on all 32, at vt 14.93 and at vt 18).  Resolved in
Session 63: 0x12bd47 writes the file's u16 there with `eax = record + 0x168`, so the field *is* the fill's.

Not done, and the reason the request is only half answered: `scene.js` still takes its object list from the capture.
The 0x1c0 object records begin after this range (0x12c56e onward), and the 0x3c records scene.js consumes are produced
by the per-object instancing (0x12bf13's loop and friends), so the chain from the scene struct to the object list is
still two ports short.

## Session 60 (2026-12-10) - 0x13416c checked on its own: it was already exact

Session 59's meshanim run left 13 of 201 values 1-2 ulp out, all in +0x2a8, and I read that as `matrixInverse` being
short of the x87.  It is not.  `re/invref.py` hooks 0x13416c's entry (eax = the source matrix) and its ret at 0x1345fd
(edx is still the output pointer there, so the sixteen floats it wrote can be read), and dumps every distinct
(matrix, inverse) pair the demo produces after the scene load: **27 pairs, x87 control word 0x127f (PC 64)**, and
`node web/tools/test-inv.mjs /tmp/tribes-agent/inv.json` -> **432 of 432 values bit-exact** with the port *as it stood*.

The detour is worth recording because it produced the model and the negative results:

- the routine's reciprocal determinant is `fld1 / fdivrp` then `fstp DWORD [esp+4]` (0x134186..0x1341cc) - rounded to
  float32 - and each element is one `fmul` by it and one float32 store.  A `fxch` before that `fstp` puts the *cofactor*
  on top, which first made me model it as "round the cofactor, keep the reciprocal extended"; that scores 297/432.
- determinant and cofactor sums in double-double: 343/432.  Double determinant with double-double cofactors: 432/432 by
  value but with 56 signed-zero differences (68 values where the original stores +0 and the dd path -0).  Float32 chains:
  258/432.  So the plain double version is not a shortcut, it is the right model - the products of float32 values are
  exact in a double and only the final sum needs one rounding.
- one real bug on the way: `ddMulD(x, b)` takes a scalar and I passed a double-double for `b`, which returned NaN for
  every element.  A dd x dd product (`ddMul`) fixed it; both are gone again now that the model is settled.

The 13 values in test-meshanim are therefore upstream: the products that build +0x268 accumulate in float32 in `mul4`
where the original keeps the x87, and the basis is already 1 ulp out at `basis[1]` (0.9997876286 against 0.9997875690)
before the inverse is called.  Fixing that means changing `mul4` to extended precision and re-checking everything that
uses it (classanim, modelmat, meshanim), which is a separate change.

## Session 61 (2026-12-10) - meshanim wired into the tick and the frame loop

Three connections, none of them arithmetic:

- **0x11946c..0x11948d** is the driver's per-mesh pass (`for edx < [0x1a1470]: 0x130434([0x1a1444] + edx*0x358,
  [0x1a1488])`).  `meshanim.js frameMeshes(meshes, time, k)` is that loop; the routine's own stamp test (0x130442) makes
  it idempotent, so the pass can run every frame unconditionally - both are now measured in
  `web/tools/test-wiring.mjs`.
- **0x13115d**: `modelBlock`'s class update.  All eleven class slots point at 0x130434, so the callback that
  modelmat.js left open has a real default: `classTick(rec, consts)` runs `animateRecord` on the class's own record
  (`eax = [slot+0x45]`).  `obj.tick` still wins when a caller passes one, and a `classRec` is what enables the default.
- **driver.js `animationPhases`** runs 0x11946c then 0x11949d in the driver's order.

The one bug the wiring exposed: `frameMeshes` and the default tick used `CONSTS` without a caller able to fill it, so a
frame would silently animate with zeros for `[0x191058]` / `[0x191060]` / `[0x191064]` / `[0x191068]`.  The constants
are now threaded through `frameMeshes(meshes, time, k)`, `classTick(rec, consts)` and
`animationPhases({..., consts})`, and the test compares the pass against a direct `animateRecord(rec, time, cap.consts)`
call to catch exactly that.

Results: `node web/tools/test-wiring.mjs /tmp/tribes-agent/m3.json` -> **14 pass, 0 fail**.  `test-meshanim` unchanged at
188/13 (the 13 are the products, see Session 60), `test-driver` still needs its capture path (its own argv[2], not
changed here), and `test-modelmat` reports NOTHING CHECKED without a `re/modelref.py` capture.

What is still not wired: `frame.js` paints from the capture's event list, and 0x13110c's own position track (0x131123,
which writes +0x14.. and copies to +0xa0..) is not ported - `animationPhases` therefore only runs the object's class
half, and its caller supplies the position.

## Session 62 (2026-12-10) - the 0x1c0 object records

`0x12c56e..0x12cac6` is the third array the fill builds: [0x1a1474] objects of 0x1c0 bytes at [0x1a1448] - the scene's
instances, which is what was still missing between the loader and the renderer.  `web/js/data/scenefill.js fillObject`
plus `fillScene(...).objects`, and `re/fillref.py` now hooks **0x12cac6** (the instruction after the *object* loop)
instead of the mesh loop's end, so one dump holds all three arrays.

What the record is:

- **+0x04** a 4x4: 0x1334dc writes the identity, then the file's twelve floats fill rows 0-3 columns 0-2, so the stores
  land at +4/+8/+0xc, +0x14/+0x18/+0x1c, +0x24/..., +0x34/... - one skipped slot per row, and +0x40 stays 1.  (My first
  attempt packed them contiguously and the capture showed the first row's 4th slot holding a rotation value: the layout
  is `0x04 + 4k + 4*floor(k/3)`.)
- **+0x84..+0x98** v1 and v2, six floats running together.
- **+0x9c / +0xa0** the position and turn key counts.  The file's two leading dwords are stored here first and then
  overwritten by the counts the arrays are allocated from, so only the later values survive.
- **+0xa4 / +0xa8** the two key arrays: 0x34 and 0x40 stride, the same `count+3` slot scheme, the same 0/0/65534/65535
  sentinels as the mesh keys.  The turn keys get 0x134c70 per key (normalise only) - *not* chained - so exp.js now keeps
  `rec.rotraw` for them exactly as it keeps `rec.k2raw` for the meshes.
- **+0x1ba / +0x1bc**: the file's u16 is stored at `+0x1ba` **after** `add eax,4` (0x12c614), i.e. at +0x1be; +0x1bc is
  `meshCount + object index` (0x12c5e4) - the same `count + i` pattern as the mesh record's +0x356, and the word the
  object phase reads as its class.

Two bugs the comparison caught, both worth recording:

- the u16 offset above (4 bytes out), which the raw dump showed immediately as `obj0+1be: want 255 got 0`;
- **signed zero in `normalizeQuat`**: `r[0] + r[1]` in the double-double result returns +0 for a -0 product, while the
  x87 keeps the sign of `0 * inv`.  SCENE1's second object has -0 components in its turn keys, so four values were
  0x80000000 against 0x00000000.  `c()` now returns `v * inv[0]` when the pair sums to zero, and `test-exp` still
  reports 20840/20840 mesh k2 floats and 2960/2960 object rotation keys.

Results: `node web/tools/test-fill.mjs /tmp/tribes-agent/fill4.json` -> **16 materials, 32 meshes, 7 objects: 40913
values, 0 differ**, 4410 bytes of pointer fields skipped (the object's +0x00 / +0xa4 / +0xa8 join the mesh's and the
material's).  `test-exp` unchanged; `test-meshanim` 188/13 (Session 60); `test-wiring` 14/14.

Still between this and the renderer: the 0x3c records `scene.js` takes are built from these objects by the per-object
instancing (0x12bf13's loop and the transforms around it), so `scene.js` itself still reads its list from the capture.

## Session 63 (2026-12-10) - the +0x356 word: found its writer

Session 59 filed the mesh record's +0x356 as "written 0xffff by the fill (0x12bc18), 0x0020/0x0000/0x0021/... in both
captures, only other writer 0x147d6e, so unreproduced".  That was wrong twice over.  `re/mesh356.py` hooks every memory
write that touches a mesh's +0x356 word during a 16 s run and logs the writing instruction, which settles it:

```
  vt  14.928  pc 0x12bc18  mesh 14  at 0x40f8086  before 0x0000  wrote 0xffff (2 bytes)
  vt  14.928  pc 0x12bd47  mesh 14  at 0x40f8086  before 0xffff  wrote 0x25 (2 bytes)
  ...
32 writes from 0x12bd47 and none from anywhere else: mesh -> value is 0:32 1:0 2:33 3:32 4:3 5:34 6:32 7:6 8:7 9:8
10:9 11:35 12:11 13:36 14:37 15:14 16:38 17:7 18:17 19:18 20:18 21:17 22:21 23:22, and 24..31 keep the 0xffff that
0x12bc18 put there (the parse stream's u16 is 0xffff for those).  Those are exactly the values both captures hold.
```

0x12bd47 is `mov WORD PTR [eax+0x1ee], dx` with `eax` set by `add eax,0x168` at 0x12bd37 - i.e. **record + 0x356**, and
`dx` is `[edx-4]`, the next u16 of the parse stream: the same file u16 the port was putting at +0x1ee.  Two coincidences
hid the mistake:

- `+0x1ee` is **not** a field: it is the high half of the float at `+0x1ec` (mesh 0: dword 0xbfdca21b), and the u16 store
  there is a dead write in the port - `fillMesh` writes `rec.floats[13]` to +0x1ec *after* it, so the byte comparison
  never noticed;
- `+0x356` was skipped in `test-fill.mjs`, so writing 0xffff there also compared clean.

Fix: `dv.setUint16(0x356, rec.u16)` and the +0x1ee store and its comment are gone; the test's special case is gone, so
the word is compared like every other byte.

Result: `node web/tools/test-fill.mjs` -> **16 materials, 32 meshes, 7 objects: 40977 values, 0 differ**, 4346 pointer
bytes skipped (64 more compared than before: the 32 words × 2 bytes).

Also worth keeping: the first version of the probe hooked `UC_HOOK_CODE` over the whole program just to remember EIP,
which slowed the run so much that 16 s of demo had not finished in four minutes.  Reading `EIP` inside the write hook
(`E.ireg('EIP')`) is free and the same run then took a little over two minutes - a memory-write hook alone is cheap, a
per-instruction hook is not.

## Session 64 (2026-12-10) - the last 13 mesh-animation values are not the inverse's

The ask was to make `exp.js matrixInverse` match 0x13416c bit-exactly "to close the last 13".  Measurement says it
already does, and says where the 13 come from instead.

1. `node web/tools/test-inv.mjs` -> **432 pass, 0 differ**, 27 pairs at control word 0x127f (Session 60).  Nothing to
   change in `matrixInverse`; every earlier variant was worse (Session 60 lists them), so changing it to chase a
   downstream symptom would have broken the only direct evidence there is.

2. `mul4`'s float32 accumulation, which the README used to blame, is the original's.  0x133b2c's normal path rounds the
   running sum *through the destination*: `fld [edx]` / `fmul [eax]` / `fadd [ebx]` / `fstp DWORD [ebx]`
   (0x133b98..0x133ba4), and its alias path (`cmp eax,ebx` / `cmp edx,ebx` -> 0x133bdc) does the same through a stack
   temporary: `fadd DWORD [esp+ebx]` / `fstp DWORD [esp+ebx]` (0x133c28/0x133c2e), then copies the temp out (0x1339b0).
   So `acc = fround(acc + product)` per term is faithful and a double-double version is not; I tried it (106-bit
   accumulation, one rounding at the store) and it is *wrong*: the capture's `basis[1]` is a float32 value and the
   f32-rounded accumulation is what reproduces it.

3. `quatToBasis` (0x134aa0) is exact.  The contamination that hid this: my first comparison against the capture's
   `classupd.mat` showed 10 of 12, but that matrix is *after* the class multiply.  The clean stage is `quat2mat`, the
   snapshot right after 0x13058c, and `quatToBasis` fed the capture's own quaternion reproduces it **9/9 on all three
   rows** (the matrix's filled values are +0, +1, +2, +4, +5, +6, +8, +9, +10; the fourth column stays 0,0,0,1).

4. What is left is the class branch.  The single row that differs (`this 0x40f5868`, vt 17.1274) is also the only one
   with a class (`[+0x354] >> 16 = 32`).  Replaying the branch by hand from the capture's own snapshots scores
   `quat2mat.mat * classupd.clsmat vs classupd.mat` 7/16 and `m2 * classupd.mat vs end.mat` 7/16, while the whole
   chain scores 13/16 - the errors cancel in part, which is why the row looks "almost right".  The class's own update
   (`[slot+0x49]`, a per-class function pointer) rewrites the record's basis before the multiply and is not ported; the
   test feeds the post-update state and takes the update as a callback, so what is still missing is the exact
   composition that update leaves behind, not any arithmetic in `exp.js`.

Two claims in the README were corrected accordingly: `mul4` is not "float32 where the original keeps the x87", and the
13 are in the class branch rather than in the products that build `+0x268`.  No code was changed to make the number
smaller.

## Session 65 (2026-12-10) - the fill beyond SCENE1: six scenes, one value

Session 62 hooked the end of the object loop but kept only the first fill whose material count is 16, so nothing past
SCENE1 had ever been compared.  `re/fillref.py` now dumps **every** fill: it keeps one dump per distinct
(materials, meshes, objects) tuple and rewrites the file after each, into `{'dumps': [...]}`.  One run covers the
whole demo - `~/venv/bin/python -I re/fillref.py 150.0 /tmp/tribes-agent/fills5.json` (150 s of demo, about 5 minutes
of wall time; a periodic key press is *not* wanted, pressing keys during the demo is what ends it).

The test names each dump's scene by its counts instead of assuming SCENE1: it parses every `.EXP` in the archive,
keys them by (materials, meshes, objects) and compares each dump with the one that matches.  Same comparison as
before, per dump, with the dump's vt as the label.  A single-dump capture (the older format) still works.

    $ node web/tools/test-fill.mjs /tmp/tribes-agent/fills5.json
    vt 14.928: SCENE1.EXP - 16 materials, 32 meshes, 7 objects
    vt 44.404: SCENE2.EXP - 20 materials, 31 meshes, 4 objects
    vt 61.788: SCENE3.EXP - 15 materials, 41 meshes, 3 objects
    vt 70.980: SCENE4.EXP - 19 materials, 62 meshes, 21 objects
    vt 87.886: SCENE5.EXP - 47 materials, 64 meshes, 28 objects
    vt 130.439: SCENE6.EXP - 53 materials, 64 meshes, 32 objects
    6 dump(s): 400786 pass, 1 differ, 45205 pointer bytes skipped
      vt 130.439 mesh47.vert7[0]: want -0.0000013566423149313778 got -0.0000013566424286182155

So the fill port holds across six scenes (318 materials, 294 meshes, 95 objects) with one value out.  That value is a
vertex of SCENE6's mesh 47: the record's own bytes all match, including the +0x168 matrix and the identity at +0x1a8,
so the 1-ulp difference (-1.4e-13 absolute on a 1.36e-6 result, exactly one float32 ulp there) is in the inverse and
the vertex multiply, not in the fill.  Left measured; the meshVertex model is not changed on the strength of one value.

Scene order note for later work: the dumps arrive in the demo's own order (SCENE1, SCENE2, SCENE3, SCENE4, SCENE5,
SCENE6) at vt 14.9 / 44.4 / 61.8 / 71.0 / 87.9 / 130.4, which is also the timeline the seek script will need.

## Session 66 (2026-12-10) - who writes the 0x3c triangle records, and what [slot+0x49] actually is

Two probes, one question each, both answered by measurement.

### The 0x3c records: built by the fill, stamped per frame

`re/tri3c.py` finds each mesh's triangle array from the words that name it (`[mesh+0x18]` pointer, `[mesh+0x1c]`
count, both at the fill head 0x12b900 via `[0x1a1444]` / `[0x1a1470]`), watches 32 arrays for scene 1 and logs every
write that lands inside one with the writing instruction's `EIP`.  `tri3c.py 20.0 /tmp/tribes-agent/tri3c.json` (20 s of
demo, ~150 s wall) reports **32 arrays, 5968 logged writes into them, 21 distinct writing instructions**.  A Unicorn
write hook runs *before* the store commits, which is why the first version watched nothing: the `+0x18` store still read
0 at hook time.  The probe now uses the value the store is about to write (and sweeps the records once at 0x12c56e as a
backstop).

The writes fall in three groups:

| vt | instruction | field(s) | writes |
|---|---|---|---|
| 14.921 | 0x12c0ea | `+0x00` material record pointer | 767 |
| 14.921 | 0x12c072 | `+0x10` material index | 767 |
| 14.921 | 0x12c092 / 0x12c0ac / 0x12c0c6 | `+0x30` / `+0x34` / `+0x38`, the three vertex records (0x60 apart) | 767 each |
| 14.921 | 0x12c19f / 0x12c1a8 / 0x12c1b3 | `+0x24` / `+0x28` / `+0x2c`, one shared uv record | 153 each |
| 14.928 | 0x12c132 / 0x12c14f / 0x12c170 | `+0x24` / `+0x28` / `+0x2c`, per-triangle uv records | 614 each |
| 14.928 | 0x13fb63 / 0x13fb6e / 0x13fb76 | `+0x14` / `+0x18` / `+0x1c`, the face normal (normals.js 0x13fa6a) | 767 each |
| 17.1x | 0x15a891 | `+0x20` the object stage's frame stamp | 24040 |
| 17.1x | 0x15abc2 | `+0x08` the light sum (the kind-1 tail 0x15ab54) | 5534 |
| 17.1x | 0x131fd4 / 0x13214e / 0x1322e2 | `+0x04` a flag byte, 0x20 | 7764 / 5492 / 4010 |
| 17.1x | 0x1423d1 / 0x142860 | `+0x0c` a per-frame scratch pointer (0, then a heap pointer) | 14407 / 2859 |

So the record is built once, at load, by the fill's triangle builder **0x12c060..0x12c1b3** (material pointer and index,
the three vertex pointers, the uv pointers) plus the normal pass **0x13fa6a..0x13fb7c**; nothing else allocates or
rebuilds it.  Per frame the object stage only stamps it (`+0x20`), the kind-1 tail writes its light sum (`+0x08`), and
the drawer sets `+0x04` and `+0x0c`.  The 767 triangles are scene 1's whole triangle count, the same number normals.js
reports.  That is the routine `scene.js`'s comment calls "the mesh/object loader, 0x12bf83 and friends": for the
triangle records specifically it is 0x12c060..0x12c1b3, and it is *inside* the fill port's range
(`re/fillref.py` dumps the triangle bytes, and `web/tools/test-fill.mjs` already compares them 767/767 for SCENE1).

### [slot+0x49] is not a separate routine

`re/classslot.py` (class forced at 0x131137 like `re/classref.py`) logs the call at 0x1307a7 and 0x1307ab:
`call [[0x1a145c] + class*0x4d + 0x49]([[0x1a145c] + class*0x4d + 0x45], time)`.  **40 class-branch entries: 26 call
0x130434 and 14 call 0x13083c** - i.e. the pointer resolves to the *animation routines themselves*, never to a third
piece of code:

- in-range classes (0, 3, 6, ...) give `fn = 0x130434`, `arg1` = the class's own 0x358 record - the callback
  `modelmat.js` already implements as `classTick` / `meshanim.js` takes as `classUpdate`;
- the out-of-range class words the capture produces (32, 33, 35, 37) read a slot at `class*0x4d` that lies outside the
  eleven real slots: there `fn = 0x13083c`, `arg1 = 0x40fb980` - the object phase, called on that object.

Two consequences, both measured:

1. "Port the class slot's update" has no separate code to port.  What is missing is the object phase **0x13083c**
   (with its 0x130018 entry), and meshanim.js's `classUpdate` callback is the right shape for it.
2. The callback works on *its own* record, not on the caller: in the 9 rows where the probe kept both snapshots (all
   `fn = 0x13083c`) the caller's basis and the slot matrix are **bit-identical across the call, 16 of 16 dwords each**.
   The 26 `fn = 0x130434` rows lost their 0x1307ab snapshot because 0x130434 is entered *again* between 0x1307a7 and
   0x1307ab (the probe's entry hook then replaces the active row, and the row is logged twice) - the callback is the
   mesh animation re-entering on its own record.  So the state the class branch multiplies by is whatever that second
   pass leaves, which is exactly what a port that feeds the captured post-call state cannot supply.

This capture says nothing about the multiply's operand order: the slot matrix is unchanged across the call in every
row it kept, so `basis * cls` and `cls * basis` are both untested here.  An earlier reading of this same file claimed
otherwise; that comparison fed `mul4` the record basis and the *slot* matrix and compared them with the slot matrix at
0x1307ab - a bug in the check, not a measurement, and it is retracted.

Not done, and not claimed: 0x130018 / 0x13083c are not ported.  They are the remaining work for both the per-object
phase and the "13 mesh-animation values" (the two are the same work, not two).

## Session 67 (2026-12-10) - the object phase 0x130018 / 0x13083c: ported, 1944/1944

Session 66 ended by naming this as the remaining work: 0x13083c (the pose, entered from the load 0x130018) is what the
class slot holds, and meshanim's `classUpdate` was the right shape for it.  This session ported it, wrote a probe that
lets it be checked stage by stage, and fixed two real bugs the capture exposed in code that was already "green".

**The probe: `re/objphase.py`.**  Hooks 0x130018's entry and 0x1300ee, 0x13083c's entry, 0x130848 (the frame base),
0x130bc6 (the leave, with the stack of nested calls), 0x130248's entry and its return at 0x13086d, the class call at
0x130b53, and sixteen stage points - `0x13086d keys`, `0x1308b9 slerp1`, `0x1308fc slerp2`, `0x130973 slerp3`,
`0x130999 quat2mat`, `0x1309b3 posseek`, `0x130ae1 hermite`, `0x130b06 ident1`, `0x130b13 ident2`, `0x130b31 scaled`,
`0x130b6a clsslot`, `0x130b82 e8`, `0x130b8f m168`, `0x130bac clsmat`, `0x130bb9 inverse`, `0x130bc0 stamp` - and at each
of them dumps the whole 0xdc record, so the test can name the stage where a value first goes wrong.  It also dumps the
two key arrays the routine walks (312 position-key floats, 128 chunk floats), both class slots with their function and
argument, the 0x130248 seek's results, every class call, and the first four inits.

The argument order was *not* read off the disassembly, because the three slerps all receive the same four floats in
these frames and the slots are therefore ambiguous: the probe logs the callee's own stack at entry (`calls`), which is
unambiguous.  That is how 0x130248's `(object, time)` order (object at [esp+8], time at [esp+4]) and 0x12f180's
`(a, b, out, t, phase)` with `ret 0x2c` were established.

`TIMES=1.3,4.7,9.9,2.5,6.1,11.4` forces the time argument and clears the stamp for the first calls, so one run holds
twelve phases at six distinct times over four objects instead of one phase per object.  An earlier `CLS` knob that
forced the class word was removed: it made the class's own function recurse into the same object.

    cd tribesfi && TIMES=1.3,4.7,9.9,2.5,6.1,11.4 ~/venv/bin/python -I re/objphase.py \
        18.0 /tmp/tribes-agent/objphase.json 14.0 12 4          # ~150 s, 12 phases + 4 loads, 398 class-call records

**What 0x13083c does** (frame 0xdc), in the original's order: the stamp test; 0x130248, the quaternion key search (the
`[+0x1b9] & 4` `fmod` path, the guarded walk, the cache of key i's and i+1's quaternions in +0xac/+0xbc, the truncated
key times in +0xd8/+0xdc, the factor in +0xe0); three 0x12f180 slerps - chunk `i*0x40`'s +0x04/+0x44, its +0x30/+0x60,
then those two blended with `t3 = frac*((1-frac)*2)` (`[0x19106c]`); 0x134aa0 into +0x168; the 13-float position search
0x12f90c and the Hermite track with the constants from `[0x191074/78/7c]` = 2/3/-2 into row 3 of +0x168; the scale
matrix at esp+0x40; the +0x1bc class's `[slot+0x49]([slot+0x45], time)` followed by `+0x168 = +0x168 * slotMatrix`;
`+0xe8 = +0x44 * +0x168`; `+0x168 = scale * +0x168`; the copy of +0x168 to `[0x1a145c] + ([+0x1ba]>>16)*0x4d + 5`;
`+0x128 = inverse(+0xe8)`; the stamp.  And 0x130018: key index 1, position index 1, stamp -1, two cached quaternions,
the key span from chunks 1/2, identity at +0x44, then one 0x13083c at the time it was called with.

Four things the capture settled, three of which contradicted an earlier assumption:

1. **0x133b2c computes `edx * eax`, not `eax * edx`.**  Its loop multiplies `[edx+0x10k]` by `[eax+4k]` into `ebx`, and
   re/ matref's note says the same.  Here it is measured: the class product's translations only reproduce the capture's
   when the working matrix is the *left* operand (`+0x168 * slotMatrix`); the other order is 0.3 off at |x| ~ 664.
2. 0x130b65 multiplies **+0x168**, not +0xe8 (`ebx`/`edi` still hold the third slerp's out pointer there), and by the
   class matrix **after** the class update rewrote it.
3. The matrix at 0x130ae1 (`identity(esp)`, row 3 = `-[+0x84..+0x8c]`) is built and never read: no multiply in the
   routine takes `esp` (0x130b7d takes +0x168, 0x130b8a takes esp+0x40).  Built, documented, not ported.
4. `+0x1ba` and `+0x1bc` are the two halves of one dword - both `sar 0x10` reads therefore read the low and the high
   word of `u32[0x1bc]`.  The copy at 0x130ba7 to the class table is unconditional (no -1 test).

**Port: `web/js/render/objphase.js`** (`makeObject`, `seekQuat`, `objectPhase`, `initObject`, `objectTick`,
`meshClass`), reusing anim.js's `slerpQuat`/`keySearch`/`trackPosition`/`quatToBasis`, matrix.js's `mul4`/`copy4` and
exp.js's `matrixInverse`.

**Check: `web/tools/test-objphase.mjs`** compares the whole record at the `stamp` stage (+0xe4 against the time, since
that stage is one instruction before the store), the three slerp outputs, the class matrix, the number of class updates
and each load's own fields:

    node web/tools/test-objphase.mjs /tmp/tribes-agent/objphase.json
    -> 12 phases + 4 initialisations, 7 class updates: 1944 pass, 0 differ

**Two bugs in already-green code, found by this capture:**

- `anim.js quatToBasis` built each diagonal as `2*(a^2+b^2) - 1`.  That is the same algebra as the original's
  `1 - 2*(c^2+d^2)` (the pairs are complementary) but rounds differently: one float32 ULP in the square, ~128 ULP in
  the near-zero diagonal.  With the original's form the object phase's diagonals are bit-exact, and `test-anim` went
  from 2/12 to **11/12 matrices bit-exact** (the twelfth is that test's documented 1-ULP case).
- `+0x318` is `basis + 0x30`: the mesh record's position slot *is* the basis's 4th row, so the class and `+0x1a8`
  products rewrite it.  `test-meshanim`'s record kept a separate `at318` array, so the port's basis never held the
  position and the three translations were ~0.1 out.  With the aliasing modelled, `test-meshanim` went from 188/201 to
  **189 values, 0 differ** (it is 189 not 201 because `+0x318` is no longer compared separately - it is the basis's row
  3 - while `+0x2c` still is).

**The class callback, both directions.**  `meshanim.js` now calls `rec.classUpdate(rec, time)` - the record pushed at
0x1307a0 - so the object phase plugs in as `rec.classUpdate = objectTick` (a mesh's class slot holds 0x13083c), and an
object's class is the mirror: `o.classUpdate = meshClass(consts)`, whose record `basis` is then the matrix 0x130b65
multiplies by (`o.classSlotMat = rec.basis`).  The class's own update function is still not ported, in either direction.

**Re-run after the changes** (same day): `test-objphase` 1944/0, `test-meshanim` 189/0, `test-anim` 11/12 exact + 1
documented, `test-mat` ALL EXACT, `test-inv` 432/0, and `test-modelmat` 40/40 positions bit-exact on a fresh
`re/modelref.py 40 ... 15 40 1` capture (its old /tmp dump was gone; that is the 40 s command).

**Not done:** nothing in `web/` calls the object phase yet - the player's frame loop still does not run objects through
it, and the per-frame wiring (`re/drivref.py`'s driver order) is the next step.  The class update remains a callback on
both sides, and the 0x130ae1 matrix stays unported on purpose.

## Session 68 (2026-12-10) - the class table, the frame loop, and the object phase on golden frames

Three things in one session: the class table with the function-pointer dispatch (the callback is gone), the object
phase in the frame loop in the driver's order, and a check against the demo's own flips instead of only the stage
capture.  Two findings changed the picture of the class branch, and one gap was measured on the way.

**Who calls what, measured.**  `re/rc/code.dis`'s table builder 0x12db5f (called from the fill) writes the slots; the
store at 0x12dbb0 is `kind 0, fn 0x130434, arg mesh i`, and 0x12dc1e is `kind 3, fn 0x13083c, arg object i`.  So the
object slots are *not* dead: the fill stores `meshCount + index` at +0x1bc (0x12c5e4), which is the object's own slot,
and the object's file u16 lands at +0x1be.  The two `sar 0x10` reads therefore take the two halves of one dword:
`+0x1bc`>>16 (the class it calls) is the file u16, `+0x1ba`>>16 (the slot it publishes into) is meshCount+index.
SCENE1's seven objects read -1,1,4,7,12,7,15 and 32..38.  The meshes are the mirror: `+0x354`>>16 is the u16 at +0x356
(the file u16, 32/0/33/32/3/34/32/6/7/8/9/35/11/36/37/14/38/... for SCENE1) and `+0x352`>>16 - an **unaligned** dword
load, `i32[0x352>>2]` is wrong - is the u16 at +0x354, the mesh's own index.  Meshes 0, 3 and 6 call class 32, so the
per-frame mesh pass 0x11946c *does* run 0x13083c, on object 0, every frame.  Session 66/67's "the object phase is the
load only" was wrong; the phase is both.

**`web/js/render/classslot.js`.**  `buildClassTable` is 0x12db8f + 0x12dbda (the two runs a branch can reach; the
other two runs write 0x1312d4 / 0x130fd0 and are read but not ported - no branch in this demo resolves to them).
`slotCall(slot, time, consts)` dispatches on the slot's own fn: 0x130434 -> `animateRecord(slot.arg)`, 0x13083c ->
`objectPhase(slot.arg)`.  The slots keep their own 16-float matrix (the allocation starts zeroed and the publish stores
fill it), and each record now carries two entries: `clsSlot` (the call) and `ownSlot` (the publish) for a mesh,
`classSlotB` / `classSlotA` for an object.  `meshanim.js`, `objphase.js` and `modelmat.js` lost their callback fields
(`classUpdate`, `classTick`, `tick`, `classRec`).

**`web/js/render/scenebuild.js`.**  `buildScene(fillScene(parseUexp(entry)), consts, time)` turns the fill's bytes into
the records meshanim/objphase take (views over the same buffer, so every store lands at the original's offset), builds
the table, wires the two entries and runs the load.  On SCENE1 it reports 32 meshes, 7 objects, 39 slots; the load
stamps all 7 objects 0 and publishes each pose into slot 32+i; `frameMeshes(meshes, 1.0)` stamps all 7 with 1 (the
object phase runs through mesh 0/3/6's class 32).  The slot-32 translation after the load is
-664.7888793945312, -22.952861785888672, 16.67936134338379, 1, bit-identical to `re/classslot.py`'s memory dump; the
3x3 is not compared because that capture's frame ran at the scene's own clock (the port's t=1.0 pose is
-664.06494140625, ... and its own rotation).  `test-classslot.mjs`: **27/27**.

**Golden frames: `re/objphase.py FLIPS=1`.**  At every N-th flip (hook 0x180880 with edi = the LFB) the probe now dumps
the counts, [0x1a1444] / [0x1a1448] / [0x1a145c], every mesh's two class dwords and basis, every slot
(index/kind/fn/arg/matrix) and every object's 0x1c0 bytes.  48 s / FLIP_FROM=14 / FLIP_MAX=300 gives **300 flips
(17.16..34.96 s, scene 1), 9600 mesh records, 2100 object records**.  `test-objframes.mjs` checks, per flip: the
builder's table, every mesh basis in its own slot (0x13080e), every object's +0x168 in its class slot (0x130ba7),
`+0xe8 = +0x44 * +0x168` for the unit-scale objects (0x130b8a rescales +0x168 after the product, so the relation is
only closed at scale 1; 3 of the 7 objects) and `+0x128 = inverse(+0xe8)`.  **1800 values, 0 differ.**  The stamps
also measure the frame loop: 0, 0.48, 0.84, 1.32, 1.68, 2.28 ... each value on all 7 objects, one value per flip - the
phase runs every frame at the driver's t.

**The gap the flips exposed (not fixed, not claimed).**  The fill's object records read as zeros in the port's
chunks at +0x20/+0x30, while the live demo holds the key's second quaternion pair there (objphase's dump: row 1 =
`0, q, 0,0,0, q, q` with q = the key's quaternion).  The writer is the fill's later chaining pass 0x12d967..0x12db34,
which calls 0x12f2f0 per key pair (eax = key 1, edx = key i, ebx = an out slot; it copies both keys, computes the dot,
calls 0x12ecfc twice and normalises).  It runs after the point where `re/fillref.py` dumps (0x12c56e), which is why
test-fill is green without it.  Consequence: a scene rebuilt from the archive has out2 = 0 in the object phase, so its
poses are *not* comparable with the flips; the phase port is checked against the capture's arrays (which hold them).
Porting 0x12f2f0 is the next piece, and until it exists no rebuilt-scene pose should be quoted as matching.

**Not done.**  `objphase.py`'s flip dump is capped (128 meshes / 64 objects / 128 slots) for size; the browser player
still paints the verified frames and does not run a live scene (it has neither the scene clock origin nor a scene
draw), so the frame loop is wired in `driver.js` and checked on the archive's scene, not in `player.js`.

**README trimmed (2026-12-10).**  The README had grown to 1003 lines of per-module history; it is now 132 lines: status,
one table of every module with its measured check numbers, a "not exact / not ported / not checked" list, the commands,
the layout.  The derivations stay here in the session log.  `test-meshanim.mjs` had a leftover `cu.mat.map(num)` from the
slot conversion (a ReferenceError on its first class-update row); it now takes `Float32Array.from(cu.mat)` and reads
**3 mesh animations, 189 pass, 0 differ** on `m3.json`.  `test-modelmat.mjs` on the forced-class capture `model5.json`
(nothing in the production has a class): **20/20 positions bit-exact**.  Re-run the rest the same day: `test-objphase`
1944/0, `test-classslot` 27/0, `test-objframes` 1800/0 (300 flips), `test-wiring` 14/0, `test-driver` 120/120 + 120/120 +
77/77, `test-anim` 38/38 + 30/30 + 30/30 + 11/12, `test-mat` ALL EXACT, `test-inv` 432/0, `test-fill` 400786 pass /
1 differ (the documented SCENE6 vertex ulp).

## Session 69 (2026-12-10) - the fill's quaternion chaining pass, and a rebuilt scene against the flips

**What the pass is, measured from the listing.**  The fill does not stop at 0x12cac6: after the objects it chains the
mesh quaternion keys (0x12d8d2 calls 0x134894 per key with (slot j, slot j+1), 0x134ce4 copies the result into slot
j+1) and then gives every key its two control quaternions (0x12d92f..0x12db2f call 0x12f2f0).  0x134894 is the Hamilton
product (verified against it under Unicorn with identity and single-axis quats: out = a*b, w first, four `fstp dword`
stores).  0x12f2f0 is a log-space tangent blend: `out = q_b * exp(-(L*dt_next + M*dt_prev)/(2*(dt_prev+dt_next)))`,
L = log(q_b^-1 q_a), M = log(q_b^-1 q_c), with 0x12f074 the log (axis * half-angle, where the angle is atan2(|v|, w)
and the scale is angle/|v|).  The three floats a key carries after its quaternion are tension scales: they make the two
controls diverge (float 5 scales the two tangents against each other, float 6 scales both, float 7 the other pair).
They are zero in every key of both captured scenes, so that branch is not exercised.  Keys 1 and count+1 are the edge
cases: (null, key1, key2) and (key1, key_{count+1}, null) - the neighbours are never actually missing, key 2 is the
trailing sentinel, which is why a one-key array still gets non-zero controls.  The port had that wrong at first (it
passed c = null for a one-key array) and produced NaN controls, which is how the rebuilt-scene test found it.

**Reference.**  `re/fillkeys.py` hooks 0x12db5f - after the chaining, before the class table - and dumps every mesh's
quaternion keys and object turn keys, 16 floats per slot.  `node web/tools/test-fillkeys.mjs CAPTURE` rebuilds them
from the archive: **6288 floats, 6073 exact, 215 differ**, every differing value in fields 8..15, i.e. the two control
quaternions, within 2 ULP.  The cumulative products and the key times are exact.  The residual is the original's
arithmetic order: it evaluates the +0x20 and the +0x30 control through two separate paths (in the captured data they
differ from each other by an ulp), while the port computes one and stores it twice, and the blend rounds to double where
x87 keeps 64 bits.  `test-fill` now compares the *pre-chaining* arrays (`keys2raw` / `rotKeysraw`) against
`re/fillref.py`, so it still checks the layout: 400786 values, the one documented SCENE6 ulp.

**A rebuilt scene against the flips.**  `web/tools/test-rebuild.mjs` takes only the archive: SCENE1.EXP -> fill (now
chained) -> `buildScene` -> the object phase at each flip's own time, compared with the flip's +0x168.  Current state:
**4188 of 33488 floats exact**.  Three gaps, in the order they show up: (1) objects whose `+0x9c` count is 1 never
re-seek (the guard at 0x130285 is on `+0x9c`, the *position* count, while the array it searches is the quaternion one at
`+0xa8` whose count is `+0xa0`), so a fresh record has span 0 and the port produces NaN - the demo's records carry what
`initObject` left; (2) object 0's rotation matches but its translation is 0.19 out: the position track's tangents
(+0x10/+0x1c of each 13-float key) are not written by the fill port, and trackPosition multiplies them; (3) the 1-2 ULP
control difference above.  None of it is claimed as exact.

**Not done.**  The scene walk 0x132606 and the camera 0x1312d4 are still unported (the display lists are the capture's),
and the browser player still does not run a live scene.

## Session 70 (2026-12-10) - the position keys' tangents (0x130bd8), and a rebuilt scene at 1 ULP

**The 0.19 translation gap was a missing pass, not a missing writer in the fill.**  The fill leaves each 13-float
position key's +0x10..+0x24 zero (the copy loop 0x12c401.. stores only +0, +4, +8, +0xc, +0x28, +0x2c and the dword at
+0x30), and the position evaluation reads +0x10..+0x18 as the *in* tangent of the pair's second key and +0x1c..+0x24 as
the *out* tangent of the first.  Session 18's memory-write hook never saw them written because the writer is not in the
fill: it is 0x12d64c..0x12d858, a pass between the fill's object loop and the quaternion chaining, which calls
**0x130bd8(index, array)** for slots 1..count+1 of every mesh's position keys (+0x210), every object's (+0xa4), the
scene records' four arrays and the lights' array.  The five call sites are 0x12d678 (meshes), 0x12d6dd (objects),
0x12d743 / 0x12d76e / 0x12d824 (scenes, lights); the loops read the count and the base pointer off each record, so the
same routine serves all of them.

**What 0x130bd8 computes.**  A Kochanek-Bartels tangent: the three floats a key carries after its position are the
tension (+0x28), bias (+0x2c) and continuity (+0x30), and the routine builds the four weights (1-t)(1±b)(1±c) at
0x130c1b..0x130d1e (reads: `fld [key+0x28]`, `fld1 / fsub` for 1-t; the 1±b and 1±c pairs around 0x130d83..0x130dc5),
divides by the span `t[i+1]-t[i-1]` (0x130d7f `fdivrp`) and stores the two tangents' three components at +0x10..+0x18
(0x130e00 / 0x130e5e / 0x130e9c) and +0x1c..+0x24 (0x130e3f / 0x130e7d / 0x130ee?).  The parameters are **zero in every
key of all six scenes**, so what is ported is the reduced form
`slope = (p[i+1]-p[i-1])/(t[i+1]-t[i-1])`, `in = slope*(t[i]-t[i-1])`, `out = slope*(t[i+1]-t[i])`.

**How it was identified without reading the whole x87 stack.**  The flips give the object phase's own output, so the two
tangents of each key were solved for by least squares per segment (want = h0*p1 + h1*p0 + h2*m0 + h3*m1, 22 flips on
segment 1 of object 0's track): m(key i) came out as the central difference × the segment's dt - object 0's key 2 gave
4.5191 / -0.3770 where (p3-p1)/(t3-t1)*10 is 4.5190 / -0.3770, and key 4's *in* tangent (segment 3-4, dt 10) 4.2666
against its *out* tangent (segment 4-5, dt 3) 1.2800, the ratio 10/3 the two dts.  That pointed at the tangent array,
and `grep` for `fstp DWORD PTR [e??+0x10]` in the 0x12b000..0x135000 range gave 0x130e00 / 0x130e3f and then the routine
and its five callers.  The same fit also explained the earlier failure of the "central difference" guess in session 18:
without the dt scaling the numbers are off by the segment length.

**Three bugs the archive-only path had, found by the flips.**  (1) `scenebuild.meshRecord` handed `meshanim` the
position keys as 13-float *rows*, but `keySearch`/`trackPosition` index them by `i*13` on one flat array - every mesh
animation from a rebuilt scene came out NaN.  (2) The quaternion keys were rows of exactly 16 floats, while 0x130434
slerps key i's +0x30 against key i+1's +0x20 through the *same* base pointer (`slerpQuat(key, 12, key, 24)`), i.e. it
reads past the row; the rows are now open-ended views.  (3) `meshanim`'s default constant block was all zeros, and the
class call from the object phase (0x130b53) has no consts argument, so a rebuilt scene ran the third slerp with t3 = 0 -
a copy of the first slerp - and the position track with all-zero Hermite weights.  The demo's own values are 2 (0x191058,
a double), 2, 3, -2 (re/classref.py's captures agree with `m3.json`'s), and they are the module's defaults now.

**Measured after the three fixes and the tangent pass.**  `node web/tools/test-rebuild.mjs /tmp/tribes-agent/objframes.json`:
300 flips, 2093 object poses, **30902 of 33488 matrix floats bit-exact**; of the 2586 that differ, 1251 are 1 ULP, 500
are 2, 199 are 5, 113 are 10, and 8 are 320..1278 ULP on values of order 1e-5 (relative 1e-4).  Object 0 - the one whose
class branch is -1, so its pose is its own track - is **bit-exact for every flip**.  The residual is arithmetic: the
control quaternions (session 69: 215 floats within 2 ULP), the x87-vs-double rounding in the three slerps, in
`trackPosition` and in the matrix products.

**The tangent pass itself is checked separately.**  `re/tangentref.py` hooks **0x12d85a** (the instruction after the pass,
before the chaining at 0x12d8d2) and dumps the first five slots of objects 0-2 and meshes 0-2 with the six tangent floats,
plus the routine's constants (0x191074/78/7c, 0x191080, the double 0x191084, 0x19108c/90/94/98/9c/a0/a4).
`node web/tools/test-tangents.mjs CAPTURE` rebuilds those arrays from the archive and compares slot by slot.  Result on
SCENE1 (vt 14.9348): **10 key slots, 130 floats, 128 exact, 2 differ** - one slot's in-tangent x and z, one ULP each,
where every double ordering of the same formula gives the short value and x87's extended precision gives the long one.
The first attempt at 19 s saw nothing: the probe presses no keys, so the demo was still in its title sequence; with
`re/fillref.py`'s key presses the first scene load comes back to ~15 s.

**The routine's constants, from the same dump**: [0x191080] = 2 (float), [0x191084] = 0.25 (double), [0x19108c] = 0.5,
[0x191090] = 3, [0x191094] = 0, [0x191098] = 3.71875; the tension/bias/continuity reads are `fld [key+0x28]`, `fld1 /
fsub` and the `0.5` at 0x19108c is the averaged chord's half - with the three parameters zero the routine reduces to the
central difference above, which is what the port implements.

**Also fixed with it.**  `test-fill` compares the *pre-tangent* arrays now (`keys1raw` / `posKeysraw`): 400786 values,
the one documented SCENE6 ulp.  `test-fillkeys` unchanged: 6073 exact / 215 within 2 ULP.  Re-run the rest the same day:
test-objframes 1800/0, test-objphase 1944/0, test-classslot 27/0, test-meshanim 189/0, test-modelmat ALL EXACT,
test-driver ALL EXACT, test-mat ALL EXACT, test-inv 432/0, test-anim 38/38 + 30/30 + 30/30 + 11/12.

**Not done.**  The scene walk 0x132606 and the camera 0x1312d4 are still unported (the display lists are the capture's),
and the browser player still does not run a live scene.

## Session 71 (2026-12-10) - the camera 0x1312d4: interface, record layout and the four tracks' roles, measured

**Interface.** `0x1312d4` ends `ret 4` (0x131ad2): eax = the camera record (`[0x1a13e8]`, five of them 312 bytes
(0x138) apart in the scene: the entry hook saw 0x40fc5e0, 0x40fc718, 0x40fc850, 0x40fc988, 0x40fcac0 in one frame), one
stack argument = the frame time, compared with the record's `+0xa4` first (equal -> return, so `+0xa4` is the stamp, like
the mesh's `+0x264` and the object's `+0xe4`). The scene's walk calls it **five times per frame**, once per camera: a
40-call capture at 25 fps is 8 frames, not 40.

**Record, measured** (`re/camwalk.py` dumps it before/after each call, `re/camtrack.py` stops at every intermediate
store; 39 usable calls, SCENE1 vt 17.13..):

| offset | measured | role |
|---|---|---|
| +0x38, +0x3c | 248.889 / 207.407, 161.847 / 134.872, 386.274 / 321.895 | the two focals (ratio exactly 1.2 = 160/133.3333) |
| +0x40 | 0 in all 39 calls | the roll angle (fed negated to 0x133e50 at 0x1319f1) |
| +0x60, +0x64 | 4, 2 | the track counts of a *different* routine's record? both constant; role not established |
| +0x68, +0x6c | 1, 1 | track A's count, track B's count (the 0x12f9c8 calls' `count` argument) |
| +0x70, +0x74, +0x78, +0x7c | 1, 1, 0, 0 | the key index caches: D, C, A, B |
| +0x80, +0x84, +0x88, +0x8c | 0x420df80, 0x420e110, 0x420e238, 0x420e2c8 | the key arrays: C, D, A, B |
| +0x98..+0xa0 | (-693.489, -24.000004, 42.505512) | the camera position (x, y, z) |
| +0xa4 | -1 then the time | the stamp |
| +0xa8..+0xe4 | 16 floats | the 4x4 view matrix the walk's projections read |
| +0x128..+0x130 | (-0.9681, 0.0167, 0.2501) | the unit forward axis, `unit(D - C)` |

**The four tracks** - the roles are not read off the listing, they are checked in `re/camtracks.mjs`:

| track | record | keys | what it is | measured |
|---|---|---|---|---|
| C | +0x80 array, +0x74 index | 13-float, the same records as `anim.js`'s position keys | **the camera position** | the interpolated value equals +0x98..+0xa0 on **39/39** calls, bit-exact |
| D | +0x84 array, +0x70 index | the same 13-float records | **the look-at target** | `unit(D - C)` equals +0x128..+0x130 on **39/39** calls within 2e-6 |
| A | +0x88 array, +0x78 index, +0x68 count | 28-byte (7-float) records, value at +4 | **the field of view in degrees** | `160/tan(K/t)` and `133.3333/tan(K/t)`, K = 15*160*0.5*pi/180, reproduce +0x38/+0x3c **bit-exact on 39/39** calls (f32 store of a JS `Math.tan`) |
| B | +0x8c array, +0x7c index, +0x6c count | the same 28-byte records | **the roll** | +0x40, 0 in all 39 calls (this segment's keys are 0) |

So the position is *not* a composition (the earlier reading of the frame-3 key as the position compared a track D key
with a track C result). C and D use the 52-byte key layout `anim.js` already interpolates, so `trackPosition` is
reusable for both.

**The 28-byte scalar keys (A, B).** The Hermite reads key_i's value at +4 and out-tangent at +0xc, key_{i+1}'s value
at +4 and in-tangent at +8, with the weights of 0x1910b0/b4/b8 = 2/3/-2 (0x131326..0x131416 for A, 0x131443..0x1314f3
for B), i.e. `[time, value, tangent-in, tangent-out]` padded to 28 bytes. In all 39 captured calls the key search
returns fraction 0, so every Hermite collapses to the key's value and **the tangent arithmetic of A/B is not exercised
by this capture** - the values check out, the interpolation between two of those keys does not.

**The focal curve is bit-exact without a double-double `fptan`.** The earlier session-71 note (written before the
measurement) expected to need an extended-precision `fptan`; measured, `Math.fround(160 / Math.tan(K / t))` and the
133.3333 variant equal the stored focals on 39/39 calls, and all four plausible operand orders do too. 39 arguments is
a small sample, so this is "bit-exact on the captured range", not a proof for every FOV.

**The matrix tail** (0x1318f9..0x131a9a) builds the view matrix from the forward axis and the roll through
0x133cd8 (axis + the +0x1a4 slot), 0x133ee4, 0x1339f4, 0x13354c, 0x1334dc, then 0x133e50 with `-roll`, and 0x133b2c
three times; those helpers are ported and measured bit-exact in `matrix.js` ("mat" row of the README), but the exact
argument wiring of the five calls is not read yet.

**Status: roles established, routine not ported.** `web/js/render/camera.js` does not exist; `web/player.js` still paints
the verified frames.

## Session 72 (2026-12-10) - the x87 FPTAN, at more than double precision

The camera's focal curve (0x1313fe) is the only transcendental in the ported code so far, and session 71 measured that
`Math.tan` plus the f32 store already reproduces the 39 captured focals. That is a statement about those 39 arguments,
not about the instruction: the angle is built by eight multiplies at the x87's 64-bit significand and V8's fdlibm `tan`
is not correctly rounded (3.4% of random arguments below). So `web/js/render/libm.js` now models the instruction:

- the angle may be a double-double pair (dd.js), reduced by a three-part pi/2 (hi + mid + lo, so k*pi/2 keeps its low
  bits for |k| <= 1e6), then tan = sin/cos from the double-double series over the reciprocal factorials up to 1/33!
  (~1e-31 relative, far inside the 53 bits a double keeps), with tan(r + pi/2) = -cos(r)/sin(r) for an odd quarter turn;
- `fptanF32` narrows the pair with `dd.js`'s `toF32`, one rounding, which is what `fstp DWORD PTR` does;
- x87's FPTAN also pushes 1.0; the demo's own `fdivrp` makes the 1/tan, so that push is left to the caller.

Reference: `re/fptanref.py` computes 5009 arguments (the whole period, the camera's own range 0.19..0.79, and the
cotangent branch near 1, 3 and 5 quarter turns) with glibc's `math.tan`, plus a **correctly rounded** tan from a
70-digit `decimal` reduction + series for 1200 of them, plus the 39 camera cases with their stored focals.
`web/tools/test-fptan.mjs` reports:

    double   fptan   5002/5009 agree with glibc tan, worst rel 1.99e-16
    double   Math.tan 4790/5009 agree with glibc tan
    double   fptan   1200/1200 correctly rounded
    double   Math.tan 1159/1200 correctly rounded
    float32  fptan   5009/5009 bit-exact with glibc's tan narrowed
    float32  Math.tan 5009/5009 bit-exact with glibc's tan narrowed
    camera   Math.tan on a double angle: +0x38 39/39, +0x3c 39/39 bit-exact
    camera   fptan on a double-double angle: +0x38 39/39, +0x3c 39/39 bit-exact, worst rel 0.00e+0

So the 7 disagreements with glibc are glibc's own last-bit errors (fptan agrees with the 70-digit reference on every one
of the 1200 checked). At float32 both paths agree with glibc everywhere, which is why the earlier measurement could not
tell them apart: the instruction's extra precision only shows in the double, and only matters if a caller ever needs
`tan` at 53+ bits.

The camera port can now use either; the plan is `fptan` on the double-double angle, since that is what the original
computes. Note the demo's angle constant is 0x1910dc = 3.1415926536 (ten digits, not pi): the test uses it.

## Session 73 (2026-12-10) - the camera 0x1312d4, ported

Session 71 left the routine unported; it now has a readable port, `web/js/render/camera.js`, and the matrix tail's
argument wiring is read (which corrects three readings from that session and one from session 72's plan).

**The tail, read.** The five helper calls take their operands in registers, not on the stack, and 0x133b2c/0x1339f4
compute `out = edx * eax` (0x133b33 stores eax at [esp+0x64] and walks *that* as the column index, 0x133b37 stores edx
at [esp+0x44] and walks it as the row index; `fld [A + 4k + 4j]; fmul [B + 16i + 4k]; fadd [out]`). So the chain is

    0x131a73  mul4(A = Rz.Rx embedded at 0x80, B = T at 0x40, out = esp)          -> T . R
    0x131a81  mul4(A = 0x1c3c40, B = esp, out = esp)                             -> (T . R) . Mz
    0x131a95  mul4(A = the -roll matrix at 0xc0, B = esp, out = rec + 0xa8)      -> ... . Rroll

which is why the translation ends up in the matrix' third row (the row-vector convention walk.js's `viewDot` reads
back), and `web/js/render/matrix.js`'s `mul4(B, A, out)` is called as `mul4(T, R, out)`.

Details that had to be measured, not guessed:

- **The ground length, not the axis' z, is the pitch's cosine.** [esp+0x1a4] holds `sqrt(nx*f32(nx) + ny*f32(ny))`
  (0x1318de) and is what 0x1318f9 pushes first and 0x133cd8 takes as its cos; the second push ([esp+0x1b0] read with
  esp already moved by 4) is the axis' z as the sine. `re/cammat.py` dumps all of it; a camera that looks along +x has
  ground 0.99867 and z 0.0516, which is the pair the rotX 3x3 at [esp+0x100] is built from.
- **The turn's (u, v) land in the slots in the opposite order to the pushes.** 0x131941 stores u (`nx/ground`) at
  [esp+0x19c] and 0x131948 stores v at [esp+0x198]; the call pushes [0x198] first and [0x19c] last, so arg1 = u. The
  rotZ 3x3's row 0 is therefore `(v, u, 0)` - for a vertical axis ([0x198] = 0, [0x19c] = 1 at 0x131951) it is
  `(0, 1, 0)`, which is what the dump shows.
- **The translation is `(-x, -y, -z)` in the axis' order.** 0x1319bd..0x1319ea negates the three C slots with a chain
  of `fxch`/`fchs` and stores them at 0x70/0x74/0x78 in slot order, i.e. the record's +0xa8 matrix gets `-pos[0]` in
  cell 12.
- **The fixed -90 degree turn is the one written at 0x131a07..0x131a6d**: cells 0/6/10/15 = 1, cells 9 = -1, the rest 0,
  i.e. `y' = z, z' = -y`. Its being a *global* (0x1c3c40) rather than a stack temporary is why the port can carry it as
  a constant.
- **The early return at 0x1312e7** compares the record's stamp (+0xa4) with the time and returns without touching
  anything. One of the 40 captured calls is such a return, and its `out` fields are the previous camera's; the test
  counts it and skips it instead of comparing against it.
- **The vector tracks' weights are not anim.js's arrangement.** The C block (0x131509..0x13162d) stores t at 0x188, t²
  at 0x178 and 2t² at 0x174, then builds the four weights into 0x1c0 (with key i+1's position), 0x1bc (key i's), 0x1c4
  (key i's out tangent) and 0x1c8 (key i+1's in tangent) - the same Hermite as 0x130fd0's, with constants 0x1910b0/b4/b8
  = 2 / 3 / -2, but assembled and rounded in its own order.

**Measured** (`re/cameraref.py` dumps the four tracks' key pairs, the stamp and the record after each call;
`node web/tools/test-camera.mjs` feeds the port only the keys and the time):

    calls                     39 computed, 1 skipped (stamp == time, 0x1312e7)
    key search                39/39
    position (+0x98)          28/39 bit-exact, worst 1 ulp
    axis (+0x128)             27/39 bit-exact, worst 15 ulp
    matrix (+0xa8)            27/39 calls 16/16, 539/624 floats, worst 22 ulp
    matrix from captured pose 38/39 calls 16/16, 620/624 floats, worst 2 ulp (17.1346s cell 1)
    focals (+0x38/+0x3c)      18/18 bit-exact on the calls that run the block (21 have fraction <= 1e-4)
    roll (+0x40)              18/18 bit-exact on the calls that run the block

The focal block's guard is the original's: 0x131317 skips when the A track's fraction is at or below 0x1910a8 = 1e-4,
and 0x13143d does the same for B, so the focals and the roll are *left alone* on 21 of the 39 calls and the test only
compares them where they run. The focals use `libm.js`'s `fptan` on the angle built in the original's multiply order
(15/t, *160, *0.5, *(1/180), *3.1415926536) as a double-double.

The residue is one float32 ULP in the vector tracks on 11 of 39 calls, which the axis inherits (it divides by a
difference of a few units while the position is ~-950, where an ULP is 6e-5) and the matrix then inherits from the
axis. The second line of the table is the control: fed the pose the original itself stored, the composition and the
four matrix helpers reproduce 38 of 39 matrices exactly, so the tail is right and the gap is above it. Closing the last
ULP needs the C block's own weight arrangement and summation order, which is read but not measured.

Corrections to earlier sessions: session 71's "the exact argument wiring of the five calls is not read yet" and
"camera.js does not exist" describe that session, not the tree; the four tracks, not five, is still right (session 71's
own correction). `dd.js` gained `ddSqrt` (a double sqrt plus one Newton step in the pair) for the normalization chain.

Commands:

    ~/venv/bin/python -I re/cameraref.py 22 /tmp/tribes-agent/camref.json 40    # ~2 min
    node web/tools/test-camera.mjs
    ~/venv/bin/python -I re/cammat.py 19 /tmp/tribes-agent/cammat.json 4        # the tail stage by stage
    ~/venv/bin/python -I re/cammat.py 18.6 /tmp/tribes-agent/camw.json 3        # the C block's four weights

## Session 74 (2026-12-11): the camera is bit-exact

The session-73 residue is closed. `node web/tools/test-camera.mjs`, against the 40 captured SCENE1 calls:

    calls                     39 computed, 1 skipped (stamp == time, 0x1312e7)
    key search                39/39
    position (+0x98)          39/39 bit-exact, worst 0 ulp
    axis (+0x128)             39/39 bit-exact, worst 0 ulp
    matrix (+0xa8)            39/39 calls 16/16, 624/624 floats, worst 0 ulp
    matrix from captured pose 39/39 calls 16/16, 624/624 floats, worst 0 ulp
    focals (+0x38/+0x3c)      18/18 bit-exact on the calls that run the block, worst 0 ulp
    roll (+0x40)              18/18 bit-exact on the calls that run the block, worst 0 ulp

Three findings, each measured before it was ported:

1. **Two key searches.** The A/B blocks call 0x12f9c8 (which takes a count and returns a factor of 0 for a one-key
   track: 0x12f9e0 `cmp edi,1` / 0x12f9e5 `xor edx,edx`). The C/D blocks call 0x12f90c (0x131504, 0x131684), which has
   no count argument and always divides - and the camera's position tracks are key 0 plus the 65534 closing sentinel,
   so their fraction is (time - 0)/(65534 - 0), not 0. The port had been reusing the A/B routine, which kept the
   position at key 0: 28/39 bit-exact, one ULP out on the rest. `camera.js` now has `vectorKeySearch` (0x12f90c).
   The stored fraction is the float32 copy of a 64-bit quotient ([esp+0x188], 0x131509 `fst`), and the weight build
   multiplies the 64-bit value by that copy.

2. **The x component multiplies by the unrounded weights.** Each weight store is `fst` (0x131583, 0x1315b9, 0x1315f2,
   0x13162d), so st0 keeps the 64-bit value and the next `fmul` uses it - the first component (key field 1) - while the
   y and z products reload the narrowed float32 from the stack slot. The weights themselves are built from the narrowed
   powers: t^2 at [esp+0x178], t^3 at [esp+0x174], so h0 = f32(-2*t3f + 3*t2f), h1 = f32((2*t3f - 3*t2f) + 1),
   h2 = f32((t3f - 2*t2f) + t), h3 = f32(t3f - t2f). With that, the position is 39/39.

3. **The axis uses the narrowed differences.** 0x13187f reloads [esp+0x1b4] before dividing, so nx/ny/nz =
   float32(d) * (1/len), while the length is sqrt(dx*dxf + dy*dyf + dzf*dzf) (0x13181d, 0x13182d, 0x131866). The port had
   multiplied the extended differences by the reciprocal; one call (17.1346 s) was one ULP out in the axis and 2 ULP in
   matrix cell 13. With the narrowed operands the tail is 39/39 as well, and the record's +0x128..+0x130 are finally
   written at 0x131a9a from [0x1b4]/[0x1b8]/[0x1b0] (the stores at 0x131850 are the temporary ones).

`re/cammat.py`'s weights hook sits on the store instruction, and UC_HOOK_CODE runs *before* it, so it reads the previous
block's values; `re/camweights.py` hooks the instruction after each block's last store (0x131676 / 0x1317f6) and dumps
t, t^2, t^3, the four weights, the three sums and the key pair the block actually multiplied. That is what showed the
sums and keys agree and sent the search to the weights: 53 of 64 C evaluations matched a plain double sum, and the 11
that did not were x-only, one ULP - the signature of finding 2.

Rejected on the way: modelling the x87's 64-bit rounding of the accumulate (the exact sum of the four products sits
2^-36 away from the float32 midpoint, far outside any 64-bit rounding error), and narrowing t^2/t^3 differently (the
exact and narrowed powers give the same float32 here).

Commands:

    ~/venv/bin/python -I re/camweights.py 18.6 /tmp/tribes-agent/camw5.json 40   # weights + sums + keys, after the stores
    node web/tools/test-camera.mjs                                               # now demands 0 ULP everywhere

## Session 75 (2026-12-11): where the camera's tracks come from, and 0x14c3d0 ported

**The camera record is an EXP scene record.** The archive has no camera entry (the 95 entries include only
`SCENE1.EXP`..`SCENE9.EXP`), and the record the camera routine reads is a 0x138-byte *scene* record: `SetCam` (0x111ef0)
appends a script entry, and its start function 0x1100c8 sets `[0x1a13e8] = [0x1a144c] + 0x138 * [0x19efe0 + 4i]`
(session 18's finding). The four key arrays at +0x80..+0x8c are built by the scene loader 0x12cafe from the file's four
tracks - two of 7-float keys and two of 2-float keys - which `web/js/data/exp.js` already parses as `scenes[].tracks`.

The identification is exact, not inferred: SCENE1's scene record 5 has `tracks[0] = [[0, -957.9636840820312,
-20.785621643066406, 17.58386993408203, 0, 0, 0], [150, -692.77001953125, -22.400714874267578, 9.170159339904785,
0, 0, 0]]`, which is exactly the C key pair captured at 17.32 s, and camera record 0 (counts 4, 2, 1, 1) is the one the
17.13 s calls read. So:

| record | file track | memory |
|---|---|---|
| C (+0x80, index +0x74) | track 0, 7-float keys `[time, x, y, z, 0, 0, 0]` | 13-float keys, position at +4..+0xc, tangents at +0x10..+0x18 / +0x1c..+0x24 filled by the loader's tangent pass |
| D (+0x84, index +0x70) | track 1, same layout | the same |
| A (+0x88, index +0x78, count +0x68) | track 2, 2-float keys `[time, value]` | 7-float keys, the value at +4 (35.4479 for record 5, 26.8629 for record 3 - the same value the capture holds) |
| B (+0x8c, index +0x7c, count +0x6c) | track 3, 2-float keys | the 7-float form; session 16's `2400/(v*180*(1/pi))` conversion is in the loader, and the captured B keys are 0 |

Which record is current changes with the script (the 17.13 s calls read record 0, the 17.32 s calls record 5), so driving
the camera from the archive means replaying `SetCam`'s index and expanding the selected record's four tracks - the
expansion's sentinels (0/0/65534/65535) and its spline tangents are the unported half (the captured C key pair shows
key 0's out-tangent = `p1 - p0` exactly, so the pass can be checked against them).

**0x14c3d0, the per-mesh stage, is ported** (`web/js/render/instancing.js`, checked by `node web/tools/test-instancing.mjs`
against `re/instref.py`'s 40 calls, 39 of which reach the object stage):

    calls                     40 captured, 39 staged, 0 skipped (0x14c3d4), 1 culled (0x1414a4, not modelled)
    camera in mesh frame      117/117 floats bit-exact
    view matrix 0x1c61b0      624/624 floats bit-exact
    lights +0x20..+0x28       234/234 floats bit-exact

What it does, in the listing's order: skip when `[mesh+0x28]` bit 4 is set (0x14c3d4); put the camera position
(+0x98..+0xa0) through the mesh's 4x3 at +0x2a8 (rows +0x2a8/+0x2b8/+0x2c8, translation +0x2d8) into 0x1c61f0..8
(0x14c3de..0x14c48d); build the global view matrix 0x1c61b0 = `mesh+0x268 . camera+0xa8` with 0x133b2c (0x14c49f); cull
(0x1414a4); `[0x1a12b4] += 1`; transform every light of the chain at 0x1a1460 into +0x20..+0x28 (0x14c50e..0x14c58b); set
`[0x196c8c] = [0x1a1498] + [mesh+0x00]` and call 0x15a824 with `eax = [mesh+0x18]`, `edx = base + 60 * [mesh+0x1c]`.

Both 4x3 transforms are the same row-major form, `out[i] = v[0]*M[i] + v[1]*M[4+i] + v[2]*M[8+i] + M[12+i]`, and need
the double-double sum: in plain double the float32 store lands one ULP out (e.g. 72.7710375 vs the original's
72.7710342). The 3x3 order for the camera is the *rows* against the position; the lights use the same form, not the
transpose.

The cull is read but not ported: 0x1414a4 calls 0x141288 (the mesh's eight +0x50 corners through 0x11a75c, min/max into
the mesh's +0xb0..+0xc4) and then ANDs 0x14c940's screen test over the eight transformed corners; a non-zero result
returns at 0x14c5b5 when `[0x1a12a4]` is 0. 0x14c940 itself is small and read: `dx = x*focalX`, `dy = y*focalY`, bit
0x10 when `z <= near`, then bits 1/2/4/8 when `±dx > z*centreX` / `±dy > z*centreY`. The probe reports whether each
captured call reached 0x15a824, which is why the test counts the culled mesh separately instead of pretending.

Commands:

    ~/venv/bin/python -I re/instref.py 24.0 /tmp/tribes-agent/inst2.json 40    # ~3 min
    node web/tools/test-instancing.mjs /tmp/tribes-agent/inst2.json

## Session 76 (2026-12-11): the cull 0x1414a4 ported, and the scene records' tracks expanded

**The cull** (0x1414a4, called from 0x14c4ac with `eax = mesh+0x50`, `edx = 0x1c61b0`) is three routines:

- **0x141288** allocates 0x1c bytes and transforms the mesh's **eight inline +0x50 triples** (0x60 bytes) with
  0x11a75c into its own 0x78-byte stack buffer (the caller's `sub esp,0x78`). 0x11a75c is the same row-major 4x3 as
  the camera transform, `out[i] = v[0]*M[i] + v[1]*M[4+i] + v[2]*M[8+i] + M[12+i]`, so `transform4x3` is reused with
  an offset. The min/max over the eight transformed float32s start at the float bits 0x7f7d87d7 / 0xff7d87d7 and are
  kept with `fcomp` + `sahf`: the min slots take a value when it is *not* `>=` the current one (so an unordered NaN
  lands there), the max slots only when it is `>`.
- **The box is NOT written into the mesh record.** The old note said +0xb0..+0xc4; the capture says otherwise - at
  0x1414b4 the buffer holds the 24 corner floats at +0, and the six box floats at +0x60..+0x78, all on the stack. The
  probe read `mesh+0xb0` first and got the mesh's own data (0/360); reading `esp+0x60` gives 360/360.
- **0x14c940**, once per corner: `dx = x*focalX` (0x1a13f4), `dy = y*focalY` (0x1a13f8), then bit 0x10 when
  `!(z > [0x1a1404])` (a `jbe`, so unordered takes it), 0x01 when `dx > z*[0x1a1400]`, 0x04 when `dy > z*[0x1a13fc]`,
  0x02 when `-dx` clears the same plane, 0x08 when `-dy` does. Every product is narrowed by its `fstp DWORD PTR [esp]`
  before the compare; the `ja`s are the ordered `>`.
- The eight masks are ANDed (`ebx = 0xffffffff`, `and ebx,eax`) and a non-zero result returns at 0x14c5b5 - before the
  stage counter, the lights and the object handoff. `[0x1a12a4]` is only a trace-print switch: set, the culled path
  prints 0x192850 and the kept path 0x192868 through 0x11aef8, and both still stage/cull the same way.

**Result** (`re/instref.py 24.0 ... 60` -> `test-instancing.mjs`): 60 calls, 58 staged, 2 culled, everything exact -
camera-in-mesh 180/180 floats, view 960/960, corners 1440/1440, box 360/360, corner masks 480/480, ANDed mask 60/60,
the decision 60/60 (the original reached 0x15a824 exactly on the 58 the port keeps), lights 348/348.

**The scene records' key tracks** (0x12cafe) are what 0x1312d4 reads, so the next step was to build them from the
EXP file instead of from a captured record (`web/js/data/scenekeys.js`):

- Track 0 -> +0x80 (C) and track 1 -> +0x84 (D): 7 floats per key, stored at slot floats 0..3 and **10..12**
  (0x12cb72..0x12cbfa: +0, +4, +8, +0xc, then +0x28, +0x2c, +0x30 after `ebx += 0x34`); 13-float slots, `(count+3)`
  of them.
- Track 2 -> +0x88 (A) and track 3 -> +0x8c (B): 2 floats per key at slot floats 0 and 1, 7-float slots, malloc'd
  (0x1136cc) - so the two slots the tangent pass does not visit keep allocator residue (the capture shows
  -3.7e28 in `[2]`/`[3]` of slots 0 and count+2 for one array, 0 for the 13-float ones).
- Only **track 2** is converted, `2400/(v*180*(1/pi))` at 0x12ceaa; the B track's two dwords are moved straight from
  the file (0x12d10a/0x12d114), so `exp.js` now keeps track 3 raw - it was applying sceneValue to both, which turns a
  roll value of 0 into +Inf.
- Sentinels: slot 0 = copy of slot 1, slot count+1 and count+2 = copies of slot count, times 65534/65535. The 13-float
  tracks also zero the times of slots 0 **and 1** (0x12cc84/0x12cc96); the 7-float ones do **not** (0x12cf41 has only
  the copies and the two trailing times), which the capture confirms (record 6's A track keeps 290 in slot 0).
- The tangent pass 0x12d72f calls 0x130bd8 for the 13-float tracks (in at 4..6, out at 7..9) and 0x130ec0 for the
  7-float ones (in at 2, out at 3) - and the scalar variant takes one component, not three. With the three Kochanek-
  Bartels parameters zero (they are the file's f4/f5/f6, zero everywhere here) both reduce to the chord scaled by the
  float32 segment ratio: `slope_w = f32((t[i]-t[i-1]) / (t[i+1]-t[i-1]))`, `tangent = f32(chord * slope_w)`. Measured
  against the demo's 310 tangent floats, that form is 309/310; the exact fraction (double-double) is 294/310, the
  float32 reciprocal 295/310, `f32(chord/span)*segment` 292/310. The one residue is record 6's second key out tangent
  (1 ULP) - the x87 chain the routine actually runs (0x130d58..0x130eb6 interleaves three components and stores
  several weights to float32 slots) is not modelled beyond this reduction.

**Driving the camera from the archive** (`test-camera-archive.mjs`): the four tracks of the record each call reads,
expanded from SCENE1.EXP, give 1084/1085 floats bit-exact and **39/39 camera calls bit-exact** - position, axis,
matrix 624/624 and the key pair - provided the probe's cached key indexes (the record's +0x74/+0x70/+0x78/+0x7c) are
fed in: the loader never writes them, only the camera's own search does, and at these calls they are 1,1,0,0. All 39
calls are at scene time 0 (the scene's clock has not started), where the fraction is 0, so the tangents are multiplied
by zero and the 1-ULP residue above does not reach the pose. A call between keys would inherit it; not measured.

Commands:

    ~/venv/bin/python -I re/instref.py 24.0 /tmp/tribes-agent/inst3.json 60        # ~3 min
    node web/tools/test-instancing.mjs /tmp/tribes-agent/inst3.json
    ~/venv/bin/python -I re/scenetrackref.py 22.0 /tmp/tribes-agent/scenetracks.json 40   # ~3 min
    node web/tools/test-camera-archive.mjs /tmp/tribes-agent/scenetracks.json

## Session 77 (2026-12-11): the tangent routines read, 0x14c718's mask, the eleven begin-frame resets

**The last tangent float.** The residue noted last session (record 6, track 2, slot 2, float 3) was a *modelling* error,
not x87 noise. 0x130ec0, the 7-float tracks' routine, does this (0x130f22..0x130fc5, i >= 1; `eax` = &slot[i], `edx` =
&slot[i-1] after its own pointer arithmetic, `ebx` = &slot[i+1]):

    st0 = t[i+1] - t[i];  st1 = t[i+1] - t[i-1];  st0 = 1;  fdivrp st(1),st      -> R = 1 / (t[i+1] - t[i-1])
    st0 = p[i] - p[i-1]                                                             (the "previous" chord)
    ... the three KB weights: (1-T), (1-Bias)(1-T), (1+Bias)(1-T), (1+Co), (1-Co)
    ...

and then, with the three weights (tension/bias/continuity, the key's own f4/f5/f6) at zero, the two tangents are one
product each:

    in  = ((p[i] - p[i-1]) + (p[i+1] - p[i])) * ((t[i] - t[i-1]) * R)      -> *st0, stored at 0x130f9f
    out = ((1+Co)(1+Bias)(1-T)(p[i] - p[i-1]) + (p[i+1] - p[i])(1-Bias)(1-T)(1-Co)) * (R * (t[i+1] - t[i]))
                                                                          -> stored at 0x130fc5

So the chord is the central one (p[i+1] - p[i-1], the two terms add to it) and the *whole* product stays in the x87
register until the `fstp DWORD` - the segment ratio is never narrowed. That is the difference from the port's earlier
form, which stored `f32((t[i]-t[i-1])/(span))` and multiplied afterwards: one float came out 1 ULP high. With
double-double for the 64-bit register (dd.js) and `toF32` for the single store, all 1085 array floats match. One more
detail: a zero product keeps its sign from the operands, and a double-double tail can carry the wrong zero (-0 where the
x87 stores +0); `narrow` in scenekeys.js recovers it from the naive product. The symbolic replay used to read the
expression off the listing is /tmp/tangent_model.py's shape (a stack machine over the instruction sequence).

0x130bd8, the 13-float tracks' routine, is the interleaved variant: it does narrow each component's weight
(`fstp DWORD [esp+0x5c]`, `[esp+0x58]`, `[esp+0x54]`, ... and the constants 0x191080..0x191090), and the simpler
`f32(chord * f32(segment/span))` form is already exact there - so the port keeps the two forms apart, keyed on the slot
stride, and both are measured on the demo's own arrays.

**0x14c718, the single-point projection with the clipper's mask.** The clipper's twin of 0x14c940, on one point:

    0x14c71f  ax = vx * [0x1a13f4], ay = vy * [0x1a13f8]        (each `fstp DWORD [esp+..]`)
    0x14c740  `fcomp [0x1a1404]` (the near plane) + `ja`: in front only
    0x14c752  sx = ax * (1/w) + [0x1a1400], sy = ay * (1/w) + [0x1a13fc]   (stored +0x20 / +0x24)
    0x14c74b  behind: bx = 0x10 and skip the two stores
    0x14c77d  [esp+4] = f32(w * [0x1a1400]), [esp+0xc] = f32(w * [0x1a13fc])
    0x14c7a4  `fcomp [esp+4]` + `jbe`  -> bit 1 when ax > w*centreX        (ordered `>`: NaN takes nothing)
    0x14c7b4  bit 4 when ay > w*centreY
    0x14c7b9  ax = -ax, ay = -ay (`fchs`, re-stored float32), then bit 2 and bit 8 the same way
    0x14c7f1  [rec+0x3c] = bx

It is *not* the same routine as the vertex pass 0x15a894: that one compares with `>=` (0x15a9xx) and has its own behind
test, so a point exactly on a plane can come out differently in the two. `walk.js`'s `project` is now this one (it used
to answer the 0x10 bit alone) and `lightNode` tests `behind` as before.

Measured with `re/cull718ref.py` (hooks 0x14c718's entry, 0x14c7f1 and 0x13274b): **188/188 masks, 188/188 sx, 188/188
sy bit-exact**. No captured point was behind the eye, so the 0x10 path is read, not measured.

**The eleven begin-frame resets** (0x132690..0x132746) are the simplest code in the walk: each call is

    mov eax,[ctx+0x2c] / add eax,eax / call <family>      and the family is `mov [global],eax / ret`

with the eleven globals 0x1962e0 (0x144378), 0x196028 (0x1414d8), 0x196430 (0x145380), 0x19615c (0x142870), 0x1964dc
(0x145ee4), 0x196294 (0x1438d4), 0x1961e8 (0x142e2c), 0x1965c4 (0x149fa0), 0x196678 (0x14ac7c), 0x19672c (0x14b6e0) and
0x196578 (0x1494dc). Four of them (0x145380, 0x142870, 0x14ac7c, 0x14b6e0) are preceded by a pad byte, so ndisasm at the
call target decodes `00 a3 ..` instead of `a3 ..` and the address does not appear in re/rc/code.dis at all; the bytes are
`a3 <global> 19 00` one byte in (`re/disrange.py` walks the listing, the globals were read out with a small scan).
`walk.js`'s `beginFrame(ctx)` returns `2 * [ctx+0x2c]` and the eleven cells in call order: **44/44 globals over 4
frames** equal.

**Material/texture binding: read, not ported.** 0x132118's head shows the split the material drives: `test BYTE
[material+0x6b],0x10` (0x132181) picks the family 0x14437e (set) or 0x145386 (clear) for the whole polygon list, and the
k-th u/v pair at [list+0x24+4k] is copied into the k-th vertex record's +0x2c/+0x30 (0x13212c..0x132140). The texture and
palette bases are patched into the span loop's immediates per span (0x143d4d..0x143dd3 -> 0x144348 / 0x14434e / ...), and
they come from the material's three 13-byte texture names - the loader resolves those to texture objects, which is the
piece a live draw still needs. Not attempted this session.

Commands:

    ~/venv/bin/python -I re/cull718ref.py 22.0 /tmp/tribes-agent/cull718.json 400 4     # ~3 min
    node web/tools/test-cull718.mjs /tmp/tribes-agent/cull718.json
    node web/tools/test-camera-archive.mjs /tmp/tribes-agent/scenetracks.json

## Session 78: the behind-the-eye branch measured, the mesh loop, and the material binding

**0x14c718's 0x10 branch is now measured, not read.** A natural run never calls the routine on a point at or behind the
near plane (the light loop drops such a light, the clipper never hands one over), so `re/cull718ref.py` gained an optional
fifth argument: a comma-separated list of w values. Before the routine runs, the call's `[rec+0x28]` is replaced by the next
value in rotation, and at 0x14c7f1 - after the last read of w (the compare at 0x14c7e5) - the original w is written back,
so the run stays the demo's own. Only values at or below `[0x1a1404]` are useful: a forced w above it would make the
routine overwrite +0x20/+0x24 with a screen position the frame did not have.

Run: `re/cull718ref.py 24 .../cull718f.json 800 4 "-4,-1,-1e-07,0,1e-09,0.25,0.5"` -> 248 calls over 4 frames, all 248
forced and all 248 behind the eye, in three mask values (0x16: 88, 0x17: 36, 0x19: 124 - 0x10 plus bottom/left, all four,
and top/right). `test-cull718.mjs`: **mask 248/248 equal**, **+0x20/+0x24 untouched 248/248** (the probe compares them
with the values read at entry), plus the 4 frames' **44/44** begin-frame globals. So both halves of the routine - the two
stores in front and the mask's five bits - are now checked against the original.

**The mesh loop 0x1327ce..0x13282d is ported.** This is the walk's scene loop: for each of the [0x1a1470] 0x358 records at
[0x1a1444] it loads +0x1e8 / +0x1ec / +0x1f0, negates all three (`fchs`) and stores them into 0x1c5d00 / 0x1c5d04 /
0x1c5d08, then calls the per-mesh stage 0x14c3d0 (instancing.js), whose 0x14c58d handoff is the object list 0x15a824
walks. New probe `re/meshloopref.py` (0x1327ce frame head, 0x13281a the call, 0x13282f the loop's end) and
`test-meshloop.mjs`: 4 frames, 128 meshes, **[0x1a1470] 4/4**, **128/128 corner triples bit-exact**. The first version of
the port had the triple reversed and 76/128 matched - the x87 stack's fxch/fchs sequence stores
0x1c5d00 = -[+0x1f0], 0x1c5d04 = -[+0x1ec], 0x1c5d08 = -[+0x1e8], i.e. the reverse of the load order; the probe decided it.

**Material texture binding 0x12e40e: ported for the branches the demo takes.** The routine walks the material array
([0x1a1480] records of 0xb9 bytes at [0x1a1450]) at scene load, resolving each material's first 13-byte name through the
texture cache 0x115de4 and writing [material+0] (the texel table the span loops sample) and [material+0x10] (the palette
table). The record shapes come from the loader: a 'j' entry is decoded by libjpeg, converted row by row to 16-bit by
0x136728 (called from 0x11d522) and stored with +0x10 = 2, +0x8 = 0; a 'p' entry keeps its 0x300-byte palette at +0x8,
its indices at +4 and +0x10 = 1. The 256x256 shortcut at 0x12e684 is `[mat+0] = [tex+4]`; the palette is 0x116148(name, 2),
whose table entry i is `((r>>1)<<11) | (g<<5) | (b>>1)` - g not narrowed to 5 bits - over the record's 3-byte colours.
`web/js/data/mattex.js` is that, with `TextureCache` built on the port's own decoders.

Measured (`test-mattex.mjs`, TRIBES.TP7, all 14 scenes): the converter 0x136728 against direct calls of the original
routine (`re/tex555ref.py`, six rows of 1/2/3/5/16/64 random pixels) - **91/91 pixels bit-exact**; the factor [0x19101c]
read out of the loaded program = 0x3f70000000000000 = 1/256. The 266 materials split into exactly two paths: **82 type 1
with an empty name** (0x12e8ec: base 0, a 0x200-byte table at +0x14, +0x95 = 16, +0x99 = 224, +0xa5 = 254, dims 0) and
**184 type 3 with a name** (0x12e614: 24 palette tables, 160 direct 16-bit bases because every one of the 51 names is
256x256 - 34 JPEG, 17 PNG - and all fields 184/184 by the branch's rules). **No material has [mat+0x6b] bit 4**, so the mip
chain never runs; no material has a second or third name.

**Not ported, deliberately:** 0x1163f0 (the 8-bit pool packer, only for a texture that is not 256x256), 0x12e2a0 +
0x116364 (mips), 0x140270 (the flat path's table builder), 0x13fde0 (the type 1/2-with-name path's 0x20000-byte table),
the name2 / name1 branches, and 0x115de4's archive load. The oracle still cannot run 0x12e40e (its texture path decodes
through the C++ stream that the harness cannot feed), so **nothing in the binding half has been compared with the binary** -
only the 0x136728 converter is measured; the rest is the listing plus the archive's own invariants, stated as such.

Commands:

    ~/venv/bin/python -I re/cull718ref.py 24 /tmp/tribes-agent/cull718f.json 800 4 "-4,-1,-1e-07,0,1e-09,0.25,0.5"
    node web/tools/test-cull718.mjs /tmp/tribes-agent/cull718f.json
    ~/venv/bin/python -I re/meshloopref.py 24 /tmp/tribes-agent/meshloop.json 4
    node web/tools/test-meshloop.mjs /tmp/tribes-agent/meshloop.json
    ~/venv/bin/python -I re/tex555ref.py /tmp/tribes-agent/tex555.json
    node web/tools/test-mattex.mjs /tmp/tribes-agent/tex555.json

## Session 79: the per-object instancing read and captured (port not written)

**The two routines.** 0x130018 is the caller-side init: it fills the object's two quaternions from the record at
[rec+0xa8] (mesh+0x44..+0x50 and +0x84..+0x90), sets [rec+0xcc] = [rec+0xd0] = 1, [rec+0xe4] = -1.0f, derives the key
cursor's span, and then pushes 0 and calls 0x13083c - which is also the class method the demo installs at 0x12dc1e
(`mov DWORD PTR [eax+0x49], 0x13083c`, the 0x4d-byte class records at [0x1a145c]) and one of 0x117b7f / 0x1180a4 /
0x1183ea / 0x119ccb calls. New probe `re/objinstref.py` (entry 0x130018, entry + epilogue 0x130bc6 of 0x13083c, the key
array at [rec+0xa8], the position track at [rec+0xa4]).

**Measured with 120 calls over 6 frames (`objinstref.py 24 ... 120 6`):**
- The stamp rule is `[rec+0xe4] == arg -> return`: in the capture the argument is 0 for every call, 99 records ran and 21
  were already stamped 0 (the same frame staged them, or an earlier caller), and only those 99 change at all.
- Object record 0x1c0 bytes; [rec+0x9c] keys of **0x40 bytes** at [rec+0xa8]: float 0 is the key time, one quaternion at
  +0x04..+0x10 and a **second** at +0x30..+0x3c. The position track at [rec+0xa4] is 0x34-byte records - the shape
  anim.js already ports (0x12f90c / 0x130fd0).
- 0x13083c's two 0x12f180 calls slerp key `i` against key `i+1`: the second operand is read at +0x44/+0x48/+0x4c/+0x50
  (i.e. key i+1's +0x04 vector) for the first quaternion and +0x70..+0x7c (key i+1's +0x30) for the second. 0x12f180's
  argument order is fixed by re/animref.py's verified calls: a[4], b[4], out, t, phase, so these calls pass
  a = key[i]+0x04 / +0x30, b = key[i+1]+0x04 / +0x30, t = [rec+0xe0], phase = 0.
- A **third** slerp (0x1308fc..0x130968) blends those two results with weight `t * (2 * (1 - t))` (fld1 / fsub / fmul
  the double 2.0 at 0x19106c), then 0x134aa0 turns the blend into the basis matrix at [rec+0x168].
- The writes cover +0xe4..+0x1a7: the matrices at +0xe8, +0x128 and +0x168 and the +0x198..+0x1a4 vector. At this
  capture's times the cursor fields (+0xcc, +0xd4, +0xd8, +0xdc, +0xe0) do not move: the key index stays 1 and the
  fraction 0, because [rec+0xe4] only advances once per frame and the scene time at those frames is still the key time.
- No class record was live ([rec+0x1bc] >> 16 = -1, so the vtable call at 0x130b31 is skipped), while [rec+0x1ba] >> 16 =
  32 is used for the 0x1339b0 matrix copy from the class table.

**Why there is no port in this session.** The rest of the arithmetic needs the exact stack slots of three call sites
(0x130910's third slerp, 0x130973's 0x134aa0, 0x130999's 0x12f90c) plus the float constants 0x191074 (2.0f), 0x191078
(3.0f), 0x19107c (2.0f) and the +0x198..+0x1a4 blend, and the x87 stack there is shuffled so heavily (`fxch` ladders)
that reading it off the listing alone is not good enough. The next step is one more probe pass that dumps those three
calls' arguments (`esp+4..`) instead of guessing: with the slots known, 0x13083c is a line-by-line port over anim.js's
slerpQuat/keySearch and matrix.js's products, and the 99 measured runs become the check.

Commands:

    ~/venv/bin/python -I re/objinstref.py 24 /tmp/tribes-agent/objinst.json 120 6

### Session 79 (continued): direct calls of 0x140270

`re/rampref.py` calls 0x140270 on fixed 12-argument sets (eax = destination, `ret 0x30`) with the demo's own x87 control
word 0x127f, and dumps the 0x200 bytes.  Running it as a *trace* (`/tmp/tribes-agent/rampgrid.py`, hooking the loop head
0x14035b and the pack call 0x140496) fixed the argument roles:

- arg0/arg1 = the key range (c95, c99); the demo's flat path passes 16.0 / 224.0 (0x12e933 / 0x12e93d).
- arg2/arg3/arg4 = the base colour, arg5/arg6/arg7 = the per-key add colour.  The flat path's call at 0x12e9bd passes
  the material's floats: base = +0x70/+0x74/+0x78 (floats[0..2]), add = +0x7c/+0x80/+0x84 (floats[3..5]) on the branch
  taken when its [ebp+0x2c] pointer is null, else three floats at [ptr+0x38].
- arg8/arg9/arg10 (material +0x88/+0x8c/+0x90) and arg11 (the byte at +0x94, the exponent for 0x11a8fc) are **dead**:
  mul 0 and mul (5,6,7) give byte-identical tables.  The 0x100-float ramp the routine builds at [esp..esp+0x400] with
  0x11a8fc is multiplied into the colour and then overwritten by the fxch ladder before the pack - the table is only
  base + add * f.
- The pack 0x115242 scales r and b by 32 and g by 64 (the double magic constants at 0x194750 / 0x194754) and **rounds**
  to nearest: with base 0 and add (1, 0.5, 0.25), entry 127 reads r=16, g=16, b=4 and entry 255 r=31 (clamped), g=32,
  b=8 - i.e. 15.87 -> 16, not 15.

What is **not** fitted yet: once an entry's colour passes 1.0 the table saturates to 0xffff for a few entries and then
writes 0 for the rest (`c95=12, c99=137, base 0.004, add 0.9` saturates at 150 and is 0 from 151; `c95=0, c99=1,
base 0.25, add 0` is 0 from entry 2) - the accumulator is not simply `base + add*f` for those, and 0x115242's behaviour
out of range is not the plain 0..31 / 0..63 clamp.  Until that is measured the flat path stays marked not ported: the
in-range entries match the formula above, the out-of-range ones are unexplained, so no JS is written.

Commands:

    ~/venv/bin/python -I re/rampref.py /tmp/tribes-agent/ramp.json        # 8 argument sets, 256 words each

## Session 80: the shade table finished, the composition ported, synthetic textures at 0x115de4

### 0x140270 and 0x115242 above 1.0 - the zeros were the probe's fault

The 12th argument of 0x140270 (`[esp+0x480]`) is **not a float**.  The flat call site (0x12e9ae..0x12e9bd, the last push
before `call`) pushes `mov al,[ebp+0x94]`, a one-byte count, and the fld loop hands it to 0x11a8fc in eax, which does
`shr eax,1` / `test CF` / `fmul` / `fmul st,st` - integer exponentiation by squaring, no fractional part at all.  Feeding
it `1.0f` (as `re/rampref.py` did) means an exponent of 0x3f800000: every ramp value past t = 1 becomes Infinity, an
Infinity ramp with a zero multiplier is NaN, and `NaN + 3*2^46` keeps a quiet NaN whose **low dword is 0**, which the
unsigned compare leaves alone.  That is the whole out-of-range story: `[rec+...]` 0xffff for the entries that saturate
and 0 for the entries whose colour became NaN, not a hidden clamp.

The pack 0x115242 turns out to be plain RGB565, and the channel that is 6 bits wide is **green**, not blue:

    fadd [0x194750]  r, 3*2^46 -> low dword = round(r*32)        clamp 0x1f, << 11
    fadd [0x194754]  g, 3*2^45 -> low dword = round(g*64)        clamp 0x3f, << 5
    fadd [0x194750]  b                                          clamp 0x1f, << 0

so `word = (r5 << 11) | (g6 << 5) | b5`, which also explains why `paletteTable`'s `g << 5` runs into the red field for a
full byte.  The fstp order (0x11525a..0x115266) is what fixes the mapping: [0x194734] = r, [0x194744] = b, [0x19473c] = g,
and eax/ebx/ecx are loaded from those.

`web/js/data/ramp.js` ports 0x11a8fc, 0x115242 and 0x140270 (the two loops, the float32 stores between the three partial
sums, and the pack).  Measured with nine argument sets x 256 entries (`re/rampdeep.py`, colours and ramp read out of the
original's own frame at 0x14048f): **2304/2304 words and 2304/2304 ramp values bit-exact**; the intermediate colours are
6761/6912 bit-exact, 147 one ulp and 4 two ulps out - x87 64-then-53 rounding where JavaScript rounds once.  Note that
0x11a8fc squares once more than the textbook loop, so n = 1 returns x^3; the ramp count confirms it (0/2304 differ).

The flat path of `data/mattex.js` now builds its 0x200-byte table with `shadeTable(16, 224, floats[0..8], b94)` instead
of leaving it marked unported.

### 0x13083c: the five call sites, and the composition

`re/objstack.py` dumps the argument dwords below esp at the instruction after each call (all five callees are cdecl with
`ret 0x2c` / `ret 0x14` / `ret 0xc`, so the arguments are still there) plus each callee's own out buffer:

    0x1308b9  slerp(key[i].qA, key[i+1].qA, out1, t, 0)       key[.] = [rec+0xa8] + i*0x40, qA at +0x04
    0x1308fc  slerp(key[i].qB, key[i+1].qB, out2, t, 0)       qB at +0x30
    0x130973  slerp(out1, out2, out3, w, 0)                   w = f32(t * (2 * (1 - t)))
    0x130999  0x134aa0(out3.xyzw, rec+0x168)
    0x1309b3  0x12f90c(time, index, [rec+0xa4])               leaves its index at 0x1c3c98

`web/js/render/objectinst.js` implements `composeObject(keys, index, t)`: two slerps over anim.js's `slerpQuat`, the
blend weight above, the third slerp and anim.js's `quatToBasis`.  From the cursor state the capture shows at the first
site ([rec+0xcc], [rec+0xe0] - written by 0x130248, which is not ported), **40/40 calls reproduce slerp1, slerp2, the
weight, the blended quaternion and the basis bit for bit** (9 written slots; the two "mismatches" the first run showed
were -0 vs +0).

[rec+0x168] is *not* the composition's output by the end of the routine: 0x133b2c at 0x130b7d multiplies rec+0x44 into
rec+0xe8, 0x133b2c at 0x130b8a multiplies a local matrix into rec+0x168, 0x1339b0 at 0x130ba7 copies the class record's
matrix (index `[rec+0x1ba] >> 16` = 32) over rec+0x168, 0x13416c inverts rec+0xe8 into rec+0x128, and 0x130bc0 stores
the float argument as the stamp [rec+0xe4].  Those are the tail, unported.

### The synthetic texture harness

`re/synthtex.py` serves records at 0x115de4 without the archive: 0x115de4 walks [0x194970], compares [rec+0] as the name
string (0x11a1d0), filters on `[rec+0x10] & mask`, and returns the record itself (0x116136) after `inc [rec+0x14]`.  The
*cache node and the texture record are the same struct*: name at +0, texels +4, colours +8, palette +0xc, format +0x10,
refcount +0x14, width +0x18, height +0x1c, next +0x20.  The harness links two such records, stubs 0x1136ac (size in
eax, pointer out, plain `ret`) so the flat scratch and the palette table come from a bump allocator, clears the
0x1a1400..0x1a1500 globals, sets the material array [0x1a1450] / count [0x1a1480], and calls **0x12e40c** - two bytes
before the 0x12e40e the listing starts at, which is where `push ebx; push ecx` really is (calling 0x12e40e skews esp by
8 and returns into the GDT).

Four materials: flat type 1 with nine floats and +0x94 = 2; type 3 -> a 16-bit 256x256 record; type 3 -> an 8-bit
256x256 record with a colour table; type 7 with no name.  Results, checked by `web/tools/test-synthtex.mjs` against
`bindMaterial`: the flat material's **256 words exact**, both textured materials' base / +0xa9 / +0xad / +0xb1 / +0xb5
exact, the 8-bit record's **0x400 palette table exact**, and the type 7 material untouched.

Commands:

    ~/venv/bin/python -I re/rampdeep.py /tmp/tribes-agent/rampdeep.json
    node web/tools/test-ramp.mjs /tmp/tribes-agent/rampdeep.json
    ~/venv/bin/python -I re/objstack.py 24 /tmp/tribes-agent/objstack.json 60 4
    node web/tools/test-objinst.mjs /tmp/tribes-agent/objstack.json
    ~/venv/bin/python -I re/synthtex.py /tmp/tribes-agent/synthtex.json
    node web/tools/test-synthtex.mjs /tmp/tribes-agent/synthtex.json

## Session 81 - 0x130248 ported, the flat tables over the archive, and the tail measured but not shipped

**0x130248, the per-object key cursor, is ported** as `keyCursor` in `web/js/render/objectinst.js`:
`[rec+0xd8] = trunc(key[i+1].time)`, `[rec+0xdc] = trunc(key[i].time)`, `[rec+0xd4] = f32(d8 - dc)`,
`[rec+0xe0] = f32((time - dc) / d4)`, with the search only entered when `[rec+0x9c] > 1` (0x11338e is `frndint`
under CW 0x1f3f, i.e. `Math.trunc`). `re/objstack.py` dumps 0x130248's call site, the record before and after, and
the keys; `web/tools/test-objinst.mjs` checks the index and the factor bit for bit, plus the span stores:

    ~/venv/bin/python -I re/objstack.py 24 /tmp/tribes-agent/objstack.json 60 4
    node web/tools/test-objinst.mjs /tmp/tribes-agent/objstack.json
    -> 0x130248 key cursor  45/45 calls: index and t bit-exact, span (d4/d8/dc) 45/45

The `[rec+0x1b9]` bit-4 warp (0x140c42, a `fprem` loop) never fired in those 45 calls (the flag was 0 every time), so
it stays unported and is named as such in the README rather than guessed.

**The flat shade table over the demo's own scenes.** `re/flatref.py` captures every 0x12e40e call whose material is
a flat one (the `[ebp+0x94]` integer argument is 1) together with the eight float arguments; `web/tools/test-flat.mjs`
finds the matching material in the archive, rebuilds the arguments (16.0 / 224.0 / the three colour pairs / the
brightness triple) and compares the 256-word table:

    ~/venv/bin/python -I re/flatref.py 24 /tmp/tribes-agent/flat.json
    node web/tools/test-flat.mjs /tmp/tribes-agent/flat.json
    -> 82 flat materials in 14 scenes, 4 captured calls: 4/4 matched, 1024/1024 words bit-exact

Only 4 calls are captured because the scenes that use flat materials start about 14.9 s in; a longer run widens it.

**The rest of 0x13083c - measured, not ported.** What was pinned down this session:

* The position block (0x1309b3..0x130ae1) is the textbook Hermite: 0x191074 = 2.0f, 0x191078 = 3.0f,
  0x19107c = **-2.0f**; the x87 stack gives `h01 = -2t^3+3t^2` (key i+1's position, `[esi+4]`), `h00 = 1+2t^3-3t^2`
  (key i's, `[eax+4]`), `h10 = t+t^3-2t^2` (key i's out tangent, `[eax+0x1c]`), `h11 = t^3-t^2` (key i+1's in
  tangent, `[esi+0x10]`) - exactly `anim.js`'s `trackPosition(keys, i, time, 2, 3, -2)`.
* Key records are 13 floats / 0x34 bytes: time +0, position +4..+0xc, in tangent +0x10..+0x18, out tangent
  +0x1c..+0x24 (`lea eax,[esi*4]; sub eax,esi; shl 2; add eax,esi; shl 2` = 52*i).
* 0x133b2c's registers (already verified in `re/matref.py`): eax = A, edx = B, ebx = out, out = B * A. So
  `[rec+0xe8] = [rec+0x44] * [rec+0x168]` (0x130b7d) and `[rec+0x168] = scale * [rec+0x168]` (0x130b8a), the scale
  being an identity with `[rec+0x90]`, `[rec+0x94]`, `[rec+0x98]` on the diagonal (0x130b0e).
* 0x1339b0 at 0x130ba7 copies **the record's** [rec+0x168] into the class table at
  `[0x1a145c] + ([rec+0x1ba] >> 16) * 0x4d + 5` (index 32 on every captured record); nothing comes back, which is why
  [rec+0x168] holds the scaled basis after the call rather than a class matrix. The earlier reading ("the class matrix
  is copied over it") was backwards.
* `[rec+0x128] = 0x13416c([rec+0xe8])`, `[rec+0xe4] = the float argument`, `[rec+0x1a4] = 1.0f`, and the class-method
  call at 0x130b53 is skipped when `[rec+0x1bc] >> 16 == -1` (true for all 60 captured records).
* The captured matrices carry the position in slots 12..14 - the same three numbers as [rec+0x198..0x1a0].

Why it is not in `web/`: with the position written from the dumped track the capture agrees on **7/40** records only.
The 40 records whose track dump is complete include cases where the same 13-float key dump and the same index give a
different position in the original, so something between the key search and the stores is still missing (the pointer
does not move: [rec+0xa4] is identical at entry and at 0x130bc6). The matrices fare no better: every captured record
has [rec+0x44] = identity and 18 of 55 have unit scale, so the products cannot be told apart from a copied basis, and
the captured [rec+0xe8]/[rec+0x168] disagree with `scale * basis` in slot 10 and in the translation row. Next probe:
hook the two `mov`s that load the key base (0x1309f6 / 0x130a43) and dump the 2 x 0x34 bytes they actually read,
rather than the array at entry.

    node web/tools/test-objinst.mjs /tmp/tribes-agent/objstack.json   # composition 40/40, cursor 45/45, tail 7/40 reported
    grep -rE 'gen.mjs|x86rt' web/                                     # empty

## Session 82 - the tail's key records and its coefficients, measured; more flat calls; the effects write-up

**The record is still `eax`.** 0x13083c's prologue is `mov ecx,eax` at 0x130848, so the body's `[ecx+0x198]` writes go
to the *eax* record; a probe that read ECX at 0x13083c instead (it holds the caller's value until 0x130848 runs) got
no usable key arrays at all - every case skipped - and was reverted. The 60-record capture stands: 55 with output, 40
with all five call sites, 45 cursor calls.

**The two key records the position reads, and the coefficients.** Hooks added at 0x130a45 (right after `add eax,ebx`:
eax = &key[i], esi = &key[i+1], both 13 floats dumped) and at 0x130a73 (the routine's own coefficient slots
[esp+0xcc..0xd8]). Measured on the first captured call (t = 0.48 over keys with times 0 and 10, so the factor is
0.048):

    w = 0.993308, 0.0066908, 0.0435026, -0.00219341

which is the textbook Hermite basis `1+2t^3-3t^2`, `3t^2-2t^3`, `t+t^3-2t^2`, `t^3-t^2` to every printed digit -
constants 0x191074 = 2.0f, 0x191078 = 3.0f, 0x19107c = -2.0f, the same ladder 0x130fd0 uses. So the coefficient
construction is settled; what is not is the pairing of the four weights with the four field groups: applying them to
the captured records (key i position at +0x04, key i+1 position, key i out tangent at +0x1c, key i+1 in tangent at
+0x10) gives a y of -22.953 where the original stored -22.817, and an x 0.3 away. Since the weights sum to 1 and both
keys carry the same y, no permutation of the four taps explains that y, so one of the *loads* is not the field it was
read as. Next probe: log the four loads (0x130a4c `fmul [eax+0x4]`, 0x130a6e `fmul [esi+0x10]`, 0x130a82 `fmul
[esi+0x8]`, 0x130a9c `fmul [eax+0x20]`) with their effective addresses.

**The first basis is a 12-float 3x4.** `[rec+0x168] .. [rec+0x17f]` is the matrix; the floats at +0x180.. (the ones a
16-float read calls slots 12..15) are `[rec+0x198..0x1a4]`, the position and its 1.0 - not a translation row. That
clears up last session's "the matrices carry the position in slots 12..14": they do not, the read was simply 4 floats
too long.

**Flat tables, widened:** `re/flatref.py 48 /tmp/tribes-agent/flat48.json` captures 13 flat materials and
`web/tools/test-flat.mjs` matches all of them, 3328/3328 words bit-exact (the probe still dies after writing its JSON
on the stale `f[11]` print - the file is complete).

**Write-up:** `WRITEUP-effects.md` now exists with "the per-object animation stage (0x13083c)" - record layout, the
0x130248 cursor, the three slerps and the blend, the basis, and the measured-but-unported tail - plus the exact/not
table.

    ~/venv/bin/python -I re/objstack.py 24 /tmp/tribes-agent/objstack.json 60 4
    node web/tools/test-objinst.mjs /tmp/tribes-agent/objstack.json
    ~/venv/bin/python -I re/flatref.py 48 /tmp/tribes-agent/flat48.json
    node web/tools/test-flat.mjs /tmp/tribes-agent/flat48.json

### Session 82, continued - the tail is ported (plain path)

The probe that settled it: log the four loads with their effective addresses (hooks at 0x130a4c / 0x130a6e /
0x130a82 / 0x130a9c) and read the stores back at 0x130a79 (x, right after its store) and 0x130ae1 (all three). Result:

* the pairing was right after all - key i's position x, key i+1's in tangent x, key i+1's position y, key i's out
  tangent y - and `tailPosition` is **40/40 records, all three coordinates bit-exact** at the stores. The earlier
  "y = -22.953 where the original stored -22.817" was an artifact of comparing against the record's `+0x198` at the
  *0x130bc6 epilogue*, where it has already been overwritten (below);
* `[rec+0x168]` is a row-major 4x4 **whose last row is the position**: `[rec+0x198]` *is* `+0x168 + 0x30`, and
  `[rec+0x1a4] = 1.0f` closes it. So the position store is also the matrix's translation store, the scale product
  leaves it alone (scale's last row is 0,0,0,1) and zeroes row 2 when `[rec+0x98] = 0` - the "slot 10 = 0" puzzle
  from last session was a record with z scale 0;
* 0x1339b0 leaves the record alone: `+0x168` measured identical across the call in 40/40, so the copy is record ->
  class table, as matref.py says;
* the class path is flagged by the vtable call itself (hook at 0x130b53), not by `[rec+0x1bc] >> 16`: that field is read
  at 0x130b31, late in the call, and 33 of the 55 records take the call. On the 7 records that do not, `tailMatrices`
  reproduces **+0x168, +0xe8 and +0x128 bit-exactly, all 16 floats each (7/7)**.

Ported: `tailWeights`, `tailPosition`, `tailMatrices` in `web/js/render/objectinst.js`; `test-objinst.mjs` checks them
(position on every record, the matrices on the class-free ones). Also written: `WRITEUP-asm.md` - the coefficient
ladder, the overlapping last row, the sentinel key search and the inverse - and `WRITEUP-effects.md` updated to match.

    ~/venv/bin/python -I re/objstack.py 24 /tmp/tribes-agent/objstack.json 60 4
    node web/tools/test-objinst.mjs /tmp/tribes-agent/objstack.json
    -> tail position 40/40, matrices +0x168 7/7, +0xe8 7/7, +0x128 7/7

## Session 83 - the class call at 0x130b53, measured and ported (45/45 records)

**The probe.** `re/objstack.py` now dumps the slot at 0x130b53 (class index from `[rec+0x1bc] >> 16`, the slot address
from `ebx + edx`, its +0x45 argument, +0x49 function and 16-float matrix, and the record's own +0x168), the slot
matrix again at 0x130b65 (the multiply's entry, i.e. after the class function returned) and +0x168 at 0x130b6a (the
multiply's exit). Its 0x130bc6 exit hook is now depth-aware - a stack of every entry, and only the case whose record
matches is finished - which alone raised the capture from 55 to **60 cases with output**: a nested 0x13083c used to
close the outer case early.

    ~/venv/bin/python -I re/objstack.py 24 /tmp/tribes-agent/objstack.json 60 4     # ~73 s
    -> cases 60 (60 with output), 45 with all five call sites

**What the call is.** 38 of the 60 records take it. Every one resolves through the class table to **fn 0x130434**,
the mesh animation, not a third routine; class indices 1, 4, 7, 12, 15 (7, 7, 12, 6, 6 records). `eax` at the call
equals `[slot+0x45]` in 38/38. The slot matrix the call finds has been rewritten by the time it returns in **5 of the
38**. The product at 0x130b65 is `[rec+0x168] = [rec+0x168] * [slot+5]` with the *post-call* matrix (0x130b57
reloads the table pointer and recomputes the slot, so the memory is read after the function ran): `mul4` reproduces
the store at 0x130b6a **38/38 bit-exact**, and the working matrix the call sees is the port's basis + position row +
1 in **38/38**.

**A real bug the wider capture exposed.** `tailMatrices` computed `+0xe8` from the *scaled* matrix. The original
computes it at 0x130b7d, one call *before* the scale product at 0x130b8a, so e8 never sees the scale. The old 7/7
could not see it: all 7 class-free records have unit scale (as 18 of 55 did). The class records do not - 0.625 in one
scene - and e8 came out 0/38 until the order was fixed. This is the second already-green piece this capture has
corrected, after {rec+0x168} turning out to hold the position row.

**Result.** `tailMatrices(rec)` takes `rec.classMatrix` (the post-call slot matrix) and applies the 0x130b65 product
before the two 0x133b2c products; the class update itself stays `slotCall`'s job (0x130434 is `meshanim.js`). Test:

    node web/tools/test-objinst.mjs /tmp/tribes-agent/objstack.json
    -> composition 45/45 (all four stages), cursor 45/45, tail position 45/45,
       no class call 7/7, class call 38/38 (+0x168, +0xe8, +0x128, 16 floats each)

Nothing is skipped any more except 0x130248's `[rec+0x1b9]` bit-4 warp, which has never fired. Docs updated:
README's objectinst row and prose, the class-call section of `WRITEUP-effects.md`, and `WRITEUP-asm.md` now carries
the 0x130b31..0x130b8a ladder with the two traps (post-call slot, e8 before the scale).

## Session 84 - the display list from the archive: 0x12c060's 0x3c records, 226/226 objects

The last input the object stage still took from the capture was the list 0x15a824 walks: the mesh's 0x3c-byte records,
base at [mesh+0x18] and count at [mesh+0x1c]. Their builder is 0x12c060..0x12c1b3 (called from the fill), and reading
it against the archive settles every field:

* `0x12c072` stores `3` at `[obj+0x10]`;
* `0x12c080..0x12c0c6` turns the triangle quad's first three dwords into pointers: `[obj+0x30/0x34/0x38]` =
  vertex buffer + index * 0x60;
* `0x12c0d0` is the material: `imul esi,[ecx-4],0xb9`, the *fourth* dword of the quad, and `[obj+0]` = the material
  array (0x1a1450) + index * 0xb9.

So the list is fully derivable. **Measured before writing anything** (`re/tailsref.py`'s dump of 0x15a824, the objects
it read at 0x15a82d): all 226 kind-3 objects of scene 1 were found among the archive's 767 triangles by their three
vertex positions - no ambiguity, every triple unique - with the record order +0x38, +0x34, +0x30 equal to file vertex
2, 1, 0; **all 678 vertex coordinates and all 678 vertex normals bit-exact**, and the object's own face normal
(+0x14/+0x18/+0x1c, the normal pass's value) **226/226**. The material's index from the fourth dword gives the right
kind nibble on every row (the older dumps have no +0x6b).

**Ported:** `web/js/render/objectlist.js` (`meshObjectList`, `sceneObjectLists`) builds the records from the fill's own
`verts`/`tris` and the materials' bytes; `scenebuild.js` attaches them to the scene as `mesh.triangles`. The list's
frame-side fields (+0x8 light sum, the tail's +0x2c/+0x30/+0x44/+0x48) start at zero, as the fill leaves them.

**Check:** `web/tools/test-objectlist.mjs` (new) redoes the comparison:

    node web/tools/test-objectlist.mjs /tmp/tribes-agent/objframes.json /tmp/tribes-agent/tails1.json
    -> 32 meshes / 7 objects from the archive: 767 triangle records
       captured kind-3 objects 226, found 226; positions 2034/2034, vertex normals 2034/2034,
       face normals 226/226; material 0/0 (the capture dumps no b6b)

(tails2/tails4 are later scenes; the test is per scene by construction.)

What this does not settle: which meshes a frame stages (the cull decides that, instancing.js), the light sum the tail
computes into +0x8, and the per-span texture/palette binding - still the capture's.

## Session 85 - a frame drawn from the archive: render/sceneframe.js, 62950/62950 lit pixels covered

Goal: wire the ported object stage into a first test scene, so a frame is drawn from the archive instead of from a
capture. `web/js/render/sceneframe.js` now runs the original's frame in its order and `web/tools/sceneframe.mjs` writes
the result as a PNG.

**The wiring the captures settled.** The chain node's payload is the 0x3c object record; the walk's switch reads the
*material* through it: `0x132af8 mov ebx,[eax]` (payload), `0x132afa mov dl,[ebx+0x6c]` (kind), and the two words the
kind cases test are `[material]` (texture base, 0x132b29 / 0x132b43) and `[material+0x10]` (palette pointer, 0x132b56).
`re/dispref.py` dumps exactly those (`ctxp = [eax]`, `type = u8(ctxp+0x6c)`, `w0 = u32(ctxp)`, `w10 = u32(ctxp+0x10)`),
which is why `entryFor(kind, base?, palette?)` is the correct call for kind 3: a textured material takes 0x1322ac
(affine) and an untextured one 0x132118 (perspective).

**What the frame runs.** mesh animation 0x130434 -> camera 0x1312d4 -> per mesh 0x14c3d0 (view matrix, cull, lights) ->
0x15a824 over each mesh's 0x3c list -> 0x14c5b8 split -> 0x132a73 walk -> the drawing entry -> the rasteriser. The
records handed to the entries are the 0x3c objects' own vertex records projected by `projectVertex` (the entry's clipper
reads vx/vy/w, and the rasterisers read +0x20/+0x24/+0x2c/+0x30, exactly the fields the vertex pass and the fill write).

**Measured** (`node web/tools/test-sceneframe.mjs`, reference `re/fbwr.py 5 /tmp/tribes-agent/fb12.json 22`): scene 1 at
t = 5.351 (vt 22.0056 - 16.6546, the scene's start from the camera probe's vt 17.1346 = time 0). 32 meshes, 25 staged /
7 culled, 489 triangle records, 254 nodes; entries 95 perspective (0x132118) + 95 flat (0x131f80) + 64 affine
(0x1322ac); 0 draws fall into an unported rasteriser. Against the demo's frame: **62950 of 62950 lit pixels covered, 0
missed**, 1050 pixels painted that the reference leaves black, **5282/64000 bit-identical**.

**Negative results worth keeping.**

* The camera record cannot be derived yet: seven records, current-shot state 0x1154d7 not ported. The tool draws each:
  records 0, 3, 4, 5 miss 62k pixels (close-ups of one object), 1 and 2 miss ~6.2k, record 6 misses none. Record 6 is
  the default on that evidence, not on a derived rule.
* The fov track of every scene-1 record is one key, so `updateCamera`'s focal block (guarded by factor > 1e-4) never
  runs and +0x38/+0x3c stay at their frame-context values. The frame therefore uses the 320x200 pair project.js
  documents (238.532 / 198.778); without it every projection is NaN and the frame is empty (observed: 0 rows).
* Seeding the mesh's +0x1a8 with its fill matrix (or with T(+0x1e8)*M) and re-running drops the frame to 2 pixels: the
  identity the fill leaves is what the frame's own sequence expects, so the missing piece is not that matrix but the
  0xf4 object pass 0x13110c, whose records the scene setup 0x115496 builds (the EXP's `counts.extra` is 0, so the
  archive does not carry them).
* UV: the fill's 0x3c record has no uv index (0x12c060 writes the three vertex pointers and the material only), so the
  record's u/v come from the uv array at the vertex's own index; forcing u = v = 0 collapses the frame to 57 identical
  pixels and 12 colours against 5282 and 1577, which supports that mapping.
* `+0x6d` (the mode byte the entries branch on) is never written by the loader and the material array is calloc'd, so 0.

The colour difference is not chased further here: the rebuilt scene's vertices already drift 1-2 ULP (Session 82,
`test-rebuild`), which moves every textured sample, and 0x115496's picture setup plus the 0x11952c fade are not applied.

## Session 86 - the 0x1c0 record audited word by word, and what is left for playback

Goal: check the fields 0x13083c touches that the port still ignores, then say what stands between the drawn frame and
playback. New tool: `web/tools/test-objrecord.mjs` (the objphase capture, rebuilt from the archive, 300 flips / 2093
poses; every dword of the 0x1c0 record compared, not just +0x168 like test-rebuild).

**The fields, from the listing (`[ecx+..]` operands of 0x13083c..0x130c0f).** Reads: +0x44 (m44), +0x84/+0x88/+0x8c
(only to build a matrix no multiply ever takes - the dead store), +0x90/+0x94/+0x98 (scale), +0xa4/+0xa8 (the two key
array pointers), +0xcc (key index), +0xd0 (position index), +0xe0 (fraction), +0xe4 (stamp), +0x1ba/+0x1bc (the two
class words). Writes: +0xac, +0xbc (the cached quaternion pair), +0xcc, +0xd0, +0xd4, +0xd8, +0xdc, +0xe0, +0xe4,
+0xe8..+0x127 (the pose), +0x128..+0x167 (its inverse), +0x168..+0x1a7 (the working matrix incl. the position row
+0x198..+0x1a4) and the slot matrix at 0x130ba7.

**Measured** (`node web/tools/test-objrecord.mjs /tmp/tribes-agent/objframes.json`, exit 0):

    0xac, 0xbc, 0xcc, 0xd0, 0xd4, 0xd8, 0xdc, 0xe0, 0xe4, 0x1ba, 0x1bc   2093/2093 exact
    read fields 0x44, 0x84..0x8c, 0x90..0x98                            2093/2093, 6279/6279, 6279/6279 exact
    0x168 30902/33488 (worst 1278 ULP), 0xe8 30876/33488 (1022), 0x128 29350/33488 (4974),
    position row 8008/8372 (8) - the rebuilt scene's documented drift, bounded in the tool
    0xa4 / 0xa8 0/2093 - pointer fields, the port keeps the arrays by reference
    0x0 299/2093 - a heap pointer the loader writes, not modelled
    every other dword of the record identical to the capture

**Findings.** (1) The two *ignored* fields are exactly the pointer fields (+0xa4/+0xa8, and +0x0 which 0x13083c does
not read at all) - every scalar and quaternion the routine reads or writes is bit-exact, and every matrix differs only
by the drift the port already documents. (2) The README claimed the `[rec+0x1b9]` bit-4 warp was "not ported": it *is*
in `objphase.js seekQuat` (since the first object-phase commit), it simply never fires - bit 4 is clear on all 2093
poses here and all 45 objstack calls. The doc now says ported-but-unmeasured; `objectinst.js`'s own cursor still lacks
it. (3) The dead +0x84..+0x8c matrix is not built by the port; the dwords are untouched, so they still match.

**What is left for playback** (README section of the same name, each item backed by the code/measurements): the 0xf4
scene objects and 0x115496 that builds them; the driver's picture setup 0x115496 / particle update 0x1167d8 / scene
update 0x1154d7 (camera-record selection lives there); the light chain 0x1193f0 and particle list (billboard 0x116ae4 is
ported, flare 0x129808 is not); audio (module via libopenmpt, none wired); the texture-binding branches scene 1 does not
use; the fill's scalar-track records (scenebuild throws); the player's live loop and the whole-frame budget (only span
loops are timed: 0.8-1.05 ms); seek (cursor state, no checkpoints); and whole-run pixel comparison (one frame measured,
5282/64000 identical).

## Session 87 - the demo's own camera for the reference flip: record 5 at time 58.2, not record 6 at 5.351

Goal: turn the camera record from an argument into something measured, the last free input of the archive frame.

**What the demo itself did at the reference flip (vt 22.0056).**

    ~/venv/bin/python -I re/camref.py 23.0 /tmp/tribes-agent/cam24      # [0x1a13e8], [0x1a144c], the stride
    ~/venv/bin/python -I re/camwalk.py 23.0 /tmp/tribes-agent/cw22.json 400   # every 0x1312d4 call: ptr, time, record

`camref` shows the pointer switching from record 0 (`0x40fc5e0`) to `0x40fcbf8` at vt 17.142 and staying there, and
`(0x40fcbf8 - 0x40fc5e0) / 0x138 = 5`. The captured records agree with the archive's by count too: `cam_05.bin` holds
counts 2/1/1/1, which is SCENE1.EXP's scene record 5, and its A-track first value 35.4479 is the file's - so memory
index 5 *is* `parsed.scenes[5]`.

`camwalk` gives the time argument of each camera call: 0 at vt 17.1346, 57.48 at vt 21.9199, 58.2 at 21.9842, 59.04 at
22.0485. So the scene clock runs at **12.0 units per second** and starts at vt 17.1346 - the `speed` field camref logs
is 12.0f, and 12*(21.9842-17.1346) = 58.2 to the second decimal. The flip at 22.0056 was therefore drawn with the call
at 21.9842: **record 5, camera time 58.2**. The port's `updateCamera` at that record and time reproduces the demo's
camera position exactly: -832.3772583007812, -21.550474166870117, 13.599431037902832.

**What that does to the frame measurement.** `test-sceneframe.mjs` now draws at 58.2 and asserts record 5:

    record 5: equal 1172/64000, ours 288, covered 288/62950, added 0, missed 62662, unported draws 0
    record 6: equal 5541/64000, ours 64000, covered 62950/62950, added 1050, missed 0

with 24 of 32 meshes staged for record 5 (30 for record 6), 487 triangle records, 231 nodes, entries 78 perspective /
93 flat / 60 affine, 95 rows painted. So the old headline ("62950/62950 covered, 5282 identical, record 6") was measured
on a shot the demo never used: record 6's key track starts at t=290, so at 58.2 the search clamps to its first key and
gives a wide view that fills the screen. The reference frame *is* the desert plus the giant "Alex" lettering and the
kid; under the demo's own camera the port paints only the kid. **The frame is missing geometry, not just colour** -
almost nothing of the demo's shot reaches the rasteriser, so the drift / fade / lights explanations were second-order.

**Open, next.** Why 8 meshes are culled and the 231 drawn nodes cover 95 rows at the demo's shot (the same scene at
record 6 stages 30 meshes and paints 64000 pixels): the mesh world placement (0xf4 objects / 0x13110c records built by
0x115496) is the standing suspect, but nothing is measured about it yet. The camera's orientation was not compared field
by field either - only its position was checked against the capture.

## Session 88 - the player now shows footage: 32 emulator captures beside the 4 exact port frames

The page had 4 bit-exact frames (vt 22.0 / 25.6 / 30.0 / 46.5) and nothing else: for the first 22 s it showed the frame
that belongs at 22 s, and past 46.5 s it held that last picture while the clock ran to 252 s. The port's own renderer
cannot fill the gap yet (at the demo's measured camera it paints 288 of the reference's 62950 lit pixels, Session 87), so
the page now carries the original's own screen as a fallback, labelled as such:

* `re/gold2.py 60` (60 s, 776 flips, 31 full frames + 1 boot frame) then `re/goldframes.py` -> `web/frames/gold/`:
  32 PNGs at 320x200 (the 640x480 mode is the same page doubled: nearest-halved, no palette quantisation, 1.4 MB total)
  with a manifest of flip times and the USS order/row at each. The captures run from vt 2.087 to 59.967, one per second.
* `web/js/player.js` merges the two sets: the exact port frame wins when both cover a time, the capture is used
  otherwise, and the line under the canvas says which it is (`the port's frame at X s (bit-exact)` or
  `emulator capture at X s (the original, not the port's renderer)`) plus the script position. The old note counted
  `manifest.frames.filter(f => f.exact)` and therefore said **"0 verified frames"** - the manifest entries now carry
  `exact: true` (and `export-frames.mjs` writes it), and the note states both counts.
* `web/tools/fftest.mjs` gains two checks: 35.60 s -> the capture at 34.962 s, 22.10 s -> the exact frame at 22.006 s.
  Full run: `ALL CHECKS PASSED`, 0 console errors, canvas 320x200 laid out 4:3.

Limits, for the README: this is footage of the original, not the port's renderer; it stops at 60 s (the demo runs to
252 s) and past 60 s the last capture stays up; there is no audio. A longer capture needs one `gold2.py` run per 60 s of
demo (~2.5 min each at ~3.2x real time on this machine: the 47 s run took 519 flips/21 frames, the 60 s run 776/32).

## Session 89 - the archive frame is bit-exact: 64000/64000 at record 5, t=59.04

Goal: close the gap from Session 87's archive frame (288 painted, 1172/64000 identical) to the demo's own flipped frame.

**What was wrong and what fixed it (measured against `/tmp/tribes-agent/fb12.json`, whose flipped frame is the first flip
after vt 22.0, drawn by the 0x1312d4 call at vt 22.0485 with camera time 59.04 on record 5).**

| step | area | finding | equal pixels (of 64000) |
|---|---|---|---|
| 0 | mesh cull box (`scenefill.js meshBox`, called from `scenebuild.js`) | 0x140c70 (called from the per-mesh init 0x12ff10 at 0x130008) fills +0xb0 (box) and the 8 corners at +0x50 from the mesh's transformed vertices; the port left them zero, so every mesh's cull tested one point and the 8 environment meshes (sky, cliffs, ground) were rejected. `meshBox` ported; 31 of 32 meshes now staged (was 24) | 63349 after the cull/object fixes below |
| 1 | `data/jpeg.js`, `mattex.js` | the 'j' loader 0x11d522 uses libjpeg 6a JDCT_IFAST (AA&N IDCT jidctfst.c, `>>8` multiplies, `rangeLimit` on `v & 1023`) with non-fancy box upsampling; ported as `decodeJpeg(data, {fast:true})` and used for 'j' textures. Against `fb12.json`'s captured tables: **8/8 scene-1 tables 0 diffs** (131072 bytes each: KIDBODY3 4359e60, KIDFACE2 4379e80, SKY7 43c1ee8, GRD6TOP 4401f28, GRD6D/C/A/B.PNG 4421f48/4441f68/4461f88/4481fa8); the 2 PNG index tables 43b1ec8/43a1ea8 are PETFACE/PETBODY 65536/65536 bytes exact; GRD6CLIF.JPG is not bound in this frame (closest captured table 65393 diffs), so its decode is unmeasured here | 63349 |
| 2 | `render/affine.js` | the flat-top branch 0x1455e0 of 0x145386 is the affine setup with x/y swapped: `t=1/(d.x-a.x)`, `tb=(b.x-a.x)*t`, `X=(b.y-a.y)-(d.y-a.y)*tb`, `gu=(b.u-(a.u+(d.u-a.u)*tb))/X`, `gv` likewise, `duPx=((d.u-a.u)-(d.y-a.y)*gu)*t`, `dvPx` likewise, `duSc=gu`, `dvSc=gv`, no draw when f32(d.x-a.x)==0 or X==0. Span 2 (SKY, 145386) then matches all 328 pixels | 63677 |
| 3 | `render/scenelights.js` (new) | the light chain 0x1a1460: setup 0x118448/0x118876 pushes every 0xf4 record whose +0x2c is 0 onto the head (reverse file order), and the driver's 0x11949d calls 0x13110c whose first step 0x130fd0 evaluates the record's 13-float key track (stride 0x34, key at +0x60, tangents zero because the fill does not run the tangent pass) with keySearch + trackPosition (Hermite 2, 3, -2) into +0x14/+0x18/+0x1c. All 7 EXPs' lights have one constant position across their keys and zero tension/bias/continuity. objshade.lightSum now reads `L.at20 ?? L` (instancing.js gives the mesh-space copy at at20). The flat-fill colours of record 5/t=59.04 then match: the 14 bad flat spans (43 wrong + 2 missing px) go away | 63729 |
| 4 | `render/colour.js` in `sceneframe.js` (`opts.fade`) | the frame ends with the colour pass 0x132e82 (driver 0x11952c..0x119588). At the capture's own call: step 0 -> crdalx.rgb (192000/192000 bytes, test-credit), fade level eax=0 (fbwr.py records no r/t0). Applying `fadePage(out, images[0], buildFadeBuffer(), T1_OFFSET, 0)` resolves the remaining 264 CLIFFTOP/wrong pixels (the capture's span 278 writes included the colour pass because the span id stays active after the last draw) | 63993 |
| 5 | `data/mattex.js paletteTable` | 0x116148(edx=2) computes `(a>>1)<<11 | b<<5 | c>>1` over palette bytes the PNG loader keeps already reduced to 6 bits (raw>>2), i.e. plain RGB565 of the 8-bit colour: `((r>>3)<<11)|((g>>2)<<5)|(b>>3)`. The port had used the formula on raw 8-bit colours; the two captured palette tables (PETBODY.PNG 0x40ebd88, PETFACE.PNG 0x40ec540) match **256/256 entries each** (`test-sceneframe.mjs`). Fixes the last 7 PET pixels | **64000/64000** |

Other fixes carried in the same commit (found while measuring): `objectlist.js` reads the per-triangle uv indices (0x12c102's
branch) and uses the shared uv pair 0 when nu == 0; `scene.js` reads the vertex flags as the int view; `project.js` and
`objtable.js`/`walk.js`/`scenebuild.js` corrections (see their diffs); `re/instref.py` takes FROM_VT so a late capture window
stays small. `re/rc/x86js.py` and `re/rc/js/tribes.gen.mjs` (oracle generator: 8/16-bit shl CF and concatenating patches)
stay uncommitted on purpose.

**Measured numbers (record 5, t=59.04, `node web/tools/test-sceneframe.mjs`).**

    32 meshes, 31 staged / 1 culled; 765 triangle records, 261 nodes inserted/walked/drawn
    entries 110 perspective + 92 flat + 59 affine, 0 unsupported; affine paths {rows: 157}
    92,296 pixels painted by the walk (rows 1268, widest 169), then the colour pass (step 0 crdalx.rgb, level 0)
    captured palette tables: 2/2 matched
    record 5: equal 64000/64000, ours 64000, covered 64000/64000, added 0, missed 0, unported 0
    other records (diagnostic only): 0 2642, 1 3313, 2 3088, 3 5181, 4 4187, 6 10971 / 64000

Tests: `node web/tools/test-sceneframe.mjs` ALL EXACT (64000/64000); `node web/tools/test-mattex.mjs /tmp/tribes-agent/tex555.json`
passes (82/82 flat, 184/184 textured, 266 materials); `node web/tools/test-frame.mjs /tmp/tribes-agent/fb12.json` 64000/64000;
`test-fade.mjs` 5630/5630; `test-credit.mjs` exact; `test-proj.mjs`, `test-chain.mjs`, `test-depth.mjs` need captures
not on disk (`proj.json`, chainref, depthref) and were skipped; `test-synthtex.mjs` was skipped (its capture
`/tmp/tribes-agent/synthtex.json` is not on disk); `test-tex.mjs` has no reference dir on disk.

**Honest limits.** One frame of one scene is measured. Its camera record/time (record 5, t=59.04), its credit step (0) and
fade level (0) are the capture's own values, not derived by the ported script/clock rule yet; the other camera records only
appear as a diagnostic table. The particle list/flare/light-node draws, other scenes, other times and the live browser
loop are unchecked; the player still shows the 4 exact frames + 31/32 emulator gold captures, not this renderer.

Commands: `node /tmp/tribes-agent/eq.mjs 59.04` (scratch: before fade 63729, with fade 63993, palette fix 64000);
`node web/tools/test-sceneframe.mjs`; `node web/tools/sceneframe.mjs 59.04 /tmp/tribes-agent/sceneframe.png 5`;
`node /tmp/tribes-agent/checktables.mjs` (scene-1 texture tables); `node /tmp/tribes-agent/spancheck.mjs 59.04`.
Not pushed.

## Session 90 (2026-12-15) - the shot from the script: camera record/start/rate, credit step and the scene clock

Goal: close part of README item 2 - turn the script timeline into the frame's `(camera record, camera time, credit step)`
instead of taking them from the capture.

**What the script does (read off the listing, then measured).**
- `SetCam <record> <start> <rate>` (0x111ef0): appends an entry whose start function 0x1100c8 sets
  `[0x1a13e8] = [0x1a144c] + 0x138*record`, copies `rate` to `[0x1a1288]` when non-zero, and sets the scene tick
  counter `[0x19437c] = trunc(start * [0x190004] / rate)` (`fld start; fmul [0x190004]; fdiv rate; call 0x11338e`
  truncate; `fistp`). So `start` is the camera time the shot begins at, `rate` the scene units per second. `Play
  <rate>` (0x1119e0) writes the same `[0x1a1288]` and copies it into a list at `0x1a0720`.
- `showcredit` (0x1126bc) appends an entry whose start function 0x110f0c increments `[0x194308]`; the colour pass
  shows step = count - 1 (0x1194d9), and a showcredit entry inherits the previous entry's loop function through the
  parser's copy at 0x11273d.
- `Init scene1.exp` (0x111798, start 0x117924) loads the scene, resets `[0x19437c]` (0x117990), clears the one-shot
  flag `[0x1959a8]` (0x117aae) and gives the Init entry the scene's loop (0x119338). The driver's first call after
  the load zeroes `[0x19437c]` again when `[0x1959a8] == 0` (0x119350) - so the scene clock starts at the scene's
  first frame, not at its script row.
- The tick counter `[0x19437c]` and the fade's counter `[0x194380]` are incremented together by the PIT-ISR callback
  0x1133b0 (`inc [0x19437c]; mov eax,[0x194380]; inc [0x194380]; ret`), registered with period 0x2e9b = 11931
  (0x11347c..0x113486) on the 1.193182 MHz PIT: **1193182 / 11931 = 100.00687 ticks per second**, not 100. The PIT
  divisor is 8522 (140.012 Hz) once the module plays, so the ISR adds 8522 per tick and fires the callback every
  1 or 2 ticks.

**Measured against one emulator run** (`re/clocksref.py 23.0 /tmp/tribes-agent/clocksr.json`, ~70 s wall). The probe
hooks the dispatcher 0x111368, the SetCam/showcredit start functions, the two driver resets, and every 0x1312d4
camera call, and dumps the clock constants and the four timer-table entries at the end.

    consts: [0x190004] = 100.0, [0x190c11] = float32(0.01), 0x190c15 = -0.5, 0x190c25 = 2.0, div 0x177b2e = 8522
    timers: period 8522 (XM player), period 11931 cb 0x1133b0 acc 1542 at the end, two disabled
    entry moves: vt 14.8299 (0,0 Init, start 0x117924), 17.1346 (0,1 SetCam, start 0x1100c8),
                 17.1703 (0,1 Play, loop 0x119338), 18.8059 (0,32 showcredit), 22.5627 (1,4 showcredit)
    SetCam start: record 5, start 0.0, rate 12.0, tick after 0 (from 223 before)
    showcredit at vt 18.7345 (count 0 -> 1) and 22.4984 (1 -> 2)
    camera calls: 116 captured, 109 at the scene's rate 12 (7 at vt 17.1346 with rate 45 / record 0 are the
                  Init loop's first frame before the SetCam entry ran)

**The port's rule** (`web/js/render/scenestate.js`, `data/script.js` fields renamed `cameraStart`/`cameraRate`):
`scriptStateAt(states, table, clock, vt)` gives `{scene, camera, cameraStart, cameraRate, play, credit, creditStep}`;
`setCamTick(start, rate) = trunc(start * 100 / rate)`; `cameraTime(state, tick) = sceneTime(setCamTick + tick, rate)`;
`TICK_HZ = 1193182 / 0x2e9b`. `web/tools/test-scenestate.mjs` on the probe dump:

    [0x190004] = 100 = TICKS_PER_TIME; tick timer period 11931 = TICK_PERIOD; TICK_HZ 100.00687285223368
    entry changes 5/5 same (order, row); start functions are the port's commands
    SetCam start: script record 5 / start 0 / rate 12 = original 5/0/12; setCamTick = 0 = original tick 0
    camera record 109/109 calls match the script's last SetCam
    credit count 108/109 camera calls match the script's showcredit count
      (the one miss sits inside MUSIC_START's +-0.02 s: emulator second showcredit vt 22.4984, row clock 22.521)
    camera time argument: 60 calls == sceneTime(tick, rate), 49 == sceneTime(tick-1, rate), 0 other
      (the 49 are calls where a PIT tick fired between the driver's time computation and the camera call)
    reference call vt 22.048456983: scene scene1.exp, record 5, start 0, rate 12, credit step 0;
      cameraTime(state, 492) = 59.03999710083008 = the demo's own time argument (492 * 12 * float32(0.01))

**The reference frame is now fully script-derived except its fade level.** `test-sceneframe.mjs` reads the
reference `vt 22.048456983` and tick `492` (both from `re/clocksref.py`), derives scene/record/start/rate/step from
the script, checks the capture's own 0x132e82 step is the script's step 0, and renders the frame at
`cameraTime = 59.03999710083008`: still **64000/64000 bit-identical** (the previous run used the literal 59.04).
`sceneframe.mjs` gained `--vt VT TICKS OUT.png [LEVEL]`; the old positional form stays.

**What is still not derived.** The tick count at a given demo time: the counter is zeroed at the scene's first
frame after the file load (vt 17.1346 for scene 1) and the loader itself takes 2.3 s of virtual time at 50 MIPS, so
the scene's t=0 is 2.34 s after music row 0 (vt 14.8299) and not a function of the music position. The emulator's
PIT discretization (140.012 Hz PIT ticks driving the 11931-count timer) makes the count at a given vt quantized;
a free-running 100.00687 Hz counter gives 491 ticks at 22.048456983 from the 17.134591 reset, the emulator's PIT
phase gave 492. And the fade level still comes from the capture's eax (0): `creditFade.js` is exact on 263/263
emulator calls but the frame needs `r` ([0x194380], the same timer, never reset) and `t0` ([0x1c2bc0], r at the step
change), neither of which the probe fitted yet.

Other checks: `node web/tools/test-scenestate.mjs` ALL EXACT; `node web/tools/test-sceneframe.mjs` 64000/64000 at
the derived shot; `node web/tools/sceneframe.mjs --vt 22.048456983092212 492 /tmp/tribes-agent/sceneframe-vt.png 0`
prints the derived shot and the same 92,296 walk pixels; `test-timeline.mjs` could not run (its capture
`/tmp/tribes-agent/script75.json` is not on disk; `statesOf`'s renamed fields are not referenced by it).
Not pushed.

## Session 91 (2026-12-15) - the fade level of the reference frame from the ported curve

The frame's last capture input was the colour pass's fade level. `re/clocksref.py`'s camera-call log already holds
the two values the fade law needs at each 0x1312d4 call: `r` = [0x194380] (the same 100.00687 Hz PIT-timer counter
as the tick, never reset) and `t0` = the float32 at 0x1c2bc0. At the reference call (vt 22.048456983, tick 492):

    r = 717, t0 = 389, credit count 1 (step 0)
    creditLevel(717, 389) = trunc((717 - 389) * 2.0) = 656 -> mirror 510 - 656 = -146 -> clamp 0

and the capture's own 0x132e82 ran with eax 0, so the ported curve gives the value the original passed. The earlier
"the original hands 0 where the listing's mirror gives 312" note in driver.js was a wrong counter read ([0x19437c]
instead of the fade's [0x194380]); `creditFade.js` was right on 263/263 calls (re/creditref.py, test-fadecurve.mjs).

What t0 is, from the listing: the driver compares the credit count with [0x1959bc]; on a change it copies the
picture pointer (0x119509) and stores `r` into 0x1c2bc0 as float32 (0x1194ef..0x119521) at the fade of the first
frame of the new step. In clocksref that first frame is vt 18.7416 with r 386 and by the next camera call t0 is 389
(the next frame sees 389 - the walk between camera and fade took 3 ticks of virtual time); step 2 first frame r 762,
next frame t0 765. So t0 is not exactly `r` of the camera call, it is `r` at the fade phase.

Changes:
- `web/tools/test-sceneframe.mjs` reads r/t0 at the reference call from clocksr.json (arg 2, default
  /tmp/tribes-agent/clocksr.json), computes `creditLevel(r, t0)`, asserts it equals the capture's 0x132e82 eax, and
  renders with that level instead of the capture's eax. Reference camera call tick also checked against REF_TICK.
- `web/tools/test-scenestate.mjs` adds a check: `creditLevel(ref.r, ref.t0) === 0`.
- `web/js/render/creditFade.js` header corrected (fistp stores to [esp+0x8], t0 = r at the first frame of the step,
  r advances by 4-7 per frame, not reset); `web/js/render/driver.js` fade comment points at creditLevel and drops the
  stale "tail not measured" note; README's matching bullets and item 2/9/table row updated.

Checks (this session, node):
- `node web/tools/test-scenestate.mjs` -> ALL EXACT (14 checks, including the new fade one)
- `node web/tools/test-sceneframe.mjs` -> "colour pass: step 0 -> crdalx.rgb, level 0 = creditLevel(r 717, t0 389),
  capture eax 0"; record 5 = 64000/64000 bit-identical; palettes 2/2
- `test-fadecurve.mjs` not re-run (its capture /tmp/tribes-agent/cr46.json is gone; 263/263 is the earlier measured
  result). test-timeline.mjs still cannot run (script75.json missing). Browser player not opened.

What the frame still takes from the emulator: only the scene clock's phase at the camera call (tick 492, r 717,
t0 389); everything else is archive + script + ported code. Not pushed yet before this commit.

## Session 92 (2026-12-15) - a second captured flip (63991/64000) and the readable port live in the web player

**Second flip measured.** `~/venv/bin/python -I re/fbwr2.py 23.0 /tmp/tribes-agent/fb16.json 22.93 1` captured the
next flip (vt 22.956..23.934, camera call at vt 22.962665: tick 583, time 69.95999908447266, record 5, rate 12,
credit count 2 -> step 1 crdcml.rgb, fade r 811 t0 765 -> level 92 = the capture's own 0x132e82 eax 92). New tool
`web/tools/test-sceneframe-run.mjs CAPTURE CLOCKSR` pairs each fbwr2 frame with its 0x1312d4 call, derives the shot
from the script and checks record/rate/count/time/step/level against the probe. Result: state, time and level all
match; the archive frame is **63991/64000**, 9 pixels differ at (157..164, 80..82), written by one perspective
byte-texture span 0x145386 (EIP 0x145ec8 in the capture's writes, span ids 1 and 6). Not fixed; listed in the README.
The 9 do not sit in the colour pass (no colour-pass write touches them).

**Correction (Session 93).**  The 9 pixels were not written by span 0x145386: their last writers are the flat fills
(0x142876 runs, sids 165 and 178) and the cause was `dispatch.js` rounding the fill's colour index instead of
truncating it (0x11338e forces the x87 control word to truncate).  With `Math.trunc` the flip is 64000/64000.

**clocksref.py extended**: hooks 0x119588 too, stores `fades` [{vt, r, t0, level, step, count}] in the JSON (the old
clocksr.json still works for test-scenestate/test-sceneframe). Ran to 47.0 s: /tmp/tribes-agent/clocksr47.json
(vt 47.0, 263 colour-pass calls; 12 entry moves: Init, SetCam+Play, three showcredit, SetCam 0 140 9, SetCam 6 250 31,
TitleParticles, deinit/init scene2, SetCam 0 20 27 + play). SetCam stores tick = trunc(start*100/rate) as the
absolute counter (140/9 -> 1555; camera call 27.155 sees tick 1561, time 1561*0.09 = 140.49), so ticksSinceStart =
tick - setCamTick(...). `web/tools/export-sceneframes.mjs CLOCKSR [OUT]` writes
`web/assets/timeline/scene1-frames.json`: one entry {vt, tick, r, t0} per scene-1 colour-pass frame whose script
state, camera time (tick or tick-1) and creditLevel(r,t0) all equal the probe's. 263 calls, 263 paired, 263 in
scene 1: **260 kept, 3 skipped** at script boundaries (vt 22.4984/26.9623: row-clock showcredit +-0.02 s;
vt 27.0909: row-clock SetCam). Kept range vt 18.7416..35.2402, records 5, 0, 6, credit steps 0, 1, 2; frames before
the first showcredit are skipped (script step -1 vs the driver's unpatched pass). The table ends at
TitleParticles (vt 35.40), whose loop has no 0x119588 call.

**Player now runs the port live.** New `web/js/live.js`: loads `web/assets/tribes.tp7` (a copy of TRIBES.TP7, 5.4 MB;
the root original stays git-ignored) and the frames table; builds SCENE1 once (setup 265 ms in node, 10-15 ms/frame);
for a time picks the last frame vt <= t (valid up to 0.16 s after it, the widest measured gap is 0.136 s), derives
the script state, camera time = cameraTime(shot, tick), level = creditLevel(r, t0), and calls renderSceneFrame; the
RGBA goes to the canvas with putImageData. `js/data/png.js` lost its one Node-only call (`Buffer.concat` -> a
Uint8Array copy) so the PNG texture decoder runs in the browser. `js/player.js` uses live whenever a table frame
covers the time and falls back to the still/capture path otherwise; the label and `PLAYER.state()` name the source
(`live`, `exact`, `gold`) and the live frame's record/time/step/level.

**The exact still frames were stale.** While checking live against the manifest, the browser hash at 22.10 s
(647785075) did not equal manifest fb12 (2332166106): `web/frames/fb12.png` and fb13/fb14/fb15.png were all exported
at commit 5cbc9eb and fb12.png differs from the current port's fb12 frame on 114501 RGBA bytes (our live/node frame
still equals fb12.json's raw frame 64000/64000). `export-frames.mjs /tmp/tribes-agent/fb12.json` re-exported fb12.png
with hash 647785075; fb13/fb14/fb15 could not be re-exported (their captures are gone) and were removed from
web/frames. manifest.json now has the one fb12 entry with t = 22.048456983 (the frame's camera-call vt, the old
22.0056 was a stale flip time). fb12.png = 64000/64000 against the emulator is unchanged.

Checks:
- `node web/tools/test-scenestate.mjs` -> ALL EXACT (14 checks); `node web/tools/test-sceneframe.mjs` -> record 5
  64000/64000 with level from creditLevel(r 717, t0 389).
- `node web/tools/test-sceneframe-run.mjs /tmp/tribes-agent/fb16.json /tmp/tribes-agent/clocksr.json` -> shot matches;
  63991/64000 (exit 1 because the tool requires 64000; kept as the measured result).
- `node web/tools/export-sceneframes.mjs /tmp/tribes-agent/clocksr47.json` -> 260 kept, 3 skipped.
- browser: `node web/tools/fftest.mjs http://127.0.0.1:8123/index.html` (snap Firefox, python http.server on
  web/) -> ALL CHECKS PASSED (17 checks): ready, 0 console errors, 320x200 canvas laid out 1056x792 = 4:3, live
  renderer loaded (260 frames), 22.10 s source live record 5 t=59.03999710083008 step 0 level 0 and canvas hash
  647785075 = manifest fb12 hash, 24.0 s a different live frame, 35.60 s and 46.60 s fall back to captures (34.962 s,
  46.082 s), timeline 63 lines to 252.01 s, pause/play/seek clamp. A browser timing of live play was not measured.
- Not compared with the emulator: the other 258 live frames (records 0 and 6, steps 1 and 2, other fade levels),
  scene 2..7, title/credits draws, audio. Chrome not run. Not pushed before this commit.

## Session 93 (2026-12-15) - the 9 pixels, three more flips (all 64000/64000), the loader's initial focals, the scalar Hermite

**Flat fills truncate.**  The 9 differing pixels of fb16 (vt 22.9627) were traced to the last writers of those pixels
in the capture: flat-fill runs (0x142876, sids 165/178).  0x11338e runs `frndint` with the control word forced to
truncate (`mov BYTE PTR [esp+1],0x1f`), so the palette index is `trunc(level)` (54.66 -> 54, 40.93 -> 40), not
`round`.  `render/dispatch.js` now uses `Math.trunc(levelOf(list))`; fb16 is **64000/64000**.

**Pairing a fbwr2 flip with its camera call.**  A flip interval holds several driver frames (several 0x1312d4 calls).
The page copied out belongs to the driver frame whose colour pass 0x132e82 (`clocksref.py` `fades`: vt, r, t0, level,
step) ran inside the interval.  `test-sceneframe-run.mjs` now finds the pass with the capture's own r/t0/step and eax
and takes the last camera call at or before that pass.  Second nuance: the probe reads [0x19437c] at the camera call
itself, while the time argument was computed by the driver before the draw, so the counter can be one tick ahead
(fb17 tick read 695, driver time tick 694; fb18 882/881; fb19 1035/1034); the tool accepts exactly that one-tick race
and checks the resulting `cameraTime` against the call's own argument.

**Captures fb17/fb18/fb19** (`re/fbwr2.py`, frames in /tmp/tribes-agent):

| flip vt | record | tick | time | step | level | result |
|---|---|---|---|---|---|---|
| 24.0840 | 5 | 694 | 83.27999877929688 | 1 crdcml | 194 | 64000/64000 |
| 33.0118 | 6 | 881 | 273.1099853515625 | 2 crdfln | 0 | 64000/64000 |
| 34.5402 | 6 | 1034 | 320.53997802734375 | 2 crdfln | 0 | 64000/64000 |

**Record 6 before its first fov key: the loader's initial focals.**  fb18 differed on ~63k pixels because our record 6
had no focal before the fov block first ran.  `re/camprobe.py` at vt 33.0118 (2.5 min Unicorn run) shows the original
record's fx/fy = 755.5555419921875 / 629.629638671875 = `focals(100.36311340332031)`, its fov track's first key, and
its position -860.2576904296875 / -23.057268142700195 / 60.16714859008789 = our vector track's value (the scalar key
search's fraction is -inf there, <= 1e-4, so the camera call leaves the focals alone).  The loader itself computes
them: 0x12d012..0x12d078 reads the first fov key (array + 0x20 = slot 1 float 1) and stores the two focals with the
same x87 curve.  `data/scenekeys.js` `sceneCamera` now sets `focalX/focalY` from `focals(fov[1])` and `rollAngle` 0
(the loader does not write +0x40).  fb18 becomes 64000/64000.

**The scalar Hermite in the x87 registers.**  fb19 (record 6 between its two fov keys, t=320.54, fraction 0.043)
was 63999/64000: one pixel at (39,198) written by span 18 (entry 0x14437e).  `re/camprobe.py` at vt 34.5402 gives the
original camera: fx/fy 729.970947265625 / 608.3091430664062, pos -799.4910278320312 / -23.057268142700195 /
59.010467529296875.  Our position matched; the focal was one float32 ULP low (729.9708862304688) because
`scalarTrackValue` evaluated the weights in double.  The A block (0x131326..0x131413): the fraction is the float32
from the search; t2 and t3 stay extended; 3*t2 is narrowed once (`fstp [esp+0x184]`, reloaded by the two adds);
h0 = -2t3 + f32(3t2), h1 = 1 + (2t3 - f32(3t2)), h2 = f + (t3 - 2t2), h3 = t3 - t2; the sum is
(h1*v0 + h0*v1) + h2*out0 + h3*in1.  Rewritten with the dd.js pair arithmetic and the float32 fraction passed in,
`scalarTrackValue` returns 97.0640640258789 and the focals match the probe bit for bit; fb19 is 64000/64000.

**Live camera state per frame.**  `web/js/live.js` now builds a shallow fresh camera per frame (the key arrays are
shared): updateCamera advances the cached key index and, past a fov track's first key, overwrites the loader's
initial focals, so a reused record made a backward seek into record 6 before t=290 use the later focal.

Checks:
- `node web/tools/test-sceneframe-run.mjs fb16/fb17/fb18/fb19.json clocksr47.json` -> **64000/64000** each, exit 0.
- `node web/tools/test-sceneframe.mjs` -> record 5 64000/64000; `node web/tools/test-scenestate.mjs` -> ALL EXACT.
- `node web/tools/fftest.mjs http://127.0.0.1:8123/index.html` -> ALL CHECKS PASSED (17 checks).
- Not compared with the emulator: the other 255 live frames, scene 2..7, title/credits draws, audio; Chrome not run.
- In-between scalar values other than fb19's one fraction, and other camera records' in-between positions, are not
  measured.

## Session 94 (2026-12-16) - record 0 and mid-fade flips: four more captures, all 64000/64000

Goal: compare the port against flips at camera records and fade levels that the four previous captures did not cover
(record 0 was never measured; record 5 was only at level 0/92/194; record 6 only at level 0). Four fbwr2 runs in
parallel (`process_type` background), one flip each, paired by `test-sceneframe-run.mjs` against clocksr47.json:

| capture | flip vt | record | start/rate | tick (probe) | camera time | credit step | fade r/t0 | level | result |
|---|---|---|---|---|---|---|---|---|---|
| fb20 | 19.456..20.406 (cam vt 19.455821) | 5 | 0 / 12 | 232 (232) | 27.84000015258789 | 0 crdalx | 461 / 389 | 144 | 64000/64000 |
| fb21 | 27.212..28.205 (cam vt 27.219443) | 0 | 140 / 9 | 1567 (1568) | 141.02999877929688 | 2 crdfln | 1236 / 1211 | 50 | 64000/64000 |
| fb22 | 29.012..30.005 (cam vt 29.019290) | 0 | 140 / 9 | 1747 (1748) | 157.22999572753906 | 2 crdfln | 1417 / 1211 | 98 | 64000/64000 |
| fb23 | 32.540..33.505 (cam vt 32.547559) | 6 | 250 / 31 | 835 (836) | 258.8500061035156 | 2 crdfln | 1769 / 1211 | 0 | 64000/64000 |

`fb21` and `fb22` first printed FAIL with "ours 63995" / "ours 63992" even though the identity count was 64000: the
reference frames themselves have 5 and 8 zero pixels (background holes at (141..143, 92..93) and around
(130..136, 103..115)), and our frame reproduces them exactly. The test's condition `equal !== 64000 || ours !== 64000`
wrongly required every pixel lit; now it requires `equal === 64000` (a black reference pixel produced as black is a
match) and still rejects any unsupported draw. No port code changed: the renderer was already exact on these frames,
including record 0's camera at t=141/157 (SetCam 140 9) and crdfln at levels 50 and 98.

Checks (`node web/tools/test-sceneframe-run.mjs CAPTURE /tmp/tribes-agent/clocksr47.json`): fb16..fb23 all
**64000/64000**, exit 0 (8 flips: records 5, 0, 6; times 27.84 / 69.96 / 83.28 / 141.03 / 157.23 / 258.85 / 273.11 /
320.54; steps 0, 1, 2; levels 144, 92, 194, 50, 98, 0, 0, 0). `node web/tools/test-sceneframe.mjs`: record 5 at the
reference shot 64000/64000. `node web/tools/test-scenestate.mjs`: ALL EXACT. Browser test not re-run (no web code
changed). Not compared: the other 251 live frames, scenes 2..7, title/credits, audio; Chrome not run.

## Session 95 (2026-12-16) - the particle update 0x1167d8 and its emitter 0x116674, measured on the demo's one particle

**Where the particle path stands.** `re/partref.py 37.0` shows the demo's only particle (`[0x1a1490]` = 1 from vt 35.33
to 44.29, 9569 vertices, size 3, mode 0x6f) is in scene 1 under the TitleParticles loop. Its record is already created
with 9569 vertices at the first update call (vt 35.3259), and `[0x194300]` (the `ParticlesOn` switch) is 0 there, so the
emitter 0x116674 appends nothing in production; the countdowns decay and the vertices move every frame.

**Read from the listing.** 0x115496 is a two-call wrapper (not the object builder): it calls 0x1156c8, which returns 1,
then 0x1258d0 on `[arg+0x80]`'s vtable entry [ebx+4] (`mov eax,[eax+0x80]; mov ebx,[eax]; call [ebx+4]`). The second driver
0x1187dc (the TitleParticles entry and scenes 2..6's loop, entry loop field 0x1187dc) runs the same clock, light chain,
particle update, 0x358 mesh pass, 0xf4 key record pass and walk 0x132608 as 0x119338, but has no palette fade 0x132e82:
instead it handles a white flash at [0x1942f4] with a level from `(tick - start) * rate * 0.04`, clamped at 255, passed
to the 0x1159c0 white pass (0x118970..0x118a18). That explains the clocksr47 log's 219 camera calls after 35 s with no
0x119588 fade calls. 0x1154d7 is a wrapper calling 0x1258e8 then 0x1259b3 (not ported).

**0x1167d8.** Order: (1) transform the record's three local vectors +0x04..+0x24 into the world ones +0x28..+0x48:
if +0x4c (a record with a 4x4 at +0x2e8, translation in its last row) maps all three; else if +0x50 (a record with a
position at +0x14..+0x1c) copies that position into both the local and the world position and zeroes the two direction
vectors; else copies the nine floats 0x04..0x24 to 0x28..0x48 (the branch the demo's particle takes: both pointers 0).
(2) if `time < lastTime` (+0x90), lastTime is set to time; dt = float32(time - lastTime) at [esp+0x20]. (3) per vertex
(+0x1c bytes, seven floats x,y,z,vx,vy,vz,life): life = float32(life - dt); if life < 0 the count decrements and the
last live vertex is copied over the slot without advancing the index; else x/y/z += v*d and vx/vy/vz += accel*dt with
each store float32. (4) one emission draw `r = table[(index + 7) & 0x3ff]` (0x1165d0), `n = fistp((r * rateRandom +
rateBase) * dt)` (nearest even), call 0x116674(record, n). (5) lastTime = time. 0x116674 appends n vertices: for each,
six table draws (index +7 each, 0x3ff masked) build position `worldPos + worldA*(r1*0.5+0.5) + worldB*(r2*0.5+0.5)`
(r1/r2 are the first two draws), velocity `velBase + table * velRandom`, life `lifeBase + table * lifeRandom`, then
0x1297d2 advances the LCG at [0x195d7c] (seed = seed*0x41c64e6d + 0x3039, return (seed >> 16) & 0x7fff; 0x1297cc returns
the seed address) and XORs its 0x400 bit into the table index for the next vertex. It returns at once when the flag
[0x194300] is 0 (0x11668b `je`), leaving the count alone; when n is 0 it still adds 0 and leaves the index.

**Ported.** `web/js/data/particleTable.js` (the static 1024-float table at 0x19499c; equal to the emulator's memory
4096/4096 bytes, and to `re/rc/flat.bin` at that offset) and `web/js/render/particles.js` (`updateParticle`,
`spawnParticles`, `nextTableFloat`, `lcgNext`; the pointer branches use dd.js for the x87 transform). `billboard.js`
now reads a vertex's +0x18 as `life` when `row` is absent (the update names it `life`; the billboard draw reads the same
dword). The `partupd.py` probe (`re/partupd.py SECONDS OUT.json [CALLS]`) dumps the record head + vertices + RNG
before/after every 0x1167d8 call, the spawn calls, and once the table and constants. Forcing options:
`FORCE=1` after call 0 writes flag [0x194300]=1 and rates 2.0/0.5 into the record, so call 1 emits vertices;
`FORCE_LIFE=i,j,...` writes 0.5 into those vertices' countdowns, so call 1 removes them.

| capture | calls | what it covers | result |
|---|---|---|---|
| `re/partupd.py 35.7 partupd.json 16` (~70 s) | 5 (vt 35.33..35.63) | call 0 dt=0 (lastTime 342.24 > time 172.51 -> lowered, dt 0, 9-float copy), calls 1..4 dt 1.24/1.085/1.24/1.24 over 9569 moving vertices; no spawn (n=0) | **0 differing**, 66983 dwords x 5 |
| `re/partupd.py 35.45 partupd2.json 4` | 2 | dt 0 and dt 1.24, RNG index 668 -> +7 per update | **0 differing** |
| `FORCE=1 re/partupd.py 35.45 partupd3.json 2` | 2 | call 1: `n = 2`, count 9569 -> 9571, two appended vertices, RNG index 682 -> 1790, seed c46b9b3d -> 95fb7483 | **0 differing** |
| `FORCE_LIFE=0,3,9568 re/partupd.py 35.45 partupd4.json 2` | 2 | call 1: three removals (count 9569 -> 9566), last live vertex copied into each removed slot, rest moved | **0 differing** |

`node web/tools/test-partupd.mjs partupd.json partupd2.json partupd3.json partupd4.json`: **11 calls, 736806 vertex
floats checked, 2 spawned vertices, 0 differing, ALL EXACT**. The vertex update matched with plain double products +
one float32 store per value (each of 66983 dwords x 4 moving frames exact); spawn positions/velocities/lifetimes also
matched with double + one fround (2 vertices only, so the extended-precision edge cases are not exercised there).
`re/partref.py 37.0 /tmp/tribes-agent/partref.json` was re-run after the billboard.js edit and `node
web/tools/test-part.mjs` gives **3 frames, 0 differing, ALL EXACT** (8154/8154/8199 blits).

**Not covered.** The transform (+0x4c) and anchor (+0x50) pointer branches and the matrix layout at +0x2e8 never fire
(both pointers 0 for the particle) - read from the listing only. The record's creation 0x1165ec and what fills its
9569 initial vertices before vt 35.33 are not ported (no 0x116674 call with n>0 runs in the unforced demo). The scene
walk still passes the particle list in empty, and the live player window ends at 35.24 s before the particle starts. No
web player code changed (only `billboard.js`'s vertex-lifetime fallback and a driver.js comment), so the browser test
was not re-run.

Commands: `~/venv/bin/python -I re/partupd.py 35.7 /tmp/tribes-agent/partupd.json 16`;
`FORCE=1 ... 35.45 partupd3.json 2`; `FORCE_LIFE=0,3,9568 ... 35.45 partupd4.json 2`;
`node web/tools/test-partupd.mjs ...`; `~/venv/bin/python -I re/partref.py 37.0 /tmp/tribes-agent/partref.json`;
`node web/tools/test-part.mjs /tmp/tribes-agent/partref.json`.

## Session 96 (2026-12-16) - TitleParticles created and drawn live, scene 2 live, four more flips, x87 camera

**Camera x87.** `render/camera.js`'s vector key search/weights and `vectorTrackValue` now use the 64-bit pair
arithmetic in `render/x87.js` (the original CW 0x037f runs every op at 64-bit significand; `x87.div(x87.sub(time,t0),
x87.sub(t1,t0))`, weights as x87 ops with f32 narrow copies, products/sums left-to-right). Against `re/instref.py`'s
`inst25.json` (first 30 mesh stage calls at vt 25.5267/25.5339, frame 0): campos 0/3 bad, cammat 0/16, m268 0/16,
m2a8 0/16. The flip at vt 25.7267 that was 63999/64000 (pixel 197,137) is now 64000/64000; fb24/26/27 unchanged.

**TitleParticles setup 0x110adc / 0x1165ec.** `render/particles.js` gained `createParticleRecord`,
`particleBounds` (0x116dd8), `spriteBand`/`buildTitleSprite` (0x117258, four bands 0-60/60-90/90-100/100-111 with
kernel 0.06/0.35/1) and `titleParticlesSetup` (adds 10000 to every mesh at0, counts 9569 non-zero bytes of `tribes.pic`,
sets fields, builds bounds, sprite and 9569 vertices with four table draws each). Checked against `re/partinit.py 35.6`
(`partinit.json`): record fields 0 diffs, 999/999 sprite words, 9569 x 7 vertex floats 0 bad, RNG index 668 / seed
0xc46b9b3d, mesh0 at0 10000. `render/scenebuild.js` `meshRecord` now exposes `at0`; `render/sceneframe.js` uses per-mesh
depth bias `fround(depth.bias + mesh.at0)`.

**Kind-2 billboard and 3x3 blitter 0x129a98.** `render/billboard.js` now has `BLEND_CORRECTION` (the four reachable
entries of 0x195df0: 0, 0x1f, 0x7e0, 0x7ff), `blendWord` (sum mod 0x10000, carry into 0xf800, mask 0x820 shifted to a
table index), `blit3` and `drawBillboard`. A first version put the entries one slot too low (array of 65 vs indices
0/1/64/65); the capture's own blitter stores at pixel (230,125) (0x129aee/0x129b20/0x129b5d values fba4/fce6/fe28/ffed)
exposed it. `render/sceneframe.js` builds the walk's particle list from `opts.particles` with `particleNode` +
`insertNode`, calls `drawBillboard` for kind-2 list nodes, and keeps `billboardBlits` in the stats. Against
`partref.json` the geometry/calls stay ALL EXACT (3 frames, 0 differing). TitleParticles frame fbT1 (capture flip
vt 38.154223, first camera call in its interval at vt 38.168507, record 6, time 432.7599792480469): setup lastTime
342.239990234375 (the previous scene-1 frame's time), 37 updates at `fround(t*0.5)` with `particlesOn:false` (the demo's
`[0x194300]` is 0, count stays 9569), then no fade: **64000/64000**, 9235 billboard blits, 0 unported draws.

**Scene 2 0x1187dc.** `re/clocksref.py 63.0 clocksr63.json` logs 818 camera calls (179 TitleParticles rec 6/rate 31,
325 scene-2 rec 0/rate 27, one deinit/load handoff at vt 45.2608 rec 0/rate 31/time 0 excluded) plus 263 fades.
`fbS2a.json` (flip vt 49.410403, camera call 49.417546, time 112.31999969482422) is **64000/64000**: SCENE2.EXP parses
31 meshes, 20 materials, 1 scene, 2 lights; 17 meshes staged, 622 object nodes drawn, 0 unported. The TitleParticles
driver keeps drawing through vt 44.289 after the script's row clock has already moved to scene 2's load lines (the last
10 camera calls), so the exporter picks the title range from the first titleparticles state to scene 2's first rec 0 /
rate 27 call.

**Four more scene-1 flips.** `fb24.json` (vt 23.555471, record 5, time 77.04000091552734, step 1, level 210),
`fb25.json` (vt 25.726714, record 5, time 103.07999420166016, step 1, level 0), `fb26.json` (vt 28.026517, record 0,
time 148.3199920654297, step 2, level 212), `fb27.json` (vt 29.462109, record 0, time 161.19000244140625, step 2,
level 10): `test-sceneframe-run.mjs ... clocksr63.json` gives **64000/64000 each**. The eight earlier flips re-run with
`clocksr47.json`: **64000/64000 each** (fb16..fb23). New node tool: `web/tools/test-driverframes.mjs CAPTURE CLOCKSR`
checks fbT1 and fbS2a, **64000/64000** each.

**Live player.** `web/tools/export-sceneframes.mjs` now writes 764 frames to `web/assets/timeline/scene1-frames.json`:
260 fade (18.74..35.24), 179 title (35.34..44.29), 325 scene2 (45.27..61.48), plus `titleSetupTime`
342.239990234375; fade frames carry tick/r/t0, title/scene2 frames carry the tick found by exact `sceneTime` matching
and the measured time. `web/js/live.js` has three modes; TitleParticles is built lazily from SCENE1.EXP + tribes.pic,
updated per frame, reset by re-cloning the initial record on backward seek; scene 2 uses its own parsed scene and
materials. The ~1 s scene-2 load gap (44.29..45.27) falls back to captures (stale limit 0.16 s). `web/js/player.js`
labels the three modes and shows the live ranges. Headless Firefox `web/tools/fftest.mjs`: ALL CHECKS PASSED - live
renderer 764 frames; 22.10 s hash 647785075 = fb12; 38.20 s TitleParticles (mode title, 9569 particles,
t=432.7599792480469) hash 3421847149 = node fbT1; seek back/forward same hash; 49.43 s scene 2 (mode scene2, record 0,
t=112.31999969482422) hash 1973706742 = node fbS2a; 46.60 s another live scene-2 frame; 44.60 s and 63.00 s fall back
to gold captures; pause/play/clamp pass; 0 console errors.

**Not covered.** The TitleParticles transform (+0x4c)/anchor (+0x50) branches still never fire (read from listing only);
the light/flare draw 0x129808 is not ported (light nodes wrote no pixels in fbT1); other TitleParticles and scene-2
frames and the other 251 fade frames are the same code but not compared with the emulator; scene-2 load gap and scenes
3-6 stay captured; no browser timing of TitleParticles; audio and Chrome not run.

## Session 97 (2026-12-16) - scene 3 live: object rotation slerp order fixed, four flips exact

**Scene 3 clock and frames.** `re/clocksref.py 71.0 /tmp/tribes-agent/clocksr71.json` logs 98 scene-3 camera calls
(vt 64.1449..70.6586, record 0, rate 40, ticks 0..651, times 0..260.4; the handoff call at vt 64.1377 with rate 27 is
excluded by the script-state match). `re/fbwr2.py 65.2 /tmp/tribes-agent/fbS3a.json 64.20 4` captures four flips at vt
64.20, 64.27, 64.33, 64.39; the first camera call in each interval is at vt 64.209138, 64.273418, 64.337699, 64.401979
with times 2.3999998569488525, 5.199999809265137, 7.599999904632568, 10.399999618530273. SCENE3.EXP parses 41 meshes,
15 materials, 3 lights, 3 objects; 0 unported draws, 662 affine rows.

**The bug.** The first render differed on ~2284 pixels, all on the ships' textured hulls (environment exact). Scene 3 is
the first scene whose objects have distinct rotation keys (scene 1's objects 1/2 have 24/22 keys that are all
identical; object 0 has one key), so the object phase's rotation path had never been exercised. `render/objphase.js`
0x13096e called `slerpQuat(out2, out1, out3, t3)`; the original blends `out1` then `out2` (the same order as the mesh
animation 0x130560). With static keys out1 == out2, which hid it. Swapping the two arguments gives **64000/64000 on all
four frames** (`node web/tools/test-driverframes.mjs /tmp/tribes-agent/fbS3a.json /tmp/tribes-agent/clocksr71.json`:
4/4 frames 64000/64000 bit-identical). The object rotation keys are relative increments (chained by `chainQuatKeys`):
treating them as absolute was tested and is much worse (14171 differing pixels).

**Live player.** `web/tools/export-sceneframes.mjs /tmp/tribes-agent/clocksr71.json` writes 862 frames to
`web/assets/timeline/scene1-frames.json`: 260 fade, 179 title, 325 scene2, 98 scene3. `web/js/live.js` already loaded
SCENE2..6 lazily and labels mode `sceneN`; `web/js/player.js` lists all live modes. `web/tools/fftest.mjs` now checks
scene 3 at 64.21 s (mode scene3, record 0, t=2.3999998569488525, canvas hash 1654902647 = node fbS3a frame 0).

**Not covered.** Scenes 4-6 parse and render in node (`/tmp/tryscene3.mjs`: 0 unsupported) but have no emulator captures
or clock logs yet; the other 94 scene-3 frames are the same code but not compared with the emulator; the scene-3 load
gap 61.48..64.14 s falls back to captures; audio and Chrome not run.

Commands: `~/venv/bin/python -I re/partinit.py /tmp/tribes-agent/partinit.json 35.6`;
`node /tmp/test-partinit.mjs`; `~/venv/bin/python -I re/clocksref.py 63.0 /tmp/tribes-agent/clocksr63.json`;
`node web/tools/test-driverframes.mjs /tmp/tribes-agent/fbT1.json /tmp/tribes-agent/clocksr63.json`;
`node web/tools/test-driverframes.mjs /tmp/tribes-agent/fbS2a.json /tmp/tribes-agent/clocksr63.json`;
`node web/tools/test-sceneframe-run.mjs /tmp/tribes-agent/fb24.json /tmp/tribes-agent/clocksr63.json` (also fb25/26/27);
`node web/tools/export-sceneframes.mjs /tmp/tribes-agent/clocksr63.json`;
`cd tribesfi/web && python3 -m http.server 8123` then `node web/tools/fftest.mjs http://127.0.0.1:8123/index.html`.

## Session 98 (2026-12-16) - scenes 4-6 live and exact; scene 6 position track in x87 registers

**Captures and timelines.** `re/clocksref.py 142.0 /tmp/tribes-agent/clocksr142.json` logs the camera calls through
141.9 s (fade 260, title 179, scene 2 325, scene 3 98, scene 4 251 at vt 71.9299..87.6000, scene 5 571 at vt
88.5571..130.0535, scene 6 105 at vt 133.9175..141.9096). `web/tools/export-sceneframes.mjs clocksr142.json` writes
1,789 live frames to `web/assets/timeline/scene1-frames.json`; `web/js/live.js` already ran modes `scene2`..`scene6`
through 0x1187dc and labels them, so scenes 4-6 are played live from the same ported path.

**Scenes 4 and 5.** `re/fbwr2.py 73.0 /tmp/tribes-agent/fbS4a.json 71.95 4` and `re/fbwr2.py 89.5
/tmp/tribes-agent/fbS5a.json 88.74 4` give four flips each. The first renders exposed two issues, both fixed:
- the scene loader's mesh-name depth-bias rule (0x117c1a..0x117c78) was incomplete: `"GRD       "` -> +14000,
  `"GLASSES   "` -> -1000, `"WELL03 "` -> +1500 and `"GROUND"` -> +1500 (`render/scenebuild.js`);
- the script's `Play` queue was not consumed in order; `render/../data/script.js` now pops it in queue order and
  scene 6's Init pops 42 commands before `SetCam 28`.
`node web/tools/test-driverframes.mjs fbS4a.json clocksr142.json` (MES 62/19/2) and `... fbS5a.json
clocksr142.json` (MES 80/47/1) are **4/4 frames 64000/64000** each, 0 unported draws.

**Scene 6.** `re/fbwr2.py 136.0 /tmp/tribes-agent/fbS6a.json 134.1 4` gives four flips; camera calls at vt 134.138874,
134.188870, 134.238865, 134.288861 with times 5.87999963760376, 7.279999732971191, 8.679999351501465,
10.079999923706055, 97 meshes, 53 materials, 1 light. First test: **2/4 bit-exact**, frame 0 = 63997/64000 (3 px:
(21,66), (92,75), (26,106)), frame 3 = 63999/64000 (1 px: (91,29)). The last writers were 0x145386 spans. Capture
vertices of the animated meshes showed two groups: static meshes exact, and animated meshes 0,1,15,16,17,18,20 with a
constant view offset (`ours vx = cap vx - 0.00048828125`, `ours w = cap w + 0.000244140625`), i.e. the stage
translation differed by 1 float32 ULP at 6500. The cause was `render/anim.js` `trackPosition`: the original key
factor `(time-t0)/(t1-t0)` and Hermite weights (0x1305d7..0x130707) are 64-bit x87 register values, with
`f32(a0*t2)` stored and reloaded, and the x coordinate multiplies by the 64-bit weight registers while y/z reload the
float32 copies. The port had computed t/weights in double and used narrowed weights for all three coordinates; on the
mesh's large position values that gave one ULP differences on the animated meshes' matrices. Rewrote
`trackPosition`/`trackWeights` over `render/x87.js` in the original instruction order. `test-driverframes fbS6a.json
clocksr142.json` is now **4/4 frames 64000/64000** (frame 0, 3, exact; 0 unported draws). The earlier experiments
(exact FSIN/FATAN2 in slerp, x87 in `matrix.js`) changed no scene-6 pixel and were reverted; only the position-track
change is kept.

**Tests and player.** Re-ran after the change: `test-driverframes` for `fbS2a`, `fbS3a`, `fbS4a`, `fbS5a`, `fbS6a`, all
64000/64000; `test-sceneframe.mjs` ALL EXACT; `test-scenestate.mjs clocksr.json` ALL EXACT; `test-anim.mjs` slerp
38/38, keySearch 30/30 factors and indices, basis 11/12; `test-mat.mjs` ALL EXACT. `test-animpos.mjs`,
`test-objphase.mjs` and `test-meshanim.mjs` were not re-run because their captures are not on disk in this
environment (`test-animpos` was 156/156 plain + 40/40 forced before the x87 rewrite; the rewrite follows the captured
instruction order and the scene-6 frames are exact). `web/tools/fftest.mjs` now checks scene 4 (71.98 s, hash
1170452517), scene 5 (88.77 s, hash 1821956291) and scene 6 (134.15 s, hash 1795606875) in addition to its earlier
checks.

**Not covered.** The other measured camera frames of scenes 4-6 (scene 4 has 251, scene 5 571, scene 6 105) are the
same code but were not each compared with the emulator; the load gaps fall back to captures; audio and Chrome were
not run.

Commands: `~/venv/bin/python -I re/clocksref.py 142.0 /tmp/tribes-agent/clocksr142.json`;
`~/venv/bin/python -I re/fbwr2.py 73.0 /tmp/tribes-agent/fbS4a.json 71.95 4`;
`... 89.5 fbS5a.json 88.74 4`; `... 136.0 fbS6a.json 134.1 4`;
`node web/tools/export-sceneframes.mjs /tmp/tribes-agent/clocksr142.json`;
`node web/tools/test-driverframes.mjs /tmp/tribes-agent/fbS6a.json /tmp/tribes-agent/clocksr142.json`;
`node web/tools/test-anim.mjs /tmp/tribes-agent/anim.json`; `node web/tools/test-mat.mjs /tmp/tribes-agent/mat.json`;
`cd tribesfi/web && python3 -m http.server 8123` then `node web/tools/fftest.mjs http://127.0.0.1:8123/index.html`.

## Session 99 (2026-12-16) - scene 6 later cameras live; objphase's narrow h1; tatoomorph/DOF not ported

**Captures.** `re/clocksref.py 197.5 /tmp/tribes-agent/clocksr197.json` (~16 min) logs the camera calls through 196.9 s
(scene 6 690 calls, last at vt 196.919221 time 885.5999755859375).  A new lightweight capture tool, `re/fbcap.py`,
hooks only the page flip (0x180880) and saves the 320x200 RGB565 page at the first flip at or after each target vt, so
it runs at clocksref speed (~14 min to 198 s) instead of fbwr2's memory-write logging.  `re/fbcap.py 198.0
/tmp/tribes-agent/fbS6late.json 143.8,152.75,161.65,170.55,179.45,188.35,197.05` gives seven frames.  The flip-only
frame belongs to the **last** camera call before the flip (fbwr2's frame starts at one flip and is captured at the
next, which is why `test-driverframes` uses the first camera call after its `vt`); `web/tools/test-fbcap.mjs` encodes
that rule and renders SCENE6.EXP at the probe's record and time.

**Scene 6 later cameras.** `node web/tools/test-fbcap.mjs fbS6late.json clocksr197.json 143.8,152.75,188.35`:
- 143.8 s (flip 143.8595, camera call 143.780907, record 3, rate 12, time 313.0799865722656): **64000/64000**;
- 152.75 s (flip 152.7587, camera call 152.730142, record 2, rate 30, time 262.79998779296875): **64000/64000**;
- 188.35 s (flip 188.4199, camera call 188.334241, record 6, rate 45, time 499.9499816894531): **64000/64000**.
The unported effects show up as expected: 161.65 s (camera call 161.565101, record 4, time 295, after `tatoomorph` at
152.66 s) is **53235/64000** (diff bbox x 23..316 y 114..199; geometry covered, colours differ); 170.55 s (camera call
170.507193, record 2, time 458.3699951171875, after `initdof1`/`normaltokiddof1` at 170.44 s) is **1/64000**; 179.45 s
has no camera call within 0.25 s before the flip (depth-of-field frames); 197.05 s is an all-black frame (eyetun starts
at 196.97 s, refLit 0).

**Objphase's inlined position track.** Re-running the documented `test-objphase` capture (`TIMES=1.3,4.7,9.9,2.5,6.1,11.4
re/objphase.py 18.0 objphase_doc.json 14.0 12 4`) gave 1941 pass / 3 differ, all the same x translation of object
0x40fb980 at t=1.3 (want -664.1848754882812, got -664.1849365234375).  The cause is a real difference between the two
copies of the Hermite evaluation: the mesh animation 0x1305d7..0x130707 and standalone 0x130fd0 keep h1 in the x87
register (`fst` at 0x13065d/0x13107d), while the object phase's inlined copy 0x1309b3..0x130adb stores h1 with `fstp`
at 0x130a3c and reloads it with `fld` at 0x130a45, so its p0.x multiply uses the float32 copy; h0, h2 and h3 stay wide.
`anim.js trackPosition` now takes `narrowH1` (default false; `objphase.js` passes true).  Results: `test-objphase`
**1944 pass, 0 differ**; `test-animpos` on fresh `re/objref.py 21 animpos.json 14.0 40` **40/40 forced** and on
`re/objref.py 21 objref.json` **20/20 plain**, coefficients 40/40 and 20/20; `test-meshanim` on `re/classref.py 18
m3.json 17.0 1 40` **567 pass, 0 differ** (40 rows, 9 mesh animations); `test-driverframes fbS6a.json clocksr142.json`
still **4/4 frames 64000/64000**.

**Live table and player.** `export-sceneframes.mjs` now keeps scene-6 camera calls at SetCam/effect boundaries with the
probe's own `rec` and `time` (the script state has already moved to the next line while the probe camera call still
belongs to the previous camera), and filters scene 6 to the live ranges `[0, 152.773]` and `[188.22, 196.97]` (the
tatoomorph/DOF stretch is not ported).  `export-sceneframes.mjs clocksr197.json` writes **2,122** frames: 260 fade,
179 title, 325 scene 2, 98 scene 3, 251 scene 4, 571 scene 5 and **438 scene 6** (340 at 133.910..152.773 s, 98 at
188.334..196.919 s).  `live.js` uses `f.rec ?? scriptShot.camera` and `f.time ?? cameraTime(...)`, and reports the
actual camera in `shot` so the player label is right on the transition frames.  `fftest.mjs` now also checks 143.80 s
(record 3, t=313.0799865722656, hash 4098451192), 152.74 s (record 2, t=262.79998779296875, hash 2166074098), 188.35 s
(record 6, t=499.9499816894531, hash 299486113) and that 160.00 s falls back to a capture; **ALL CHECKS PASSED**.

**Not covered.** Tatoomorph (0x110870 and the 0x115958 texture upload), the depth-of-field commands (0x111964..0x111df8),
eyetun/eyepeop (from 196.97 s), audio and Chrome were not ported/run.  The other live frames are the same code but were
not each compared with the emulator.

Commands: `~/venv/bin/python -I re/clocksref.py 197.5 /tmp/tribes-agent/clocksr197.json`;
`~/venv/bin/python -I re/fbcap.py 198.0 /tmp/tribes-agent/fbS6late.json 143.8,152.75,161.65,170.55,179.45,188.35,197.05`;
`node web/tools/test-fbcap.mjs /tmp/tribes-agent/fbS6late.json /tmp/tribes-agent/clocksr197.json 143.8,152.75,188.35`;
`TIMES=1.3,4.7,9.9,2.5,6.1,11.4 ~/venv/bin/python -I re/objphase.py 18.0 /tmp/tribes-agent/objphase_doc.json 14.0 12 4`;
`~/venv/bin/python -I re/objref.py 21 /tmp/tribes-agent/animpos.json 14.0 40`;
`~/venv/bin/python -I re/objref.py 21 /tmp/tribes-agent/objref.json`;
`~/venv/bin/python -I re/classref.py 18 /tmp/tribes-agent/m3.json 17.0 1 40`;
`node web/tools/export-sceneframes.mjs /tmp/tribes-agent/clocksr197.json`;
`node web/tools/test-objphase.mjs /tmp/tribes-agent/objphase_doc.json`;
`node web/tools/test-animpos.mjs /tmp/tribes-agent/animpos.json`;
`node web/tools/test-meshanim.mjs /tmp/tribes-agent/m3.json`;
`cd tribesfi/web && python3 -m http.server 8123` then `node web/tools/fftest.mjs http://127.0.0.1:8123/index.html`.

## Session 100 (2026-12-17) - eyetun, eyepeop, the hand pictures, the initial roll; the player drops every capture

**Drivers read from the listing.** eyetun's loop 0x1195a0 is 0x1187dc's body (time = tick * rate * 0.01, end test
[0x1a1484] - 0.5, particles at t*0.5, mesh pass, f4 pass, walk 0x132608 with edx = 0 = no clear) followed every frame
by the cross-fade 0x1159c0 at level `clamp(cos(tick * 0.006) * 255, 0, 255)` (0x119734..0x11979a, consts 0x190c41 =
0.006, 0x190c49 = 255).  eyepeop's 0x118a30: same body with particles at t*0.3; the walk clears (edx = 1, 0x114b18,
qword 0 from 0x19472c) unless [0x1959ac] is set, in which case yellohnd.jpg ([0x1c2b9c]) is copied into the page first
(0x118c36); then the InitHandy0 fade while [0x1942f8] (level (tick - t0) * rate * 0.44642857142857145 * 0.01, t0 =
the tick of the first driver frame after InitHandy0, 0x118c7b), then while [0x1959a4] (initial data value 1) the zoom
feedback 0x118d17: `page = (page & 0xf7df) >> 1 + (prev[map] & 0xf7df) >> 1; prev = page` with map from 0x117818
(0.9 zoom about (160,100)) and prev from 0x1136ac (memset 0xee).  0x1159c0 is self-modifying: 0x115958 patches its
displacements with A (16-bit page), B (24-bit), the table for B (ecx) and the one for A's fields (ebx); per pixel it is
the colour pass 0x132e82 without the transparency key (`render/pageblend.js crossfadePage`).  Table roles from the
builder 0x11019e: [0x1a1254] = (v*(256-L))>>8, [0x1a1258] = (v*L)>>8 (`fadeTables.js`).  Scene loads pass (B: dither,
A: colour) -> A*L + B*(256-L); InitHandy0 0x110940 passes (B: colour, A: dither) with B = handy0.jpg as 8:8:8.
ShowHandy1's start 0x110a24 copies handy1.jpg ([0x1a1278]) into a page and flips, and its entry has no loop function;
TheEnd's start 0x111310 returns 0x4d2.  The music syncs: XM effect 32 ('W') goes to 0x1746a0 (slot byte [0x172a24]),
the dispatcher 0x11142b calls [0x1a0e20 + 4*param]; the loader 0x117924 installs param 1 = 0x118de8 ([0x1959ac] = 1,
skip bit on meshes 11..25 = the GRL* meshes) and param 2 = 0x118e20 (undo).  BEGIN.XM has 100 W syncs, orders 26..33.

**Captures.** `re/clocksref.py 253.0 clocksr253.json` (camera calls to the end); `re/fbcap.py 253.0 fbLate.json
153.5,...,251.9` (18 of 21 targets: no flips after 244.81 s except ShowHandy1's); new `re/eyeref.py 253.0 eyeref.json
196.5 TARGETS` (camera calls, 0x115958 setups with B dumps, 0x1159c0 calls with level and tick, 0x118d17 feedbacks,
InitHandy0/ShowHandy1/TheEnd, flips near targets): 610 cams, 2 setups, 210 blends, 567 feedbacks, 14 frames;
InitHandy0 at 227.367, ShowHandy1 244.808, TheEnd 252.357.  The eyetun B block is **192000 zero bytes** (so eyetun
fades to black; no stale heap data needed); the page is a single buffer (flip source 0x408a5f8 on every capture).

**The initial roll.** eyetun's first render was 3694/64000 at 198.2 s with the eye rotated: the loader stores the roll
track's first key at +0x40 (0x12d223..0x12d232, [array+0x20], like the focals), and the camera only overwrites it
when a call's roll fraction is above 1e-4 - never for a one-key track.  The port started at 0.  With
`rollAngle: roll[SCALAR_STRIDE + 1]` in `data/scenekeys.js`: 63998/64000.  (Negating the roll applied at 0x133e50
changed nothing before the fix - the roll was 0 - which is how the missing initial value showed.)  No earlier
verified frame used a non-zero one-key roll: re-ran fbT1, fbS2a, fbS3a, fbS4a, fbS5a, fbS6a (`test-driverframes`),
the three fbS6late samples (`test-fbcap`), `test-sceneframe` and fb24/fb27 (`test-sceneframe-run`): all 64000/64000.

**Results** (`node web/tools/test-eyes.mjs /tmp/tribes-agent/eyeref.json`, all 604 eye camera calls replayed in order):
fade levels 210/210 equal to `eyetunLevel(tick)` / `handyLevel(tick, t0, rate)` (the tick is the 0x1159c0 call's,
not the camera call's: PIT ticks fall during the walk); feedback presence 567 agree, 1 differs (the first eyepeop
camera call at 201.533 has no feedback in the capture).  eyetun 198.7 / 199.2 / 199.7 s **64000/64000**, 198.2 s
**63998/64000** (pixels (234,58), (249,178); unexplained).  eyepeop 241.0 s **64000/64000**; 203, 210, 215, 220, 225,
228, 230, 233, 236 s differ (2625..25415 equal).  Geometry matches (side-by-side views); the feedback trail does not.
The 203 s flip (camera call 202.983) shows the hand picture although the row-2 "off" sync is at module time 202.94 by
`handAt` on the camera vt - the sync timing rule is the suspect.  A second run `re/eyeref.py 245.0 eyeref2.json`
with hooks on 0x118de8 / 0x118e20 (hand on/off, vt, tick, XM order/row) was started to measure it; it had not
finished at the end of this session.

**Zoom map precision (negative result first).** The map in x87 64-bit pairs (`truncPair`) made 241 s worse
(63523 -> 59140/64000); plain doubles (precision control 53) give 64000/64000.  The earlier 63523 version used 64-bit
pairs rounded to double before the truncation (a mix).  `zoomMap(precision = 53)` is the measured choice; why the
loader runs at PC53 was not looked up.

**Player.** `web/frames/` (32 gold captures + fb12) removed.  `live.js`: frameAt holds the last frame across any gap
(`held`), new modes eyetun / eyepeop / handy1 / end, the eyepeop trail replayed from the scene start with snapshots
every 32 frames, the intro picture comein3.jpg (640x480, 2x1 averaged and row-sampled to 320x200 - not compared),
scene 6's tatoomorph stretch drawn without the morph (`unported: 'tatoomorph'`).  `player.js` lost the manifest/gold
paths.  `export-sceneframes.mjs` takes `EYEREF=` for the eye frames (with `lt`, the blend tick) and keeps
tatoomorph-stretch frames: 2,992 frames.  `fftest.mjs` updated: ALL CHECKS PASSED, including eyetun 199.70 s (hash
3473241276) and eyepeop 241.00 s (hash 1619752347) equal to the emulator's own flips, 44.80 s held, 160 s tatoomorph
label, 10 s intro, 248 s handy1.

**Not covered.** The hand sync timing (eyepeop frames other than 241 s), tatoomorph (0x110870), depth of field
(0x111964..), the eyetun 2 pixels, audio, Chrome, browser timing of the eye scenes.

Commands: `~/venv/bin/python -I re/clocksref.py 253.0 /tmp/tribes-agent/clocksr253.json`;
`~/venv/bin/python -I re/fbcap.py 253.0 /tmp/tribes-agent/fbLate.json 153.5,158.0,165.0,172.0,176.0,180.0,185.0,197.3,198.0,199.0,200.5,201.5,203.0,210.0,220.0,227.5,235.0,244.0,246.0,250.0,251.9`;
`~/venv/bin/python -I re/eyeref.py 253.0 /tmp/tribes-agent/eyeref.json 196.5 197.2,197.7,198.2,198.7,199.2,199.7,200.2,200.7,201.1,201.6,203,206,210,215,220,225,227.4,228,230,233,236,239,241,243,245,248,251.5`;
`node web/tools/test-eyes.mjs /tmp/tribes-agent/eyeref.json` (`ZOOMPC=64`, `NOBLEND=1`, `DUMP=dir` for experiments);
`EYEREF=/tmp/tribes-agent/eyeref.json node web/tools/export-sceneframes.mjs /tmp/tribes-agent/clocksr253.json`;
`cd tribesfi/web && python3 -m http.server 8123` then `node web/tools/fftest.mjs http://127.0.0.1:8123/index.html`.

## Session 101 (2026-12-19) - the eyepeop hand timing: measured, all 10 eyepeop captures exact

**The sync-hook run.** `re/eyeref.py 245.0 eyeref2.json 196.5 ...` (hooks on the sync handlers 0x118de8 hand on /
0x118e20 hand off already in the script since Session 100; ~12 min wall) gave the same 610 camera calls, 210 blends,
567 feedbacks as `eyeref.json`, plus 99 handler calls (197.54..236.85 s, the eyetun-time `hand_off` included).
Each handler call carries the XM order/row the player is on: always 1-2 rows past the sync's own row.

**Delay.** Against the port's row clock (`syncEvents` + `MUSIC_START`) the handlers run 0.105-0.198 s after the
sync row (`/tmp/tribes-agent/handcmp.mjs`).  A handler call and the camera call of the same pass share the vt (the
virtual clock only moves at ticks), so the hand state of a camera call is the last handler call at **or before** its
vt (with `<` instead, 33 of 568 states were wrong).  No constant delay d in `handAt(syncs, cam.vt - MUSIC_START - d)`
reproduces all 568 eyepeop states: scanned 0.100..0.120 s, best 2 differing at 0.105 s, 5 at 0.112 s
(`/tmp/tribes-agent/hd2.mjs`); the feasible range from the transitions is empty (lower bound 0.1101 > upper bound
0.1049).  Using the previous camera call's vt minus d is worse (best 12 differ, d = 0.039).  So the rule is not
derived; probably the XM player's ticks are delivered at the flip-locked points of this run, quantising the slot write
- not checked.

**Result.** `HANDREF=1 node web/tools/test-eyes.mjs /tmp/tribes-agent/eyeref2.json` (new option: hand state from the
hook calls, `<=`): **eyepeop 203, 210, 215, 220, 225, 228, 230, 233, 236, 241 s all 64000/64000**; eyetun unchanged
(198.7/199.2/199.7 s 64000, 198.2 s 63998).  Without it (`handAt` on the camera vt): 10 of 12 differ, as in Session 100.
`HANDD=0.105` (the row clock delayed by a constant 0.105 s, no hook data) also gives the 10 eyepeop captures
64000/64000, although 2 of the 568 per-frame states differ from the hooks' (frames not among the captures, and the
feedback trail had decayed or been redrawn by the next capture); the player uses the measured states, not this fit.
The hand state was the whole eyepeop difference: geometry, feedback, InitHandy0 fade were already exact.

**Player.** `export-sceneframes.mjs` writes `hand` (0/1) on each eyepeop frame when the EYEREF capture has the hook
calls; `scene1-frames.json` got the 568 `hand` fields merged by vt (the eyeref2 run stops at 245 s, before TheEnd, so
the rest of the table was kept as is; a full re-export would need `re/eyeref.py 253.0 ...`; 130 of 568 frames have
the hand on).  `live.js` uses `g.hand` and falls back to `handAt` without it.  `fftest.mjs` adds eyepeop 203.00,
215.00 and 230.00 s (hashes of the captures' own pixels, 544293660 / 216749639 / 2455777488; 230 s was 3870/64000
before): **ALL CHECKS PASSED** (snap Firefox).

**Not touched.** `re/rc/x86js.py` / `re/rc/js/tribes.gen.mjs` still carry the uncommitted oracle-generator diff noted in
Session 44 (8/16-bit `shl` CF = bit `size-k` instead of `32-k`; several patches at one address concatenated).  The
shl fix is right by x86 semantics (old code made CF always 0 for `shl al,1`, used by `jb` at 0x11dd6f and `sbb` after
0x13994c), but the generated oracle was not re-verified against the goldens (the snapshots are gone from /tmp), so it
stays uncommitted as before.

Commands: `~/venv/bin/python -I re/eyeref.py 245.0 /tmp/tribes-agent/eyeref2.json 196.5 197.2,198.2,199.7,201.1,201.6,203,206,210,215,220,225,227.4,228,230,233,236,239,241,243`;
`HANDREF=1 node web/tools/test-eyes.mjs /tmp/tribes-agent/eyeref2.json`; `HANDD=d node web/tools/test-eyes.mjs ...`;
`EYEREF=/tmp/tribes-agent/eyeref2.json node web/tools/export-sceneframes.mjs /tmp/tribes-agent/clocksr253.json /tmp/tribes-agent/frames-new.json`
(then the `hand` fields merged into `web/assets/timeline/scene1-frames.json` by vt);
`cd web && python3 -m http.server 8123` then `node tools/fftest.mjs http://127.0.0.1:8123/index.html`.

**Tatoomorph (same session).**  Read from the listing: 0x110800 (loader) puts kidbody2.jpg in [0x1a1284] and
kidbody3.jpg in [0x1a1274] (strings 0x190224 / 0x190234, loader 0x114f64).  0x110870 (`tatoomorph`) sets
[0x1942f4] = 1, converts [0x1a1274] (RGB565) to an 8:8:8 block (r = (p>>11 & 31) << 3, g = (p>>5 & 63) << 2,
b = (p & 31) << 3; = `rgbFrom565`), stores it in [0x1a1270], and calls the cross-fade setup 0x115958 with A =
[0x1a1284] (colour table [0x1a1258] on A's fields, ebx) and B = the 8:8:8 block (dither table [0x1a1254], ecx).
The scene-6 driver after its walk (0x118970..0x118a18): flag 1 -> t0 = [0x19437c], flag = 2; level = (tick - t0) *
[0x1a1288] * 0.04f (0x190b57), compared with 255.0 (0x190b5b): below, truncated by 0x11338e (frndint at RC=chop)
and passed to 0x1159c0 with edx = [[0x1a1450] + 0xb90], ebx = 0xfa00 pixels; at or above, one last call at 255 and
the flag cleared.  The destination is the KID TORSE material's texture (SCENE6.EXP material 16, KIDBODY3.JPG,
256x256, 64000 of its 65536 pixels blended).  So a frame draws with the level of the frame before it.  The SetCam at
152.80 re-bases the tick counter (setcam_after tick 600) and sets the rate to 20; t0 = 601 (first driver frame,
152.8158); the frame table's `tick` there is already tick - 601.

Measured (`MORPH=152.80 node web/tools/test-fbcap.mjs /tmp/tribes-agent/fbLate.json /tmp/tribes-agent/clocksr197.json
153.5,158,165` and `... fbS6late.json ...`; new MORPH/MLEVEL options): 158.06 s (level 255) **64000/64000** (36566
without the morph), 161.65 s **64000/64000** (53235), 165.00 s **64000/64000** (58369), 143.8 / 152.75 / 188.35 s
still 64000/64000.  **153.58 s (level 41 by the rule): 59092/64000** (24355 without).  Fixed levels 0, 20, 35, 38, 40,
41, 42, 44, 48, 60, 80, 120 give 24355, 50790, 59472, 59596, 46234, 59092, 57636, 52655, 34277, 51691, 32940, 42700:
none exact, and not monotonic, so it is not only the level; not investigated further (a capture of the texture
itself mid-fade would settle it).  With MORPH=152.66 (t0 = the rec-2 call's tick 873) the levels go negative: wrong.

Player: `live.js tatooMorph` sets the texture before each scene-6 frame: untouched before the stretch and on its first
frame, level from the previous frame's tick during the fade, 255 from the first frame that reaches it on (the flag is
cleared, so the later SetCam re-basing at 161.75 s does not restart it), 255 for later scene-6 frames.  The `unported`
label stays only on the frames still fading (152.8-~156.8 s), with its own wording.  `fftest.mjs`: 154.00 s labelled;
158.00 and 165.00 s equal to the captures' hashes (1373400023, 2092944249); **ALL CHECKS PASSED** (51 ok).  The
161.65 capture is not in fftest: its camera call 161.565101 is missing from `scene1-frames.json` (161.458 then
161.765), cause not looked at.

**Mid-fade lead (not applied).**  Finer scan at 153.58 s: L = 28, 30, 31, 32, 33, 34, 36, 37, 39 give 53785, 62002,
**63947**, 27918, 59370, 58617, 54269, 61115, 60328.  31 is what the rule gives for the camera call **two** frames
before (153.2087, tick 641: 40 * fround(20 * 0.04f) = 31.99999 -> 31), not the previous one (153.3372, tick 653 ->
41).  So the texture a frame samples may lag the blend by one more frame than the listing reading suggests (or the
blend's tick is not the camera call's) - one sample, 53 pixels still differ, and 32 is far worse (27918), so the
level is very sensitive; needs a capture of the texture block and of the 0x1159c0 levels in the fade (a
`re/eyeref.py`-style hook on 0x1159c0 between 152.8 and 157 s) before changing the player.

**Mid-fade settled with measured levels.**  `~/venv/bin/python -I re/eyeref.py 157.5 /tmp/tribes-agent/tatref.json
152.5 153.2,153.5,...,157.0` (~6.5 min; 46 camera calls, 26 0x1159c0 calls, 5 flips captured: 154.50, 155.02, 155.55,
156.56, 157.05 s).  The blends: first at 153.023 with level 0 and tick 622 (t0 = 622, i.e. during the stretch's
**second** frame, tick read after the walk, ~7-8 ticks after the camera call's 614), then 10, 20, 31, 41, ... 252, 255
at 156.323.  `MORPH=152.80 MORPHREF=/tmp/tribes-agent/tatref.json node web/tools/test-fbcap.mjs
/tmp/tribes-agent/tatref.json /tmp/tribes-agent/tatref.json` (level = last blend before the camera call): **5/5
64000/64000**.  So the "two frames before" lead was this offset.  The blend tick is not in the frame table (it is
the PIT count after the walk), so the 32 fade frames of `scene1-frames.json` got a measured `tl` (texture level, -1
before the first blend), merged by vt; `live.js` uses it, the formula path remains for frames without it.  fftest
adds 155.00 s (hash 49095608 = the capture): **ALL CHECKS PASSED (52 ok)**.  The `unported` label is no longer shown
for any tatoomorph frame.

## Session 102 (2026-12-20) - the music: what the original plays, and libopenmpt against the port's row clock

**What the EXE does with the two modules** (listing `re/rc/code.dis`; strings in the data object: `script.unr`
0x1905dc, `begin.xm` 0x1905e8, `script2.unr` 0x190600, `alex.xm` 0x19060c):
- Part 1, 0x11303e..0x113114: load `script.unr` (0x112bb8 parses it into the table at 0x198790), `begin.xm` (0x114f64
  reads the TP7 entry), 0x113410 loads it into the USS XM player (0x177d9c, mixing setup 0x175800 with 200), 0x113768
  frees the file buffer; 0x113454 starts it: 0x173a07 (play from the start) and 0x177b3e adds the scene tick timer
  0x1133b0 (period 0x2e9b = 11931). Then the dispatcher loop `call 0x111368; test al,al; je` (0x113114).
- The dispatcher returns 1 in two cases: the entry it just stepped to has fnLoop == 0x111310 (TheEnd's three function
  pointers, written by the `theend` parser 0x112478; 0x1114c8) - i.e. part 1 ends **at** SCRIPT.UNR's `34 0 TheEnd`,
  it does not run TheEnd as a scene - or ESC (key 0x1b at 0x111583 -> 0x1116e0, which also sets [0x194360] = 1).
- 0x1133e8 then stops the music: removes timer 0x1133b0 (0x177bc0), 0x173b44 (stop) and 0x17393a (free module).
- **Part 2**: unless [0x194360] (ESC) is set (0x11313b), the EXE goes on: clears the scene state, loads `script2.unr`
  (0x11319e), `alex.xm` (0x1131fb, same 0x113410/0x113454 start from order 0), and runs the dispatcher again
  (0x113222) over SCRIPT2.UNR (`Init travel.exp`, scene7 temple, ... ), stops the music (0x11322b), then the end
  screens (0x110214 ..) and a key flush before exit. [0x194360] has one writer (0x1116f6, the ESC path), so without a
  key the demo **does** play a second part on ALEX.XM after TheEnd. Nobody has run the emulator that far (the captures
  stop at ~245-253 s), and nothing of part 2 is ported; the earlier README wording "TheEnd: the demo exits" is wrong
  for an uninterrupted run (it is where part 1 ends).

**Effects that move the row clock** (step 2 of the MHC lesson, Sessions 29-30 there): over the 35 played orders of
BEGIN.XM there is **no E6x (pattern loop) and no EEx (pattern delay) cell at all** (scan in
`/tmp/tribes-agent/cmp2.mjs`), no Bxx; only Fxx and 18 Dxx. So the port's EEx rule (`xmtiming.js` adds x *ticks*,
whereas FT2/libopenmpt repeat the row x times) is never exercised here, and whether USS loops E6x does not matter for
this module.

**libopenmpt vs the port's row clock**: `python3 ../moralhardcandy-patched/tools/mptrows.py web/assets/timeline/begin.xm`
(system libopenmpt, 48 kHz, 1 ms blocks) vs `rowClock(parseXm(begin.xm))`: **1829/1829 rows in the same
(order,row) sequence** (libopenmpt then restarts at 0:0 at 237.408 s: order 34 holds pattern 67, which does not
exist, i.e. the song end; the port's clock stops at 33:63, t 237.220). Row start times differ by a steady drift,
libopenmpt early by 0.0021 s every ~21 s at BPM 108 (-0.0020 at 2:34, -0.0105 at 15:53, -0.0189 at 26:53, **-0.0435
s max at 33:63**), i.e. ~1.8e-4: libopenmpt's whole-sample tick length (48000 * 2.5/108 = 1111.1 -> 1111 samples)
against the port's exact 2.5/BPM. The port's clock is the module's nominal tempo; the original's USS ticks come from
a 140 Hz ISR accumulator, so neither is "the" hardware clock; the measured offset MUSIC_START = 14.790 (residual
+-0.02 s over 76 s) cannot separate a 1.8e-4 drift (0.014 s over 76 s). The player therefore maps the music
position to demo time with the ratio port duration / libopenmpt duration (below), so the picture follows the row the
listener hears.

**Wired (player.js).** `web/vendor/` = chiptune3 + libopenmpt worklet + LICENSE copied from moral hard candy. On the
first Play the AudioContext and the module (`assets/timeline/begin.xm`, the port-decoded TP7 entry) are created
(repeatCount 0, libopenmpt's default interpolation). The clock: wall clock before MUSIC_START; from it the music
(last posted libopenmpt position + AudioContext time since - 128 samples - outputLatency, MHC's rule), wall fallback
if no position arrives within 1 s. Mapping row by row: libopenmpt's row starts are modelled as whole-sample ticks,
`floor(rate*2.5/BPM)` samples per tick; at 48 kHz this model reproduces the system libopenmpt's row starts to 1 ms
(`/tmp/tribes-agent/cmp3.mjs`: max |mpt - model| 0.0010 s = mptrows.py's block; `round` instead gives 0.0197 s), so
demo time <-> music position is linear inside each row between the two row tables. A first try with one global ratio
(port length / libopenmpt duration = 1.000184) put the mapped row one row late at 200 s (26:32 vs libopenmpt's 26:31),
because the drift is per BPM, not uniform. The player's end is now the end of the last row (252.24 s, was the start
of 33:63, 252.01 s): the dispatcher steps onto `34 0 TheEnd` there and the music stops (0x1133e8).
`window.clockSource()` reports the source, libopenmpt's position/order/row and the mapped demo time;
`PLAYER.rowAt(t)` the port's row.

`node web/tools/fftest.mjs http://127.0.0.1:8123/index.html` (autoplay prefs in the profile's user.js):
**ALL CHECKS PASSED, 66 ok**, of which the new ones: 5.0 s + play -> audio ready, clock `wall`; seek 14.2 s while
playing, 2.5 s later clock `music` (picture 16.79 s, music 2.04 s); AudioContext 48000 Hz, latency ~40 ms,
libopenmpt duration 237.40775 = the row model's song end 237.40775; seeks to 30/90/150/200/240 s while playing: clock
`music`, picture 1.5-2.0 s past the seek, libopenmpt (order,row) = the port's row at the mapped time **5/5** (2:4,
11:26, 20:55, 26:31, 33:11); pause freezes libopenmpt's position. Seek clamps at 252.24 s. Not done: listening (nobody
heard it), a non-48 kHz context (the model takes `ac.sampleRate`, untested at 44.1 kHz), Chrome, part 2 (ALEX.XM).

**Follow the rows, not libopenmpt's seconds (same session, later).** A forced 44.1 kHz context (`?rate=44100`, new
in player.js for tests) showed that libopenmpt's *seconds* are not a song position the page can use: its duration is
a fixed estimate (237.40775 s at 44.1 kHz too, while it actually renders the song in 237.2645 s: `mptrows.py` with
SR=44100, end 0:0 at 237.26476; floor model 237.26449, max |mpt - model| 0.0010 s, `round` 0.217 s), and
set_position_seconds follows that estimate. So the player now follows libopenmpt's reported (order, row): row k is at
MUSIC_START + rows[k].t on the demo clock; the samples since the row's start (first block after a seek = the row's
start, since the seek is `set_position_order_row`; later rows chained with the floor model, a resync counted if a
row change falls outside its block +-1 ms) are scaled by the port's row length / libopenmpt's. A seek while playing
restarts at the row's start (the picture jumps back by less than a row).

`node web/tools/fftest.mjs http://127.0.0.1:8123/index.html` (48 kHz): **ALL CHECKS PASSED, 68 ok**: 30/90/150/200/240
s seeks clock `music`, libopenmpt's row = the port's row at the last block's demo time 5/5 (2:3, 11:24, 20:54, 26:30,
33:11), **0 resyncs** over the run, playing into the end stops at 252.241 s with the module paused, pause freezes it.
**44.1 kHz not verified** (`FF_44K=1`): 30/90/150/200 s pass the same checks (11:25, 20:55, 26:32 ...), but after the
240 s seek the module ran to the song's end within ~0.1 s. A probe of the worklet messages after that seek: ~40
blocks posted while the main thread's ac.currentTime stayed at 36.2202, i.e. the forced-rate context rendered in a
burst; posting the worklet's own `currentTime` with each block (tried, reverted) did not change it, so the context's
clock itself jumped. Not seen at 48 kHz in any run; cause not found (headless null sink + resampler is a guess).
The seek went to the right row (seekRow 1759 = 32:58 for 240.0 s). Vendor files are byte-identical to MHC's.

Sustained-play check added to fftest (8 s from 100 s, 16 samples): picture advanced 7.905 s in 7.906 s wall (rate
0.9998), monotonic, last rendered block's demo time minus picture -0.049..+0.036 s (a first bound "block ahead, 0..0.2
s" was wrong: the picture extrapolates past the last block by the context time since its message). fftest **ALL
CHECKS PASSED, 69 ok**.

## Session 103 (2026-12-22) - scene loads as a fast machine; the 161.565 s camera call

User feedback on the live player: "transitions are too slow", "the end of scene 6 is incorrect", "the second part
is missing" (part 2 = SCRIPT2.UNR + ALEX.XM, Session 102: not addressed here, the README says it is missing).

**How a scene change is scheduled (listing).** The dispatcher 0x111368 enters the next SCRIPT.UNR line when the XM
position passes its (order,row), one line per call. `Init sceneN.exp`'s start loads the file *inside* the start
function (the dispatcher and the screen stop meanwhile), sets the camera pointer [0x1a13e8] = [0x1a144c] (record 0,
0x117b0e..0x117b1b), pops the scene rate (0x117c7a) and zeroes [0x19437c]; the driver's first frame zeroes it again
(0x119350/0x1187f4). SetCam's start 0x1100c8: record (0x1100fa), rate (0x110112 when non-zero), tick =
trunc(start*[0x190004]/rate) (0x110117..0x110135). The tick runs from the PIT callback 0x1133b0 at 100.00687 Hz. No
code waits on a time across the load: its length is CPU speed only (the emulator's virtual 50 MIPS).

**What the measured table shows** (`/tmp/tribes-agent/segs.mjs`: segments of the table by tick restarts vs script
rows): after each Init the first frame comes 1.07-3.6 s after the row (scene 1 17.13 vs 14.79, scene 2 45.268 vs
44.188, scene 3 64.145 vs 61.688, scene 4 71.930 vs 70.855, scene 5 88.557 vs 87.799, scene 6 133.910 vs 130.299); for
scenes 2 and 6 the first SetCam (entered after the load) was then overwritten by the driver's first-frame reset:
scene 2 ran from t=0 (rate 27) instead of 20, scene 6 from t=0 (rate 28) instead of 48 (it reached t=29.4 before
SetCam 6). On-time SetCams inside a scene show the first new-camera frame 0.13-0.28 s after the row (the emulator's
slow frame after a camera change; kept). Rows past a pattern's end: `3 65 Init scene2.exp`, `6 64 Init scene4.exp`
and `18 41 SetCam` are entered at the next order's row 0 (the dispatcher's `order > next.order` test); the measured
scene-6 SetCam 6 frame (135.025) sits 0.142 s after 19:0 (134.883), like the other on-time SetCams, not 0.28 s after
18:40.

**Model (web/js/render/loadmodel.js, default in the player; `?loads=measured` = old behaviour).** For each Init of
scene 1-6, from its pass time to the first reset the emulator also took on time (its second SetCam or DeInit), the
measured frames are dropped (plus the window camera's late frames after it, which carry the probe's own `rec`) and
frames are derived one per tick: record 0 at Init's rate from the Init row, then the first SetCam's record/rate with
tick = setCamTick + ticks since its row; scene 1's credit fade gets r = ticks since the Init row, t0 = r at the first
frame of each `showcredit` step. live.js's fade mode now takes `f.rec`/`f.time` when a frame has them.
`node /tmp/tribes-agent/lm.mjs`: 2,992 (2,994 after the fix below) -> 7,474 frames, 713 dropped, 5,193 derived;
windows 14.790-27.105, 44.188-61.549, 61.688-70.716, 70.855-74.049, 87.799-93.216, 130.299-134.883 s. Same (record,
time) as verified captures, at new times: fbS2a 47.608 s, fbS3a 61.748 s, fbS4a 70.895 s, fbS5a 88.088 s; fbS6a
(t=5.88 at rate 28) has no counterpart (the model's scene 6 runs Init's rate 42 for 0.14 s, then 47.88+), and fb12
neither (scene 1's camera now runs 2.2 s ahead of the credit fades). Not modelled: the eyetun (0.62 s) and eyepeop
(1.51 s) loads (stateful scenes: per-frame trail, measured hand state and `lt`), the 12.7 s intro before the music
(the loader before 14.79 s; MUSIC_START anchors the whole clock).

**161.565 s.** The camera calls 161.565101 (rec 4, t=295) and 161.665092 (rec 4, t=297) come after the `22 0 SetCam
2 170 33` row (161.549) and were dropped by export-sceneframes.mjs (script state already rec 2; the probe-rec rule
only covered the live ranges). The tool now keeps them in the tatoomorph range too; the two frames were inserted into
the shipped table from `/tmp/tribes-agent/clocksr253.json` (a regeneration of the whole table from clocksr253 +
eyeref2 does not reproduce the shipped one: 33 entries differ, the `tl` levels and TheEnd come from other steps, so
the table was patched, not regenerated). The 161.65 s fbcap capture (flip 161.6508) is that frame: capture hash
1160757297 (LE RGB565 -> RGBA FNV, `/tmp/tribes-agent/caphash.mjs`; the same rule gives 4098451192 / 2166074098 /
299486113 for 143.8 / 152.75 / 188.35, the fftest values).

Commands: `node /tmp/tribes-agent/segs.mjs`; `node /tmp/tribes-agent/lm.mjs`;
`node web/tools/test-driverframes.mjs /tmp/tribes-agent/fbS4a.json /tmp/tribes-agent/clocksr142.json` (4/4
64000/64000, unchanged); `cd web && python3 -m http.server 8123` then `node web/tools/fftest.mjs
http://127.0.0.1:8123/index.html` (the capture checks now run on `?loads=measured`, then a fast-model section).

fftest: on HEAD (before this session, `git worktree` copy) the run failed one check, the sustained-play bound
(|last block - picture| < 0.1 s: measured 0.074..0.159 s with a reported output latency of 159 ms; this session's
first run 0.038..0.134 s at 105 ms; Session 102 had ~40 ms). The picture is the block time minus the latency, so the
bound now adds the context's reported latency. With everything above: `node web/tools/fftest.mjs
http://127.0.0.1:8123/index.html` **ALL CHECKS PASSED, 93 ok** (sustained play 0.023..0.193 s), including the new
161.60 s check (record 4, t=295, hash 1160757297 = the capture) and the fast section: fbS2a/fbS3a/fbS4a/fbS5a hashes at
their new times, 14.84 / 16.0 / 44.24 / 61.74 / 62.50 / 70.90 / 87.85 / 130.35 / 132.0 s drawn live as derived frames,
38.20 s title and 143.80 s scene 6 unchanged, 10.0 s intro, 0 console errors.

**Depth of field (same session).** Not a 3D effect. Listing: scene 6's preload 0x1103b8 reads kag_p1/p2/p3.raw (TP7,
192000 bytes = 320x200x3 each) into [0x1a1250]/[0x1a1244]/[0x1a124c] and converts p2/p3 to RGB565 pages
[0x1a123c]/[0x1a1248] (0x110444..0x110532: bytes 0,1,2 times f32 1/255 at 0x190207 into st0,st1,st2 -> 0x115242 =
ramp.js packShade). Script: `23 0 initdof1` (start 0x1105e4: copies the page into [0x1a1240], tick 0, pops the rate
100; no loop), `23 0 normaltokiddof1 100` (start 0x111318 = tick 0, loop 0x1106cc), `23 22 kidsays` (start 0x110f28,
loop 0: doftxt1.raw's words over the page except key 0x07e0, one flip), `24 0 kidtogirldof1 100` (loop 0x110768),
`24 22 grlsays` (0x110f90, doftxt2.raw). Loops: t = f32(rate * f32 0.01 * tick) (0x190213/0x19021b), while t < 255
(0x190217/0x19021f): 0x115958 + 0x1159c0 at trunc(t) into the page; 0x1106cc A = [0x1a123c] (p2 565), B = kag_p1;
0x110768 A = [0x1a1248] (p3 565), B = kag_p2; both with ecx (B table) = 0x1a1254, ebx (A table) = 0x1a1258, i.e.
output = A*L + B*(256-L) (pageblend.js, eyetun's table order). camtonormaldof1's 0x110654 (1/255 factor) is not in
the script. doftxt*.raw: 128000 bytes of RGB565 then a 12-byte trailer (320, 200, 2).
Port: `web/js/render/dof.js` (kagTo565, dofLevel, dofFrame, dofText, dofFrames: one frame per tick from each row,
the last written level 254 under the text, a model), wired in live.js as mode 'dof'. Test:
`node web/tools/test-dof.mjs /tmp/tribes-agent/fbS6late.json 179.45 girl 0 60`: **level 0 = 64000/64000** (levels
1..3: 38531, 38790, 38781; kid 245..254 at most 9211), i.e. the 179.45 s capture (flip 179.4707, 0.144 s after the
24:0 row) is kidtogirldof1's first frame. fftest: 179.33 s (the model's level-0 frame) hash 3119656091 = the capture;
**ALL CHECKS PASSED, 95 ok**. A capture run over the stretch (`re/fbcap.py 187.0 /tmp/tribes-agent/fbDof.json
170.70,...,186.00`) was started to check the other levels and the text frames.

The capture run over the stretch (`~/venv/bin/python -I re/fbcap.py 187.0 /tmp/tribes-agent/fbDof.json
170.70,171.20,172.00,173.00,174.20,176.00,179.60,180.30,181.50,183.00,186.00`, ~7 min) and `node
web/tools/test-dof.mjs /tmp/tribes-agent/fbDof.json T PHASE 0 255`: **every cross-fade frame captured is exact at one
level**: kid 170.7000 L11, 171.2286 L64, 172.0285 L144, 173.0141 L243; girl 179.6207 L15, 180.3064 L84, 181.5205
L205 (plus 179.4707 L0 above), all **64000/64000**. Level = ticks since the loop start, which falls at 170.587 and
179.47 s on the emulator, 0.149 / 0.143 s after the 23:0 / 24:0 rows (the same lag as its on-time SetCams); the
player's model starts them at the rows. No flip between the kidsays flip (~173.5-173.6) and 179.4707 (flip 2415 at
173.0141, 2587 at 179.4707: ~170 empty fast flips after t >= 255 at ~173.14, then none), and none after grlsays
before 187 s: the targets 174.20 / 176.00 got the 179.47 flip and 183.00 / 186.00 none. So the text frames are
held, as dofFrames assumes; their pixels (the base level under the text) were not captured by this run.
fftest with five of those levels checked in the player (`PLAYER.findDof(phase, level)`, the captures' own hashes:
kid 11/144/243, girl 15/205): **ALL CHECKS PASSED, 100 ok**.

Text frames, first try (`re/fbcap.py 183.5 /tmp/tribes-agent/fbDofTxt.json 173.30,173.55,182.20,182.45`): 173.30 ->
flip 2506 at 173.3070 = an empty flip after t >= 255 showing kid level **254** (64000/64000); 173.55 -> the 179.4707
flip (so the kidsays flip lies in 173.307..173.55); 182.20 -> flip 2769 at 182.2062, an empty flip showing girl level
**251** (64000/64000: the two pages hold different last levels on the emulator); 182.45 -> no flip before 183.5. So
which level lies under each text depends on which page the overlay lands on; the model uses 254 (on a machine
drawing faster than the tick both pages end at 254).

Text frames, dense run (`re/fbcap.py 182.6 /tmp/tribes-agent/fbDofTxt2.json 173.32,...,173.52,182.22,...,182.42`):
flips 2514..2576 (173.32-173.44) are the same empty-flip page (crc e204c5ba = kid 254); **flip 2586 at 173.4927 is
the kidsays frame: `node web/tools/test-dof.mjs /tmp/tribes-agent/fbDofTxt2.json 173.48 kidtext 240 254` = level 254
+ doftxt1 overlay, 64000/64000** (253 gives 56534), exactly what dofFrames draws; the next flip is 179.4707. The
grlsays frame (flips 2839..2842, between 182.3419 and 182.38 s) was not captured (targets too coarse); its base level
(254 in the model, while the emulator's last empty flip at 182.34 showed 251) is unchecked. Not re-run in fftest
(no code change after the 100-ok run).

Left: the grlsays frame; the 0.143-0.149 s emulator lag of every row-triggered change is modelled as 0 (a choice);
eyetun/eyepeop loads; part 2 (SCRIPT2.UNR + ALEX.XM).

## Session 104 (2026-12-24) - part 2: inventory of SCRIPT2.UNR / ALEX.XM, and a reference run

**Timeline.** `rowClock(parseXm(ALEX.XM))` (data/xmtiming.js): 30 orders, 29 patterns, 16 channels, start speed 10 / BPM
132, 1793 rows, last row 29:63 at 363.193 s. Every pattern consumes exactly its declared packed size (29/29). Effects
that can move the clock: 63 Fxx and 3 Dxx (all `D00`: p9 r63, p18 r19, p20 r47); **no E6x, no EEx, no Bxx**. The other
effects are 1, 2, 3, 9, A, C, E (not E6/EE) and X (33). Times below are seconds after ALEX.XM starts; script rows past a
pattern's end (or skipped by a break) are entered at the next row that plays, as in part 1.

| t (s) | order:row | line | handler (start / loop) | state before this session |
|---|---|---|---|---|
| 0.000 | 0:0 | Init travel.exp, Setcam 0 0 45, Play 45 | 0x117924, 0x1100c8, loop 0x1187dc | driver ported (scenes 2-6), scene never tried |
| 12.500 | 0:60 | DeInit | 0x118da0 | - |
| 12.708 | 0:61 | Init scene7.exp, HideObjects TPL, NoFlares, Setcam 4 0 32, Play 32 | 0x117924, 0x110010, 0x110ac4, loop 0x1197b4 | hide/flare switches new; loop = 0x1187dc without the tatoomorph block |
| 25.347-67.827 | 3:0, 3:49, 4:0, 4:32, 5:35 | Setcam 6, 1, 3, 2, 5 | 0x1100c8 | ported |
| 75.747 | 6:40 / 7:0 | UnhideObjects TPL, HideObjects CTY, ParticlesOn, YesFlares | 0x11006c, 0x110010, 0x110a68, 0x110ad0 | new; the flare draw 0x129808 is new |
| 94.947-144.087 | 9:0 .. 12:27 | Setcam 7, 10, 11, 9, 8, 12, 8, 14 (Play 25 at 10:0) | 0x1100c8 | ported |
| 147.887 | 12:47 | DeInit, Init scene8.exp, SetCam 1 55 70, Play 70 | loop 0x118e54 | new: 0x1187dc with the page cross-fade below |
| 156.529-183.428 | 13:33 .. 16:0 | Setcam 2, 7, 2, 7, 5, 3, 6, 5 | 0x1100c8 | ported |
| 186.811 | 16:20 | CrossEthno | 0x110a74 | new: each page faded to the block [0x1a1294] at (tick - t0) * rate * 0.04 |
| 192.225 | 17:20 | DeInit, FreeCache | 0x118da0, 0x111164 | - |
| 196.962 | 18:0 | Init girl.exp, Play 40 | start 0x118194, loop 0x11995c | new: 0x1187dc, page cleared first, then a cross-fade past a set time |
| 233.325 | 20:0 / 20:1 | DeInit, FreeCache, Init scene9.exp, Setcam 1 0 40, Play 40 | loop 0x119fa8 | new: page cleared; from camera record 3 on, tobe.raw is laid over it (0x7e0 = transparent) |
| 251.659-258.325 | 21:0, 21:16, 21:32 | Setcam 0, 2, 3 | 0x1100c8 | ported |
| 270.200 | 23:0 | DeInit, Init creds.exp, Setcam 0 0 17, Play 17 | start 0x119bb4, loop 0x119d98 | new: page cleared, endjak / endgaf / endgrl.raw laid over it for camera record 0 / 1 / 2 |
| 283.534, 296.867 | 24:0, 25:0 | SetCam 1, 2 | 0x1100c8 | ported |
| 310.200 | 26:0 | LoadEndScreens | 0x111174 | new: seven end pictures into 0x198770.. |
| 310.200-350.068 | 26:0 .. 29:0 | Cross f p 120 + PlayFade, ten times (pictures 0, 1, 2, 3, 6; f 0 = from black, 1 = to black) | 0x111224, loop 0x111298 | new, on the ported cross-fade 0x1159c0 |
| 356.318 | 29:30 | TheEnd | 0x111310 | part 2 ends, then the exit screens |

The Init parser picks the Play loop by file name (0x1903b4.. string compares), which is why scene7/8/9, girl and creds
have their own copies of the driver. Diffed against 0x1187dc they differ only in what the table says and in `edx` of the
walk call 0x132608: 1 (clear the page) for girl, scene9 and creds, 0 (draw over the last frame) for travel, 7 and 8.

**Reference run.** `re/part2ref.py SECONDS OUT` stores every page flip, dispatcher move, camera call and cross-fade call.
It **enters part 2 by a shortcut**: the first dispatcher call of part 1 (0x113114) is overwritten with `jmp 0x11311d`, the
instruction after part 1's loop. The menu, start-up, part 1's loads and the start of BEGIN.XM run as in the original and
everything from 0x11311d on is the EXE's own path, but **none of part 1's scenes has run**. So this is not a capture of an
uninterrupted demo; what may differ from one: heap addresses and the contents of blocks the demo never writes, the
particle random-number state (0x19599c / 0x195d7c), the picture cache, the tick phase, and any global a part 1 scene
leaves set. ALEX.XM starts at vt 23.179 of this run. Loads take the emulator's 50 MIPS time, as in part 1.
Command: `MEMCAP=3G sh ../kkowboyf/tools/capped.sh ~/venv/bin/python -I -u re/part2ref.py 400 ~/tmp/claude/tribes-agent/p2`.

**Oracle re-check (the shl carry fix).** `re/rc/x86js.py` / `re/rc/js/tribes.gen.mjs` had carried an uncommitted fix (CF of 8/16-bit
`shl` = bit `size-k`, not `32-k`; three instructions change: 0x11db5f and 0x11dd67 in the two unpackers, 0x13994c). Regenerated the K=20 golden
(`re/rc/snap.py 20 g20 1001`, `tkpos.py 20 1001 g20`, `TR` = `~/tmp/claude/tribes-agent/tr`) and re-ran the recompile with the fix:
`TKF=$TR/g20.tk.json node run.mjs $TR/g20 1001` -> `bit-exact flips 1001 differing 0`. Committed on that. The K=300 and K=1020 runs of
`scripts/verify.sh` were not repeated.

**Ported: TRAVEL, SCENE7, SCENE8, GIRL** (`web/js/render/part2.js`, `flare.js`, `trails.js`, `littexture.js`; not connected to the
player). `web/tools/test-part2.mjs` draws every flip of the reference run in order, from the camera call's record and time, and
compares all 64000 pixels. `node web/tools/test-part2.mjs ~/tmp/claude/tribes-agent/p2f` (under `capped.sh`):

| scene | exact | 1-10 px differ | 11-89 px differ | ms/frame (node) |
|---|---|---|---|---|
| TRAVEL.EXP | 141/145 | 4 | 0 | 137 |
| SCENE7.EXP | 1464/1807 | 289 | 54 | 81 |
| SCENE8.EXP, with the ethno.rgb fade | 677/714 | 35 | 2 | 83 |
| GIRL.EXP, up to its fade (time < 2000) | 372/387 | 15 | 0 | 18 |

What had to be found:
- *Time 0.* The camera's and the meshes' key searches start at slot 1 (0x131252, 0x12ff10), not 0; a scene's first frame was wrong.
- *Lights that move.* The loader runs the tangent pass 0x130bd8 over the lights' keys too (0x12d824); part 1's lights have one key,
  so it never showed. Lights named `PA..` run on `time mod 240` (0x130fd9, [0x191094]).
- *Flares* (0x129808 + the walk's kind-1 nodes) and *trails*: one particle emitter per light with bit 0 of +0x2c set, anchored on the light
  record, updated before the lights move (`trails.js`). The random state at scene7's start in this run is index 0, seed 0xc46b9b3d
  (`re/part2rng.py`); it is shared by all emitters and carried on into girl.exp.
- *Mesh flags at load* (0x12d4e8..0x12d64c): bit 14 names a light whose colour replaces the materials' own in their shade tables (strcmp,
  case-sensitive: scene9's `omni01` does not match its `Omni01`); bit 16 turns the materials into type 2. This is the
  unexplained +0x6c = 2 of `KID TORSE` (Session 13).
- *Type 2*: texture lit per vertex, table 0x13fde0, rasteriser 0x149fa6; without a texture 0x14ac82, where the binding never
  writes the clamp +0xa5, so every level is 0 and KID HAIR is one flat colour.
- *Camera state.* A camera record lives as long as its scene: just after the last zoom or roll key the fraction is below 1e-4 and the
  previous frame's value stays. With a fresh camera per frame, nine frames were wrong by thousands of pixels. For a seek this
  means the camera, like the particles, must be replayed.

Open: the small differences. Seen so far: single pixels of thin slivers (vt 26.497), 1-3 colour steps where flares and particles overlap
(vt 137.66), and a flare on the right screen edge (vt 152.26, 152.32: 43 and 89 px). Cause not known.

**The first capture stops at vt 249.29** in GIRL's fade, because of the shortcut: the fade clears the block [0x1a1290], which only part 1
allocates; it is 0 here, the memset wipes low memory and the CPU faults. `part2ref.py` now supplies a block, and `JUMP=17` moves the
music position so a second run (`p3`) reaches the last scenes sooner.

**Second capture: GIRL again, SCENE9, CREDS, the end screens.** `JUMP=17 ... re/part2ref.py 260 ~/tmp/claude/tribes-agent/p3`; part 2 left
at vt 195.726 by itself. girl.exp starts with random index 879, seed 0x4b76cb06 there (stored in the capture, used by the test).
`node web/tools/test-part2.mjs ~/tmp/claude/tribes-agent/p3f --from 36.8`: GIRL 392/411 (worst 4 px, fade included), SCENE9 496/529
(worst 3 px, tobe.raw included), CREDS camera 0 298/299, camera 1 275/280, **camera 2 4/290, worst 364 px** (depth
order: the glasses and hair of the figure), end screens all exact: 552 cross-fade calls, the other flips repeat a held page.
(`p2f`/`p3f` = the captures with the per-move flip counts added; newer captures carry them.)

Part 1 after these changes to shared modules: `test-driverframes` fbT1 (clocksr47), fbS2a..fbS6a (clocksr142) all 64000/64000,
`test-fbcap` fbS6late 3/3, `test-eyes` eyeref2 with HANDREF=1 as before (198.2 s: 63998), `test-partupd` partupd2-4 exact,
`fftest.mjs` 100 ok. Two earlier fftest runs were not clean: one failed the 240 s seek (picture at 242.556, limit 242.5) with two heavy
jobs running, one hung just after the audio worklets loaded and was stopped; the clean run had the machine to itself.

**CREDS camera 2 fixed.** The generic scene start adds a depth bias to four meshes by name (0x117c1a); creds.exp's start 0x119bb4 has no
such lookup and girl.exp's (0x118486) lacks `GROUND`. The port gave CREDS's `GLASSES` the generic -1000, so they drew over the disc in
front of them. `buildScene` now takes the list. `test-part2.mjs p3f --scene CREDS.EXP`: **878/889, worst 18 px** (this run covers all
889 flips of the scene; the counts above came from two partial runs).

**Thin triangles (open).** The tie-break blocks of 0x1438da and 0x149fa6 were compared with `edge.js sortByY`: same rules. So
the stray pixels come from somewhere else; next to look at: the stale slope a degenerate half leaves behind, and the row loop
running in doubles where the original may keep 64-bit registers.

**Next step: the player.** Part 2 needs a frame clock from ALEX.XM's rows (the loads model of Session 103 applies), the second module in
libopenmpt, and a seek that replays particles and camera state from the scene's start (`part2.js advance` does it without
drawing). Speed first: 81-137 ms a frame in node for travel, scene7, scene8 and scene9.

## Session 105 (2026-12-24) - part 2: speed, clock, player

**Speed.** `node --cpu-prof` on travel, scene7, scene8, scene9: 48-62 % of the time was `ulpDir` in `dd.js` (it allocated a DataView per
call; the x87 model calls it for every float32 store). Fixed: shared typed arrays in `dd.js`, `edge.js`, `x87.js`; each mesh vertex is projected
once a frame instead of once per triangle and pass (`sceneframe.js` `drawListOf`, the original's stamp skip); `flatRuns` rewritten from a
simulated register stack to named doubles (same runs on 1,500,000 random triangles, near-degenerate ones included).
Mean ms/frame over every flip of `p2f` / `p3f`, scene load included, before -> after: travel 138 -> 16.5, scene7 71 -> 10.3, scene8 88 -> 8.6,
girl 20 -> 6.9, scene9 118 -> 8.3, creds 33 -> 3.1. The slowest frame of each scene is its first one, with the load (21-340 ms).
`test-part2.mjs --hashes FILE` writes a CRC per frame: **17540 of 17540 frames identical** to the code before (3053 of `p2f`, 14487 of `p3f`).
Part 1: `test-driverframes` fbS2a..fbS6a, fbT1 and `test-fbcap` fbS6late all exact, `test-partupd` exact, `test-eyes` as before (11/12, the known
198.2 s miss), fftest 100 ok.

**Clock** (`render/part2clock.js`). SCRIPT2.UNR's entries on ALEX.XM's rows, loads instant, a frame per tick (2 ticks in scene7 and girl, a
choice: births are rounded per frame, so the step decides where the dots are). 24040 frames, end 356.318 s after the module's start. Each
shot's start time and rate equals the emulator's camera calls in `p2f`. Between the parts (0x1133e8, 0x11311d..0x113222) the listing loads
files and waits for nothing, so part 2 starts at 252.24 s, where part 1's script ends; whole demo 608.56 s.
`mptrows.py` + `web/tools/cmp-rows.mjs`: libopenmpt plays 1793/1793 rows in the clock's sequence, row starts within 1.0 ms of the
whole-sample model (which is up to 31.3 ms off the nominal tempo), duration 363.370 s.

**Seek** (`render/part2live.js`). Three things carry over from frame to frame: the trails, the cameras, and the page: travel, scene7 and
scene8 never clear it, and tiny gaps show older pictures (travel 90 of 1230 frames, 1-10 px; scene8's first frames up to
5146 px of scene7's last picture). A jump restores the state saved every 100 frames, advances, draws over black and over white to find the
gaps, and looks back for the frames that painted them. Scene7 starts from the random state part 1's title particles leave (index 897,
seed 0xc46b9b3d), girl from scene7's (index 1635, seed 0x644dd254); the test recomputes both.
`test-part2seek.mjs --every 10 --targets 80`: 82/82 jumps equal in all 7 stages; mean ms per jump travel 44, scene7 40, scene8 44 (worst 758),
girl 11, scene9 12, creds 5, end screens 0. (In that run the constant for girl was still wrong and its check failed; with the right one,
`--every 200 --targets 6 --cold`, scenes not loaded: all passed, worst jump 1076 ms.)
After the refactoring for this, `test-part2 --hashes` on `p2f` and `p3f --from 36.8`: every CRC as before.
`test-part2live.mjs`: the player's own frames against the flips with the same record and time: README's numbers.

**Player.** Two libopenmpt instances on one AudioContext, `parts` in `player.js`; the clock is capped at part 1's end, then the other module
starts. Scenes are loaded ahead while the picture stands still. A bug found on the way: `play()` while already playing restarted
the row that was sounding and lost its start (1 resync in fftest); it now does nothing.

**The Firefox freeze, found.** The fftest hang of Session 104 is `AudioContext.outputLatency`, read by the clock on every refresh; kkowboy
had met it too. Same page, same script (load, seek 22.1 s, play, ask for the state 6 times): with the read 13 of 13 loads stop answering,
without it 0 of 60. The player published until now had it: 7 of its first 11 loads froze. It is not read in Firefox any more; the
picture is then early by the output delay, unmeasured. Why Firefox freezes is not known.

**fftest and the row check.** One run of the extended test failed on "scene7 from 352.2 s: 9:48 NOT as the row clock". Sampled on every refresh for 20 s at
four places: 20 of 4591 samples disagree, all where a block ends exactly (0.000 ms) on a row's start; the check looked up the first sample
of the next block. It now looks up the last sample rendered. No tolerance added.

`fftest.mjs` complete runs of the final player: 4 clean (144 ok), 1 failed on the row check above, no freeze. Table in the README. `test-part2seek.mjs --every
200 --targets 30` with the right girl state: all passed.

**Live test, first run:** crashed after the first Play: `clockSource()`, the test's own hook, threw while the modules were still loading and no
part had played yet (`song` null). Local loads are too fast to show it. Fixed; fftest now prints such page errors.

**Camera values kept past the last key: part 1 had the bug too.** `live.js` built a fresh camera per frame, so on frames whose time is on (or less than
1e-4 of an interval past) the last zoom/roll key it fell back to the loader's values. Hidden until now because no capture hit one: scene 5
lost its 8 degree roll on 4 frames (106.64-106.91 s), scene 6 its zoom on 2 (195.94, 196.03 s), eyepeop a tiny roll on 3 (217.18-217.32 s), carried on by
its feedback for 9 more. `keptCamera` now runs a scene's cameras once through its frames. All 7986 part 1 frames hashed before and after: exactly those
18 change. New captures (`re/fbcap.py 218.2 ... 106.62,106.72,195.92,196.01,217.17,217.30,217.60`), pixels wrong before -> after:
106.813 s 20393 -> 0, 196.012 s 22031 -> 0, 217.310 s 931 -> 1, 217.632 s 318 -> 11; the captures at 106.627 and 195.926 s stay 0 and 217.175 s stays 1.

**`toF32`** stepped the wrong way for negative values whose high part lies exactly halfway between two floats. Fixed; no frame of `p2f` nor of part 1
changes, so it was not the cause of the small differences.

**Scene7's and girl's colour differences, explained.** Clue: most were the four corners of a 3x3 particle, in red only. The particles pile up (17 on one
pixel at vt 154.49); once green is full, each further add carries one step into red (0x129a98), so red counts the adds after that point and shows
the drawing order of flare and particles. The order was wrong: the walk makes a node for *every* light (0x13284f..0x1329a9), the port made
one only for the flares. In 0x1325b4 an equal bucket goes after the list's head but before any other equal node, so a missing head flips ties.
With all lights in the list: **SCENE7 1464 -> 1630 of 1807, GIRL 392 -> 401 of 411 (worst 4 px -> 1)**, the rest unchanged; part 1: all 7986 frames as before.
Dead end on the way: the sprite words (0x117e56..0x117f5e run in Unicorn for all 16 trail lights). The port equals them at control word
0x127f (15984/15984) and not at 0x137f (44 differ); rounding `packShade` as at 0x137f makes scene7 worse (1260), so this code runs at 53 bits.
Left: 177 scene7 frames, 105 of them with one pixel; ten with diagonal strips near the right or top edge (vt 152.3, 161.0-161.9), which look like thin clipped
triangles, not flares: 0x129808 was compared with `drawFlare` again and is the same.

## Session 106 (2026-12-24) - the remaining pixel differences

Start: 272 of 4495 3D frames of part 2 differ (travel 4, scene7 177, scene8 37, girl 10, scene9 33, creds 11), plus eyetun 2 px at 198.2 s
and, with all lights in the list, eyepeop 1 px at 217.17 and 217.31 s and 11 px at 217.63 s in part 1.

**Method.** `re/part2tri.py` logs, in the frames that differ, every triangle the original hands its rasterisers and which one last wrote each
wrong pixel; `web/tools/tri-part2.mjs` lines them up with ours (needs a `globalThis.LOG?.(out, call, obj, bind)` call in a scratch copy of
sceneframe.js; it prints ours *before* the prep 0x131b00). `re/triref.py` + `web/tools/test-tri.mjs` run single triangles through the original
rasterisers. `re/part2mesh.py` + `web/tools/test-part2mesh.mjs` compare the object phase (positions, bases, inverses).
That splits a difference into "other vertices" and "same vertices, other pixels".

**Causes, all fixed from the listing.**

1. *0x131b00, the nudge stays.* When the three wrapped v are equal and two wrapped u are equal (0 and 255 count as equal), one v loses 1.0.
   The write goes to the vertex record. Without the scale bit and without list flags 1/2 nothing restores it, and with the scale bit the
   records come back as the *wrapped* copies. The triangles of one clipped polygon share records, so the next ones see it: `prepTriangle`.
   This was the diagonal strips (43 and 89 px at 152.3 s, up to 33 px at 161 s) and the c48b pixels at 143-144 s.
2. *0x1313d6, the field of view is not narrowed.* It goes from the Hermite sum on the stack into 1200/fov and the fptan. The port stored it as
   float32 first (the roll is stored, 0x1314f3). focalY one unit off, every projected y one unit off: the scattered single pixels at 148-167 s.
3. *0x145386, edges.* The right end's running x carries the 1.5*2^36 bias, the left end's does not, and in the configuration where the
   middle vertex is on the right the second half's x is biased too (0x145d35). The row counter goes on from where the first half stopped.
   Before: wrong pixels on triangles with ~80-107 rows. The flat routine 0x142876 had the same row-counter slip.
4. *0x12f2f0, control quaternions.* The port used one condensed formula for the two controls. With the original's two evaluations and order:
   SCENE7's 5198 logged matrices all equal (before: 56 positions, 1108 bases, 1072 inverses differed). Same for 0x130bd8's stored weights,
   the slerp's 1/sin and the basis diagonals (1 - 2a - 2b).
5. *0x1446b0 divides by the unrounded dx* (edge.js, flat-top path).
6. *0x142876's tie-break.* For D and B at the same height it loads D's x over the difference (0x142968) and stores -x as D-B (0x14297c), as
   edge.js already had it; the mode test then does not see a flat bottom. Last creds frame, 3 px.

**Precision.** The control word is 0x127f at every rasteriser call logged: 53 bits. So plain doubles are the right model and the double-double pairs in camera,
instancing, particles, modelmat and pageblend are gone (`x87.js` only names the operations). The earlier notes that say fb25 or the zoom map *need*
64 bits are wrong: fb25 is 64000/64000 with doubles, and part 1's 7986 frame hashes were the same both ways. fptan and friends ignore the
precision control and still use `libm.js`.

**Not ported:** 0x131d2c..0x131f74, the branch of 0x131b00 for list flags 1 and 2.

**eyetun/eyepeop loads: left as measured.** Each scene has one `Init` and no later reset, so an instant load would move the whole scene (0.5 s and
1.5 s: script rows 25:63 and 26:30, first flips 197.54 and 201.53 s), not only the gap. Its measured hand states and fade levels would have to be moved
too, and the eyepeop trail blends once per drawn frame, so one frame per tick would also change the picture. Not tried.

## Session 107 (2026-12-25) - the 44.1 kHz clock jump, the eyetun/eyepeop loads

**The clock jump (Session 102) is not about 44.1 kHz.** Reproduced: a fresh page at `?rate=44100`, playing, jump to 240 s, 1.5 s later the clock is at
245.29 s. The jump call itself takes 3.4-4.9 s: the first jump into eyepeop replays its trail from the scene's first frame, in the page's thread.
`seek()` started the module first and drew after, so the module played through the replay; while the thread is busy `ac.currentTime`
does not move and the worklet's messages queue up, which is what the probe of Session 102 saw as a burst. The same page at 48000 Hz does the same
(clock 244.05 s right after a jump to 240 s that took 3757 ms). fftest had missed it at 48 kHz because its picture checks jump to
241 s before, which leaves the trail's snapshots (a second jump: 73 ms).
Fix (`player.js` `seek`): silence the module, draw, then start it at the row asked for. The first jump after it: clock 240.23 s, 0.25 s later.
The replay still holds the picture for those seconds.

**Rows at 44.1 kHz.** `mptrows.py` with SR=44100, N=44 on both modules, then `node web/tools/cmp-rows.mjs NAME ROWS.json 44100` (new third
argument): BEGIN.XM 1829/1829 and ALEX.XM 1793/1793 rows in sequence, starts within 0.0010 s of the floor model, which is up to 0.1867 s and 0.1024 s
off the nominal tempo.

**fftest** now runs the music checks of both parts at 48 and 44.1 kHz, and the first jump into eyepeop on a fresh page at both. It no longer sleeps
15-30 s after eyepeop jumps (a jump has drawn when it returns), waits for the browser's first window (one run died there), and removes its profile.
A full run made while another job was loading the machine failed one speed check (travel 21.9 pictures/s, wanted 25).

`test-part2.mjs` on the old capture index `p2.json` (no flip counts per move) compared nothing and exited 0; it fails now. `p2f` is the usable index.

fftest: `ALL CHECKS PASSED`, 176 ok.

**eyetun / eyepeop loads (same session).** From the listing:
- An Init entry's loop is 0 (0x1117ef); a SetCam copies the loop of the entry before it (0x111fbd..0x111fc9), so 0 as well right after Init; Play's is
  the scene's driver, eyetun 0x1195a0 (0x111ab5), eyepeop 0x118a30 (0x111a88). Nothing is drawn between Init and Play.
- The driver's first frame zeroes the tick if [0x1959a8] is 0 (0x1195ae..0x1195be, 0x118a3e), and the loader clears that flag (0x117ab4).
- End test: time >= [0x1a1484] - 0.5 leaves without drawing or flipping (0x1195fe, 0x118a8e). EYETUN.EXP is 250 long: last frame at tick 249.
- The loader also zeroes the tick at its start (0x117990), and its camera set-up (0x117bbf) shows in `eyeref2.json` as a camera call, at tick
  45 for eyetun and tick 21 for eyepeop: the loads took 0.45 s and 0.21 s of the emulator's 50 MIPS, about 22 and 10 million instructions.
- Rows: eyetun Init 25:63 196.966 s, Play 26:0 197.105 s, first frame 197.541 s. eyepeop Init 26:30 201.271 s, Play 26:31 201.410 s,
  first frame 201.540 s. So the "1.5 s eyepeop load" of Sessions 103-106 was eyetun standing at its end (from 200.02 s); the load itself cost
  0.13 s at most, which is the emulator's usual delay on any row.
Changes: `loadmodel.js` `eyetunFrames` (250 frames from 197.105 s, one per tick, cross-fade tick = camera tick: a choice). eyepeop untouched. The table entry
at 201.533 s (eyepeop, time 0, rate 100) is that camera call in the loader (feedback count 567, not 568), removed.

**eyetun shows what was there before.** Its driver does not clear the page (walk with edx = 0; the loader does, 0x117a58). 32 of the 250 frames have
uncovered pixels, 6 at most; after a jump they showed the picture before the jump (46 of 250 frames differed). With one frame drawn before, on black,
all 250 equal the sequence (tried 0, 1, 2, 3, 4, 6, 8, 12, 16 frames back: 1 is enough). `live.js` draws over a marker colour and does that only
where the marker shows.

**Found, not changed: the model of scenes 1-6 starts some scenes wrongly.** The rule above holds for them too, whatever the CPU: `4 0 SetCam 0 20 27`
and `18 0 SetCam 0 48 28` come before their Play in the file, so the tick they set is zeroed by the first frame. Scene 2 starts at time 0 (the
model: 20) and scene 6 at 0 (the model: 47.88); Session 103 took the emulator's zeros for an effect of its slow load. `part2clock.js` (Session 105)
has the rule right for part 2. The model also draws record 0 between Init and Play, where nothing is drawn: scenes 1, 5 and 6
should start 0.139 s later and scene 3 0.278 s later.

**Motion that goes with the drawn frames, not the clock** (no change made): eyepeop's trail (0x118d17: each drawn frame is blended half and half
with the last one enlarged by 1/0.9; the player keeps the emulator's frames, 567 in 43.2 s, about 13 a second; a faster PC has a shorter-lived trail);
the particle births, rounded per frame (0x116ab1; the player draws 50 frames a second in scene7 and girl, a choice). The particles' own movement uses the
scene time, and so do cameras, meshes and fades.

Checks: the part 1 capture tests of the README and `test-part2.mjs` as before (4495/4495 with `p2f` and `p3f`); fftest `ALL CHECKS PASSED`, 182 ok, eyetun
played at 12.4 ms a picture, none more than 50 ms after the one before.

**The grlsays frame, captured.** `re/fbcap.py 182.7 ~/tmp/claude/tribes-agent/fbGrl.json 182.3420,182.3421,...,182.3459` (40 targets, so that every flip
after 182.342 s would be kept; about 9 min): one flip, 2842 at 182.3705 s, and none after it until 182.7 s. `test-dof.mjs ... 182.342 girltext 249 254`: level 251 +
doftxt2 = 64000/64000 (without the text 57416). 251 is the level the emulator's last girl flips showed; the player's model puts the text on 254, where
a machine with one frame per tick ends (kidsays was on 254 on the emulator too). So the overlay is checked, the 254 under it is the model's.

fftest on the live site after the second push: `ALL CHECKS PASSED`, 182 ok (after the first: 176).

## Session 108 (2026-12-25) - scene starts of part 1 corrected, faster jumps

**Scene starts.** The claim at the end of Session 107, read again in the listing, holds, with one addition (scene 5):
- The dispatcher 0x111368 enters at most one line per call (0x1113c2..0x111426), runs its start (0x1114b3) and then its loop (0x1114f7) in the same
  call. Loops: Init 0 (0x1117ef), SetCam the one of the line before it (0x111fbd..0x111fc9), DeInit 0 (0x111ec9), Play 0x1187dc or the scene's own
  driver (0x111a36..). So nothing is drawn from DeInit to the next Play.
- The driver's first frame zeroes the tick while [0x1959a8] is 0 (0x119350, 0x1187f4); only the loader clears that flag (0x117ab4).
- `4 0 SetCam`, `7 0 SetCam`, `18 0 SetCam` and `0 1 SetCam` stand before their Play: start time without effect, rate and record kept. Scene 5 is the other way
  round (`11 0 Play 44`, `11 0 SetCam 0 10 44`): Play's own frame is drawn first (record 0, time 0), the next call enters the SetCam, tick 22. The
  measured table has exactly that: 88.557 s time 0, 88.607 s time 9.68. The model puts one tick between the two (one frame per tick, a choice).
- Flips: 21 calls of 0x1154d7 in the program; in a loader only 0x117a62, inside the eyetun branch (string compare with 0x190ad4 "eyetun.exp" at 0x117a0c),
  after clearing the page. So eyetun's screen is black from Init; `fbS6late` has that flip (197.0978 s, 0 lit pixels). Added as a frame of mode 'cleared'
  at 196.966 s. The other scenes hold the picture before.

`loadmodel.js` `windowFrames`: one loop from the Play row. Frames start 1 us after the row: at the row's own time rounding put scene 2's first frame
into the script state before it, and `render` returned null for it (the first derived frame of a scene had never been looked at).
New starts: scene 1 14.929, 2 44.188 (time 0), 3 61.966, 4 70.855 (unchanged), 5 87.938, 6 130.438 s (time 0). 5,124 derived frames, 713 measured ones dropped.

`node web/tools/test-loadmodel.mjs ~/tmp/claude/tribes-agent/fb{12,16,...,25}.json .../fbS{2,3,4,5,6}a.json .../fbCam.json` (new, 23 s): measured frames inside the windows whose
(record, time) also occurs in the derived ones: scene 2 325/325, 3 98/98, 4 40/40, 5 90/90, 6 27/27, every pair the same picture; scene 1 0/126 (camera
time and fade level never meet: the camera runs 2.2 s ahead of the credits now). Captured flips: 17/17 at 64000/64000.

`re/fbcap.py 197.7 OUT 17.0,44.40,61.60,70.75,87.70,130.20,...` (stopped at 180 s, the later targets were for the black page `fbS6late` already had, so no JSON; the
CRCs are in its log): first flips after those targets at 17.1632, 45.3179, 64.2020, 71.9585, 88.5928, 133.9603 s, so nothing is flipped during any
load. The CRCs (c4476fd7, 37ae4ce6, 255f0a7d, 57da8795, 136b96d3, 07f1c5a3) are those of the player's first derived frame of scenes 1, 2, 3, 4, 5, 6.

Regression: the README's part 1 capture tests and `test-part2.mjs` on `p2f` and `p3f` as before, all exact; fftest on the local server `ALL CHECKS PASSED`, 189 ok (with the six
time-0 starts, the held pictures before them and fbS6a's first flip, now found in the player at 130.648 s).

**The first jump into eyepeop.** 3.3 s in Firefox (fftest above; 3.4-6.8 s in earlier runs): the trail was replayed from the scene's first frame.
How far back can the past still change a pixel? 0x118d17 does (page & 0xf7df)>>1 + (previous & 0xf7df)>>1; 0xf7df clears the low bits of red and green, so
nothing crosses from one channel into the next, and each channel is floor(a/2) + floor(b/2), at most 30: monotonic in b. So an all-zero and an all-0xffff past enclose
every other one. Blending the scene's 567 plain pages from N frames back with both: equal at N <= 32 for 408 frames, 33-48 for 135, 49-64 for 24. A difference
of 1 can live on in a still picture (the zoom map has fixed points near the centre: x 151..160 all read themselves), so no fixed N is
proven; `feedbackFromUnknown` therefore starts at 24 and goes 8 further back until the two agree. Against the code before: all 567 frames as cold jumps
equal the replay from the start, 167 ms mean, 522 ms worst in node. `web/tools/test-eyejump.mjs` keeps the check (cold, shuffled, after preload).

**The other first jumps.** Node, first / second jump into the same spot: 150-290 ms for each scene of part 1 (the load), 200 ms for the depth-of-field pictures, up to 560 ms in
scene7 (replay from frame 0), 650 ms in scene8's first 100 frames (drawn from the first one on, since scene7's last picture shows through).
`live.js` `preload` (was: only loading part 2's scenes) now does that ahead in slices while the picture stands still; `part2live.js` keeps the page of
every 12th of a scene's first 100 frames. Same pages as before in 120 of 120 jumps of travel, scene7 and scene8 (40 each, a third of them in the first 126 frames),
worst scene8 jump 650 -> 231 ms.

A run of fftest died with "invalid session id": its random port was the one of a headless Firefox left over from another job. It now takes a free port.

fftest, local, everything above in: `ALL CHECKS PASSED`, 194 ok. First jump into eyepeop on a fresh page 694 ms (241 s) and 585 ms (230 s), both the captures' hashes; while playing
at 48 kHz 689 ms (before: 3301). All first jumps: README, "Jumps". Not solved: scene8's first second on a fresh page (1.9 s: loads scene7 and plays it through),
and places like scene8's frame 2707, whose gap was last painted many frames before (439 ms in node).

Live site after the push (cef6067): fftest `ALL CHECKS PASSED`, 194 ok; first jump into eyepeop on a fresh page 667 ms.

## Session 109 (2026-12-26) - one picture per 70 Hz refresh everywhere

**The original's rate.** VBE mode 0x410e, 320x200x16: a 400-line VGA timing, 70.086 Hz. The graphics library has a retrace wait (0x13d933, port 0x3da) but it is only
in a table of functions: 0 calls in 1461 flips. The flip is a copy into the frame buffer. So the original runs free and its rate is the machine's; the player
draws what a machine faster than its screen shows, the latest 100 Hz tick at each refresh.

**Part 1's scenes and the title** (`loadmodel.js`): every frame from the Play row to DeInit is derived now, the frame table of the 50 MIPS run is only
for node tests (moved to `re/timeline/`). The camera is a function of the tick, and SetCam's tick rule gives the measured (record, time) pairs back: 1919 of 1949.
The tatoomorph level after its start is min(255, trunc((k-2)*rate*0.04)). Emulator pictures that differed by a few pixels had another zoom and roll left over:
after its last key the camera keeps the values of the picture drawn before, which depends on the frame times.

**A faster emulator.** `re/fastref.py` runs at 50 MIPS and at 1000 MIPS inside given windows (load and first pictures of each scene).
`test-fastref.mjs` draws its flips in order. Result (572 pictures in the first comparison, 2782 flips in the second): of the pictures with a player frame of the same values, 392 of 478 are exact; the others are title particles, whose places depend on the pictures before
(81), and 5 with 1-41 pixels. Drawn as that run's own sequence, by the same code: fade 251/251, title 584/584, scene2 113/115, scene3 9/9, scene4
344/352 (at most 4 pixels), scene5 236/236, scene6 632/647, eyetun 62/67 (1 pixel), **eyepeop 521/521** (with the handy fade's start) with about 350 pictures a second, so its picture between the 50
MIPS run's ones is right for the original's own trail. The test's tatoomorph start explains one all-different scene6 picture; not followed up.
The script acts on rows 0.05 s before to 0.13 s after the model's time (scene 5 first picture +0.6 s, scene 3 +2.1 s: loads, which ran at the slow speed).
eyepeop's first picture came at 201.321 s there, 0.09 s before the model's Play row and 0.22 s before the 50 MIPS run's: the player's 201.55 s is late by that much for a
fast machine. Left, because the hand's and the handy fade's times come from the same 50 MIPS run and would have to move with it (the hand switched on at 201.600 and 202.714 s in the fast run, 0.07 s earlier).

**eyepeop** (`eyepeopclock.js`): refreshes from the measured first picture on; tick 0 = median over the run's 567 camera times (201.53436 s, spread 16 ms); the
hand's 92 switches and InitHandy0 at the times the handlers ran. Only every fifth refresh goes into the trail (71 ms; the run: 76 ms), our
choice; the pictures between are mixed with the last of these. Tried first and dropped: mixing each picture with the one 5 back, five trails side by side, smoother.
But a browser that is late has skipped the one 5 back, so it had to draw up to five for one picture and got later still (13 pictures/s where 206 s ran at
53), and after a jump each of the five trails cost 0.2-0.4 s.

**Part 2** (`part2clock.js`): frames on the refreshes. scene7 and girl keep their two-tick steps for births and for the random generator; on an odd tick
the particles move on by one tick without births (`trails.js` `betweenSteps`). One tick per step loses a fifth of the particles to the rounding at
0x116ab1. The same spiral here: travel, scene7 and scene8 draw over the last picture, so all skipped frames were drawn too (17-35 pictures/s). Now a frame after a
skip is drawn over a marker colour, with a check whether a flare or sprite mixes with an unpainted pixel; if gaps are left, the same with the frame before
under it, and only then all skipped ones.

**Speed.** Texture coordinates as 32-bit integers with a separate low half instead of 32+8 bits with carries, no object per block, one memory for all
vertex records: scene 5 at 93-97 s 26 -> 15.5 ms in node, 28-30 s 7.8 -> 4.5 ms, checksums of 15 stretches unchanged, 5000 random triangles (`triref.py`)
identical in all six routines.

Negative results: the first rows of scene 2 have 41 pixels (row 0, x 277-317) black in the port and painted by the original at record 0, time 2.16: a rounding at the
top edge, seen only in the fast run, not solved. Comparing title particles directly gave 2000-3700 pixels until both started on the same picture (0.037 s apart).
The audio clock moves in steps, so of 60 pictures a second Firefox repeats some: 51-54 new ones in every scene.


## Session 110 (2026-12-26) - a clock without steps: a new picture at every refresh

**Cause, measured.** Every refresh of 4 s at 18 places, headless Firefox, 60 Hz, load 1-1.4: refreshes 16.1-17.1 ms apart, 60 a second, but `AudioContext.currentTime` moves by 10.7 or
21.3 ms (512 or 1024 samples at 48 kHz) from one refresh to the next. 49.6-54.5 new pictures a second; where the picture moves all the time, every repeat (22-32 per 4 s) fell on a refresh where the audio clock had
moved by less than a 70 Hz tick (14.3 ms). Not drawing time: scene7 at 352 s lost 3 refreshes a second to it, no other place more than one.
The row anchors do not help: `anc.at` is read from the same stepping clock.

**Fix.** `js/smoothclock.js`, as in Dope's player: the refresh's own time (the argument of the requestAnimationFrame callback, evener than `performance.now()`) plus a pull towards the audio
clock of 3 per second of the distance, so its strength does not depend on the screen's rate. More than 0.1 s behind: jump there. More than 0.1 s ahead: stand still. It cannot run backwards, since the pull is at most 30 % of
the time passed. It starts only when the module is heard (`cur()` stands at `tBase` until then). Pausing keeps the position on the screen; before, the clock was read once more.

**A sound that starts late.** After 1 s without a block the clock is the wall clock; when the module came, the clock went back to where the module started, by seconds. Now the first block starts the module again at
the picture's place, and the picture waits for the part of the row before it.

**Checks** (`web/tools/ff-clock.mjs`, part of `fftest.mjs`; alone with `--clock`, another screen with `--hz=144`): README, "Picture rate". Not seen in any run: a step backwards.
A fault of the first version, found by the full `fftest.mjs`: a jump while playing to a time before the music (5 s) did not restart the smooth clock, which then waited at its old, later time and
started the module there. A check for it is in `ff-clock.mjs`.
Negative results: the first limit for the worst distance (40 ms) failed once at scene8 with 45.0 ms, on a refresh that came late: the refresh's time is then older than the audio clock read in it. The limit is 60 ms now.
Places without 60 new pictures by the demo itself: the depth-of-field pictures at a constant level, the picture held before a Play row, the end screens' still parts.
At 144 Hz scene 5 makes 58 pictures a second, scene7 64, scene8 67 (with the test's own hashing on the same thread).
**Full `fftest.mjs`**: before the change 165 ok and 2 failed at load 3-5 (travel from 254.2 s 15.9 pictures/s, scene7 from 282.2 s 43.6), after it 195 ok, `ALL CHECKS PASSED`, at load 4-6. A run of the new player
in between, at load 4-7.6, failed at the same two places and at scene7 352.2 s (16.7, 46.2, 43.0). That is the known slow path (Session 109): once travel or scene7 skips a picture, the next one costs up to 60 ms, so it does not
get out again while the machine is busy. Same places alternately, 4 s each, load 4-6: old player travel 53.0 and 17.5/s, scene7 at 352 s 47.8 and 27.8/s; new player 59.8, 60.0, 59.3, 60.0. Not solved, only not worse in these runs.
Not run: `test-eyejump.mjs` and `test-part2seek.mjs` to the end (slow; their modules did not change), `test-rows.mjs` and `test-part2live.mjs` (dumps not on disk), Chrome, a real screen; nobody listened.

## Session 111 (2026-12-28) - the README in a new order

The README's sections "Status", "What is left for playback", "What is exact" and "What is not exact, not ported, or not checked" were a log of the time when the renderer was built (Sessions 5 to 107).
They follow below, unchanged; what they call missing may have been ported since. The README now starts with what a reader needs.
Tests run again for its table, all in node: `test-measured.mjs` 19/19; `test-fastref.mjs` as in Session 109; `test-dof.mjs` twice 64000/64000; `test-part2.mjs` on `p2f` (travel 145, scene7 1807, scene8 714, girl
387) and on `p3f` (girl 411, scene9 529, creds 889, end screens 12628), all exact; `test-part2live.mjs` on `p2f` and `p3f`: as in Session 109 (on `p3f`, which jumps over most of scene7 and scene8, those two do not count: 5/9 and 5/7).
The old capture `p2` lacks the flip counts `test-part2.mjs` needs; the README's commands now name `p2f` and `p3f`.
`test-loadmodel.mjs` with 21 capture files: 23 of 25 flips. The README said 18 of 18; the two others (`fbCam`, 106.813 s: 21 pixels, 196.012 s: 16 pixels) are frames on a camera's last key, where zoom and roll stay as the
picture before left them. The same test's pairs have the same largest differences in those scenes (21 and 16). Given these captures the test ends with `FAILED: 2`.
Not run: `fftest.mjs` (no code changed). First jumps on fresh pages in Firefox (load 2.5 to 2.9): 400.5 s 1468 ms, 390 s 811, 242 s 866, 230 s 720, 440 s 499, 560 s 308, 128 s 263, 470 s 226.

### The README's build log, as it stood until 2026-12-28

## Status

The player shows both parts of the demo (sections above). What follows was written while the renderer was being built and measured, in that order. The renderer draws a scene frame from the archive alone (`node web/tools/sceneframe.mjs`:
`render/sceneframe.js` runs the animation, the camera, the per-mesh stage and cull, the object pass, the walk and the
drawing entries over the archive's own triangle lists, and paints through all three ported rasteriser families). For
the reference flip fb12.json (the first flip after vt 22.0, drawn by the camera call at vt 22.0485 with camera time
59.04 on record 5 - `re/camref.py` / `re/camwalk.py`), the archive frame with the EXP's own light chain and the
colour pass (step 0 credit picture crdalx.rgb, fade level 0 from `creditLevel(r 717, t0 389)`, equal to the capture's
own 0x132e82 eax) is **bit-identical on all 64000 pixels** (`web/tools/test-sceneframe.mjs`). The shot itself now comes from the script timeline
(`render/scenestate.js`): at the frame's camera-call vt 22.048456983, SCRIPT.UNR + BEGIN.XM give scene scene1.exp,
camera record 5, start 0, rate 12 and credit step 0, and the scene clock's tick counter (492) gives the camera time
59.03999710083008; `web/tools/test-scenestate.mjs` checks that rule against the demo's own state (`re/clocksref.py`).
Nine frames are measured against the emulator (`web/tools/test-sceneframe.mjs` for this one, `web/tools/test-sceneframe-run.mjs` for the other eight), each **64000/64000**: this one,
the next flip at vt 22.9627 (script record 5, camera time 69.95999908447266, credit step 1 `crdcml.rgb`, fade level
92), a flip at vt 24.084 (record 5, time 83.27999877929688, step 1, level 194), a flip at vt 33.0118 (record 6,
time 273.1099853515625, step 2 `crdfln.rgb`, level 0), a flip at vt 34.5402 (record 6, time 320.53997802734375,
step 2, level 0), a flip at vt 19.4558 (record 5, time 27.84000015258789, step 0 `crdalx.rgb`, level 144), two
record-0 flips at vt 27.2194 (start 140, rate 9, time 141.02999877929688, step 2, level 50; the reference itself has
5 black pixels, reproduced) and vt 29.0193 (time 157.22999572753906, step 2, level 98; 8 black pixels, reproduced),
and a flip at vt 32.5476 (record 6, time 258.8500061035156, step 2, level 0). Four more flips at other fade levels and
camera times are also **64000/64000** (`test-sceneframe-run.mjs` with `clocksr63.json`): vt 23.5555 (record 5, time
77.04000091552734, step 1 `crdcml.rgb`, level 210), vt 25.7267 (record 5, time 103.07999420166016, step 1, level 0;
this was 63999/64000 until the camera followed the original's order of operations), vt 28.0265 (record 0, start 140, rate 9, time 148.3199920654297, step 2 `crdfln.rgb`, level 212)
and vt 29.4621 (record 0, time 161.19000244140625, step 2, level 10). The 9-pixel difference the flip at vt 22.9627 showed before was a flat fill's colour index rounded
instead of truncated (0x11338e forces the x87 control word to truncate); fixed in `render/dispatch.js`. The flip at
vt 33.0118 is before record 6's first fov key, where the loader's initial focals (from that key) apply; the flip at
vt 34.5402 is between record 6's two fov keys, where the scalar Hermite in the x87 registers gives the original's
focal 729.970947/608.309143 (one float32 ULP above a double evaluation, which left one pixel wrong).
A **TitleParticles** frame (vt 38.1685, camera record 6, time 432.7599792480469, no fade), a **scene-2** flip (vt
49.4175, SCENE2.EXP, camera record 0, time 112.31999969482422, no fade) and **four scene-3 flips** (vt 64.20, 64.27,
64.33, 64.39; SCENE3.EXP, camera record 0, rate 40, times 2.4, 5.2, 7.6, 10.4, no fade) are also **64000/64000**
(`web/tools/test-driverframes.mjs`): the particle record is built from `tribes.pic` by 0x110adc/0x1165ec, updated 37
times at t*0.5 and drawn by the ported kind-2 walk path and 3x3 blitter 0x129a98 (9235 blits); scene 2 is 31 meshes,
20 materials, 2 lights, 0 unported draws; scene 3 is 41 meshes, 15 materials, 3 lights, 0 unported draws. Scene 3 is
the first scene with rotating objects: its four frames exposed a swapped argument pair in the object phase's third
slerp (`render/objphase.js`, 0x13096e), fixed to `slerpQuat(out1, out2, out3, t3)` like the mesh animation.
**Scenes 4, 5 and 6 are measured too** (each **4/4 flips 64000/64000**, `web/tools/test-driverframes.mjs` with
`clocksr142.json`, 0 unported draws): scene 4 is 62 meshes, 19 materials, 2 lights (SCENE4.EXP, times 0.12, 0.24, 0.36,
0.48), scene 5 is 80 meshes, 47 materials, 1 light (SCENE5.EXP, times 16.28, 18.48, 20.68, 22.88) and scene 6 is 97
meshes, 53 materials, 1 light (SCENE6.EXP, times 5.88, 7.28, 8.68, 10.08). Scene 4 exposed the loader's mesh-name
depth-bias rule (0x117c1a..0x117c78: `GRD       ` +14000, `GLASSES   ` -1000, `WELL03 ` +1500, `GROUND` +1500) and
the script Play queue (scene 6's Init pops 42 commands then SetCam 28); scene 6's last 3+1 pixels were the position
track's unrounded key factor and Hermite weights (`render/anim.js` `trackPosition`).
Every other live frame is the same port and script with unverified pixels. The
readable port has the data layer (archive,
packing, textures, UEXP scenes, fill), the renderer from a polygon list down to the pixels (clip, dispatch, fan, row
walk, all four pixel loops, flat fill, colour pass), the whole-frame composition, the timeline/player, and the animation
chain (class table 0x12db5f, mesh animation 0x130434, object phase 0x130018 / 0x13083c) with the original's
function-pointer dispatch, and the fill is complete: the quaternion chaining (0x12f2f0) and the position keys' spline
tangents (0x130bd8) are ported too, and so is the camera 0x1312d4, and each mesh's display list is now built from the
archive (`render/objectlist.js`: the 0x3c triangle records 0x12c060 writes, 226/226 objects of scene 1 bit-exact). What
is still missing for playback is itemised in its own section below; the short version is the 0xf4 scene objects, the
scene-cycling driver 0x1154d7 and the original's own XM player. All six scenes are rendered live in the player.

## What is left for playback

The whole demo plays; these are the pieces of the original's code on the way there, with what is measured about each and
what of it is still not ported:

1. **The scene's own objects (the 0xf4 records).** The per-object pass 0x13110c (`render/modelmat.js`) is ported and
   measured on a forced-class capture, but its input records are built by the picture/scene setup 0x115496, which is
   not ported, so per-object motion is still missing. The light chain *is* built from the archive now: the EXP's 0xf4
   light records (`render/scenelights.js` reverses their order as 0x118876 does, filters +0x2c == 0, and evaluates
   each 13-float key track with 0x130fd0's Hermite constants), and it gives the frame its flat colours. All lights in
   the 7 EXPs have constant positions across their keys and zero tension/bias/continuity; other key shapes are not
   measured. (All 732 f4-object phases measured in the unforced production run had class -1, so the class half of
   0x13110c never ran there - `render/modelmat.js` says so, and its test forces the word to exercise it.)
2. **The driver 0x119338 and the script's clock.** Clock, the pending test and the fade level are ported
   (`render/driver.js`, `render/creditFade.js`, `render/colour.js`), and so are the two animation passes; the picture
   setup 0x115496 and the scene update 0x1154d7 are not. The particle update 0x1167d8 and its emitter 0x116674 are
   ported (`render/particles.js`, measured below) and wired into the player's TitleParticles mode (driven by the
   measured camera calls of the no-fade driver 0x1187dc); scenes 2-6 are drawn live from the same driver. The script state is now
   derived (`render/scenestate.js`): from SCRIPT.UNR + BEGIN.XM at a demo time it gives the scene, the camera record,
   the camera's start time and rate (`SetCam <record> <start> <rate>`, start fn 0x1100c8: `tick = trunc(start *
   [0x190004] / rate)` with [0x190004] = 100.0) and the credit step (`showcredit` increments [0x194308], the pass
   shows step = count - 1). The scene clock's tick counter [0x19437c] is incremented by a PIT-ISR callback 0x1133b0
   registered with period 0x2e9b = 11931 on the 1.193182 MHz PIT, i.e. at 100.00687 Hz (not 100), and reset by the
   driver's first frame after the scene load and by each SetCam start. Measured against `re/clocksref.py 23.0`
   (`web/tools/test-scenestate.mjs`): the 5 script entry changes land on the same (order, row) 5/5, the SetCam start
   gives record 5 / start 0 / rate 12 / tick 0, 109/109 scene-rate camera calls take the script's camera record,
   108/109 the script's credit count (one call sits inside MUSIC_START's +-0.02 s), and every call's time argument is
   `sceneTime(tick, rate)` (60 calls) or `sceneTime(tick-1, rate)` (49 calls - a PIT tick fired between the driver's
   time computation and the camera call). What the script cannot give is *when* the scene clock starts: the tick
   counter is zeroed at the scene's first frame after `Init` loads the scene file (vt 17.1346 for scene 1 in this
   emulator, 2.3 s after music row 0 at 14.83, because the load at 50 MIPS is slow) and that offset from the music
   clock depends on machine speed, so a caller supplies the tick count. The colour pass's fade level for this frame
   is `creditFade.js`'s `creditLevel(r, t0)` at the probe's counter `r` (717) and step start `t0` (389): level 0,
   which equals the capture's own 0x132e82 eax (`re/clocksref.py` records `r` and `t0` at every camera call;
   `creditFade.js` is exact on 263/263 emulator calls of the fade). `r` is the same 100.00687 Hz timer as the tick
   counter and never reset (r = 225 + tick in this run); `t0` is `r` at the first driver frame of a new credit step
   (0x119521), and the port does not derive that frame yet.
3. **Lights, particles and flares.** `walk.js lightNode` (0x13284f) and `render/billboard.js` (0x116ae4) are ported,
   and the light chain now comes from the archive (`render/scenelights.js`). The flare draw 0x129808 was ported for part 2 (Session 104); in the
   measured TitleParticles frame the two light nodes wrote no pixels. The demo's one particle is now fully ported: record creation 0x1165ec + 0x110adc
   (`titleParticlesSetup` in `render/particles.js`, 9569 vertices from `tribes.pic`, 999 sprite words, bounds
   0x116dd8), update/emitter 0x1167d8/0x116674 at t*0.5, and the kind-2 billboard draw with the 3x3 blitter 0x129a98
   (`render/billboard.js drawBillboard/blit3`). `sceneframe.js` builds the particle nodes, sorts them by the walk's
   depth bucket and draws them.

   The camera 0x1312d4 needed the original's order of operations and its stores. Earlier versions of this file said it
   needed 64-bit arithmetic: that was wrong, the control word is 0x127f (53 bits, logged at every draw) and plain
   doubles give the same frames (`render/x87.js` only names the operations now). Against the first
   30 mesh-stage calls at vt 25.5267/25.5339 (`inst25.json`) campos, cammat and the two matrices are 0 bad, and the
   fb25 flip that had one wrong pixel is now 64000/64000.
4. **Sound.** The player plays BEGIN.XM (the TP7 entry, decoded by the port: `web/assets/timeline/begin.xm`) through
   **libopenmpt** (chiptune3 AudioWorklet, `web/vendor/`), **not the original's own XM player** (USS, 0x173xxx-0x178xxx),
   whose mixer is not ported: what you hear is libopenmpt's rendering of the module, with its interpolation and
   volume ramping, not the 1997 mix. What the EXE does (listing, `re/NOTES.md` Session 102): part 1 starts BEGIN.XM at
   order 0 with SCRIPT.UNR's first line (0x113454) and stops it (0x1133e8) when the dispatcher steps onto `34 0
   TheEnd`; nothing plays before (the loader's 14.79 s). Then, unless ESC was pressed, the EXE loads SCRIPT2.UNR and
   **ALEX.XM** and plays the second part (see "Part 2" above); the player does the same at 252.24 s, with a second libopenmpt
   instance.
   The picture clock is the music while it plays: libopenmpt's (order, row) and the samples rendered since that
   row's start, plus the AudioContext time since the last block arrived, minus one block and the output latency (the
   moral hard candy player's rule; **in Firefox the output latency is not read**, because reading it froze the page, so the picture is
   early there by that delay, unmeasured), smoothed (see "Picture rate"); before 14.79 s, and if no audio arrives within 1 s, it is the wall clock. A seek while playing restarts the module at the start of the row that holds the seek time
   (`set_position_order_row`), pause pauses it. libopenmpt plays the same 1829 rows in the same (order, row) order as
   the port's row clock (`mptrows.py` vs `rowClock`: 1829/1829; the module has no E6x/EEx/Bxx cell), but with
   whole-sample ticks (floor(rate x 2.5 / BPM) samples), so its rows run early against the nominal 2.5/BPM s (at
   48 kHz by up to 0.0435 s at the song's end, at 44.1 kHz by 0.19 s); the player follows the rows themselves and
   scales the time inside a row, so the picture is on the row being heard. libopenmpt's own seconds are not used:
   its duration (and set_position_seconds) follow a fixed estimate, 237.40775 s at 44.1 kHz too. Measured in
   headless Firefox (`web/tools/fftest.mjs`, 48 kHz and 44.1 kHz contexts; the numbers are the 48 kHz ones): before 14.79 s the clock is the wall clock; crossing 14.79 s while playing starts the module; after seeks to 30/90/150/200/240 s while
   playing the clock source is the music and libopenmpt's (order,row) equals the port's row at the last block's
   demo time; 8 s of uninterrupted play from 100 s: picture advanced 7.905 s in 7.906 s of wall time, monotonic, within
   -0.049..+0.036 s of the last rendered block; every row change fell where the whole-sample model puts it (0 resyncs); playing over 252.24 s goes on with ALEX.XM, playing into 608.56 s stops
   player and module; pause stops the module. The same checks pass
   with the context forced to 44.1 kHz (`?rate=44100`), in both parts, with 0 resyncs; outside the browser all 1829 and 1793 rows of
   the two modules start within 1 ms of the tick model at 44.1 kHz (`cmp-rows.mjs`). The clock jump once reported at 44.1 kHz was a fault of
   the player at any rate: a jump while playing started the module before drawing, and the first jump into eyepeop drew for about
   4 s (its trail was replayed), so the clock came back that far ahead. Now the picture is drawn first and the module started
   after it (Session 107); the long replay itself is gone since Session 108 (see "Jumps"). Other rates were not tried. **Nobody has listened to it** (headless only), and the original's own
   mix and its 140 Hz tick quantisation are not compared; the residual of
   the script against the original's music position stays the measured +-0.02 s around MUSIC_START (Session 45).
5. **Texture-binding branches.** `data/mattex.js` models the 14 scenes' 82 flat and 184 named materials; the 8-bit
   packer 0x1163f0, the mips 0x12e2a0 / 0x116364, the global texture 0x12ea8f and the second/third-name paths are read
   but not ported. Scene 1 uses none of them (16/16 bind `textured`), which is why the measured frame is unaffected;
   the other 13 scenes are unchecked.
6. **The fill's unmodelled records.** A mesh with a scalar track ([mesh+0x20c] != 0) makes `scenebuild.js` throw rather
   than guess; scene 1 has none. The fill's pointer fields (+0x210/+0x214 and the object record's +0xa4/+0xa8) are kept
   as arrays, not addresses.
7. **The player.** Every picture in `web/index.html` is drawn live by the readable port (`js/live.js`); no captured
   or precomputed frames are shipped (the 32 emulator captures and the exported still frame were removed from `web/`
   on 2026-12-17). The frame table `re/timeline/scene1-frames.json` (no longer in the player since Session 109, only node tests draw it; 2,993 entries; the two camera calls at 161.565 and 161.665 s, record 4, were added in Session 103: the 161.65 s capture is the first of them, fftest hash equal; from `re/clocksref.py 253` and
   `re/eyeref.py`) holds when each original frame happened and its tick/record/time, not pixels: scene 1 under
   0x119338 (260 fade frames, 18.74-35.24 s), TitleParticles (179, 35.34-44.29 s), scenes 2-5 (325/98/251/571),
   scene 6 (438 exact-path frames 133.91-152.77 and 188.33-196.92 s, plus 264 tatoomorph-stretch frames to 170.44 s
   with the KID TORSE texture cross-faded kidbody3 -> kidbody2 by the port (Session 101; during the fade, 153.0-156.3 s,
   the per-frame level is the one measured on the original's 0x1159c0 calls, field `tl`)), eyetun (36 frames, 197.5-200.0 s, cross-fade to black; replaced by 250 derived ones in the default page),
   eyepeop (567 frames, 201.5-244.8 s, zoom feedback, the music-synced hand picture, the InitHandy0 fade to
   handy0.jpg), ShowHandy1's still (handy1.jpg from 244.81 s) and TheEnd (black from 252.36 s; TheEnd is where part 1 ends and the music stops, part 2 follows). Scenes 1-6's and eyetun's loads are
   replaced by the fast-machine model (see "Scene starts" at the top). Across a gap (199.6-201.5 s,
   where eyetun is over and the original flips nothing; the depth-of-field stretch 170.44-188.22 s is drawn by
   `render/dof.js` since Session 103) the last frame
   is held and the label says so; before the first frame the intro picture comein3.jpg is decoded by the port (its
   640x480 display is not ported or compared). Each frame is inside the 40 ms budget in node for scene 1 (10-15 ms;
   setup 265 ms); other scenes were not timed in the browser. The eyepeop feedback makes a frame depend on the eyepeop
   frames before it; how a jump deals with that: see "Jumps" above.
8. **Seek.** The pose and the mesh animation keep cursor state (key index, fraction) and the class slots keep matrices,
   so a frame is not a pure function of time from a fresh scene; whether a fresh evaluation at a late time reproduces
   the demo's frame has not been tested against the emulator. How the player jumps, and that its pictures are those of playing: see "Jumps" above.
9. **Exactness over a run.** One frame is measured, at the demo's own camera for the reference flip (script-derived
   record 5, time 59.03999710083008): **64000/64000 pixels bit-identical**, with the EXP's light chain and the colour
   pass at the script's step 0 and level 0 from `creditLevel(r 717, t0 389)` (equal to the capture's eax). Frames
   have been compared across 13 scene-1 flips, one TitleParticles frame, one scene-2 frame, four scene-3 frames, four
   scene-4 frames, four scene-5 frames, four scene-6 frames and three later scene-6 camera samples (143.86, 152.76 and
   188.42 s, all 64000/64000); the other live frames (other times, camera times and fade levels, and the rest of
   TitleParticles and scenes 2-6) are the same code but were not compared with the emulator. The scene-6 tatoomorph
   (from 152.8 s) is ported (`live.js tatooMorph`; `MORPH=152.80 node web/tools/test-fbcap.mjs CAPTURE
   clocksr197.json TARGETS`): finished morph **158.06, 161.65, 165.00 s 64000/64000** (were 36566, 53235, 58369
   without it); mid-fade: with the level of the last measured 0x1159c0 call (`MORPHREF=~/tmp/claude/tribes-agent/tatref.json`, from
   `re/eyeref.py 157.5 tatref.json 152.5 ...`) **154.50, 155.02, 155.55, 156.56, 157.05 s 5/5 64000/64000**; the level
   rule from the frame table's camera ticks alone gives 59092/64000 at 153.58 s (the blend reads the tick after the
   walk), so the player carries the measured levels; the player's frame table lacks
   the 161.565 s camera call, so the browser shows the 161.458 s frame at 161.6 s.  Depth of field (170.4-188.2 s)
   is drawn by `render/dof.js` (see item 7).
   **eyetun / eyepeop** (`web/tools/test-eyes.mjs ~/tmp/claude/tribes-agent/eyeref.json`, replaying all 604 camera calls
   from 196.5 s): eyetun 198.2, 198.7, 199.2, 199.7 s **64000/64000** (198.2 s had 2 wrong pixels until Session 106); the fade levels of all 210 measured 0x1159c0 calls
   are equal to the port's rules (`eyetunLevel`, `handyLevel`).  **eyepeop: all 10 captured flips 64000/64000** (203,
   210, 215, 220, 225, 228, 230, 233, 236, 241 s; `HANDREF=1 node web/tools/test-eyes.mjs
   ~/tmp/claude/tribes-agent/eyeref2.json`) once the hand picture's on/off state per frame is the one measured by hooks on
   the sync handlers 0x118de8 / 0x118e20 (`re/eyeref.py`, 99 handler calls).  That state is **measured, not derived**:
   the handlers run 0.105-0.198 s after the sync row's time in the port's row clock and no constant delay reproduces
   all 568 frames (best: 2 differ at 0.105 s); the frame table carries it as `hand` (timing data, like the ticks).
   With the row times alone (`handAt` on the camera vt, the previous rule) 9 of the 10 differed.

## What is exact (measured, never extrapolated)

Each number is a bit-for-bit comparison against the emulator or a standalone oracle; the command is the test's.

| module | scope | measured |
|---|---|---|
| `render/pageblend.js` | eyetun cross-fade 0x1159c0 (+ setup 0x115958), eyepeop zoom map 0x117818 + feedback 0x118d17, InitHandy0 fade | `test-eyes.mjs eyeref.json`: fade levels 210/210 equal; eyetun 4 flips **64000/64000**; `HANDREF=1 ... eyeref2.json`: eyepeop **10/10 flips 64000/64000** with the hook-measured hand state (see item 9); zoom map at x87 precision 53 (64-bit gave 59140/64000 at 241 s) |
| `data/scenekeys.js` initial roll | loader 0x12d223..0x12d232 copies the roll track's first key to +0x40 | eyetun (one-key roll -0.8028): 3694 -> 63998/64000 at 198.2 s (64000 since Session 106); scenes 1-6 regression frames unchanged |
| `data/tp7.js`, `lz.js`, `arith.js` | archive chain, LZSS 0x11db00, arithmetic coder 0x11dc41 | 95 entries; **32/32 decodable exact** (18 LZSS, 5 stored, 9 arithmetic), 0 bytes differ |
| `data/jpeg.js`, `png.js` | the texture decoders (IJG libjpeg 6a, libpng/zlib paths); JPEG fast path = IJG 6a `JDCT_IFAST` AA&N IDCT `jidctfst.c` + non-fancy box upsampling | ISLOW+fancy: **63/63 textures exact in RGB**, 0 bytes differ (the `test-tex.mjs` reference directory was not on disk in this session); IFAST path against `fb12.json`'s captured tables: **8/8 scene-1 16-bit tables 0 diffs** (131072 bytes each: KIDBODY3, KIDFACE2, SKY7, GRD6TOP, GRD6D/C/A/B.PNG), and the two PNG index tables 65536/65536 bytes + palettes 256/256 entries each; GRD6CLIF.JPG is not bound in this frame and its table not captured |
| `data/exp.js` | UEXP parser 0x12b7a0 and the loader transforms | **14/14 EXP entries exact**; matrices 10480/10480, vertices 94338/94338, UVs 59616/59616, turn keys 20840/20840, object rot/pos keys 2960/2960 and 1536/1536 |
| `data/scenefill.js` | the object fill 0x12b900..0x12c568 | SCENE1 40977 values, **0 differ**; SCENE1..6 400786 values, **1 differ** (SCENE6 mesh 47 `vert7[0]`, one float32 ulp) |
| `data/scenefill.js` chaining | 0x134894 cumulative products + 0x12f2f0 control quaternions | SCENE1: **3824 of 3824 key floats exact** (Session 106; scenes 2-6 not captured again) |
| `data/scenefill.js` tangents | the position keys' spline pass 0x12d64c calling 0x130bd8 | SCENE1, 10 key slots / **130 floats, 130 exact** |
| `test-rebuild.mjs` | SCENE1 rebuilt from the archive, object phase at every flip's time | **30902 of 33488** matrix floats bit-exact over 300 flips, 2586 within 1..1278 ULP (1251 of them 1 ULP) |
| `render/anim.js` | 0x12f90c key search, 0x12f180 slerp, 0x134aa0 basis, 0x130fd0 position track | slerp **38/38**, key search **30/30 + 30/30**, basis **11/12** (the 12th is a documented 1-ULP case), track **40/40 forced + 20/20 plain** on fresh `re/objref.py` captures with the 64-bit x87 key-factor/weights (`test-animpos.mjs`; the earlier 156/156 capture predates the rewrite). The object phase's inlined copy 0x1309b3..0x130adb stores/reloads h1 as float32 (`narrowH1`), while the mesh animation 0x1305d7.. and 0x130fd0 keep it wide; both variants are exact |
| `render/matrix.js` | 0x1334dc/0x1339b0/0x133258/0x133298/0x13354c/0x133cd8/0x133ee4/0x133e50 and products 0x133b2c/0x1339f4 | **every case bit-exact**, both products on all 24 aliasing cases |
| `render/camera.js` | 0x1312d4: the four key tracks, the focals, the roll and the view matrix | **every stage bit-exact**: key search **39/39**; focals +0x38/+0x3c **18/18** and roll +0x40 **18/18** on the calls that run those blocks (21 of 39 have fraction <= 1e-4, the original's own guard); position +0x98 **39/39**; axis +0x128 **39/39**; matrix +0xa8 **39/39 calls 16/16, 624/624 floats, 0 ULP**, and the same with the captured pose fed to the tail alone. In between keys (record 6 at t=320.54, `re/camprobe.py` at vt 34.5402) the original's focals are 729.970947265625/608.3091430664062 and position -799.4910278320312/-23.057268142700195/59.010467529296875: our x87 register model of the scalar Hermite gives the same three. The vector key search and Hermite weights now use `render/x87.js`'s 64-bit pair arithmetic too: against `inst25.json` (the first 30 mesh-stage calls at vt 25.5267/25.5339) campos 3/3, cammat 16/16, m268 16/16 and m2a8 16/16 are 0 bad, which removed the last wrong pixel of fb25 |
| `render/objectlist.js` | the 0x3c triangle records 0x12c060..0x12c1b3 builds, from the fill's own triangles | re/tailsref.py's 226 kind-3 objects of SCENE1, each found by its three vertices among the archive's 767: **678/678 vertex coordinates, 678/678 vertex normals and 226/226 face normals bit-exact**; the material is the triangle's 4th dword (`imul esi,[ecx-4],0xb9` -> `[obj+0]`) and the kind nibble agrees on every row that dumps it |
| `render/sceneframe.js` | a whole frame from the archive: mesh animation, camera, 0x14c3d0 per mesh, 0x15a824 over every 0x3c list, 0x14c5b8 split, 0x132a73 walk, the drawing entries, the 0x1438da / 0x142876 / 0x14437e / 0x145386 rasters, the EXP light chain and the colour pass 0x132e82 | **scene 1 at the script's record 5, camera time 59.03999710083008 (the shot of the reference flip fb12.json; derived by `scenestate.js` from vt 22.048456983 and tick 492)**: 32 meshes (31 staged, 1 culled), 765 triangle records, **261 nodes**, entries 110 perspective + 92 flat + 59 affine, **0 draws with no ported rasteriser**; 92,296 pixels painted by the walk, then the colour pass (script step 0 `crdalx.rgb`, level 0 = `creditLevel(r 717, t0 389)`, equal to the capture's eax); against the demo's flipped frame **64000/64000 pixels bit-identical** (`web/tools/test-sceneframe.mjs`; the captured palette tables match 2/2). The camera record, start, rate and credit step now come from SCRIPT.UNR + BEGIN.XM (`render/scenestate.js`), and the time from the scene clock's tick counter: `re/clocksref.py 23.0` logs the 0x1312d4 call at vt 22.048456983 with tick 492 and time 59.03999710083008 (12.0 units/s from the first frame at vt 17.1346, `re/camwalk.py`). Earlier baselines for other captures (record 6/t=5.351: 5282/64000; record 5/t=58.2 at vt 22.0056: 1172/64000 with terrain missing because the mesh cull box was left zero) are kept in the history; with `meshBox` 0x140c70 from 0x12ff10 in place the environment meshes are staged. The same pipeline with per-mesh depth bias (`mesh.at0`), the particle node list and the kind-2 billboard draw gives **64000/64000** for the TitleParticles frame (vt 38.1685, 37 updates, 9235 blits), **64000/64000** for the scene-2 flip (vt 49.4175: 31 meshes, 20 materials, 2 lights, 622 object nodes, 0 unported draws) and **64000/64000** on four scene-3 flips (vt 64.20..64.39: 41 meshes, 15 materials, 3 lights, 0 unported draws) |
| `render/scenelights.js` | the light chain 0x1a1460 (0x118448.., 0x118876 head-insert, +0x2c == 0), the per-frame evaluation 0x130fd0/0x13110c (keySearch + trackPosition, Hermite 2/3/-2, tangents zero) | measured through the frame: SCENE1's two records (reversed order) at t=59.04 make the flat colours exact - with no lights 52 fewer pixels matched (63677/64000); all keys of the 7 EXPs' lights have one constant position and zero tension/bias/continuity, other key shapes are unmeasured |
| `render/instancing.js` | 0x14c3d0: the camera in the mesh's frame, the global view matrix 0x1c61b0, the cull 0x1414a4, the light chain, the object handoff | **60 captured calls: 58 staged, 2 culled, 0 differing**. Camera in mesh frame **180/180 floats**, view matrix **960/960**, cull corners 0x141288 **1440/1440**, the box they span **360/360**, the eight 0x14c940 masks **480/480**, the ANDed mask **60/60**, the cull decision **60/60** (the original reached 0x15a824 exactly on the 58 the port keeps), lights +0x20..+0x28 **348/348** |
| `data/scenekeys.js` | the scene records' four key tracks, 0x12cafe + the tangent pass 0x12d72f (0x130bd8 / 0x130ec0); `sceneCamera` also sets the two initial focals from the fov track's first key (0x12d012..0x12d078) | SCENE1's **28 expanded arrays: 1085/1085 floats bit-exact** - every key, every tangent, both routine shapes; the 224 floats of the two slots the pass never visits are allocator residue and not compared. Record 6 before its first fov key (t=273.11) projects with 755.5555/629.6296 = `focals(100.36311340332031)` and matches the original (`re/camprobe.py` at vt 33.0118); frame exact 64000/64000 |
| `render/libm.js` | x87 `fptan` (0x1313fe) on a double-double angle, the camera's focal curve | **1200/1200 correctly rounded** against a 70-digit Decimal reference (`Math.tan` 1159/1200), **5002/5009** agreeing with glibc's `tan` (the 7 are glibc's own last-bit cases) and **5009/5009** after the float32 store; the camera's 39 focals **39/39 bit-exact** |
| `render/project.js` | vertex stage 0x15a894..0x15aa97 | **158/158 vertices**, 0 differing values (5 behind-eye cases forced) |
| `render/edge.js` | span setup 0x14437e + coefficient block | **50 walks**, all 15 quantities exact (1/w, u/w, v/w, sort, gaps, 1/dy, t, crossing x, 6 coefficients) |
| `render/rowLoop.js` | row walk 0x14491a..0x1451a5 | **544/544 rows**; vt 30 tie-break frame **57/57** |
| `render/span.js` | pixel loops 0x145276 / 0x145308 / 0x145364 / 0x145eb7 | pixels 92750/92750, addresses 92750/92750, accumulators 88310/88310 |
| `render/frame.js` | whole frame in capture order | **64000/64000 pixels**, 0 differing |
| `render/walk.js` | projection constants, row table, the single-point projection 0x14c718, the mesh loop 0x1327ce, the eleven begin-frame resets, light loop, 0x14c5b8 split, chain merge | lights **94/94**; 3 frames **1309 / 1307 / 1307 visits** in the same order; **1024/1024 chains** identical; 0x14c718 **188/188 masks** and **188/188 + 188/188** screen floats, plus a forced run of **248/248 behind-the-eye masks** (3 distinct values) with +0x20/+0x24 left untouched **248/248**; the mesh loop 4/4 counts and **128/128** corner triples bit-exact; the resets **44/44 globals** over 4 frames |
| `data/mattex.js` | the material texture binding 0x12e40e: names -> [mat+0] / [mat+0x10], the palette builder 0x116148(edx=2), the 24->16-bit converter 0x136728 | the converter **91/91 pixels bit-exact** against the original routine (6 rows, `re/tex555ref.py`); the binding over all **266 materials of the 14 scenes**: 82 type 1 empty-name (flat) and 184 type 3 named (textured), **82/82 and 184/184 field sets exact to the code's own rules**, 51 names all 256x256 (34 JPEG, 17 PNG), 160 16-bit texel tables + 24 palette tables (6144 entries). The palette table is RGB565 of the 8-bit colour (`((r>>3)<<11)|((g>>2)<<5)|(b>>3)`): against the two palette tables the capture dumped (PETBODY.PNG 0x40ebd88, PETFACE.PNG 0x40ec540) **256/256 entries each** (`web/tools/test-sceneframe.mjs`). **The routine itself is now run** on synthetic records (`re/synthtex.py`, 4 materials): the in-place base, +0xa9/+0xad/+0xb1/+0xb5, the palette table and the flat table all match |
| `data/ramp.js` | 0x140270 (the flat material's 0x200-byte shade table), 0x115242 (float -> 16-bit word) and 0x11a8fc (integer power by squaring) | **9 argument sets x 256 entries: 2304/2304 words and 2304/2304 ramp factors bit-exact** (`re/rampdeep.py`, each entry's colours read out of the original's own frame at the pack call); the float32 colours are 6761/6912 bit-exact, 147 within 1 ulp and 4 within 2 ulps (x87 rounds 64 bits then 53, a double rounds once). Through 0x12e40e on a synthetic flat material: **256/256 words** |
| `render/objectinst.js` | 0x13083c's composition (the two per-key slerps, the `t*(2-2t)` blend and 0x134aa0's basis), 0x130248 (the per-object key cursor), the tail's Hermite position and the +0xe8/+0x168/+0x128 matrices | **45 captured calls** with all five call sites dumped (`re/objstack.py`): slerp1 **45/45**, slerp2 **45/45**, the blend weight **45/45**, the blended quaternion **45/45**, the basis **45/45** (9 written slots), bit-exact. Cursor (`keyCursor`), **45/45** captured calls: the index and the factor bit-exact, and the span it stores ([rec+0xd4/+0xd8/+0xdc]) **45/45**; the `[rec+0x1b9]` bit-4 warp is ported from the listing (objphase.js `seekQuat`) but has never fired - flag 0 in all 45 captured calls and in all 2093 poses of `test-objrecord.mjs` - so its arithmetic is untested. `objectinst.js` (the mesh-side cursor, used only by its own test) still lacks it. Position (`tailPosition`): **45/45**, all three coordinates read back at the stores (0x130a79 and 0x130ae1). Matrices (`tailMatrices`): **45/45 records**, +0x168, +0xe8 and +0x128 bit-exact, all 16 floats each - 7 with no class call and **38 through the vtable call at 0x130b53**, where `+0x168 = +0x168 * [slot+5]` (the slot matrix read after the call, rewritten by the update in 5 of the 38) reproduces the store at 0x130b6a bit-exactly. The wider capture also exposed an order bug: +0xe8 is the +0x44 product of the matrix *before* the scale product (0x130b7d precedes 0x130b8a), which the unit-scale class-free records had hidden |
| `data/mattex.js` (flat tables over the real archive) | 0x140270 / 0x115242 driven with the demo's own materials | `re/flatref.py` captures every 0x12e40e call whose material is flat; the port rebuilds the same eight arguments from the archive and the whole table matches: **13/13 captured calls, 3328/3328 words bit-exact** over the 48 s run (`re/flatref.py 48`, 24 s sees 4 calls), 13 of the archive's 82 flat materials in 14 scenes |
| `render/billboard.js` | 0x116ae4 + the 3x3 sprite blitter 0x129a98 (`blit3`/`drawBillboard`, the 0x195df0 correction table and 16-bit carry blend) | 3 frames, 9569 vertices, **8154 / 8154 / 8199 blits** identical (`re/partref.py 37.0`, re-run after the `life` fallback edit: ALL EXACT); the 3x3 blitter's writes match the capture's own 0x129aee/0x129b20/0x129b5d store values at pixel (230,125) (4 values) and the whole TitleParticles frame is **64000/64000** (9235 blits) |
| `render/particles.js`, `data/particleTable.js` | 0x1167d8 particle update, 0x116674 emitter, 0x1165d0 table draw, 0x1297d2 LCG; the static 1024-float table at 0x19499c | `re/partupd.py` dumps the record before/after, the vertices and the RNG at every update of the demo's one particle: **11 calls, 736806 vertex floats, 0 differing** (`node web/tools/test-partupd.mjs CAPTURE...`). The unforced runs (`partupd.json` 5 calls, `partupd2.json` 2) cover the copy/collapse branch, dt 0 and dt != 0 (the 9569 vertices' x/y/z/vx/vy/vz/life, the world vectors and lastTime all exact) and the RNG index +7 per update. `FORCE=1` patches the `ParticlesOn` flag [0x194300] and the rate after call 0: call 1 emits **n = 2** vertices through 0x116674 (count 9569 -> 9571, the two vertices' 14 floats exact, final index 1790, seed 0x95fb7483). `FORCE_LIFE=0,3,9568` lowers three countdowns: call 1 removes **3 vertices** (count 9569 -> 9566, each slot receives the last live vertex, all remaining vertices exact). The table at 0x19499c equals the emulator's memory **4096/4096 bytes**. The record creation 0x1165ec/0x110adc is ported too (`titleParticlesSetup`, `createParticleRecord`, `particleBounds`, `buildTitleSprite`): against `re/partinit.py` (vt 35.6 setup) the 0x118-byte record fields **0 differ**, all **999/999** sprite words, all **9569** vertices x 7 floats, RNG index 668 / seed 0xc46b9b3d and mesh at0 +10000; the TitleParticles frame at vt 38.1685 is **64000/64000** (`web/tools/test-driverframes.mjs`, 37 updates, count 9569, 9235 blits). The transform/anchor pointer branches (+0x4c/+0x50) never fire (both 0 for this particle) and are read from the listing only |
| `render/objtable.js` | 0x15a824's depth/key/insert | 1200/1200 w, 400/400 depths and keys |
| `render/scene.js`, `objshade.js` | 0x15a824 + the material tails | kind 1 **174/174**, kind 3 **226/226**, forced kind 4 **120/120**, kind 2 **120/120**; the per-frame pass 0 keys and 0 chains differ |
| `render/modelmat.js` | 0x131157..0x131224 | **20/20** positions bit-exact on the forced-class capture (`model5.json`); the production has no class, so the block never runs unforced |
| `render/classanim.js` | 0x1300f8 / 0x12fa88 | **350/350 fields**, **1000/1000** 0x12fa88 calls |
| `render/morph.js` | 0x12fbb8 | 48 calls, **10368 values** bit-exact |
| `render/meshanim.js` | 0x130434 whole | **567 values, 0 differ** (`m3.json`, 40 rows, 9 mesh animations) |
| `render/objphase.js` | 0x130018 + 0x13083c | **12 phases (16 stages) + 4 loads, 1944 values, 0 differ**; the third slerp's argument order (0x13096e) was fixed from scene 3's rotating objects: `slerpQuat(out1, out2, out3, t3)`, matching the mesh animation; the inlined position track's h1 is narrowed (`narrowH1`, 0x130a3c/0x130a45); scene 3's four captured frames are 64000/64000 |
| `render/classslot.js` | class table 0x12db5f + dispatch | **27/27** on SCENE1 |
| `test-objframes.mjs` | the object phase on the demo's flips | **1800 values, 0 differ** over **300 flips** (17.16..34.96 s) |
| `render/driver.js` | clock 0x119360, pending 0x119396, fade 0x11952c, the two passes | clock **120/120**, pending **120/120**, fade **77/77**, wiring **14/14** |
| `js/live.js`, `js/player.js`, `tools/export-sceneframes.mjs` | the player: 2,122 measured frames drawn live by the readable port from `assets/tribes.tp7` - 260 scene-1 fade frames (18.74..35.24 s), 179 TitleParticles frames under 0x1187dc (35.34..44.29 s, particle setup + per-frame update + reset on backward seek), 325 scene-2 frames (45.27..61.48 s), 98 scene-3 frames (64.14..70.66 s), 251 scene-4 frames (71.93..87.60 s), 571 scene-5 frames (88.56..130.05 s) and 438 scene-6 frames (340 at 133.91..152.77 s and 98 at 188.33..196.92 s); camera record/rate/credit step from the script (transition frames carry the probe's own record/time), time/fade from the measured clock table; emulator captures over the load gaps, the unported tatoomorph/DOF stretch and outside | headless Firefox (`web/tools/fftest.mjs`): canvas 320x200 laid out 1056x792 = 4:3, live renderer loaded (2122 frames), **22.10 s drawn live at record 5, t=59.03999710083008, credit step 0, fade level 0, canvas hash 647785075 = the node frame fb12**, 24.0 s a different live frame, **38.20 s drawn live by TitleParticles (9569 particles, t=432.7599792480469, hash 3421847149 = node fbT1)**, seek back/forward replays to the same hash, **49.43 s drawn live as scene 2 (record 0, t=112.31999969482422, hash 1973706742 = node fbS2a)**, 46.60 s another live scene-2 frame, **64.21 s drawn live as scene 3 (record 0, t=2.3999998569488525, hash 1654902647 = node fbS3a)**, **71.98 s drawn live as scene 4 (record 0, t=0.11999999731779099, hash 1170452517 = node fbS4a)**, **88.77 s drawn live as scene 5 (record 0, t=16.279998779296875, hash 1821956291 = node fbS5a)**, **134.15 s drawn live as scene 6 (record 0, t=5.87999963760376, hash 1795606875 = node fbS6a)**, **143.80 s scene 6 record 3 (t=313.0799865722656, hash 4098451192)**, **152.74 s scene 6 record 2 (t=262.79998779296875, hash 2166074098)**, **188.35 s scene 6 record 6 (t=499.9499816894531, hash 299486113)**, 44.60 s (load gap), 63.00 s and 160.00 s (tatoomorph/DOF) fall back to captures, pause freezes, play advances, seek clamps at the song's end (252.01 s then; 252.24 s since Session 102), 0 console errors; node setup 265 ms, 10-15 ms/frame for scene 1 |
| `test-objrecord.mjs` | every dword of the 0x1c0 object record 0x13083c reads or writes, rebuilt from the archive | 300 flips, 2093 poses: **all cursor/scalar fields exact** (+0xac, +0xbc, +0xcc, +0xd0, +0xd4, +0xd8, +0xdc, +0xe0, +0xe4, +0x1ba, +0x1bc, and the read fields +0x44, +0x84.., +0x90..); the matrices inherit the rebuilt scene's drift (+0x168 30902/33488, worst 1278 ULP; +0xe8 30876/33488, worst 1022; +0x128 29350/33488, worst 4974; the position row 8008/8372, worst 8); the only non-reproduced words are the pointer fields +0xa4/+0xa8 (kept as arrays) and +0x0 (a heap pointer); **every other dword identical** |
| `render/dispatch.js` | 10 drawing entries + insert 0x1325b4 | **11 frames, 0 differing** (the five unreachable entries forced) |
| `render/clip.js` | clipper 0x142370, 0x15a6f0, 0x14c7fc | 3 frames: 1452 lists, **0 differing** (records and rasteriser links) |
| `render/builder.js` | polygon dispatch 0x131f00, fan 0x142ddc, prep 0x131b00 | u/v **284/284**, fan **50/50** |
| `render/creditFade.js` | 0x11952c..0x119588 | **263/263** calls |
| `test-sceneframe-run.mjs` | a whole archive frame at the script-derived shot, multi-frame capture | flips at vt 19.4558, 22.9627, 24.0840, 27.2194, 29.0193, 32.5476, 33.0118 and 34.5402, plus the four new flips at vt 23.5555, 25.7267, 28.0265 and 29.4621: **13 flips, 64000/64000 each** (camera records 5, 0 and 6; credit steps 0, 1 and 2; fade levels 144, 92, 194, 50, 98, 0, 0, 0, 210, 0, 212, 10 = capture eax; the record-0 references leave 5 and 8 black pixels, which the port reproduces - the check compares every pixel, not only lit ones; the colour pass is paired by its r/t0/step/level and the camera call is the last one at or before it; the counter read at the camera call can be one tick ahead of the driver's time, checked against the call's argument) |
| `web/tools/test-driverframes.mjs` | the no-fade driver 0x1187dc: a TitleParticles frame, a scene-2 flip and four scene-3 flips from the probe clock | TitleParticles at vt 38.168507 (record 6, time 432.7599792480469, setup lastTime 342.239990234375, 37 updates, count 9569, 9235 billboard blits, 0 unported draws): **64000/64000**; scene 2 at vt 49.417546 (record 0, time 112.31999969482422, 31 meshes, 20 materials, 2 lights, 0 unported draws): **64000/64000**; scene 3 at vt 64.209138, 64.273418, 64.337699, 64.401979 (record 0, rate 40, times 2.4, 5.2, 7.6, 10.4, 41 meshes, 15 materials, 3 lights, 0 unported draws): **4/4 frames 64000/64000** (`fbT1.json`, `fbS2a.json`, `fbS3a.json`, `clocksr63.json`, `clocksr71.json`); scene 4 at vt 71.965618..72.087036 (times 0.12..0.48, 62 meshes, 19 materials, 2 lights), scene 5 at vt 88.757040..88.907027 (times 16.28..22.88, 80 meshes, 47 materials, 1 light) and scene 6 at vt 134.138874..134.288861 (times 5.88..10.08, 97 meshes, 53 materials, 1 light): **4/4 frames 64000/64000 each** (`fbS4a.json`, `fbS5a.json`, `fbS6a.json`, `clocksr142.json`). `re/fbcap.py` (flip-only capture, no write logging) samples later scene-6 frames: 143.86 s (record 3, t=313.08), 152.76 s (record 2, t=262.80) and 188.42 s (record 6, t=499.95) are **64000/64000**; 161.65 s (record 4, t=295, tatoomorph) is 53235/64000 and 170.55 s (depth-of-field) 1/64000, both unported |
| `render/colour.js`, `fadeTables.js`, `creditImages.js` | 0x132e82, the two tables, the three sources | level-250 frame 5630/5630 stores and 58370/58370 skips; levels 172 and 150 also ALL EXACT; tables **131104/131104 bytes**; sources 192000/192000 each |
| `render/normals.js` | 0x13fa30..0x13fdda | matrix 512/512, vertices **1740/1740**, normals **1740/1740** |
| `render/flatsetup.js` | 0x142876 | 2231 runs, dst/count/scanline all equal, 0 differing |
| `render/objectkind.js` | kind switch 0x132afa, flat colour 0x131f8b | entry choice **935/935** calls; colours **218/218** |
| `data/script.js`, `xmtiming.js` | SCRIPT.UNR + BEGIN.XM order/row clock | 63 commands; music start 14.790 s (median over 385 sampled positions, residual ±0.02 s) |
| `render/scenestate.js` | the script's scene state (`SetCam <record> <start> <rate>`, `showcredit`, `Init`) and the scene clock's tick counter (PIT timer 0x1133b0, period 11931 on 1193182 Hz = 100.00687 Hz per tick of [0x19437c], reset at the first frame and by SetCam) | against `re/clocksref.py 23.0` (one emulator run to vt 23.0): [0x190004] = 100.0, tick timer period 11931; **5/5 entry changes** land on the same (order, row) as the dispatcher's own table; SetCam start record 5 / start 0 / rate 12 / tick **0** = the original's store; **109/109** scene-rate (rate 12) 0x1312d4 camera calls take the script's camera record; **108/109** its credit count (1 call inside MUSIC_START's ±0.02 s: emulator second showcredit vt 22.4984 vs row clock 22.521); **60 calls** have time == `sceneTime(tick, rate)`, **49 calls** == `sceneTime(tick-1, rate)` (a PIT tick fired between driver time and camera call), **0 others**; the reference call at vt 22.048456983: state gives scene scene1.exp, record 5, start 0, rate 12, credit step 0, and `cameraTime(state, 492) = 59.03999710083008` = the demo's own time argument |
| `tools/perf-span.mjs` | the ported span work vs the 40 ms budget | hot loops 0.81-1.05 ms (min), colour 0.23-0.30, whole triangle-to-pixels ~2.6 ms = **6-7 %** |

Reference harnesses: `re/animref.py`, `re/matref.py`, `re/projref.py`, `re/edgeref.py`, `re/rowref.py`, `re/fbwr.py`,
`re/lightref.py`, `re/chainref.py`, `re/partref.py`, `re/depthref.py`, `re/tailsref.py`, `re/classref.py`,
`re/objphase.py`, `re/drivref.py`, `re/dispref.py`, `re/clipref.py`, `re/creditref.py`, `re/dithref.py`, `re/tabprobe.py`, `re/partupd.py`,
`re/xfmref.py`, `re/fillref.py`, `re/modelref.py`. Most are Unicorn runs of the original (minutes each); the per-module
invocations are in `re/NOTES.md`.

## What is not exact, not ported, or not checked

- **The scene walk 0x132606 is driven from the archive for a whole frame** (`render/sceneframe.js`), and for one frame
  it is bit-exact: SCENE1 at the script's camera record 5, time 59.03999710083008 (the reference flip in `fb12.json`),
  **64000/64000 pixels**. The shot's camera record (5), start (0), rate (12) and credit step (0) are now derived from
  SCRIPT.UNR + BEGIN.XM by `render/scenestate.js` (checked against `re/clocksref.py` by `test-scenestate.mjs`), and
  the camera time is `sceneTime(492, 12)` from the scene clock's tick counter; the tick count 492 at the frame's
  0x1312d4 call (vt 22.048456983) is the probe's measured value, because the counter is zeroed at the scene's first
  frame after the file load and that moment is not on the music's timeline (vt 17.1346 here, vs music row 0 at
  14.83). The fade level is computed by the ported curve `creditLevel(r, t0)` from the probe's `r` (717) and `t0`
  (389) at that call: 0, checked equal to the capture's 0x132e82 eax; the light chain comes from the EXP's light
  records. Eight further flips are compared pixel-exact (`test-sceneframe-run.mjs`): records 5, 0 and 6 at camera times
  27.84, 69.96, 83.28, 141.03, 157.23, 258.85, 273.11 and 320.54 with credit steps 0, 1 and 2 and fade levels 144, 92,
  194, 50, 98, 0, 0 and 0. The two record-0 references have 5 and 8 black pixels (background holes) and the port
  reproduces them; the earlier test required all 64000 pixels lit and wrongly failed those two frames until it
  compared plain equality. No other time, camera record or scene has been compared, and
  the frame before it (vt 22.0056, record 5 at t=58.2) painted only 288 pixels because the mesh cull box 0x140c70 was
  never built - that is fixed (`meshBox` in `data/scenefill.js`, called from `scenebuild.js`), but it changes only
  the record 5 / t=59.04 measurement above.
- **The scene records' four key tracks are expanded from the EXP file, and the camera that reads them is exact.**
  `data/scenekeys.js` does what 0x12cafe does: keeps the file's 7-float keys at slot floats 0..3 and 10..12 of the two
  13-float position tracks (C +0x80, D +0x84) and the 2-float keys at 0/1 of the two 7-float ones (A +0x88, B +0x8c),
  copies the first key into slot 0 and the last into the two after it with times 0 / 65534 / 65535, and runs the
  tangent pass 0x12d72f over slots 1..count+1. Two details the capture settled: the 7-float tracks' leading two times
  are *not* zeroed (only the 13-float ones are), and only the A track's value is converted by 2400/(v*180/pi) - the B
  track's value is stored as it sits in the file, so `data/exp.js` now keeps track 3 raw. Against
  `re/scenetrackref.py`'s dump of the demo's own arrays, **1085 of 1085 floats are bit-exact**, tangents included. That
  last float took reading the two tangent routines instead of reducing them by eye: 0x130ec0 keeps 1/(t[i+1]-t[i-1])
  in the x87 register (0x130f3a), multiplies by the segment and then by the *central* chord (p[i+1]-p[i-1]) and stores
  once, so the whole product is rounded once; the "obvious" form that narrows the time ratio to float32 first is a
  different number and leaves one out tangent 1 ULP out. 0x130bd8, the 13-float tracks' routine, does narrow its three
  weights (`fstp DWORD [esp+0x5c]` and friends) and is exact in that form. The two slots the tangent pass does not
  visit keep whatever the allocator left in their tangent fields (the loader only writes those fields on the keys it
  visits), so they are not comparable.
  Driving `updateCamera` from the archive's SCENE1 records gives **39/39 calls bit-exact** - position +0x98, axis
  +0x128 and the matrix **624/624 floats** - with the key search **39/39**: the search starts at the record's cached
  key index, which the loader never initialises (only the camera writes it), so the test feeds the capture's value
  (1,1,0,0 at these calls). All 39 calls are at scene time 0, where the fraction is 0; the tangents now being exact,
  the only input left untested between keys is the Hermite path itself.
- **The single-point projection 0x14c718 is ported with its full mask, and so are the eleven begin-frame resets.**
  0x14c718 is the twin of the mesh cull's 0x14c940: a view-space point (+0x18/+0x1c/+0x28) in, the screen position
  (+0x20/+0x24) and a six-bit mask (+0x3c) out - 0x10 behind, 1/2/4/8 right/left/bottom/top, from strict ordered
  compares against `w*centreX` / `w*centreY` (both products narrowed to float32 first, and the left/top bits taken on
  the negated ax/ay). `walk.js`'s `project` now returns that mask; the light loop used to test the 0x10 bit alone.
  Against `re/cull718ref.py`'s capture, **188/188 masks and 188/188 + 188/188 screen floats are bit-exact**. The
  0x10 branch is now measured too: the probe's fifth argument replaces each call's w with a value at or below the near
  plane (restored at 0x14c7f1, after the routine's last read), and **248/248 masks match** over three distinct values
  (0x16, 0x17, 0x19), with +0x20/+0x24 left untouched **248/248**. Note the compare is `>` here
  and `>=` in 0x15a894's vertex pass (project.js), so a point exactly on a plane really does differ between the two.
  The eleven begin-frame calls (0x132690..0x132746) are one `mov [global],eax; ret` each - eax = 2*[ctx+0x2c], the
  frame's row stride in bytes - into 0x1962e0, 0x196028, 0x196430, 0x19615c, 0x1964dc, 0x196294, 0x1961e8, 0x1965c4,
  0x196678, 0x19672c, 0x196578 in call order; `walk.js`'s `beginFrame` returns them and the test compares **44/44
  globals over 4 frames**. Four of the eleven sit one byte after a `ret` behind a pad, which is why a listing started
  at the call target looks desynced there (`re/disrange.py` reads them off).
- **The material texture binding 0x12e40e is ported for the branches the demo takes, and only those.** The routine
  walks the material array once per scene load: name0 -> a texture record (0x115de4's cache), then [material+0] is the
  record's texel table and [material+0x10] its palette table. Over all 14 scenes (266 materials, `test-mattex.mjs`) the
  demo takes exactly two paths: **82 type 1 materials with an empty name** (0x12e8ec: no texture, a 0x200-byte table at
  +0x14, colour keys +0x95 = 16, +0x99 = 224, +0xa5 = 254) and **184 type 3 materials with a name** (0x12e614: the palette
  table 0x116148(name, 2) into +0x10, the size fields +0xa9/+0xad and the 1/256 scales +0xb1/+0xb5, and the base
  [material+0] = [tex+4] because every name resolves to a 256x256 entry - 34 JPEG, 17 PNG, 51 names). The 24->16-bit
  converter the loader runs on every JPEG row (0x136728, called from 0x11d522) is checked against the original routine,
  **91/91 pixels**; the 1/256 factor was read out of the loaded program (0x19101c = 0x3f70000000000000).  **Not ported:**
  0x1163f0 (the 8-bit pool packer, only for a non-256 texture - none in the demo), the mip chain 0x12e2a0/0x116364 (no
  material has [mat+0x6b] bit 4), 0x13fde0 (the 0x20000-byte table of the type
  1/2-with-name path), the second/third-name branches (both names are empty in every material), and 0x115de4's archive
  load (the port's own decoders stand in; the routine's own cache walk is exercised by `re/synthtex.py`, which serves
  synthetic records through it). The flat path's table 0x140270 **is** ported (`data/ramp.js`), and the routine is run
  end to end by `re/synthtex.py`; what a synthetic record cannot show is which of the demo's own files land in which
  branch - that part is still code reading plus the archive's invariants, not a byte comparison.
- **0x13083c is ported.** `render/objectinst.js` composes the two per-key slerps, the
  `t*(2-2t)` blend and 0x134aa0's basis (45 captured calls, bit-exact), ports 0x130248's cursor (45 calls, index and
  factor included), the tail's Hermite position (0x1309b3..0x130adb, **45/45** records, all three coordinates read back
  at the stores) and the three matrices (**45/45** records: +0x168 = scale * [rec+0x168],
  +0xe8 = [rec+0x44] * [rec+0x168] of the *pre-scale* matrix, +0x128 = inverse(+0xe8), 16 floats each). What the tail turned out to be: the key
  records are 13 floats (time, position +0x04, in tangent +0x10, out tangent +0x1c) on a 0x34 stride, the four
  coefficients are the textbook Hermite with 0x191074 = 2.0f, 0x191078 = 3.0f, 0x19107c = -2.0f (measured in the
  routine's own slots [esp+0xcc..0xd8] and confirmed by logging the four loads with their effective addresses), and
  [rec+0x168] is a row-major 4x4 **whose last row is the position** - the store at 0x130a73 into [rec+0x198] *is* its
  translation, which is why the position and the matrix share that memory. 0x1339b0 copies the record's matrix into
  the class table at [0x1a145c] + ([rec+0x1ba] >> 16) * 0x4d + 5 and does not write back (measured: +0x168 unchanged
  across it). **The class path is ported too:** 38 of the 45 tail records take the call at 0x130b53, every one resolves
  through the class table to **fn 0x130434** (the mesh animation, not a third routine), and `+0x168 = +0x168 * [slot+5]`
  matches the store at 0x130b6a **38/38** bit-exactly with the slot matrix read *after* the call returns (the update
  rewrote it in 5 of the 38). The call's flag is the call itself, not the `[rec+0x1bc]` test: that field is read late
  and can already have changed. The class update is `slotCall`'s to run (0x130434 is already ported); `tailMatrices`
  takes its result as `rec.classMatrix`.   The `[rec+0x1b9]` bit-4 warp is ported from the listing but never taken in the
  45 calls (nor in the 2093 poses of the record audit), so it is untested rather than missing. The stage is described effect by effect, with these numbers, in `WRITEUP-effects.md`, and its assembly
  in `WRITEUP-asm.md`.
- **No frame is drawn from the archive alone, but the chain is now complete down to the last transform.**
  `render/instancing.js` ports 0x14c3d0, the per-mesh stage the walk calls once per 0x358 record: the camera moved into
  the mesh's frame (its 4x3 at +0x2a8, rows + translation, summed in double-double), the global view matrix at 0x1c61b0
  (mesh+0x268 . camera+0xa8), the light chain re-transformed to +0x20..+0x28, and the handoff to the object stage
  0x15a824 (base +0x18, end = base + 60*count, bias to 0x196c8c), and the **cull 0x1414a4**: the mesh's eight +0x50 box
  corners through the view matrix (0x11a75c, the same 4x3), the box they span, and 0x14c940's six-bit screen test on
  each - ANDed, so a non-zero result means all eight corners are outside the same plane and the mesh is dropped at
  0x14c5b5 before the counter, the lights and the object handoff. `[0x1a12a4]` only switches a trace print on. Against
  `re/instref.py`'s 60 captured calls, 58 are staged and 2 culled, and every number above matches bit for bit, the
  decision included; the box is the one thing the old reading had wrong - 0x141288 leaves it on the caller's 0x78-byte
  (the scene loop that feeds it, 0x1327ce, is `walk.js`'s `meshLoop`: 4/4 mesh counts and **128/128** negated +0x1e8
  triples bit-exact against `re/meshloopref.py`, including the store order the x87 stack forces: 0x1c5d00 = -[+0x1f0],
  0x1c5d04 = -[+0x1ec], 0x1c5d08 = -[+0x1e8]).
  stack buffer at +0x60..+0x78, it is not written into the mesh record at all. **A whole frame is drawn from the
  archive now**: `render/sceneframe.js` runs the frame in the original's order - mesh animation, camera, per-mesh stage
  and cull, the 0x15a824 object pass over every mesh's 0x3c list, the bucket split, the chain walk - and hands each node
  to its drawing entry, which paints through the affine 0x1438da, flat 0x142876 and perspective 0x14437e/0x145386
  families (all ported; no draw call in this frame falls into an unported rasteriser), then the colour pass 0x132e82.
  Against the demo's own frame (`fb12.json`), `web/tools/test-sceneframe.mjs` gives **64000/64000 bit-identical** at
  camera record 5, time 59.03999710083008: the shot the script derives for that flip (vt 22.048456983 -> record 5,
  start 0, rate 12, credit step 0; tick 492 -> time 59.03999710083008; `render/scenestate.js`) and fade level
  `creditLevel(r 717, t0 389)` = 0, the value the capture's own 0x132e82 call got. The earlier 288/62950 figure was
  the previous flip (vt 22.0056, t=58.2): its terrain was missing because `scenebuild.js` never built the mesh cull
  box 0x140c70 (fixed with `meshBox`), and the PALETTE/cull/object-list gaps it exposed are in the table rows above.
  What is still measured, not derived, for the frame: the scene clock's phase (tick 492, r 717, t0 389 at the camera
  call). The player now draws scene 1 live with this renderer (`js/live.js`), at the script-derived shot and the
  probe's per-frame clock phase (`re/timeline/scene1-frames.json`); outside its measured window it shows the
  emulator captures and the one verified still frame, labelled as such.
- **The camera 0x1312d4 is ported and bit-exact.** `render/camera.js` evaluates the four tracks (A +0x88 / B +0x8c on
  7-float keys, C +0x80 / D +0x84 on 13-float keys), turns A into the focals with `libm.js`'s `fptan` on a
  double-double angle, B into the roll, and composes the 16-float matrix at +0xa8 as `T . (Rz.Rx) . Mz . Rroll` with
  matrix.js's own routines. Against `re/cameraref.py`'s dump of 39 SCENE1 calls, everything matches: the key search
  **39/39**, the focals and the roll **18/18 bit-exact whenever their block runs** (the other 21 have a fraction at or
  below 1e-4 and the original leaves both fields alone), the position **39/39**, the axis **39/39** and the matrix
  **39/39 calls 16/16, 624/624 floats**; feeding the matrix tail the captured pose instead of the port's own gives the
  same 39/39, so the two halves are checked separately too. Three things the capture settled and the listing alone did
  not: the scalar tracks search with 0x12f9c8 (fraction 0 for a one-key track) but the vector tracks with 0x12f90c,
  which has no count and always interpolates - the position tracks are one key plus the closing sentinel, and treating
  their fraction as 0 held the camera still; the C/D block stores each Hermite weight with `fst`, so the first
  component multiplies by the unrounded weight while the other two reload the narrowed one (visible as x-only 1-ULP
  differences); and the axis is `float32(d) * (1/len)` with the length built from `d * float32(d)` terms. The
  interpolated A/B Hermite is still only checked at the keys (their fraction is 0 on every captured call, so the
  between-keys path is not measured for every record; the player selects the record SCRIPT.UNR's `SetCam` names and
  evaluates it, and the other camera records are unchecked except the measured flips.
- **The chaining pass and the tangents are exact where checked again.** Since Session 106 the control quaternions follow 0x12f2f0's own two
  evaluations: `test-fillkeys` 3824 of 3824 key floats of SCENE1 (scenes 2-6 not captured again), `test-tangents` 130 of 130; SCENE7's
  matrices 5198 of 5198 (`test-part2mesh`).
- **A rebuilt scene's poses were exact for one object and 1-2 ULP off for the rest** (measured before Session 106's fixes to the keys and
  the basis, not measured again). `test-rebuild` builds SCENE1 from
  the archive alone and runs the object phase at each flip's time: **30902 of 33488** matrix floats are bit-exact, and
  the other 2586 are 1 ULP (1251), 2-11 ULP (1560) or, in 8 cases out of 33488, up to 1278 ULP on a value of 1.2e-5.
  The residual came from the arithmetic, not the data: the control quaternions (then up to 2 ULP off), the tangent pass and
  the x87-vs-double rounding in the slerps and the matrix products. `node web/tools/test-rebuild.mjs CAPTURE` prints
  the ULP histogram.
- The position keys' tangent routine 0x130bd8 is a Kochanek-Bartels tangent with three per-key parameters (+0x28
  tension, +0x2c bias, +0x30 continuity). They are **zero in every key of all six scenes**, and only that reduction is
  ported; the parameters' branches are read off the listing but never measured. The scene tracks' values and the light
  keys' floats are not compared (counts only).
- `classanim.js`'s `trackSearch` second path is a port of the evident intent and **unmeasured** (every class track has
  count 0, so it never runs); `morph.js` likewise never runs in the production (forced captures only).
- `anim.js` `quatToBasis` has one documented 1-ULP matrix of 12; `exp.js` one vertex ulp in SCENE6; `trackPosition` 32
  of 156 h0 coefficients 1 ulp out (max 1.14e-13).
- `clip.js`/`dispatch.js` compare a new record's unset +0x44 only when the list asks for it; allocator residue is not
  modelled. `dispatch.js`'s 0x13220e has no call site and is dead code.
- The fade level's mirror (`0x1fe - level`) and clamp at 0 are ported in `creditFade.js`'s `creditLevel(r, t0)` and
  match the argument of every 0x119588 call in `re/creditref.py`'s run (263/263, `web/tools/test-fadecurve.mjs`).
  An earlier note said the original handed 0x132e82 a level the listing's mirror would not produce; that came from
  reading the wrong counter (the fade's `r` [0x194380], not the tick counter), not from a different law.
- `objphase.py`'s flip dump is capped (128 meshes / 64 objects / 128 slots). Only scene 1's frames were captured.
- **The browser player draws all six scenes live (2,122 measured frames); captures cover the load gaps, the unported scene-6 tatoomorph/DOF stretch and times outside them.**
  `js/live.js` runs the readable port's renderer on `assets/tribes.tp7` for 2,122 measured frames:
  * 260 scene-1 fade frames, 18.74..35.24 s (the probe's driver before TitleParticles; 3 fade pairs skipped at the
    script's showcredit boundaries). Camera record, start, rate and credit step come from SCRIPT.UNR + BEGIN.XM; camera
    time and fade level come from the measured clock phase (`re/timeline/scene1-frames.json`, exported by
    `web/tools/export-sceneframes.mjs` from `re/clocksref.py 63.0`, which checks every kept frame against the probe).
  * 179 TitleParticles frames at 35.340..44.289 s under the no-fade driver 0x1187dc. The particle record is created
    once from `tribes.pic` and `SCRIPT.UNR`'s setup time (342.239990234375 = the last scene-1 frame's time) and updated
    at t*0.5 for each measured camera call; seeking back re-clones the setup record and replays from the first
    TitleParticles frame. The last 10 title frames come after the script has already advanced to scene 2's load lines
    (while scene 2 loads); they use the title state (record 6, rate 31) measured by the probe.
  * 325 scene-2 frames at 45.268..61.481 s under the same 0x1187dc driver (camera record 0, rate 27, measured times,
    no fade). The ~1 s gap 44.29..45.27 s is the scene-2 load and falls back to captures; the odd probe camera call at
    vt 45.2608 (record 0, rate 31, time 0) is the deinit/load handoff and is not drawn.
  * 98 scene-3 frames at 64.145..70.659 s under the same 0x1187dc driver (camera record 0, rate 40, measured times,
    no fade; the handoff call at vt 64.1377 with rate 27 is excluded). The ~2.7 s gap 61.48..64.14 s is the scene-3
    load and falls back to captures.
  * 251 scene-4 frames at 71.930..87.600 s (SCENE4.EXP, camera record 0, measured times 0..470.25, no fade).
  * 571 scene-5 frames at 88.557..130.054 s (SCENE5.EXP, camera record 0, measured times 0..824.55, no fade).
  * 438 scene-6 frames: 340 at 133.910..152.773 s (SCENE6.EXP, camera records 0, 6, 3 and 2, measured times 0..314.28,
    no fade) and 98 at 188.334..196.919 s (camera record 6, times 499.95..885.60). The tatoomorph (from 152.8 s) and
    depth-of-field (170.4-188.2 s) frames are not ported and fall back to captures; eyetun/eyepeop (from 196.97 s) are
    not ported.
  Thirteen scene-1 flips are verified pixel-exact (the reference fb12 and the twelve flips listed above), plus the
  TitleParticles frame fbT1, the scene-2 flip fbS2a, four scene-3 flips (fbS3a), four scene-4 flips (fbS4a), four
  scene-5 flips (fbS5a), four scene-6 flips (fbS6a) and three later scene-6 samples (143.86, 152.76 and 188.42 s,
  `re/fbcap.py`), all 64000/64000. The other live frames (other fade levels and camera times, and the rest of
  TitleParticles and scenes 2-6) are the same code but their pixels were not compared with the emulator. The live
  player builds a fresh camera state per frame, so a seek is a pure function of the clock (a reused record would keep
  its key index and an updated focal from the previous frame). Before 18.74 s, over the load gaps, over the unported
  scene-6 tatoomorph/depth-of-field stretch (152.8-188.2 s) and after 196.92 s the player falls back to emulator
  captures (32, one per second to 60.0 s) and one verified still frame; past 60 s it holds the last capture, and the
  demo runs to 252 s. The old still frames fb13/fb14/fb15 were removed because their PNGs no longer matched the
  current port (stale exports from before the affine fixes); fb12 was re-exported. Live frame cost in node after
  setup: 10-15 ms for scene 1 (setup 265 ms); the browser test does not time frames.
- **The particle system is ported and in the player; its untested branches stay listed.** `render/particles.js` runs
  the transform/collapse branches, the dt clamp, the vertex update and removal, the emission draw, the spawner and the
  two random helpers with `data/particleTable.js` (the 1024-entry static table at 0x19499c). Against `re/partupd.py`'s
  captures: **11 calls, 736806 vertex floats, 0 differing** (the 736806 counts every vertex of every call; the
  unforced runs cover dt 0 and the four moving frames, the `FORCE=1` run emits 2 vertices through 0x116674 and the
  `FORCE_LIFE=0,3,9568` run removes 3, count 9569 -> 9566, copying the last live vertex into each removed slot).
  `titleParticlesSetup` (0x110adc + 0x1165ec + 0x116dd8 + 0x117258) matches `re/partinit.py` exactly: record fields
  0 diff, 999/999 sprite words, 9569 x 7 vertex floats, RNG index 668 / seed 0xc46b9b3d. The transform/anchor pointer
  branches (+0x4c/+0x50) never fire (both are 0 for the demo's one particle) and are read from the listing only; the
  light/flare draw 0x129808 (ported for part 2) wrote no pixels in the measured TitleParticles frame.
- The music has never been listened to (headless Firefox only: clock source, positions and rows are checked, not the
  sound); the other scenes' live draws were not compared, and Chrome was never run; headless checks use snap Firefox
  over WebDriver BiDi. `perf-span.mjs` is node, not a browser.
