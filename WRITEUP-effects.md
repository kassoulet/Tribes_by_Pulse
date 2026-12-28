# Tribes (Melon Dezign / Pulse, 1997): how the effects work

Tribes won the PC demo competition at The Party 1997. It is a small film: a kid in a red desert, sailing ships that fly, a hunter with a
gun, and a black horned creature that the authors' script calls the gafoo. Then comes a second part with a temple, a
well and the credits. Nearly all of it is textured 3D at 320x200 in 16-bit colour, drawn by the processor alone.

This page goes through the engine first and then through all scenes in the order they play. File names are those of the web port. Addresses are
the original's; the most interesting pieces of its code are in [WRITEUP-asm.md](WRITEUP-asm.md). "Exact" always means that all 64,000 pixels of a picture
are equal to what the original draws in an emulator. The numbers are from the [README](README.md) and [re/NOTES.md](re/NOTES.md).

![A sailing ship in front of red cliffs, the gafoo small at the right edge](figures/screenshots/1.webp)

*Pictures on this page are taken from the port.*

---

## The film script

The demo is directed by a text file, `SCRIPT.UNR`. Each line names a place in the music (order and row of the XM module) and a command:

```
; 3 boats sailing alone
5 62 Init scene3.exp
6 0 Play 40.0
6 63 DeInit
...
;back of KID tatoo effect 140 ok
21 0 SetCam 4 120 20.0
21 0 TatooMorph
```

`Init` loads a scene, `Play` starts it at a number of time units per second, `SetCam` cuts to another camera, its start time and speed. Other commands start an effect.
Because everything hangs on the music's rows, picture and sound cannot drift apart. The clock inside a scene is a timer of about 100 ticks a second (0x1133b0),
and scene time is ticks * rate * 0.01.

The original never waits for the screen; it draws as fast as the machine can. The port shows one picture per 70 Hz refresh of the original's video mode.

Scene loading is modelled as taking no time, since its real length depended on the disk and the processor. So the times on this page are
the port's times. Port: `web/js/data/script.js`, `web/js/data/xmtiming.js`, `web/js/render/loadmodel.js`, `web/js/live.js`.

**The files** are all in one archive, `TRIBES.TP7`, with 95 entries: some stored, others packed with LZSS or an arithmetic coder, pictures as JPEG or PNG. The port reads
the same archive with its own decoders (`web/js/data/tp7.js`, `lz.js`, `arith.js`, `jpeg.js`, `png.js`). A scene file holds meshes, objects,
cameras, lights, materials and animation keys (`web/js/data/exp.js`).

## The 3D engine

One picture goes through these steps:

1. **Animate** every mesh and the camera for the current time (next section). Port: `meshanim.js`, `objectinst.js`, `camera.js`.
2. **Drop whole meshes** outside the view, by the eight corners of their box. For the others, camera and lights are moved into the mesh's own coordinates, so
   that the mesh itself need not be turned. Port: `instancing.js`.
3. **Transform the vertices**, each once per picture. Drop triangles that face away or lie outside one side of the view. Port: `project.js`, `scene.js`.
4. **Light** the triangle or its vertices, depending on the material. Port: `objshade.js`.
5. **Sort by depth.** There is no z-buffer: triangles are drawn from far to near, each over what is behind it. Port: `objtable.js`, `walk.js`.
6. **Clip** at five planes, then fill. Port: `clip.js`, `builder.js` and the rasterisers.

All these files are in `web/js/render/`; `sceneframe.js` runs them in order.

### Sorting, and its price

The depth of a triangle is the sum of the depths of its corners plus an offset per mesh. This is wrong for long triangles next to short ones, and the authors knew: the loader (0x117c1a) gives extra depth to
meshes with certain names (`GRD`, `GROUND` and `WELL03` farther away, `GLASSES` nearer), so the ground stays behind what stands on it and the glasses in front of the
face. The script has a note about it as well: "pb of sorting before fr65". The port does the same by the same names (`scenebuild.js`).

### Surfaces

| surface | how it is filled | port |
|---|---|---|
| one colour | the light on the triangle picks one of 256 shades | `flatsetup.js`, `web/js/data/ramp.js` |
| texture | straight steps through a 256x256 picture | `affine.js`, `span.js` |
| texture with perspective | exact position every 16 pixels, straight steps between | `edge.js`, `rowLoop.js` |
| texture or colour, lit per vertex | the light changes along each row | `littexture.js` |

The plain texture method bends straight lines when a triangle is seen at an angle. The authors chose the slower correct one per material, where it would show: the grounds and cliffs, the inside of
the eye, the kid's face in scene7. Per-vertex light is used in one scene only, the well.

Textures without per-vertex light are copied as they are: the shading of faces and rocks is painted into them.

**What is exact.** Six fill routines drew 24,000 random triangles in the emulator and in the port, with no pixel different.

### Moving things: keys, curves and parents

A moving object has two lists of keys, one for the rotation and one for the position. For each picture:

- **Find the place.** The two keys around the current time are searched from where the last search ended, and `t` is how far the time has got from one to the other (0 to 1).
- **Rotation.** Orientations are quaternions. Between two keys the engine makes three spherical blends ("slerps", 0x12f180): one between the keys' orientations, one between two control orientations stored with the
  keys, and one between these two results with the weight `2t(1-t)`. That weight is 0 at both keys, so the object passes through every key exactly, and the control
  orientations bend the way between them smoothly. The method is known as SQUAD.
- **Position.** A Hermite curve through the two positions, bent by the tangents stored in the keys: `(1 - 3t² + 2t³) p0 + (3t² - 2t³) p1 + (t - 2t² + t³) out0 + (t³ - t²) in1`.
- **Matrices.** Rotation and position make a 4x4 matrix. If the object hangs on another one, the parent is brought up to date first and its matrix multiplied in. Then follow scale, pivot and the
  inverse matrix, needed for the lights and the camera.

The camera works in the same way, with four lists: angle of view, roll, position, and the point it looks at (0x1312d4).

These steps take most of the care in a port that wants equal pixels. The original stores some values as 32-bit floats and keeps others at 53 bits in the processor, and it matters which. In
one curve, x is computed with more precise weights than y and z.

**What is exact.**

| step | result |
|---|---|
| key search, rotation blends, basis, position | 45 of 45 captured objects, all bits equal |
| the three matrices (7 objects without a parent, 38 with one) | 45 of 45 |
| camera: position, axis, matrix | 39 of 39 captured calls |

One branch is not ported, because no captured object has ever used it: a loop at 0x140c42 that, by our reading, makes a track repeat after its last key.

---

# Part 1 (music: BEGIN.XM)

A picture stands still at first (`comein3.jpg`); the music starts at 14.79 s. This first picture was not compared with the original.

## Scene 1: the kid and the credits (14.9 to 44.2 s)

A kid with a small pet kneels in the desert, and the camera comes closer from far away. Three credit pictures appear one after the other.

**The credits** are full-screen pictures of 24 bits, laid over the finished 3D picture. Where a credit picture is pure green, the 3D stays as it is; elsewhere each pixel fades from the 3D to the credit picture
and back. The level runs 0 → 255 → 0, 2 steps per tick, and the mixing uses two tables of 256 x 256 bytes: "value * level" and "value * (256 - level)". At load time
the green value of the empty pixels is changed to a marker (0xc1), so the inner loop tests one byte. Port: `creditImages.js`, `creditFade.js`, `colour.js`. Exact: 251 of 251 pictures
of the fade.

**The title** (from 35.3 s) consists of 9,569 dots. A picture of 256x128 pixels, `tribes.pic`, says where they are: each becomes a particle in front of the scene. Each dot is drawn as a small 3x3 sprite whose colour comes
from a table of 111 steps, and is *added* to the picture, so the dense parts glow. The dots drift, each with a speed from a table of random numbers. They have positions in
the 3D world and are seen by the moving camera; the depth of all meshes is raised by 10000 for this effect, so that the dots come out in front. Port: `particles.js`, `billboard.js`. Exact: 584 of 584 pictures.

## Scene 2: ships overhead (44.2 to 61.5 s)

The kid looks up with the pet on a shoulder, and a ship passes. One camera, 31 meshes. The script calls it "boats on head". Exact: 113 of 115 pictures.

## Scene 3: three ships (62.0 to 70.7 s)

Three sailing ships fly side by side over the desert. This was the first scene where whole objects turn, and it exposed two swapped arguments in the port's rotation code. Exact: 9 of 9 pictures.

## Scene 4: what the gafoo sees (70.9 to 87.7 s)

Four cameras: a slow pan over the rocks (the script says "GAFFO VISION"), the ships coming out from behind a rock, a move to the creature, and the ships again. Exact: 344 of 352 pictures.

## Scene 5: the hunt (87.9 to 130.2 s)

The gafoo runs. On one of the ships a woman in dark glasses waits with a gun and raises it. Eight cameras cut between runner and hunter; the creature's gallop comes from keys on its many parts, with the parent
mechanism described above. Exact: 236 of 236 pictures.

## Scene 6: the meeting (130.4 to 197.0 s)

The biggest scene of the first part, with 97 meshes. The gafoo stops, the hunter lowers the gun, the ships halt, and the camera circles the kid. Two effects interrupt it. Exact: 632 of 647 pictures. One
of the others is different in all pixels, and we do not know why; the rest differ in 41 pixels at most.

### The tattoo (152.8 s)

The camera is behind the kid, and a round tattoo appears on the bare back. The script calls this `TatooMorph`, but no shape changes. There are two textures of the kid's body, without
and with the tattoo (`kidbody3.jpg`, `kidbody2.jpg`), and the engine mixes them in the texture's own memory, a bit further for each picture. The 3D code then draws the kid as always.

It is the same routine (0x1159c0) as for the full-screen fades. That is why it changes 64,000 pixels, a screenful, of the texture's 65,536: the last rows keep the old picture. Port: `tatooMorph` in `web/js/live.js`,
`pageblend.js`. Exact in the captured pictures during and after the change.

### Depth of field (170.4 to 188.2 s)

Kid and hunter are seen together. First everything is sharp, then only the kid, then only the hunter, and a sentence is written over it: "Let me see thru your eyes!", "I got people inside!".

A processor of 1997 could not blur a 3D scene for real, and the demo does not try. It shows three finished pictures (`kag_p1.raw`, `kag_p2.raw`, `kag_p3.raw`) with different focus and fades from one to the next, one level per tick. The texts
are two more pictures laid on top. The script regrets the join: "the first picture Normal shouldn't be shown". Port: `dof.js`. Ten pictures were compared, all exact.

## The eye tunnel (197.1 to 199.6 s)

The film moves into the hunter's eye. It is a single mesh with one photograph on it, `EYE2.JPG`, in perspective, and the camera moves through it. At the same time the picture fades to black with the first quarter of a cosine:
level = 255 * cos(0.006 * tick). Then the last, nearly black picture stays until the next scene; the original does nothing there either. Port: `pageblend.js`. Exact: 62 of 67 pictures; the others differ in 41 pixels at most.

## The people inside (201.6 to 252.2 s)

Figures without any texture move on black and leave trails that grow towards the viewer. On the beat a golden picture of a woman with spread hands flashes up.

**The trail.** Each new picture is mixed half and half with the previous *result*, and that is fetched 10 % enlarged. An old picture thus gets larger and darker with each step until it is gone. The enlargement is a table with one entry
per pixel, computed once.

**The flashes** come from the music. The XM's patterns contain a special command (effect W), 100 times. Parameter 1 puts `yellohnd.jpg` behind the figures instead of black and hides 15 of the meshes; parameter 2 undoes it two rows later.
The trail mixes the flash into the following pictures as well.

**The hands.** From 227.4 s the scene fades slowly into a picture of two hands (`handy0.jpg`), and at 244.8 s `handy1.jpg` replaces it. Then the first part ends.

The trail depends on the speed of the machine: the more pictures per second, the shorter it lasts. The port puts only every fifth picture into it, which keeps the length seen in the emulator's run. That is our choice; a fast PC shows a much
shorter trail. The times of the flashes are measured in the emulator. Port: `eyepeopclock.js`, `web/js/data/xmsync.js`, `pageblend.js`. Exact: 521 of 521 pictures.

**Jumping into a trail** seems to need every picture since the scene's start. But colours have only 5 or 6 bits per channel, so the past disappears completely after a while. The port draws the last 24 to 64 steps twice, once starting from a black and
once from a white screen. When both give the same picture, any other past would have given it too.

---

# Part 2 (music: ALEX.XM)

The second part has its own script, `SCRIPT2.UNR`, and its own music. In the port it starts at 252.24 s; times below count from there. The original loads files at this point, and how long that took was not measured.

![The kid in the desert, with the tattoo on the chest](figures/screenshots/2.webp)

## Travel (0 to 12.7 s)

The camera rushes over dunes, rock arches and volcanoes, past the running gafoo. 41 meshes, one camera. Exact: 145 of 145 pictures.

## The city and the temple (scene7, 12.7 to 147.9 s)

The longest scene, with 15 cameras in its file. The kid stands in the desert, then comes a city with golden domes; the camera rises to the temple and goes inside. City and temple are in one scene file. The script hides one and shows the other
by name (`HideObjects CTY`, `UnhideObjects TPL`).

![Inside the temple: a flare with its trail of dots, and the kid](figures/screenshots/4.webp)

**The flares.** Nine lights move between the pillars, on paths that repeat every 240 time units. Each is drawn as a glow: one small picture (`FLARE1.UNR`), scaled by distance and coloured through a table made for that light, added to the screen with each colour stopping at its maximum. Flares are
sorted with the triangles, so a pillar can hide them. Port: `flare.js`.

**The trails.** Each flare leaves coloured dots behind. It is the particle system of the title again, now with births: a flare emits dots all the time at the place where it is, each with a random speed and a life of 90 to 110
time units. They sink slowly, and their colour goes from bright to dark in the last 75 units. Port: `trails.js`, `particles.js`.

The positions of single dots cannot be compared with "the" original. They depend on random numbers the first part has used up, and on how many pictures the machine drew. With the state of the emulator's run put in, the port is
exact: 1807 of 1807 pictures. The player creates dots 50 times a second (our choice).

## The well (scene8, 147.9 to 197.0 s)

The script calls it "the well": the kid in the dark, coming up to a big mask and through it. This is the one scene that uses light per vertex: a corner gets brighter the closer a light is, which needs 1/distance, for which the engine has a
[fast 1/sqrt](WRITEUP-asm.md#7-one-over-square-root-from-128-bytes-0x15ac3e).

The scene never clears the screen. Where the walls do not quite meet, older pictures show through. The port therefore has to know what was drawn there before, and after a jump it looks back for the last picture that
painted those pixels. Exact: 714 of 714 pictures in the emulator's order; in the first half second of the player's own run up to 2809 pixels differ, because scene7's last picture is not the same.

From 186.8 s the scene fades into a painting (`ethno.rgb`):

![The painting at the end of the well scene](figures/screenshots/3.webp)

## The girl (197.0 to 233.3 s)

A figure with zebra stripes moves on black, and seven flares fly around it like worms with trails of dots. At the end the picture fades to black. 15 meshes. Exact: 411 of 411 pictures.

The speed is a slip in the script, by our reading. It asks for 40 time units per second, but an extra `Play` line in the temple scene shifts the queue of speeds by one, and the girl gets the well's 70. The port
follows the original (`part2clock.js`).

## Out of the canyon (scene9, 233.3 to 270.2 s)

One ship leaves a dark canyon, and three more cameras follow it. In the last one a tangle of roots stands in the sky, and "To be continued..." is laid over the picture. Exact: 529 of 529 pictures.

## The cast (creds, 270.2 to 310.2 s)

"Starring Jak & his Szczepan", "Starring the Gafoo", "Starring Wild Wina": three cameras, each with one of the figures on a dark background and a text picture on top (`endjak.raw`, `endgaf.raw`, `endgrl.raw`). Exact: 889 of 889 pictures.

## The last credits (310.2 to 356.3 s)

Finished pictures (`end0.jpg`, `end1`, `end2`, `end3` and `end6`) fade in from black and out again, with the same two-table routine as before. No 3D. All fade steps are exact.

---

# How exact is it all?

The figures above come from two kinds of test:

- **Part 1**: the original ran in short stretches on an emulated machine fast enough to keep up. The port drew the same pictures in the same order.
- **Part 2**: every picture of two emulator runs, 4495 in the 3D scenes, was drawn again at the run's camera times. All are equal. These runs jumped over part 1, so there is no
  recording of the whole demo in one go.

The player chooses its own times for the pictures (70 a second, no loading). Where such a picture falls on the same camera and time as a captured one, they are nearly always equal; the README has the table.

**Not exact, or not known:**

- When each picture is shown is derived from script and code, not measured on a real PC.
- The dots in the temple and girl scenes are in other places than in any capture.
- The music is played by libopenmpt, not by the original's player, and nobody has listened to the result.
- The browser tests ran in Firefox only.

Not everything in the engine is in the film. It can also bend a mesh from one shape into another (0x12fbb8), choose smaller textures for distant surfaces, and look a texture up by the direction a
surface faces, the usual way to fake reflections. No scene uses any of these.
