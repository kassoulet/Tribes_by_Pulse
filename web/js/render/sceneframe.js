// tribesfi -- a whole frame drawn from the archive: the scene records in, pixels out.
//
// This is the glue the earlier modules were checked one at a time, now in the order 0x132606 runs them:
//
//   1. frameMeshes (meshanim.js, 0x130434) advances every mesh record to the frame's time - the basis, the position
//      and the matrix +0x268 the per-mesh stage composes with.
//   2. the camera (camera.js, 0x1312d4) is evaluated at the same time; its focals and view matrix are the frame's
//      projection block (0x1c61b0 and 0x1a13f4..).
//   3. per mesh, meshStage (instancing.js, 0x14c3d0) puts the camera in the mesh's frame, builds the view matrix
//      mesh+0x268 . camera+0xa8, culls the mesh's box, and moves the light chain into it.
//   4. per mesh, addObjectNode (scene.js, 0x15a824) runs over the mesh's 0x3c triangle records (objectlist.js, the
//      fill's own list): the plane test, the vertex pass, the material's tail, the depth and the bucket insert.  One
//      node table (objtable.js) collects every mesh's inserts, exactly as 0x1c2c30 does.
//   5. bucketSplit (walk.js, 0x14c5b8) then chainWalk (0x132a73) give the frame's drawing order.
//   6. each node is handed to its drawing entry (dispatch.js, 0x131f80..0x132518): the list is the 0x3c object
//      record (flags +0x04, level +0x08, stamp +0x20, the three vertex pointers +0x30..+0x38), and the entry's
//      *context* - the record at [obj] - is the material, whose +0x6c is the kind and +0x10 the palette pointer the
//      walk's switch reads (0x132afa..0x132b56).
//   7. the rasteriser the entry picked takes the three records: the affine triangle 0x1438da (affine.js +
//      span.js's byte-texture span) for the textured kind-3 materials, the flat fill 0x142876 (flatsetup.js) for
//      the kind-1 ones.
//
// What is still not modelled, and is counted and reported rather than guessed:
//   * the perspective entries 0x132118 / 0x145386 and the 0x142e32 raster (mode byte 1): their pixels are skipped;
//   * the sprite / 0x1494e2 / 0x14b6e6 families (kinds 2, 0x12, 0x23, 0x24), which scene 1 does not use;
//   * the light and particle node streams (chainWalk's list side), passed in empty here;
//   * the texture binding's 16-bit and mip branches (mattex.js), so a material bound through them has no table.
//
// Measured once the scene is rebuilt from the archive, the numbers this frame is worth are in
// web/tools/sceneframe.mjs's report; the README says which of them are bit-exact against a capture and which are not.

import { frameMeshes } from './meshanim.js';
import { meshStage } from './instancing.js';
import { addObjectNode } from './scene.js';
import { clearObjectTable, insertObjectNode } from './objtable.js';
import { bucketSplit, chainWalk, NEAR_320x200, particleNode, insertNode } from './walk.js';
import { entryFor } from './objectkind.js';
import { dispatch, RASTER } from './dispatch.js';
import { projectVertex, V, VIEW_320x200 } from './project.js';
import { affineSetup, affineRows } from './affine.js';
import { flatRuns, BIAS_16 as FLAT_BIAS } from './flatsetup.js';
import { drawAffineByteSpan, drawBlockImmediate, fillRun } from './span.js';
import { fadePage } from './colour.js';
import { drawLitTriangle, drawGouraudTriangle } from './littexture.js';
import { prepAttributes } from './builder.js';
import { drawTriangle } from './rowLoop.js';
import { drawBillboard } from './billboard.js';
import { flareNodes, drawFlare } from './flare.js';

/** 0x1c3c34: the node arena.  Its absolute address is irrelevant here (the nodes are objects), but the sink keeps the
 *  same counter the original advances, so the report can show the arena's size. */
export const NODE_ARENA = 0x1c3c34;

const LEVEL = 0x44 >> 2;                        // the vertex record's light level, kind 2 only (objshade.js)

/**
 * What every frame of a scene needs from its triangle lists, collected once: the triangles by node payload, their three
 * records in pointer order, and the shared vertex slots.
 *
 * The original's list pointers run [obj+0x30], [obj+0x34], [obj+0x38] = file vertices 0, 1, 2; objectlist.js keeps
 * obj.records in the order the w accumulator reads them (0x38, 0x34, 0x30), so `inOrder` puts them back: the fan of a
 * clipped polygon uses vertex 0 as its hub, and a reversed list gives a different triangulation.
 */
function drawListOf(scene) {
  if (scene.drawList) return scene.drawList;
  const byPtr = [], records = [], slots = new Set();
  for (const mesh of scene.meshes) for (const obj of mesh.triangles) {
    byPtr[obj.ptr] = obj;
    obj.inOrder = [obj.records[2], obj.records[1], obj.records[0]];
    obj.uvInOrder = obj.inOrder.map((r) => r.u || null);
    for (const r of obj.records) {
      records.push(r);
      const f = new Float32Array(24);
      f.ints = new Int32Array(f.buffer);
      r.slot ||= { f32: null };
      r.slot.f32 ||= f;
      r.slot.xyz = r.xyz;
      slots.add(r.slot);
    }
  }
  return (scene.drawList = { byPtr, records, slots: [...slots] });
}

/** Every frame re-projects the vertices (the original's stamp [0x1a13ec] moves by 4 each frame, walk.js): clear the shared
 *  vertex records, and the light levels, which carry the same stamp. */
function startFrame({ records, slots }) {
  for (const { f32, xyz } of slots) {
    f32.fill(0);
    f32[V.x] = xyz[0]; f32[V.y] = xyz[1]; f32[V.z] = xyz[2];
  }
  for (const r of records) r.stamp48 = -1;
}

/** The 16-bit record view the entries read, built from the objectlist record's own three vertices.  The Float32Array
 *  lives on the mesh vertex's slot, shared by every triangle that names that vertex, and is projected once per frame
 *  (stamp skip like 0x15a89e).  The clipper writes survivors' screen position back into those records in place
 *  (0x14c7fc), so the shared array is what later triangles of the same frame see. */
function vertexRecord(rec) {
  const f = rec.slot.f32;
  f[V.uvU] = rec.u ? rec.u[0] : 0; f[V.uvV] = rec.u ? rec.u[1] : 0;
  f[LEVEL] = rec.at44;
  return f;
}

/**
 * One frame.  `out` is the Uint16Array drawing buffer (320x200 by default); `scene` is buildScene's result (the meshes
 * carry their 0x3c triangle lists); `cam` is a camera record from scenekeys.js's sceneCamera, already evaluated (or
 * evaluable) at `time`; `materials` is the bound array (mattex.js `bindMaterials`) in the fill's order.
 *
 * opts: { time, width, height, stride, stamp, lights, depth: { base, bias, scale }, normalScale, normalBias,
 *         clear: the 16-bit value the buffer starts at (null: keep the page as it is),
 *         background: a 320x200 picture copied into the page instead of the clear,
 *         fade: { src, tab, t1Off, level } - the driver's colour pass 0x132e82 (colour.js fadePage) after the walk,
 *               with the active credit picture and the fade level; skipped when absent }
 * Returns the per-frame statistics, including which entries were drawn and how many pixels each painted.
 */
export function renderSceneFrame(out, scene, cam, materials, opts) {
  const width = opts.width ?? 320, height = opts.height ?? 200, stride = opts.stride ?? 320;
  const stamp = opts.stamp ?? 4;
  const time = opts.time ?? 0;
  const lights = opts.lights ?? [];
  const depth = opts.depth ?? { base: 0, bias: 0, scale: 200 };
  if (opts.background) out.set(opts.background);   // the eyepeop driver's yellohnd copy (0x118c36) instead of a clear
  else if (opts.clear !== null) out.fill(opts.clear ?? 0);   // clear: null keeps the page (0x132608 with edx = 0)

  const updatedMeshes = frameMeshes(scene.meshes, time);
  // the camera writes +0x38/+0x3c only on a call whose field-of-view track has a fraction above 1e-4 (0x131317); the
  // scene-1 records carry a *one-key* fov track, so the demo keeps the focals the frame context was born with.  Those
  // are the 320x200 pair project.js documents.  A camera that has evaluated them is used as it stands.
  if (!Number.isFinite(cam.focalX) || !Number.isFinite(cam.focalY)) {
    cam.focalX = VIEW_320x200.focalX;
    cam.focalY = VIEW_320x200.focalY;
  }
  const view = { focalX: cam.focalX, focalY: cam.focalY, centreX: width / 2, centreY: height / 2, near: NEAR_320x200,
                 maxX: width - 0.5, maxY: height - 0.5 };
  const clip = { focalX: view.focalX, focalY: view.focalY, x: width / 2, y: height / 2, near: NEAR_320x200 };

  // the row table 0x132652 builds: one byte address per scanline, at the buffer's own base (0 here)
  const rows = new Array(height);
  for (let i = 0; i < height; i++) rows[i] = 2 * i * stride;

  const sink = clearObjectTable(NODE_ARENA);
  sink.inserted = [];

  const stats = { time, meshes: scene.meshes.length, staged: 0, culled: 0, objects: 0, inserted: 0, walked: 0,
                  drawn: 0, entries: {}, unsupported: 0, rows: 0, pixels: 0, paths: {}, clipped: 0, maxWidth: 0 };

  const depthBias = depth.bias || 0;
  const scratch = new Float32Array(24);
  const drawList = drawListOf(scene), { byPtr } = drawList;
  startFrame(drawList);
  for (const mesh of scene.meshes) {
    const stage = meshStage(mesh, { position: cam.position, matrix: cam.matrix }, lights, clip);
    if (!stage) { stats.culled++; continue; }
    if (stage.culled) { stats.culled++; continue; }
    stats.staged++;
    const meshDepth = { ...depth, bias: Math.fround(depthBias + (mesh.at0 || 0)) };
    const frame = { matrix: stage.view, view, camera: stage.cam, lights: stage.lights, stamp, arena: NODE_ARENA, depth: meshDepth,
                    vertexOf: (rec) => { projectVertex(rec.slot.f32, 0, stage.view, view, stamp); return rec.slot.f32; } };
    for (const obj of mesh.triangles) {
      obj.config.normalScale = opts.normalScale ?? 127;
      obj.config.normalBias = opts.normalBias ?? 128;
      if (obj.kind === 2) {                          // the type 2 tail's scale, bias and clamp, set by the texture binding
        const { c9d, ca1, ca5 } = materials[obj.mat];
        Object.assign(obj.config, { c9d, ca1, ca5 });
      }
      obj.lights = stage.lights;
      obj.matrix = stage.view;
      obj.stamp = stamp;
      stats.objects++;
      if (addObjectNode(sink, obj, frame, scratch)) stats.inserted++;
    }
  }

  const buckets = bucketSplit(sink.heads);
  // the walk's view of a node (0x132ae7..0x132afd): the payload is the 0x3c record, whose +0x20 is the stamp, whose
  // [0] is the material, and the material's +0x6c / +0x0 / +0x10 are the kind and the two words the switch tests
  for (let b = 0; b < buckets.length; b++) {
    for (let n = buckets[b]; n; n = n.chain) {
      const obj = byPtr[n.payload];
      const bind = obj ? materials[obj.mat] : null;
      n.context = { stamp: obj ? obj.stamp : -1, kind: obj ? obj.kind : 0,
                    at0: bind && bind.base ? 1 : 0, at10: bind && bind.palette ? 1 : 0 };
    }
  }

  let particleHead = null;
  // the lights' nodes go in before the particles' (0x13284f, 0x1329af); only the flares among them draw anything
  if (opts.flares) for (const node of flareNodes(opts.flares, time, cam, view, { depthBias, depthScale: depth.scale }))
    particleHead = insertNode(particleHead, node);
  for (const rec of opts.particles || []) {
    const node = particleNode(rec, { matrix: cam.matrix }, { depthBias, depthScale: depth.scale });
    particleHead = insertNode(particleHead, node);
  }
  const billFrame = { width, height, stride, matrix: cam.matrix };
  stats.particles = (opts.particles || []).length;
  stats.billboardBlits = 0;

  const entryCounts = new Map();
  chainWalk(buckets, particleHead, stamp, (ev) => {
    if (ev.kind === 'list') {
      if (ev.node && ev.node.kind === 2) {
        const r = drawBillboard(out, billFrame, view, ev.node.object, rows, NEAR_320x200);
        stats.billboardBlits += r.blits;
        stats.pixels += r.painted;
      } else if (ev.node && ev.node.kind === 1) {
        stats.pixels += drawFlare(out, ev.node, opts.flareTexture, width, height, stride);
      }
      return;
    }
    if (ev.kind !== 'object') return;
    stats.walked++;
    if (!ev.drawn) return;
    const obj = byPtr[ev.node.payload];
    if (!obj) return;
    const entry = ev.entry;
    if (!entry) { stats.unsupported++; return; }
    entryCounts.set(entry, (entryCounts.get(entry) || 0) + 1);

    const bind = materials[obj.mat];
    if (!bind) { stats.unsupported++; return; }
    const chosen = entry;
    const list = {
      flags: obj.flags || 0,
      level: obj.at8 || 0,
      verts: obj.inOrder.map(vertexRecord),
      uv: obj.uvInOrder,
    };
    const ctx = { flags6b: obj.b6b, mode6d: bind.mode6d || 0, depth: 0,
                  colourTable: bind.table || null, view };
    let calls;
    try {
      calls = dispatch(chosen, list, ctx);
    } catch (e) {
      stats.unsupported++;
      return;
    }
    stats.drawn++;
    for (const call of calls) {
      if (call.raster === RASTER.FLAT) {
        const runs = flatRuns(call.tri.map((r) => ({ x: r[V.sx], y: r[V.sy] })),
                              { rowTable: rows, stride: 2 * stride, colour: call.colour & 0xffff,
                                bias: FLAT_BIAS });
        for (const run of runs) {
          fillRun(out, { px: (run.dst >>> 1), align2: (run.dst & 2) !== 0 }, run.count, call.colour & 0xffff);
          stats.pixels += run.count;
        }
      } else if ((call.raster === RASTER.AFFINE || call.raster === RASTER.PERSP2) && bind.base) {
        // 0x1438da (byte texel + palette) and 0x145386 (16-bit table, with the mip block) are the same affine routine
        // (affine.js).  0x145386 is the one a 16-bit kind-3 material gets from 0x132118 when [material+0x6b] bit 4 is
        // clear - SKY and the kid's textured parts - so it must not go through the perspective walk (rowLoop).  The
        // builder 0x131b00's wrap/nudge/scale runs first, as for every rasteriser.
        const prepped = prepAttributes(call.tri.map((r) => ({ u: r[V.uvU], v: r[V.uvV] })), obj.b6b,
                                       bind.su ?? 1, bind.sv ?? 1);
        const vtx = call.tri.map((r, k) => ({ x: r[V.sx], y: r[V.sy], u: prepped.u[k], v: prepped.v[k] }));
        const setup = affineSetup(vtx[0], vtx[1], vtx[2], { tables: [bind.base], mips: false }, { mipmapped: false });
        stats.paths[setup.path] = (stats.paths[setup.path] || 0) + 1;
        if (setup.path !== 'rows') continue;
        const painted = affineRows(setup, rows);
        const step = setup.steps;
        for (const r of painted) {
          const px = (r.addr >>> 1) + r.left;
          const acc = { u: r.u.step, uc: r.u.integer, v: r.v.step, vc: r.v.integer,
                        du: step.du, duc: step.duc, dv: step.dv, dvc: step.dvc };
          if (bind.base instanceof Uint8Array) {
            // 0x144346: a byte texel through the 256-entry palette, walked right to left
            drawAffineByteSpan(out, { px: px + r.width }, { ...acc, x0: -r.width }, bind.base, bind.palette);
          } else {
            // 0x145eb7: a 16-bit texel straight from the table
            drawBlockImmediate(out, { base: px, x: 0 }, acc, bind.base, r.width);
          }
          stats.rows++;
          stats.pixels += r.width;
          if (r.width > stats.maxWidth) stats.maxWidth = r.width;
        }
      } else if (call.raster === RASTER.E149FA6 && bind.litTable) {
        const prepped = prepAttributes(call.tri.map((r) => ({ u: r[V.uvU], v: r[V.uvV] })), obj.b6b,
                                       bind.su ?? 1, bind.sv ?? 1);
        const vtx = call.tri.map((r, k) => ({ x: r[V.sx], y: r[V.sy], u: prepped.u[k], v: prepped.v[k], level: r[LEVEL] }));
        stats.pixels += drawLitTriangle(out, vtx, bind.base, bind.litTable, rows);
      } else if (call.raster === RASTER.SPRITE && bind.gouraudTable) {
        const vtx = call.tri.map((r) => ({ x: r[V.sx], y: r[V.sy], level: r[LEVEL] }));
        stats.pixels += drawGouraudTriangle(out, vtx, bind.gouraudTable, rows);
      } else if (call.raster === RASTER.PERSP && bind.base instanceof Uint16Array) {
        // 0x131b00 hands the rasteriser the wrapped u/v, then 0x14437e divides by w and walks the triangle.  The
        // 16-bit texel table is the material's own base ([material+0]), and the u/v scale is +0xb1 / +0xb5.
        const prepped = prepAttributes(call.tri.map((r) => ({ u: r[V.uvU], v: r[V.uvV] })), obj.b6b,
                                       bind.su ?? 1, bind.sv ?? 1);
        const vtx = call.tri.map((r, k) => ({ x: r[V.sx], y: r[V.sy], w: r[V.w], u: prepped.u[k], v: prepped.v[k] }));
        const walk = drawTriangle(out, vtx[0], vtx[1], vtx[2], rows, bind.base);
        stats.rows += walk.rows.length;
        stats.pixels += walk.painted;
      } else {
        stats.unsupported++;
      }
    }
  });

  if (opts.fade) fadePage(out, opts.fade.src, opts.fade.tab, opts.fade.t1Off, opts.fade.level, width * height);

  for (const [entry, n] of entryCounts) stats.entries[entry.toString(16)] = n;
  stats.nodes = sink.inserted.length;
  stats.arena = sink.next - NODE_ARENA;
  stats.meshUpdates = updatedMeshes;
  return stats;
}
