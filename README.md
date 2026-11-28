# Tribes (Melon Dezign & Pulse) - reverse engineering / web port (in progress)

DOS4GW (Watcom) demo, 320x200 16 bit, music by the USS XM player, 3D scenes driven by `SCRIPT.UNR` (XM order/row timeline). Original files (`Tribes.exe`, `TRIBES.TP7`, NFOs) are untouched. Display at 4:3 (pixels are not square) when it gets a player; the player must have pause and seek.

## Status: not playable, not a port yet
Approach: static recompile of the whole x86 code object to JS (`re/rc/`, same pipeline as acme_303), checked against frames captured from the Unicorn emulation of the original. Details and the full log: `re/NOTES.md`.

What is bit-exact today (honest list):
- **Scene snapshot K=20 (one scene sequence, started from a memory snapshot of the emulator):** all **1001 captured golden frames (flips 0..1000, ~40 s of the demo, including a TRIBES.PIC load and two scene loads) have 0 differing bytes** against the golden. The flip-466 failure was a 64-bit x87 `fild/fistp qword` copy losing bits in a double, then a chain of unplaced timer ticks (details: `re/NOTES.md` session 9). The golden was captured for 1001 flips only, so exactness beyond is untested.
- **Second snapshot (K=300, `/tmp/tr/g300`, 500 golden flips):** also **0 differing bytes** (re-run after the session-9 fixes; the K=20 run is still exact with the regenerated code, which now knows the patch sites of both snapshots).
- Nothing else: no cold start (loader/JPEG/DOS calls unrecompiled), no other scene or snapshot (the self-modifying-code sites are found from the K=20 snapshot plus a static scan of stores into the code image), no audio, no web player, no seek.
- The match depends on emulating what the *emulator* did, not the ideal maths: sin/cos/atan2 are correctly rounded (`re/rc/js/crmath.mjs`, BigInt) because Unicorn calls glibc, whose results differ from V8's Math.* in the last bit ~1.5 % of the time (the slerp's acos is ill-conditioned, so that tipped the camera/rotation after one frame).

Next steps: more snapshots/scenes (other sound positions), then the loader, then a player (pause/seek via XM position -> scene state checkpoints).
