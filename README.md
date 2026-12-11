# Tribes (Melon Dezign & Pulse) - reverse engineering / web port (in progress)

> **Change of approach (2026-12-03):** a static recompile is not accepted as the port - it is a mechanical translation of
> the machine code. The recompile in `re/rc/` stays as an offline reference; the web port is readable JavaScript written
> per effect.

DOS4GW (Watcom) demo, 320x200 16-bit, USS XM player, 3D scenes driven by `SCRIPT.UNR` (XM order/row timeline).
Originals (`Tribes.exe`, `TRIBES.TP7`, NFOs) are untouched and git-ignored. The player shows 4:3, pause, seek.

## Status

Not playable yet, and nothing in the renderer draws a scene from scratch. The readable port has the data layer (archive,
packing, textures, UEXP scenes, fill), the renderer from a polygon list down to the pixels (clip, dispatch, fan, row
walk, all four pixel loops, flat fill, colour pass), the whole-frame composition, the timeline/player, and the animation
chain (class table 0x12db5f, mesh animation 0x130434, object phase 0x130018 / 0x13083c) with the original's
function-pointer dispatch, and the fill is complete: the quaternion chaining (0x12f2f0) and the position keys' spline
tangents (0x130bd8) are ported too, and so is the camera 0x1312d4. What is still missing: the scene walk 0x132606's
per-object transforms and lights (the display lists are still the capture's) and the rest of the scene build that would
let a frame be drawn from the archive alone.

## What is exact (measured, never extrapolated)

Each number is a bit-for-bit comparison against the emulator or a standalone oracle; the command is the test's.

| module | scope | measured |
|---|---|---|
| `data/tp7.js`, `lz.js`, `arith.js` | archive chain, LZSS 0x11db00, arithmetic coder 0x11dc41 | 95 entries; **32/32 decodable exact** (18 LZSS, 5 stored, 9 arithmetic), 0 bytes differ |
| `data/jpeg.js`, `png.js` | the texture decoders (IJG libjpeg 6a, libpng/zlib paths) | **63/63 textures exact in RGB**, 0 bytes differ |
| `data/exp.js` | UEXP parser 0x12b7a0 and the loader transforms | **14/14 EXP entries exact**; matrices 10480/10480, vertices 94338/94338, UVs 59616/59616, turn keys 20840/20840, object rot/pos keys 2960/2960 and 1536/1536 |
| `data/scenefill.js` | the object fill 0x12b900..0x12c568 | SCENE1 40977 values, **0 differ**; SCENE1..6 400786 values, **1 differ** (SCENE6 mesh 47 `vert7[0]`, one float32 ulp) |
| `data/scenefill.js` chaining | 0x134894 cumulative products + 0x12f2f0 control quaternions | 6288 key floats: **6073 exact**, 215 differ - every one a control (+0x20/+0x30) within 2 ULP; the chained quaternions and the key times are exact |
| `data/scenefill.js` tangents | the position keys' spline pass 0x12d64c calling 0x130bd8 | SCENE1, 10 key slots / **130 floats: 128 exact**, 2 differ (one slot's in-tangent x and z, 1 ULP each - x87 extended precision) |
| `test-rebuild.mjs` | SCENE1 rebuilt from the archive, object phase at every flip's time | **30902 of 33488** matrix floats bit-exact over 300 flips, 2586 within 1..1278 ULP (1251 of them 1 ULP) |
| `render/anim.js` | 0x12f90c key search, 0x12f180 slerp, 0x134aa0 basis, 0x130fd0 position track | slerp **38/38**, key search **30/30 + 30/30**, basis **11/12** (the 12th is a documented 1-ULP case), track **156/156** + **40/40** forced |
| `render/matrix.js` | 0x1334dc/0x1339b0/0x133258/0x133298/0x13354c/0x133cd8/0x133ee4/0x133e50 and products 0x133b2c/0x1339f4 | **every case bit-exact**, both products on all 24 aliasing cases |
| `render/camera.js` | 0x1312d4: the four key tracks, the focals, the roll and the view matrix | **every stage bit-exact**: key search **39/39**; focals +0x38/+0x3c **18/18** and roll +0x40 **18/18** on the calls that run those blocks (21 of 39 have fraction <= 1e-4, the original's own guard); position +0x98 **39/39**; axis +0x128 **39/39**; matrix +0xa8 **39/39 calls 16/16, 624/624 floats, 0 ULP**, and the same with the captured pose fed to the tail alone |
| `render/instancing.js` | 0x14c3d0: the camera in the mesh's frame, the global view matrix 0x1c61b0, the light chain, the object handoff | **39 staged calls bit-exact**: camera in mesh frame **117/117 floats**, view matrix **624/624**, lights +0x20..+0x28 **234/234**; the cull 0x1414a4 is identified but not modelled (it drops 1 of the 40 captured calls, reported separately) |
| `render/libm.js` | x87 `fptan` (0x1313fe) on a double-double angle, the camera's focal curve | **1200/1200 correctly rounded** against a 70-digit Decimal reference (`Math.tan` 1159/1200), **5002/5009** agreeing with glibc's `tan` (the 7 are glibc's own last-bit cases) and **5009/5009** after the float32 store; the camera's 39 focals **39/39 bit-exact** |
| `render/project.js` | vertex stage 0x15a894..0x15aa97 | **158/158 vertices**, 0 differing values (5 behind-eye cases forced) |
| `render/edge.js` | span setup 0x14437e + coefficient block | **50 walks**, all 15 quantities exact (1/w, u/w, v/w, sort, gaps, 1/dy, t, crossing x, 6 coefficients) |
| `render/rowLoop.js` | row walk 0x14491a..0x1451a5 | **544/544 rows**; vt 30 tie-break frame **57/57** |
| `render/span.js` | pixel loops 0x145276 / 0x145308 / 0x145364 / 0x145eb7 | pixels 92750/92750, addresses 92750/92750, accumulators 88310/88310 |
| `render/frame.js` | whole frame in capture order | **64000/64000 pixels**, 0 differing |
| `render/walk.js` | projection constants, row table, light loop, 0x14c5b8 split, chain merge | lights **94/94**; 3 frames **1309 / 1307 / 1307 visits** in the same order; **1024/1024 chains** identical |
| `render/billboard.js` | 0x116ae4 | 3 frames, 9569 vertices, **8154 / 8154 / 8199 blits** identical |
| `render/objtable.js` | 0x15a824's depth/key/insert | 1200/1200 w, 400/400 depths and keys |
| `render/scene.js`, `objshade.js` | 0x15a824 + the material tails | kind 1 **174/174**, kind 3 **226/226**, forced kind 4 **120/120**, kind 2 **120/120**; the per-frame pass 0 keys and 0 chains differ |
| `render/modelmat.js` | 0x131157..0x131224 | **20/20** positions bit-exact on the forced-class capture (`model5.json`); the production has no class, so the block never runs unforced |
| `render/classanim.js` | 0x1300f8 / 0x12fa88 | **350/350 fields**, **1000/1000** 0x12fa88 calls |
| `render/morph.js` | 0x12fbb8 | 48 calls, **10368 values** bit-exact |
| `render/meshanim.js` | 0x130434 whole | **189 values, 0 differ** |
| `render/objphase.js` | 0x130018 + 0x13083c | **12 phases (16 stages) + 4 loads, 1944 values, 0 differ** |
| `render/classslot.js` | class table 0x12db5f + dispatch | **27/27** on SCENE1 |
| `test-objframes.mjs` | the object phase on the demo's flips | **1800 values, 0 differ** over **300 flips** (17.16..34.96 s) |
| `render/driver.js` | clock 0x119360, pending 0x119396, fade 0x11952c, the two passes | clock **120/120**, pending **120/120**, fade **77/77**, wiring **14/14** |
| `render/dispatch.js` | 10 drawing entries + insert 0x1325b4 | **11 frames, 0 differing** (the five unreachable entries forced) |
| `render/clip.js` | clipper 0x142370, 0x15a6f0, 0x14c7fc | 3 frames: 1452 lists, **0 differing** (records and rasteriser links) |
| `render/builder.js` | polygon dispatch 0x131f00, fan 0x142ddc, prep 0x131b00 | u/v **284/284**, fan **50/50** |
| `render/creditFade.js` | 0x11952c..0x119588 | **263/263** calls |
| `render/colour.js`, `fadeTables.js`, `creditImages.js` | 0x132e82, the two tables, the three sources | level-250 frame 5630/5630 stores and 58370/58370 skips; levels 172 and 150 also ALL EXACT; tables **131104/131104 bytes**; sources 192000/192000 each |
| `render/normals.js` | 0x13fa30..0x13fdda | matrix 512/512, vertices **1740/1740**, normals **1740/1740** |
| `render/flatsetup.js` | 0x142876 | 2231 runs, dst/count/scanline all equal, 0 differing |
| `render/objectkind.js` | kind switch 0x132afa, flat colour 0x131f8b | entry choice **935/935** calls; colours **218/218** |
| `data/script.js`, `xmtiming.js` | SCRIPT.UNR + BEGIN.XM order/row clock | 63 commands; music start 14.790 s (median over 385 sampled positions, residual ±0.02 s) |
| `tools/perf-span.mjs` | the ported span work vs the 40 ms budget | hot loops 0.81-1.05 ms (min), colour 0.23-0.30, whole triangle-to-pixels ~2.6 ms = **6-7 %** |

Reference harnesses: `re/animref.py`, `re/matref.py`, `re/projref.py`, `re/edgeref.py`, `re/rowref.py`, `re/fbwr.py`,
`re/lightref.py`, `re/chainref.py`, `re/partref.py`, `re/depthref.py`, `re/tailsref.py`, `re/classref.py`,
`re/objphase.py`, `re/drivref.py`, `re/dispref.py`, `re/clipref.py`, `re/creditref.py`, `re/dithref.py`, `re/tabprobe.py`,
`re/xfmref.py`, `re/fillref.py`, `re/modelref.py`. Most are Unicorn runs of the original (minutes each); the per-module
invocations are in `re/NOTES.md`.

## What is not exact, not ported, or not checked

- **The scene walk 0x132606** that feeds the dispatch is not ported: the display lists (which objects, their vertex
  records) still come from the capture. `objectkind.js` ports its decisions, `walk.js` its lights and chains.
- **No frame is drawn from the archive alone, but the chain is now complete down to the last transform.**
  `render/instancing.js` ports 0x14c3d0, the per-mesh stage the walk calls once per 0x358 record: the camera moved into
  the mesh's frame (its 4x3 at +0x2a8, rows + translation, summed in double-double), the global view matrix at 0x1c61b0
  (mesh+0x268 . camera+0xa8), the light chain re-transformed to +0x20..+0x28, and the handoff to the object stage
  0x15a824 (base +0x18, end = base + 60*count, bias to 0x196c8c). Against `re/instref.py`'s 40 captured calls, the 39 that
  reach the object stage are bit-exact in all three outputs. What is still missing before a drawn frame: the **cull
  0x1414a4** (it transforms the mesh's eight +0x50 box corners with 0x11a75c, keeps the min/max at +0xb0..+0xc4 and ANDs
  0x14c940's screen test over the eight, dropping the mesh when all eight fail - read, not ported, and one of the 40
  captured calls is dropped by it), the **material/texture binding** and the eleven begin-frame resets. The player
  therefore still paints the frames the port has proved exact; the camera is exact and the per-mesh transforms are too,
  but nothing calls them from the player yet.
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
  component multiplies by the 64-bit weight while the other two reload the narrowed one (visible as x-only 1-ULP
  differences); and the axis is `float32(d) * (1/len)` with the length built from `d * float32(d)` terms. The
  interpolated A/B Hermite is still only checked at the keys (their fraction is 0 on every captured call, so the
  between-keys path is not measured). The per-camera dispatch (five 0x138-byte records per scene frame) is not wired
  into the player yet.
- **The chaining pass is ported, but its control quaternions are 1-2 ULP off.** `test-fillkeys` compares every key
  array after the pass against `re/fillkeys.py`: the cumulative products are exact, and 215 of 6288 compared floats
  differ, all of them control quaternion components within 2 ULP. The original evaluates the `+0x20` and `+0x30`
  controls through two separate code paths (they differ from each other by an ULP in the captured data); the port
  computes one and stores it in both, and its log/exp blend rounds once where x87 keeps 64 bits.
- **A rebuilt scene's poses are exact for one object and 1-2 ULP off for the rest.** `test-rebuild` builds SCENE1 from
  the archive alone and runs the object phase at each flip's time: **30902 of 33488** matrix floats are bit-exact, and
  the other 2586 are 1 ULP (1251), 2-11 ULP (1560) or, in 8 cases out of 33488, up to 1278 ULP on a value of 1.2e-5.
  The residual comes from the arithmetic, not the data: the control quaternions (2 ULP, above), the tangent pass and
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
- `driver.js`'s fade mirror (`0x1fe - level`) and clamp are **not** ported: the original hands 0x132e82 for captured
  frames above 0xff, which the listing's arithmetic does not produce; that tail is read, not measured.
- `objphase.py`'s flip dump is capped (128 meshes / 64 objects / 128 slots). Only scene 1's frames were captured.
- **The browser player still paints the verified frames only.** It does not run the live frame loop: it has neither the
  scene's tick origin (the driver's `t = tick*(rate*0.01)`) nor a scene draw. The loop is wired in `driver.js` and run
  on the archive's scene 1 by `test-classslot.mjs`/`test-wiring.mjs`.
- Audio, the title/credits sequences' own draws, and Chrome were never run; headless checks use snap Firefox over
  WebDriver BiDi. `perf-span.mjs` is node, not a browser.

## Reproduce

```sh
# archive + decoders, textures, scenes, fill (no demo boot for the first three)
node web/tools/test-data.mjs && node web/tools/test-tex.mjs && node web/tools/test-exp.mjs
node web/tools/test-fill.mjs /tmp/tribes-agent/fills5.json
node web/tools/test-fillkeys.mjs /tmp/tribes-agent/fillkeys.json   # the chaining pass, after 0x12db5f's hook
node web/tools/test-tangents.mjs /tmp/tribes-agent/tangents.json   # the tangent pass, right after 0x12d85a
~/venv/bin/python -I re/fptanref.py /tmp/tribes-agent/fptan-ref.json && node web/tools/test-fptan.mjs  # the x87 fptan
node web/tools/test-rebuild.mjs /tmp/tribes-agent/objframes.json   # archive alone vs the flips (see "not exact")

# animation chain on the archive's own scene
~/venv/bin/python -I re/tangentref.py 32 /tmp/tribes-agent/tangents.json   # the tangent pass + its constants
~/venv/bin/python -I re/camwalk.py 22 /tmp/tribes-agent/camwalk.json 40     # the camera record, before and after each call
~/venv/bin/python -I re/camtrack.py 22 /tmp/tribes-agent/camtrack.json 40   # the same, plus each track's value as it is computed
node re/camtracks.mjs                                                     # the tracks' roles vs that dump (needs its file)
~/venv/bin/python -I re/cameraref.py 22 /tmp/tribes-agent/camref.json 40    # the four tracks' key pairs + the record after each call
node web/tools/test-camera.mjs                                            # the port vs that dump (needs its file)
~/venv/bin/python -I re/cammat.py 19 /tmp/tribes-agent/cammat.json 4        # the matrix tail stage by stage (axis, 3x3s, 3 products)
~/venv/bin/python -I re/camweights.py 18.6 /tmp/tribes-agent/camw5.json 40  # the C/D weights, sums and keys, read after their stores
~/venv/bin/python -I re/instref.py 24 /tmp/tribes-agent/inst2.json 40       # 0x14c3d0 in and out, per mesh
node web/tools/test-instancing.mjs /tmp/tribes-agent/inst2.json            # the per-mesh stage vs that dump
node web/tools/test-classslot.mjs /tmp/tribes-agent/classslot.json
node web/tools/test-wiring.mjs /tmp/tribes-agent/m2.json

# object phase: stage capture, then the golden flips
TIMES=1.3,4.7,9.9,2.5,6.1,11.4 ~/venv/bin/python -I re/objphase.py 18.0 /tmp/tribes-agent/objphase.json 14.0 12 4
node web/tools/test-objphase.mjs /tmp/tribes-agent/objphase.json
FLIPS=1 FLIP_FROM=14 FLIP_MAX=300 ~/venv/bin/python -I re/objphase.py 48.0 /tmp/tribes-agent/objframes.json 14.0 12 8
node web/tools/test-objframes.mjs /tmp/tribes-agent/objframes.json

# renderer
node web/tools/test-mat.mjs && node web/tools/test-inv.mjs && node web/tools/test-anim.mjs
node web/tools/test-meshanim.mjs /tmp/tribes-agent/m3.json && node web/tools/test-modelmat.mjs /tmp/tribes-agent/model5.json
node web/tools/test-proj.mjs && node web/tools/test-edge.mjs && node web/tools/test-rows.mjs
node web/tools/test-triangles.mjs && node web/tools/test-span.mjs && node web/tools/test-frame.mjs
node web/tools/test-dispatch.mjs CAPTURE && node web/tools/test-clip.mjs CAPTURE
node web/tools/test-driver.mjs /tmp/tribes-agent/driv.json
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
