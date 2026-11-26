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
