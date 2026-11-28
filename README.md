# Tribes (Melon Dezign & Pulse) - reverse engineering / web port (in progress)

DOS4GW (Watcom) demo, 320x200 16 bit, music by the USS XM player, 3D scenes driven by `SCRIPT.UNR` (XM order/row timeline). Original files (`Tribes.exe`, `TRIBES.TP7`, NFOs) are untouched. Display at 4:3 (pixels are not square) when it gets a player; the player must have pause and seek.

## Status: not playable, not a port yet
Approach: static recompile of the whole x86 code object to JS (`re/rc/`, same pipeline as acme_303), checked against frames captured from the Unicorn emulation of the original. Details and the full log: `re/NOTES.md`.

What is bit-exact today (honest list):
- **Scene snapshot K=20 (one scene, started from a memory snapshot of the emulator):** the first **466 frames (flips 0..465) have 0 differing bytes** against the golden (checked up to flip 1000: flip 466 is the first to differ, right after the scene's TRIBES.PIC picture load/decode; not yet diagnosed). Flip 262 was not a gradient bug: the native flip hook left ECX wrong, so a recorded timer tick never matched.
- A second snapshot (K=300, another scene) has NOT been re-run since the loader fixes (int386x native, DPMI 0300/0801/4A, DS limit via `lsl`, 16-bit `lods`, `repz cmps`, wider switch tables); status unknown.
- Nothing else: no cold start (loader/JPEG/DOS calls unrecompiled), no other scene or snapshot (the self-modifying-code sites are found from the K=20 snapshot plus a static scan of stores into the code image), no audio, no web player, no seek.
- The match depends on emulating what the *emulator* did, not the ideal maths: sin/cos/atan2 are correctly rounded (`re/rc/js/crmath.mjs`, BigInt) because Unicorn calls glibc, whose results differ from V8's Math.* in the last bit ~1.5 % of the time (the slerp's acos is ill-conditioned, so that tipped the camera/rotation after one frame).

Next steps: more snapshots/scenes (other sound positions), then the loader, then a player (pause/seek via XM position -> scene state checkpoints).
