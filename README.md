# Tribes (Melon Dezign & Pulse) - reverse engineering / web port (in progress)

DOS4GW (Watcom) demo, 320x200 16 bit, music by the USS XM player, 3D scenes driven by `SCRIPT.UNR` (XM order/row timeline). Original files (`Tribes.exe`, `TRIBES.TP7`, NFOs) are untouched. Display at 4:3 (pixels are not square) when it gets a player; the player must have pause and seek.

## Status: not playable, not a port yet
Approach: static recompile of the whole x86 code object to JS (`re/rc/`, same pipeline as acme_303), checked against frames captured from the Unicorn emulation of the original. Details and the full log: `re/NOTES.md`.

What is bit-exact today (honest list):
- **Scene snapshot K=20 (one scene, started from a memory snapshot of the emulator):** frame 0 = 0 differing bytes against the golden, when the timer ticks are placed at the same instructions as in the emulator.
- Frames 1-6 differ by about 50 pixels (a small polygon near the screen centre), later frames drift (state diverges from frame 7).
- Nothing else: no cold start (loader/JPEG/DOS calls unrecompiled), no other scene, no audio, no web player, no seek.

Next steps: find the origin of the 50-pixel difference (suspected x87 transcendental precision), then more snapshots/scenes, then the loader, then a player (pause/seek via XM position -> scene state checkpoints).
