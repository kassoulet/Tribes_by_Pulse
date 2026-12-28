# Tribes (Melon Dezign & Pulse) - reverse engineering / web port

<!-- screenshots -->
<p align="center">
<a href="https://kassoulet.github.io/Tribes_by_Pulse/"><img src="figures/screenshots/1.webp" width="24%" alt="Screenshot 1"></a>
<a href="https://kassoulet.github.io/Tribes_by_Pulse/"><img src="figures/screenshots/2.webp" width="24%" alt="Screenshot 2"></a>
<a href="https://kassoulet.github.io/Tribes_by_Pulse/"><img src="figures/screenshots/3.webp" width="24%" alt="Screenshot 3"></a>
<a href="https://kassoulet.github.io/Tribes_by_Pulse/"><img src="figures/screenshots/4.webp" width="24%" alt="Screenshot 4"></a>
</p>

Pictures of the web port. [Play it in the browser](https://kassoulet.github.io/Tribes_by_Pulse/).
<!-- /screenshots -->

## What it is

"Tribes" is a PC demo by Melon Dezign and Pulse (The Party 1997): a DOS4GW (Watcom) program, 320x200 in 16-bit colour, with 3D scenes driven by a text script
(`SCRIPT.UNR`) on the rows of an XM module. This is a web version in readable JavaScript, written per effect: both parts of the demo on one time bar of 608.56 s
(part 2 from 252.24 s), shown at 4:3, with pause and seek. Every picture is drawn live from a copy of the demo's archive (`web/assets/tribes.tp7`); there are no captured
frames. The modules (BEGIN.XM, ALEX.XM) are played by libopenmpt, not by the original's own player, and the picture follows their position.

No translated machine code is shipped: the static recompile in `re/rc/` is an offline reference. The originals (`Tribes.exe`, `TRIBES.TP7`, NFOs) are untouched and git-ignored.

## How to run

```sh
cd web && python3 -m http.server 8000     # then open http://localhost:8000/
```

## What is exact

"Exact" is all 64000 pixels of a picture equal to the original's, run in an emulator (Unicorn). `T` is the folder of the captures (`~/tmp/claude/tribes-agent`; the scripts in `re/` make
them again, see "All test commands"). All run on 2026-12-28.

| what | exact | command |
|---|---|---|
| part 1, the renderer on the emulator's own schedule (50 MIPS), all scenes | 19 of 19 captured flips | `node web/tools/test-measured.mjs` |
| scenes 1-6, the player's own frames against captured flips | 23 of 25; the others 21 and 16 pixels off | `node web/tools/test-loadmodel.mjs T/fb12.json T/fb1[6-9].json T/fb2[0-5].json T/fbS[23456]a.json T/fbCam.json` |
| part 1 on a fast machine (1000 MIPS, short windows up to 237 s), drawn in that run's order | credits fade 251/251, title 584/584, scene 2 113/115, 3 9/9, 4 344/352, 5 236/236, 6 632/647, eyetun 62/67, eyepeop 521/521 (*) | `node web/tools/test-fastref.mjs T/s109/fast.jsonl` |
| depth of field: a cross-fade picture and a text picture | 2 of 2 | `node web/tools/test-dof.mjs T/fbS6late.json 179.45 girl`, `... T/fbGrl.json 182.342 girltext 249 254` |
| part 2, every flip of two emulator runs, at those runs' camera times | 4495 of 4495 pictures of the 3D scenes, and all of the end screens | `node web/tools/test-part2.mjs T/p2f`, `... T/p3f --from 36.8` |
| part 2, the player's own frames against flips with the same camera and time | travel 94/98, scene7 632/633, scene8 before its fade 432/447, scene9 376/376, creds 623/623, end screens 552/552 | `node web/tools/test-part2live.mjs T/p2f` (to scene8), `... T/p3f` (from scene9) |

(*) The others differ by 1 to 41 pixels, except one picture of scene 6 that is all different (not explained).

The results per routine (decoders, camera, clipper, rasterisers, ...) are in the build log at the end of `re/NOTES.md`.

## What is not exact

- **When each picture is shown is derived, not measured.** Scene loads take no time, a scene starts at its Play row, a camera change takes effect on its row, and there is one picture
  per 70 Hz refresh. The emulator shows the scenes of part 1 up to about 3.5 s later, because it loads slowly. See "Scene starts and camera changes".
- The gap between the parts, where a real PC loads files, is modelled as nothing. The intro picture before the music stays as long as in the 50 MIPS run.
- **Part 2 has no uninterrupted reference**: the emulator runs jump over part 1, and one of them also over scenes of part 2.
- **The particles of scene7 and girl** are elsewhere than in any capture: they depend on a random state that part 1 leaves, and on how many pictures the machine drew.
- The first half second of scene8 shows scene7's last picture through its gaps: up to 2809 pixels differ from the emulator's.
- The girl's text picture in the depth-of-field stretch lies over fade level 254 in the player, 251 in the emulator, where the fade stopped earlier.
- The original's own XM player is not ported.

## Choices

- 70 pictures a second, the refresh of the original's screen mode. The original does not wait for the screen: its rate was the machine's speed.
- eyepeop's trail takes every fifth picture only, so it keeps the length it has in the emulator's run; a fast PC shows a much shorter one.
- The particle births in scene7 and girl stay on steps of two ticks (50 a second).
- eyepeop's start, hand and fade stay at the times measured in the emulator.

Reasons and numbers: "Picture rate" and "Scene starts and camera changes".

## What is not checked

- The sound: nobody has listened to it. Only the module's position and rows are checked.
- Chrome; all browser tests ran in headless Firefox. A real screen, slower machines, and an uninterrupted play-through of the whole demo.
- eyepeop's pictures between two trail steps, the odd-tick pictures of scene7 and girl, and part 2 at more than the emulator's 50 MIPS rate: no original run has them.
- `AudioContext.outputLatency` is not read (it froze Firefox), so the picture is early by a delay nobody measured.

The sections below give the details.

## Part 2 (SCRIPT2.UNR on ALEX.XM)

After TheEnd the original loads a second script and a second module and plays seven more stages. The player shows them from 252.24 s
to 608.56 s on the same time bar, drawn live (`render/part2.js`), with ALEX.XM through libopenmpt.

**Drawing, against the emulator.** `web/tools/test-part2.mjs` draws every page flip of an emulator run in order, from that run's own
camera times, and compares all 64000 pixels:

| stage | frames exact | worst frame |
|---|---|---|
| travel.exp | 145/145 | exact |
| scene7.exp (flares, particle trails) | 1807/1807 | exact |
| scene8.exp, fading to ethno.rgb | 714/714 | exact |
| girl.exp with its fade to black | 411/411 | exact |
| scene9.exp | 529/529 | exact |
| creds.exp | 889/889 | exact |
| end screens (552 fade frames, then held) | all | exact |

The first three rows come from capture `p2`, the others from `p3`. **The reference is not an uninterrupted run of the demo**:
`re/part2ref.py` jumps over part 1; `p3` also jumps over the scenes before girl.exp and is given a memory block that only part 1
allocates (without it GIRL's fade crashes the emulated program).

Until Session 106 (2026-12-24) 272 of these 4495 3D frames differed, by up to 89 pixels. The causes, each fixed as the listing does it: a
texture coordinate nudged by 1 stays in the vertex for the next triangle of a clipped polygon (0x131b00); the thin-triangle rows of
0x145386 and the side on which its edges carry the rounding bias; the object rotations' control keys (0x12f2f0) and tangents (0x130bd8),
which the port had condensed into one formula; the field of view, which the camera does not round to float32; the flat
routine's tie-break (0x142876); and x87 arithmetic, which
runs at 53 bits here and not at 64. The rasterisers alone are checked by `re/triref.py` + `web/tools/test-tri.mjs`: 24000 random triangles
through the original code, all six routines, 0 differing.

**When each frame is shown is a model, not a measurement** (`render/part2clock.js`), the same one as part 1's scene loads: loading
takes no time and a frame is drawn at every 70 Hz refresh, showing the latest 100 Hz tick. So part 2's music starts at the moment part 1's
script ends: between the two the original only loads files, it waits for nothing. A real PC paused there, for a time nobody measured.
The script positions come from ALEX.XM's rows: libopenmpt plays the same 1793 of 1793 rows in the same order
(`web/tools/cmp-rows.mjs`).

**The particles are not the original's.** Scene7's and girl's trails share a random generator, and the births per frame are rounded, so
they depend on how many frames the machine drew. The port starts from the state its own part 1 leaves; no emulator run reaches
part 2 that way. The maths is the one checked above, the dots are somewhere else than in any capture. They move in steps of two ticks (50 a
second), a choice: see "Picture rate".

**Frames of the player checked against the emulator** (`web/tools/test-part2live.mjs`; the flips that share camera record and time with a player
frame, without girl and scene7's particle part): travel 94/98
identical, scene7 632/633, scene8 before its fade 432/447, scene9 376/376, creds 623/623, end screens 552/552 (Session 109's 70 Hz frames).
The largest differences (up to 2809 pixels) are in scene8's first half second: it does not clear the screen, and its gaps show scene7's last picture, which is
not the same one in the two runs.

**Seek.** A jump gives the same picture as playing up to it: `web/tools/test-part2seek.mjs`, 82 jumps in each of the 7 stages, all equal; mean
0-44 ms in node by scene (worst 758). First jumps: see "Jumps".

**In headless Firefox** (`web/tools/fftest.mjs`; 144 checks a run): 18 pictures of part 2 equal the emulator's flips and
42 shuffled seeks equal node's frames, the module changes at 252.24 s, pause and the end hold. Playing, 1.2-4 s per spot, four runs together (before Session 106's fixes; one
run after them, with other browsers busy on the machine: 47-61 pictures/s, 4 of 2246 later than 50 ms, worst drawing 76 ms):

| scene | pictures/s | later than 50 ms after the last | longest gap | ms to draw, mean (worst) |
|---|---|---|---|---|
| travel | 56-60 | 0 of 947 | 35 ms | 12.3-16.8 (34) |
| scene7 | 45-48 | 9 of 2277 | 60 ms | 8.6-15.1 (49) |
| scene8 | 54-60 | 1 of 1879 | 52 ms | 11.5-15.9 (43) |
| girl | 48 | 0 of 764 | 40 ms | 6.0-6.4 (12) |
| scene9 | 58-60 | 2 of 1910 | 62 ms | 9.9-13.4 (58) |
| creds | 59-60 | 0 of 958 | 36 ms | 5.0-5.4 (12) |
| endscreen | 60-61 | 0 of 289 | 21 ms | 0.8-1.0 (3) |

The table is from before Session 109: scene7 and girl drew at most 50 pictures a second then; newer rates are under "Picture rate". A seek costs 4-137 ms in the page by scene (Session 108), at worst 575 ms, in scene8.
Not checked: the sound (nobody has listened), Chrome, slower machines, a whole uninterrupted play-through.

## Picture rate (Session 109)

The original shows 320x200 in VBE mode 0x410e, a 70 Hz screen (25.175 MHz / 800 / 449 = 70.086 Hz). It counts time in 100 Hz ticks and **does not wait for the
retrace**: the graphics library's wait (0x13d933, port 0x3da) is not called once in 1461 flips, so its picture rate is the machine's speed (11-20 a second on
the emulator at 50 MIPS). The player shows what a machine faster than its screen shows: at every 70 Hz refresh the picture of the latest tick. A 60 Hz
display shows at most 60 of them. There is no other rate.

| stretch | pictures/s before | now | why it was lower |
|---|---|---|---|
| scene 1, 27.1-35.3 s | 16.5 | 70 | frame table of the 50 MIPS run |
| TitleParticles, 35.3-44.2 s | 19.7 | 70 | the same |
| scene 4 from 74.0 s | 15.7 | 70 | the same |
| scene 5 from 93.2 s | 13.1 | 70 | the same |
| scene 6 from 134.9 s | 11.3-16.3 | 70 | the same |
| eyepeop, 201.5-244.8 s | 13.1 | 70 | the same |
| scene7 and girl (part 2) | 50 | 70 | our two ticks per frame |

Everything that goes by the clock or the music (cameras, meshes, fades, cross-fades, credits, the title's particles) keeps its speed. What goes per drawn
picture in the original and is **held by our choice**:

- **eyepeop's trail** (0x118d17). The original mixes each picture half and half with the one before, enlarged. At 70 a second the trail would
  fade and grow five times as fast as in the emulator's run (one picture in 76 ms). In the player only every fifth
  picture (71 ms) goes into the trail, and the ones between are mixed with the last of these, so the trail keeps its length and moves in steps of
  14 a second, as it did, under a scene that moves 70 times a second. A real fast PC shows a much shorter one.
- **The births of the particles in scene7 and girl** (0x116ab1: a rounded number per frame). They stay on steps of two ticks, 50 a
  second; at one tick a fifth of the particles would be lost to the rounding. A picture between two steps moves the particles on by the odd tick, without births.

eyepeop's hand, its handy fade and its start stay at the times measured in the emulator (`render/eyepeopclock.js`), only the pictures between are new.

Compared with the original at a high picture rate (`re/fastref.py`, the emulator at 1000 MIPS in short windows up to 237 s, in eyepeop about 350 pictures a second;
`web/tools/test-fastref.mjs`): drawn in that run's own order the port gives fade 251/251, title 584/584, scene2 113/115, scene3 9/9, scene4 344/352, scene5 236/236, scene6
632/647, eyetun 62/67 and eyepeop 521/521 pictures exactly; the rest differ by 1-41 pixels, except one in scene6 that is all different (tatoomorph, not explained).
That run starts eyepeop at 201.32 s, 0.23 s before the player.

**Not** compared: eyepeop's pictures between two trail steps (no original run has it), the odd-tick pictures of scene7 and girl, and part 2 at more than the emulator's 50 MIPS rate.

**In headless Firefox** (60 Hz screen, `web/tools/fftest.mjs`, load about 4): every scene of both parts shows **a new picture at every refresh, 59-60 a second**
(56-60 in scene 5 at 95 s, where drawing one takes up to a refresh now and then), 4-15 ms to draw one. Until Session 110 it was 49-55: Firefox moves the audio clock in
steps of 10.7 or 21.3 ms, so some refreshes repeated a picture. The pictures now follow a clock of their own (`js/smoothclock.js`): it goes by the time of the refreshes
and is pulled towards the audio clock. Measured per refresh (`fftest.mjs URL --clock`, 17 places, load 2-3): **2.9 ms from the audio clock on average, 38.6 ms at worst** (a
late refresh), at most 0.2 ms apart on average at the start and at the end of 40 s, never backwards while playing. It holds after a pause, a jump, 4 s behind another tab, a
blocked page, 1.5 s without sound (the picture waits, at most 0.1 s ahead) and a sound that starts 3 s late (the module then starts where the picture is). On a simulated 144 Hz
screen (`--hz=144`) 70 new pictures/s, except scene 5 (58), scene7 (64) and scene8 (67), which drawing time holds back. Pressing play starts the module at the start of its
row, so the picture goes back by up to a row then.
On a busy machine (load 4-7) travel and scene7 can still fall to 16-46 a second and stay there, before Session 110 as after it: a picture after a skipped one costs up to 60 ms there.
Played pictures equal a jump to their time (part 1, 15-50 per spot, all; part 2 in node with skipped refreshes, all). Slower: the first jump into
eyepeop on a fresh page (0.6-0.9 s) and scene7, scene8 and travel where their pictures have gaps, on a machine that cannot keep up.

## Scene starts and camera changes (Sessions 103, 108, 109): derived for a fast machine

The frame table comes from a Unicorn run at a virtual 50 MIPS, where each `Init sceneN.exp` spends 1-3.5 s of virtual
time loading inside Init's start function (the dispatcher is blocked, the screen keeps its last picture). Nothing in
the code waits for a time there, so how long that lasts is the emulator's CPU speed, not the demo. What the code does
(`re/rc/code.dis`):

- The dispatcher 0x111368 enters at most one script line per call, then calls that line's loop function (0x1114f7). Init has none (0x1117ef), a
  SetCam copies the one of the line before it (0x111fbd), Play's is the scene's driver (0x111a36). So **nothing is drawn between Init and
  Play**, and the picture before stays: the loader flips a page only for eyetun (0x117a62), DeInit never.
- Init's start points the camera at record 0 (0x117b0e..0x117b1b) and pops the scene rate (0x117c7a). SetCam's start 0x1100c8 selects its
  record (0x1100fa), copies its rate (0x110112) and sets the tick to trunc(start*100/rate).
- The driver's first frame zeroes the tick (0x119350 / 0x1187f4), on every machine. So the start time of a SetCam that stands **before** Play has no
  effect: scene 2 starts at time 0 and not at `SetCam 0 20 27`'s 20, scene 6 at 0 and not at 48. In scene 5 Play stands first: its own
  frame is drawn at time 0 from record 0, then the SetCam sets the time to 9.68, exactly as the measured table has it.
- The tick runs at 100.00687 Hz from the PIT callback 0x1133b0 whatever the frame rate.

The model: each scene starts at its Play row at time 0, every later SetCam takes effect on its own row, TitleParticles and tatoomorph
start on theirs, up to the scene's DeInit; one frame per tick. Scene 1's credit fade starts its step at the `showcredit` row.
Rows past a pattern's end (`3 65 Init`, `6 64 Init`, `18 41 SetCam`) are entered at the next order's row 0, as the dispatcher's
`order > next.order` test does.

| scene | Play row: start in the player | first frame, 50 MIPS emulator | end (DeInit row) |
|---|---|---|---|
| 1 | 14.929 s | 17.13 s | 44.188 s (TitleParticles from 35.299 s) |
| 2 | 44.188 s | 45.268 s | 61.549 s |
| 3 | 61.966 s | 64.145 s | 70.716 s |
| 4 | 70.855 s | 71.930 s | 87.660 s |
| 5 | 87.938 s | 88.557 s | 130.160 s |
| 6 | 130.438 s | 133.910 s | 196.966 s (depth of field 170.438-188.216 s) |

Checked:
- `node web/tools/test-loadmodel.mjs CAPTURES`: the frames of the 50 MIPS run against the derived ones with the same camera record, scene time and
  fade levels. Scenes 2-6: 1919 of 1949 have one (the other 30 are in the tatoomorph fade, whose level meets another camera time), 1913 give the
  same picture and the other 6 do too with the zoom and roll the emulator's picture before had left (on its last key the camera keeps them, so they
  depend on when the picture before was drawn). Scene 1: 103 of 260, all the same picture. TitleParticles: 174 of 179 (5 were drawn during the
  load of scene 2), at most 179 pixels different: the particles are moved in float32 steps, one per picture. 23 of 25 captured flips equal the
  derived frame, 64000/64000; the other two (106.813 s and 196.012 s, 21 and 16 pixels) are on a camera's last key: the same dependence on the picture before.
- `node web/tools/test-measured.mjs`: the renderer on the 50 MIPS schedule equals the captured flips 19/19 (that schedule is for tests only).
- What the emulator shows from one scene to the next (`re/fbcap.py`, first flip after 17.0, 44.40, 61.60, 70.75, 87.70 and 130.20 s): nothing until the
  new scene's first frame, and that flip is, by checksum, **the picture the player starts scenes 1 to 6 with** (time 0; scene 5 from record 0).

Not modelled: the 12.7 s intro picture before the music (the loader, CPU-bound) is kept as long as in the 50 MIPS run, since the music start
14.79 s anchors the whole timeline.

**eyetun and eyepeop (Session 107).** The listing: an Init entry has no loop function (0x1117ef stores 0), so nothing is drawn until
the scene's Play entry, one row after it, whose loop is the scene's driver and whose first frame zeroes the tick; a driver draws nothing any more
once the scene time reaches the file's length less 0.5 (0x1195fe / 0x118a8e), and the screen keeps its last picture.

| | Init row | Play row | emulator's load (its own tick counter) | first frame, emulator | first frame, player |
|---|---|---|---|---|---|
| eyetun | 196.966 s | 197.105 s | 0.45 s | 197.541 s | **197.105 s** (derived) |
| eyepeop | 201.271 s | 201.410 s | 0.21 s | 201.540 s | 201.552 s (measured, on the next refresh) |

- eyetun: only the load kept it from starting on its row. The player draws it from the row, one frame per tick: 250 derived frames instead of 36
  measured ones, ticks 0-249, where the end test stops it (199.595 s). A PC that loads in under 0.139 s (one row), about 160 million of the
  emulator's instructions per second (disk not counted), starts it there. The cross-fade reads the same tick as the camera (a choice: a
  frame drawn within a tick; 2-4 ticks later on the emulator), so no capture has exactly these pictures; the four captured
  flips are still exact on the measured schedule (`test-measured.mjs`, `test-eyes.mjs`).
- eyepeop: it starts 0.130 s after its Play row, no more than the emulator needs to act on any row, so its load cost it little or nothing (0.13 s
  at most). Left as measured. The ten exact captures are on the emulator's schedule (`test-measured.mjs`, `test-eyes.mjs`).
- eyetun's loader clears the page and flips it (0x117a02..0x117a62, the only scene that does): the player shows black from the Init row to the Play
  row (Session 108; the emulator's black flip is at 197.098 s, capture `fbS6late`).
- **The pause before eyepeop is the original's**: eyetun has reached its end and the script does not go on until 201.4 s. The player holds
  the nearly black last frame from 199.60 to 201.55 s.
- Up to 6 pixels of an eyetun frame are covered by no triangle and keep the frame before (nothing clears the page); after a jump they showed whatever
  was drawn last, now the frame before is drawn first where that happens (all 250 frames then equal the ones drawn in sequence).
- One entry of the frame table (201.533 s) was not a frame but a camera call inside eyepeop's load, and is gone.

## The depth-of-field stretch (Session 103)

The **depth-of-field
stretch** (170.44-188.22 s, orders 23-24) is drawn by `js/render/dof.js` (Session 103): it is not 3D but two
full-screen cross-fades of the archive's kag_p1/p2/p3.raw pictures (kag_p2/p3 converted to RGB565 by 0x110444 through
0x115242) at level trunc(rate*0.01*tick) (0x1106cc / 0x110768), plus the doftxt1/2.raw overlays of `kidsays` /
`grlsays` (0x110f28 / 0x110f90, key 0x07e0); its frame times are the same fast-machine model (one per tick from each
row). Measured: the 179.45 s fbcap capture (flip 179.4707) is kidtogirldof1's level-0 frame, **64000/64000**
(`node web/tools/test-dof.mjs ~/tmp/claude/tribes-agent/fbS6late.json 179.45 girl`; levels 1-3 give 38531-38790, so the
level is pinned), and a capture run over the stretch (`re/fbcap.py 187.0 ~/tmp/claude/tribes-agent/fbDof.json ...`) gives 7
more cross-fade frames, each **64000/64000** at one level (kid 11, 64, 144, 243; girl 15, 84, 205; levels = ticks
since each loop's start, which the emulator reaches 0.143-0.149 s after the row, the model at the row). The
original flips nothing between the `kidsays` flip and 179.47 s, nor after `grlsays` before 187 s (the text frames are
held); the `kidsays` frame was then captured (flip 173.4927): level 254 + doftxt1, **64000/64000**, as the model draws it;
the `grlsays` frame too (Session 107, flip 182.3705): level 251 + doftxt2, **64000/64000**
(`node web/tools/test-dof.mjs ~/tmp/claude/tribes-agent/fbGrl.json 182.342 girltext 249 254`). Level 251 is where the emulator's girl
fade stopped; the player draws it over 254, the last level of its own frame-per-tick model, so its text frame is not that capture.

## Jumps (Session 108)

A first jump used to cost whatever the frame needed: up to 0.5 s to load a scene, and 3.3 s (up to 7 s on a busy machine) for eyepeop, whose trail
was replayed from the scene's first frame. Two changes, neither of which alters a pixel:

- **eyepeop: only the frames that can still matter.** The trail (0x118d17) gives each channel floor(page/2) + floor(previous/2), without carries between
  channels, so a brighter past never gives a darker picture. The jump therefore starts some frames back with an all-black and an all-white
  past at once; where both arrive at the same page, every past does, and the page is exact. 24 frames are tried, then 8 more at a time
  (`render/pageblend.js` `feedbackFromUnknown`); measured over the 567 frames of the old schedule, 64 are always enough, 32 for 408 of them.
- **The rest while the picture stands still** (paused, intro, the black between the parts): `live.js` `preload` loads all scenes, walks eyepeop's trail and
  part 2's scenes for the states a jump starts from, in slices with 0.15 s between them (done after about 37 s in Firefox; the longest
  slice took 0.33 s in node, and the page does not react during one). Scene8's first frames, over scene7's last picture, start from pages kept every 12 frames.

Time of the jump in headless Firefox (`web/tools/fftest.mjs`, one run on 2026-12-25, another job on the machine). "Fresh" is the first jump on a page just loaded:

| jump to | fresh page before | fresh page now | page left paused 37 s |
|---|---|---|---|
| eyepeop, 240-243 s | 3301, 3331 ms | 633-694 ms | 48 ms |
| scene 1 (20 s), title (43 s) | not measured | 32, 26 ms | 20, 17 ms |
| scenes 2-6 | not measured | 149-229 ms | 25-85 ms |
| depth of field, eyetun | not measured | 234, 368 ms | 1, 17 ms |
| scene7, 300 and 390 s | not measured | 320, 728 ms | 51, 45 ms |
| scene8, 400.5 and 420 s | not measured | **1856**, 217 ms | 125, 34 ms |
| girl, scene9, creds | not measured | 61, 306, 157 ms | 17, 51, 26 ms |

Still slow: the first jump into scene8's first second on a fresh page (it loads scene7 too and plays it through for its last picture), and single places in scene8 where the
player has to look far back for the picture behind a gap (575 ms at frame 2707 of its 4439).

`node web/tools/test-eyejump.mjs`: jumps into eyepeop give the picture of playing up to it (with `--every 80`: 38 cold, 120 shuffled, 120 after `preload`, of 3032 frames). The same for part 2: `node web/tools/test-part2seek.mjs --every 200 --targets 60 --preload`, 62 jumps in each of 7 stages.

## All test commands

```sh
# part 2: two emulator runs, every flip drawn, the player's own frames, jumps, the module's rows
~/venv/bin/python -I re/part2ref.py 260 ~/tmp/claude/tribes-agent/p2f && node web/tools/test-part2.mjs ~/tmp/claude/tribes-agent/p2f
JUMP=17 ~/venv/bin/python -I re/part2ref.py 260 ~/tmp/claude/tribes-agent/p3f && node web/tools/test-part2.mjs ~/tmp/claude/tribes-agent/p3f --from 36.8
node web/tools/test-part2live.mjs ~/tmp/claude/tribes-agent/p2f
node web/tools/test-part2seek.mjs --every 10 --targets 80

# archive + decoders, textures, scenes, fill (no demo boot for the first three)
node web/tools/test-data.mjs && node web/tools/test-tex.mjs && node web/tools/test-exp.mjs
node web/tools/test-fill.mjs ~/tmp/claude/tribes-agent/fills5.json
node web/tools/test-fillkeys.mjs ~/tmp/claude/tribes-agent/fillkeys.json   # the chaining pass, after 0x12db5f's hook
node web/tools/test-tangents.mjs ~/tmp/claude/tribes-agent/tangents.json   # the tangent pass, right after 0x12d85a
~/venv/bin/python -I re/fptanref.py ~/tmp/claude/tribes-agent/fptan-ref.json && node web/tools/test-fptan.mjs  # the x87 fptan
node web/tools/test-rebuild.mjs ~/tmp/claude/tribes-agent/objframes.json      # archive alone vs the flips (see the build log in `re/NOTES.md`)
node web/tools/test-objrecord.mjs ~/tmp/claude/tribes-agent/objframes.json   # every dword of the 0x1c0 object record

# animation chain on the archive's own scene
~/venv/bin/python -I re/tangentref.py 32 ~/tmp/claude/tribes-agent/tangents.json   # the tangent pass + its constants
~/venv/bin/python -I re/camwalk.py 22 ~/tmp/claude/tribes-agent/camwalk.json 40     # the camera record, before and after each call
~/venv/bin/python -I re/camtrack.py 22 ~/tmp/claude/tribes-agent/camtrack.json 40   # the same, plus each track's value as it is computed
node re/camtracks.mjs                                                     # the tracks' roles vs that dump (needs its file)
~/venv/bin/python -I re/cameraref.py 22 ~/tmp/claude/tribes-agent/camref.json 40    # the four tracks' key pairs + the record after each call
node web/tools/test-camera.mjs                                            # the port vs that dump (needs its file)
~/venv/bin/python -I re/cammat.py 19 ~/tmp/claude/tribes-agent/cammat.json 4        # the matrix tail stage by stage (axis, 3x3s, 3 products)
~/venv/bin/python -I re/camweights.py 18.6 ~/tmp/claude/tribes-agent/camw5.json 40  # the C/D weights, sums and keys, read after their stores
~/venv/bin/python -I re/instref.py 24 ~/tmp/claude/tribes-agent/inst3.json 60       # 0x14c3d0 in and out, per mesh, plus the cull
node web/tools/test-instancing.mjs ~/tmp/claude/tribes-agent/inst3.json            # the per-mesh stage and the cull vs that dump
~/venv/bin/python -I re/scenetrackref.py 22 ~/tmp/claude/tribes-agent/scenetracks.json 40  # the scene records' key arrays + the calls
node web/tools/test-camera-archive.mjs                                    # the expansion and the camera driven from the archive
~/venv/bin/python -I re/cull718ref.py 22 ~/tmp/claude/tribes-agent/cull718.json 400 4     # 0x14c718's mask + the eleven resets
node web/tools/test-cull718.mjs ~/tmp/claude/tribes-agent/cull718.json             # both vs that dump
~/venv/bin/python -I re/cull718ref.py 24 ~/tmp/claude/tribes-agent/cull718f.json 800 4 "-4,-1,-1e-07,0,1e-09,0.25,0.5"
node web/tools/test-cull718.mjs ~/tmp/claude/tribes-agent/cull718f.json            # the forced behind-the-eye run
~/venv/bin/python -I re/meshloopref.py 24 ~/tmp/claude/tribes-agent/meshloop.json 4       # 0x1327ce: the mesh loop's corners
node web/tools/test-meshloop.mjs ~/tmp/claude/tribes-agent/meshloop.json
~/venv/bin/python -I re/tex555ref.py ~/tmp/claude/tribes-agent/tex555.json               # 0x136728, the 24->16-bit row
node web/tools/test-mattex.mjs ~/tmp/claude/tribes-agent/tex555.json                     # the converter + the 14 scenes' materials
~/venv/bin/python -I re/rampdeep.py ~/tmp/claude/tribes-agent/rampdeep.json             # 0x140270 per entry, integer exponents
node web/tools/test-ramp.mjs ~/tmp/claude/tribes-agent/rampdeep.json                     # the flat shade table vs that dump
~/venv/bin/python -I re/synthtex.py ~/tmp/claude/tribes-agent/synthtex.json              # 0x12e40e on synthetic texture records
node web/tools/test-synthtex.mjs ~/tmp/claude/tribes-agent/synthtex.json                 # binder + flat table vs that dump
~/venv/bin/python -I re/objstack.py 24 ~/tmp/claude/tribes-agent/objstack.json 60 4     # 0x13083c's five call sites
node web/tools/test-objinst.mjs ~/tmp/claude/tribes-agent/objstack.json                 # the composition vs that dump
node web/tools/test-classslot.mjs ~/tmp/claude/tribes-agent/classslot.json
node web/tools/test-wiring.mjs ~/tmp/claude/tribes-agent/m2.json

# object phase: stage capture, then the golden flips
TIMES=1.3,4.7,9.9,2.5,6.1,11.4 ~/venv/bin/python -I re/objphase.py 18.0 ~/tmp/claude/tribes-agent/objphase.json 14.0 12 4
node web/tools/test-objphase.mjs ~/tmp/claude/tribes-agent/objphase.json
FLIPS=1 FLIP_FROM=14 FLIP_MAX=300 ~/venv/bin/python -I re/objphase.py 48.0 ~/tmp/claude/tribes-agent/objframes.json 14.0 12 8
node web/tools/test-objframes.mjs ~/tmp/claude/tribes-agent/objframes.json

# renderer
node web/tools/test-mat.mjs && node web/tools/test-inv.mjs && node web/tools/test-anim.mjs
node web/tools/test-meshanim.mjs ~/tmp/claude/tribes-agent/m3.json && node web/tools/test-modelmat.mjs ~/tmp/claude/tribes-agent/model5.json
node web/tools/test-proj.mjs && node web/tools/test-edge.mjs && node web/tools/test-rows.mjs
node web/tools/test-triangles.mjs && node web/tools/test-span.mjs && node web/tools/test-frame.mjs
~/venv/bin/python -I re/fbwr.py 24 ~/tmp/claude/tribes-agent/fb12.json 22     # the demo's own frame (first flip after vt 22.0)
node web/tools/sceneframe.mjs 59.04 ~/tmp/claude/tribes-agent/sceneframe.png 5   # the archive frame, the demo's own shot -> PNG
node web/tools/sceneframe.mjs --vt 22.048456983092212 492 ~/tmp/claude/tribes-agent/sceneframe.png 0   # the same, shot derived from the script + tick
~/venv/bin/python -I re/clocksref.py 23.0 ~/tmp/claude/tribes-agent/clocksr.json    # script/clock events + camera calls (~2 min)
node web/tools/test-scenestate.mjs ~/tmp/claude/tribes-agent/clocksr.json           # the script's state/clock vs that run
node web/tools/test-sceneframe.mjs                                        # it vs the demo's frame in fb12.json (script record 5, derived time)
~/venv/bin/python -I re/fbwr2.py 23.0 ~/tmp/claude/tribes-agent/fb16.json 22.93 1   # flip at vt 22.9627, level 92, step 1
~/venv/bin/python -I re/clocksref.py 47.0 ~/tmp/claude/tribes-agent/clocksr47.json  # all of scene 1 (~3 min, includes the 0x132e82 calls)
node web/tools/test-sceneframe-run.mjs ~/tmp/claude/tribes-agent/fb16.json ~/tmp/claude/tribes-agent/clocksr47.json
~/venv/bin/python -I re/fbwr2.py 25.0 ~/tmp/claude/tribes-agent/fb17.json 24.05 1   # flip at vt 24.084, record 5, level 194
node web/tools/test-sceneframe-run.mjs ~/tmp/claude/tribes-agent/fb17.json ~/tmp/claude/tribes-agent/clocksr47.json
~/venv/bin/python -I re/fbwr2.py 34.0 ~/tmp/claude/tribes-agent/fb18.json 33.0 1    # flip at vt 33.0118, record 6, step 2
node web/tools/test-sceneframe-run.mjs ~/tmp/claude/tribes-agent/fb18.json ~/tmp/claude/tribes-agent/clocksr47.json
~/venv/bin/python -I re/fbwr2.py 36.0 ~/tmp/claude/tribes-agent/fb19.json 34.5 1    # flip at vt 34.5402, record 6 between fov keys
node web/tools/test-sceneframe-run.mjs ~/tmp/claude/tribes-agent/fb19.json ~/tmp/claude/tribes-agent/clocksr47.json
~/venv/bin/python -I re/fbwr2.py 20.4 ~/tmp/claude/tribes-agent/fb20.json 19.40 1    # flip at vt 19.4558, record 5, level 144
node web/tools/test-sceneframe-run.mjs ~/tmp/claude/tribes-agent/fb20.json ~/tmp/claude/tribes-agent/clocksr47.json
~/venv/bin/python -I re/fbwr2.py 28.2 ~/tmp/claude/tribes-agent/fb21.json 27.20 1    # flip at vt 27.2194, record 0, level 50
node web/tools/test-sceneframe-run.mjs ~/tmp/claude/tribes-agent/fb21.json ~/tmp/claude/tribes-agent/clocksr47.json
~/venv/bin/python -I re/fbwr2.py 30.0 ~/tmp/claude/tribes-agent/fb22.json 29.00 1    # flip at vt 29.0193, record 0, level 98
node web/tools/test-sceneframe-run.mjs ~/tmp/claude/tribes-agent/fb22.json ~/tmp/claude/tribes-agent/clocksr47.json
~/venv/bin/python -I re/fbwr2.py 33.5 ~/tmp/claude/tribes-agent/fb23.json 32.50 1    # flip at vt 32.5476, record 6, level 0
node web/tools/test-sceneframe-run.mjs ~/tmp/claude/tribes-agent/fb23.json ~/tmp/claude/tribes-agent/clocksr47.json
~/venv/bin/python -I re/fbwr2.py 24.5 ~/tmp/claude/tribes-agent/fb24.json 23.5 1     # flip at vt 23.5483, record 5, level 210
~/venv/bin/python -I re/fbwr2.py 26.7 ~/tmp/claude/tribes-agent/fb25.json 25.7 1     # flip at vt 25.7196, record 5, level 0
~/venv/bin/python -I re/fbwr2.py 29.1 ~/tmp/claude/tribes-agent/fb26.json 28.0 1     # flip at vt 28.0194, record 0, level 212
~/venv/bin/python -I re/fbwr2.py 30.5 ~/tmp/claude/tribes-agent/fb27.json 29.45 1    # flip at vt 29.4550, record 0, level 10
~/venv/bin/python -I re/clocksref.py 63.0 ~/tmp/claude/tribes-agent/clocksr63.json    # 818 camera calls to 61.5 s
node web/tools/test-sceneframe-run.mjs ~/tmp/claude/tribes-agent/fb24.json ~/tmp/claude/tribes-agent/clocksr63.json
node web/tools/test-sceneframe-run.mjs ~/tmp/claude/tribes-agent/fb25.json ~/tmp/claude/tribes-agent/clocksr63.json
node web/tools/test-sceneframe-run.mjs ~/tmp/claude/tribes-agent/fb26.json ~/tmp/claude/tribes-agent/clocksr63.json
node web/tools/test-sceneframe-run.mjs ~/tmp/claude/tribes-agent/fb27.json ~/tmp/claude/tribes-agent/clocksr63.json
~/venv/bin/python -I re/fbwr2.py 39.2 ~/tmp/claude/tribes-agent/fbT1.json 38.15 1     # TitleParticles flip at vt 38.1542
~/venv/bin/python -I re/fbwr2.py 50.6 ~/tmp/claude/tribes-agent/fbS2a.json 49.40 1    # scene 2 flip at vt 49.4104
node web/tools/test-driverframes.mjs ~/tmp/claude/tribes-agent/fbT1.json ~/tmp/claude/tribes-agent/clocksr63.json
node web/tools/test-driverframes.mjs ~/tmp/claude/tribes-agent/fbS2a.json ~/tmp/claude/tribes-agent/clocksr63.json
~/venv/bin/python -I re/partinit.py ~/tmp/claude/tribes-agent/partinit.json 35.6
node web/tools/export-sceneframes.mjs ~/tmp/claude/tribes-agent/clocksr71.json      # 862 frames (through scene 3)
~/venv/bin/python -I re/clocksref.py 142.0 ~/tmp/claude/tribes-agent/clocksr142.json # camera calls to 141.9 s (scenes 4-6)
~/venv/bin/python -I re/clocksref.py 197.5 ~/tmp/claude/tribes-agent/clocksr197.json # camera calls to 196.9 s (scene 6 later cameras)
node web/tools/export-sceneframes.mjs ~/tmp/claude/tribes-agent/clocksr197.json     # -> re/timeline/scene1-frames.json (2122 frames)
~/venv/bin/python -I re/fbcap.py 198.0 ~/tmp/claude/tribes-agent/fbS6late.json 143.8,152.75,161.65,170.55,179.45,188.35,197.05
node web/tools/test-fbcap.mjs ~/tmp/claude/tribes-agent/fbS6late.json ~/tmp/claude/tribes-agent/clocksr197.json 143.8,152.75,188.35
~/venv/bin/python -I re/fbwr2.py 73.0 ~/tmp/claude/tribes-agent/fbS4a.json 71.95 4  # four scene-4 flips
~/venv/bin/python -I re/fbwr2.py 89.5 ~/tmp/claude/tribes-agent/fbS5a.json 88.74 4  # four scene-5 flips
~/venv/bin/python -I re/fbwr2.py 136.0 ~/tmp/claude/tribes-agent/fbS6a.json 134.1 4 # four scene-6 flips
node web/tools/test-driverframes.mjs ~/tmp/claude/tribes-agent/fbS4a.json ~/tmp/claude/tribes-agent/clocksr142.json
node web/tools/test-driverframes.mjs ~/tmp/claude/tribes-agent/fbS5a.json ~/tmp/claude/tribes-agent/clocksr142.json
node web/tools/test-driverframes.mjs ~/tmp/claude/tribes-agent/fbS6a.json ~/tmp/claude/tribes-agent/clocksr142.json
~/venv/bin/python -I re/fbwr2.py 65.2 ~/tmp/claude/tribes-agent/fbS3a.json 64.20 4    # four scene-3 flips
node web/tools/test-driverframes.mjs ~/tmp/claude/tribes-agent/fbS3a.json ~/tmp/claude/tribes-agent/clocksr71.json
node web/tools/test-dispatch.mjs CAPTURE && node web/tools/test-clip.mjs CAPTURE
node web/tools/test-driver.mjs ~/tmp/claude/tribes-agent/driv.json
~/venv/bin/python -I re/partupd.py 35.7 ~/tmp/claude/tribes-agent/partupd.json 16          # the particle update, 5 calls (~70 s)
~/venv/bin/python -I re/partupd.py 35.45 ~/tmp/claude/tribes-agent/partupd2.json 4        # shorter unforced run, 2 calls
FORCE=1 ~/venv/bin/python -I re/partupd.py 35.45 ~/tmp/claude/tribes-agent/partupd3.json 2  # next update emits 2 vertices
FORCE_LIFE=0,3,9568 ~/venv/bin/python -I re/partupd.py 35.45 ~/tmp/claude/tribes-agent/partupd4.json 2  # next update removes 3
node web/tools/test-partupd.mjs ~/tmp/claude/tribes-agent/partupd.json ~/tmp/claude/tribes-agent/partupd2.json ~/tmp/claude/tribes-agent/partupd3.json ~/tmp/claude/tribes-agent/partupd4.json
~/venv/bin/python -I re/partref.py 37.0 ~/tmp/claude/tribes-agent/partref.json && node web/tools/test-part.mjs ~/tmp/claude/tribes-agent/partref.json
node web/tools/perf-span.mjs

# player
cd web && python3 -m http.server 8000     # index.html: 4:3, pause, seek
node tools/fftest.mjs                     # headless Firefox (WebDriver BiDi)
```

Reference captures and snapshots are regenerable from the `re/` scripts and are git-ignored.

## Layout

`web/` is the shipped port (`js/data/` decoders, `js/render/` the effects, `js/player.js`, `tools/test-*.mjs`) plus the
site (`index.html` player, `porting.html` the porting overview and the camera's measured exactness).
`re/` holds the analysers and oracles (Unicorn, `~/venv`) and the notes: `re/NOTES.md` is the session log, one entry per
session, and is where the derivations behind each number live. `re/rc/` is the static recompile (offline reference only;
`grep -rE 'gen.mjs|x86rt' web/` must stay empty).
