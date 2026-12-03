# Tribes (Melon Dezign & Pulse) - reverse engineering / web port (in progress)

> **Change of approach (2026-12-03):** a static recompile is not accepted as the port (it is a mechanical translation of the machine code). The recompile in `re/rc/` stays as an offline reference; the web port will be readable JavaScript written per effect. The uncommitted `re/rc/x86js.py` changes are a stopped experiment.

DOS4GW (Watcom) demo, 320x200 16 bit, music by the USS XM player, 3D scenes driven by `SCRIPT.UNR` (XM order/row timeline). Original files (`Tribes.exe`, `TRIBES.TP7`, NFOs) are untouched. Display at 4:3 (pixels are not square) when it gets a player; the player must have pause and seek.

## Status: not playable, not a port yet
Approach: static recompile of the whole x86 code object to JS (`re/rc/`, same pipeline as acme_303), checked against frames captured from the Unicorn emulation of the original. Details and the full log: `re/NOTES.md`.

What is bit-exact today (honest list):
- **Scene snapshot K=20 (one scene sequence, started from a memory snapshot of the emulator):** all **1001 captured golden frames (flips 0..1000, ~40 s of the demo, including a TRIBES.PIC load and two scene loads) have 0 differing bytes** against the golden. The flip-466 failure was a 64-bit x87 `fild/fistp qword` copy losing bits in a double, then a chain of unplaced timer ticks (details: `re/NOTES.md` session 9). The golden was captured for 1001 flips only, so exactness beyond is untested. Re-run in session 11: still 1001/1001.
- **Second snapshot (K=300, 500 golden flips):** also **0 differing bytes** (re-run in session 11 with the regenerated goldens and the new tick rule).
- **Third snapshot (K=1020, 2000 golden flips):** **all 2000 flips (0..1999) have 0 differing bytes** (session 11). The old failure at flip 1397 was tick bookkeeping, not maths: in a fast part (about 3.6 flips per 140 Hz tick, emulator flips 1397..1563) every tick landed inside the native flip memcpy, and the drain in the flip hook consumed all consecutive in-memcpy ticks at once instead of one per flip. Tick records now carry the flip index they were recorded in, and both the drain and the register-match only fire a tick in its own flip. (Earlier, the flip-144 stall was the DS limit returned by `lsl`, see `re/NOTES.md` session 10.)
- **Golden is flip-locked:** the golden frames and tick positions come from the Unicorn emulator (one tick injected after a fixed instruction count, i.e. at an arbitrary EIP); the recompile replays the ticks at the recorded EIP/register state, so it only reproduces *that* run, not a free-running demo. A player needs a deterministic tick model (e.g. 140 Hz per frame budget) and is not implemented.
- Nothing else: no cold start (loader/JPEG/DOS calls unrecompiled), no other scene or snapshot (the self-modifying-code sites are found from the K=20 snapshot plus a static scan of stores into the code image), no audio, no web player, no seek.
- The match depends on emulating what the *emulator* did, not the ideal maths: sin/cos/atan2 are correctly rounded (`re/rc/js/crmath.mjs`, BigInt) because Unicorn calls glibc, whose results differ from V8's Math.* in the last bit ~1.5 % of the time (the slerp's acos is ill-conditioned, so that tipped the camera/rotation after one frame).

Next steps: more snapshots/scenes (other sound positions), then the loader, then a player (pause/seek via XM position -> scene state checkpoints).
