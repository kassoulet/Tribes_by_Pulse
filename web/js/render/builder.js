// tribesfi -- the drawing-prep every polygon goes through (0x131b00) and the fan split that feeds it (0x142ddc).
//
// This is the front end of the renderer's polygon dispatch: the region 0x131f00..0x132600 holds eleven entry points,
// one per kind of object, and each of them picks a rasteriser, walks the object's polygon list and calls 0x131b00 with
// the three vertex records that make up one triangle.  0x131b00 then prepares those three records, calls the
// rasteriser through the register the caller set up (eax = first vertex, edx = second, ebx = third, ecx = material),
// and puts back what it changed.
//
// What it changes, and what is mirrored here (`prepAttributes`):
//
//   +0x2c u, +0x30 v    texture coordinates.  Each of the six is *wrapped* into [0,255): if it is >= 255.0 (0x1910ec)
//                       the *copy* the prep keeps gets 255.0 subtracted (0x1910f0).  The records themselves are not
//                       wrapped - only the copies are, and they are what the 2D path below uses.
//   the degeneracy tests 0x131bf5..0x131c74: only when all three wrapped v's are equal does the block run, and then
//                       it compares the u's: if u_a == u_d, b's v loses 1.0 (0x1910f4); if u_a == u_b, d's v loses
//                       1.0; if u_b == u_d, a's v loses 1.0.  (Yes: the u comparisons nudge v, of the *other* vertex.)
//   the scale branch    if bit 3 of [context+0x6b] is set, each record's u is multiplied by [context+0xb1] and each
//                       v by [context+0xb5] for the duration of the rasteriser call (0x131c7e..0x131cd7), and all six
//                       are put back afterwards from the wrapped copies (0x131cea..0x131d26).  Without the bit nothing
//                       is put back, and a nudge stays in the record: see `prepTriangle`.
//
// All of it is float32 arithmetic on already-float32 record fields, so doubles here are exact.

export const V_WRAP = 255;          // 0x1910ec
export const V_WRAP_SUB = -255;     // 0x1910f0
export const V_NUDGE = -1;          // 0x1910f4

const f = Math.fround;

/// The wrap at 0x131b35..0x131bf1: 255.0 is subtracted from a coordinate that is at or above 255.0.  `fcomp`/`jb`
/// skips on unordered (NaN) too, which is what `>=` gives here.
export function wrapCoord(c) {
  return c >= V_WRAP ? f(c + V_WRAP_SUB) : c;
}

/// The preparsed state 0x131b00 hands the rasteriser: the three records' u and v exactly as the rasteriser sees them,
/// plus the values it puts back afterwards.  `recs` is [a, d, b] in the order the prep reads them
/// ([tri+0x30], [tri+0x34], [tri+0x38]); `ctxFlags` is [context+0x6b] and `scaleU`/`scaleV` are [context+0xb1] and
/// [context+0xb5].
export function prepAttributes(recs, ctxFlags, scaleU, scaleV) {
  const [a, d, b] = recs;
  const u = [wrapCoord(a.u), wrapCoord(d.u), wrapCoord(b.u)];     // the copies the prep keeps
  const v = [wrapCoord(a.v), wrapCoord(d.v), wrapCoord(b.v)];
  const ru = [a.u, d.u, b.u];                                     // the records, as the rasteriser sees them
  const rv = [a.v, d.v, b.v];
  // 0x131bf5..0x131c1e: unless all three wrapped v's are equal, the whole block is skipped
  if (v[0] === v[1] && v[0] === v[2]) {
    // 0x131c20..0x131c71: each equal u pair nudges the *remaining* vertex's v down by 1.0
    if (u[0] === u[1]) rv[2] = f(rv[2] + V_NUDGE);
    if (u[0] === u[2]) rv[1] = f(rv[1] + V_NUDGE);
    if (u[2] === u[1]) rv[0] = f(rv[0] + V_NUDGE);
  }
  const scaled = (ctxFlags & 8) !== 0;
  const ou = scaled ? [f(ru[0] * scaleU), f(ru[1] * scaleU), f(ru[2] * scaleU)] : ru;
  const ov = scaled ? [f(rv[0] * scaleV), f(rv[1] * scaleV), f(rv[2] * scaleV)] : rv;
  return { u: ou, v: ov, wrappedU: u, wrappedV: v, scaled };
}

/// 0x131b00 on the records themselves, with what it leaves in them.  The triangles of one clipped polygon share their
/// records, so the leftovers reach the next triangle of the fan:
///   scaled      all six coordinates come back as the *wrapped* copies (0x131cea..0x131d26): a 255 is a 0 from then on;
///   not scaled  nothing is put back (0x131f2a / 0x131f4f restore only for list flags 1 and 2), so a nudged v keeps
///               its -1.0.
/// `tri` holds the three records, `iu` and `iv` the places of u and v in them.
export function prepTriangle(tri, iu, iv, ctxFlags, scaleU, scaleV) {
  const p = prepAttributes(tri.map((r) => ({ u: r[iu], v: r[iv] })), ctxFlags, scaleU, scaleV);
  tri.forEach((r, k) => {
    if (p.scaled) { r[iu] = p.wrappedU[k]; r[iv] = p.wrappedV[k]; } else r[iv] = p.v[k];
  });
  return p;
}

/// 0x142ddc: the fan split the dispatch loops use.  `verts` is the object's vertex-pointer array (its count is
/// [list+0x10], its pointers start at [list+0x30]); triangle `i` is
///   even i:  (p[i/2],       p[i/2 + 1],        p[count - 1 - i/2])
///   odd  i:  (p[i/2 + 1],   p[count - 2 - i/2], p[count - 1 - i/2])
/// — a zigzag fan, always anchored on the last vertex of the list.
export function fanTriangle(verts, i) {
  const c = i >> 1;
  const n = verts.length;
  if (i & 1) return [verts[c + 1], verts[n - (c + 2)], verts[n - (c + 1)]];
  return [verts[c], verts[c + 1], verts[n - (c + 1)]];
}
