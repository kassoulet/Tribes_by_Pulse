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

> **Change of approach (2026-12-03):** a static recompile is not accepted as the port - it is a mechanical translation of
> the machine code. The recompile in `re/rc/` stays as an offline reference; the web port is readable JavaScript written
> per effect.

DOS4GW (Watcom) demo, 320x200 16-bit, USS XM player, 3D scenes driven by `SCRIPT.UNR` (XM order/row timeline).
Originals (`Tribes.exe`, `TRIBES.TP7`, NFOs) are untouched and git-ignored in the root. The player shows 4:3, pause,
seek, plays the music (BEGIN.XM through libopenmpt, not the original's XM player; the picture follows its position;
never listened to by ear, see Status 4), and **every picture drawn live by the readable port** from an archive copy (`web/assets/tribes.tp7`), no
captured frames, **one picture per 70 Hz screen refresh** (see "Picture rate" below). When each picture is shown is **derived from the
script for a fast machine** (`js/render/loadmodel.js`): scene loads take no time, each scene starts at its Play row, each camera change
takes effect on its row. The still picture between eyetun and eyepeop is the original's, see "eyetun and eyepeop" below. The **depth-of-field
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
fade stopped; the player draws it over 254, the last level of its own frame-per-tick model, so its text frame is not that capture. **Part 2** (SCRIPT2.UNR on ALEX.XM, after TheEnd) is in the player since 2026-12-24, see the next section.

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
  load of scene 2), at most 179 pixels different: the particles are moved in float32 steps, one per picture. 18 of 18 captured flips equal the
  derived frame, 64000/64000.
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

## Reproduce

```sh
# part 2: two emulator runs, every flip drawn, the player's own frames, jumps, the module's rows
~/venv/bin/python -I re/part2ref.py 260 ~/tmp/claude/tribes-agent/p2 && node web/tools/test-part2.mjs ~/tmp/claude/tribes-agent/p2
JUMP=17 ~/venv/bin/python -I re/part2ref.py 260 ~/tmp/claude/tribes-agent/p3 && node web/tools/test-part2.mjs ~/tmp/claude/tribes-agent/p3 --from 36.8
node web/tools/test-part2live.mjs ~/tmp/claude/tribes-agent/p2
node web/tools/test-part2seek.mjs --every 10 --targets 80

# archive + decoders, textures, scenes, fill (no demo boot for the first three)
node web/tools/test-data.mjs && node web/tools/test-tex.mjs && node web/tools/test-exp.mjs
node web/tools/test-fill.mjs ~/tmp/claude/tribes-agent/fills5.json
node web/tools/test-fillkeys.mjs ~/tmp/claude/tribes-agent/fillkeys.json   # the chaining pass, after 0x12db5f's hook
node web/tools/test-tangents.mjs ~/tmp/claude/tribes-agent/tangents.json   # the tangent pass, right after 0x12d85a
~/venv/bin/python -I re/fptanref.py ~/tmp/claude/tribes-agent/fptan-ref.json && node web/tools/test-fptan.mjs  # the x87 fptan
node web/tools/test-rebuild.mjs ~/tmp/claude/tribes-agent/objframes.json      # archive alone vs the flips (see "not exact")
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

Reference captures and snapshots are regenerable from the `re/` scripts and are git-ignored; `/tmp` is wiped on reboot.

## Layout

`web/` is the shipped port (`js/data/` decoders, `js/render/` the effects, `js/player.js`, `tools/test-*.mjs`) plus the
site (`index.html` player, `porting.html` the porting overview and the camera's measured exactness).
`re/` holds the analysers and oracles (Unicorn, `~/venv`) and the notes: `re/NOTES.md` is the session log, one entry per
session, and is where the derivations behind each number live. `re/rc/` is the static recompile (offline reference only;
`grep -rE 'gen.mjs|x86rt' web/` must stay empty).
