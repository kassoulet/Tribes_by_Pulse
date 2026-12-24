// tribesfi -- the second part for the player: any frame of part2clock.js's list, in any order.
//
// A scene's frame depends on the frames before it (particles, the shared random state, camera values that survive a track's last
// key), so each scene is a chain: going forward advances it frame by frame without drawing the skipped ones; going back
// restores the nearest saved state and replays from there.  States are saved every SAVE_EVERY frames as the chain passes.
//
// The page is part of the state too: travel, scene7 and scene8 draw over the last picture without clearing it, and where their
// polygons leave a gap the older picture shows.  That is mostly a few pixels along an edge for a frame or two, but scene8 opens
// with up to 5146 pixels of scene7's last picture.  `drawAfterJump` finds how far back it has to start to fill every gap.
import { createPart2, CLEARS } from './part2.js';
import { part2Frames } from './part2clock.js';
import { parseXm, rowClock } from '../data/xmtiming.js';

const SAVE_EVERY = 100;
const LOOK_BACK = 4;                              // near a scene's start: after this many frames go straight to its first
const PIXELS = 320 * 200;

/** The particle random state each scene with trails starts with, when the parts are played through in order with the frames of
 *  part 1's table and part2clock.js: web/tools/test-part2seek.mjs recomputes both and fails if they differ. */
export const TRAIL_STARTS = {
  'SCENE7.EXP': { index: 897, seed: 0xc46b9b3d },
  'GIRL.EXP': { index: 1635, seed: 0x644dd254 },
};

export function createPart2Live(tp7) {
  const rng = { index: 0, seed: 0 };
  const part2 = createPart2(tp7, { rng });
  const xm = tp7.open('ALEX.XM');
  const clock = rowClock(parseXm(xm));
  const { frames, end } = part2Frames(part2.entries, clock, part2.endScreenOf);
  const chains = new Map();                       // scene file -> { frames, at, saved: Map(n -> state before frame n) }
  for (const f of frames) if (f.file) {
    if (!chains.has(f.file)) chains.set(f.file, { frames: [], at: 0, saved: new Map() });
    chains.get(f.file).frames.push(f);
  }
  frames.forEach((f, i) => { f.i = i; });
  let active = null;                              // the chain whose random state is in `rng`

  function load(file) {
    const chain = chains.get(file);
    if (chain.scene) return chain;
    chain.scene = part2.load(file);
    Object.assign(rng, TRAIL_STARTS[file]);
    chain.saved.set(0, part2.save(chain.scene));
    active = null;
    return chain;
  }

  /** Move `f`'s scene to frame `f.n`: afterwards the scene is as the original's is when it draws that frame. */
  function moveTo(f) {
    const chain = load(f.file);
    let from = chain.at;                          // frames 0..at-1 have been advanced
    if (active !== chain || f.n < chain.at) from = -1;
    for (const n of chain.saved.keys()) if (n <= f.n && n > from) from = n;
    if (from !== chain.at || active !== chain) part2.restore(chain.scene, chain.saved.get(from));
    active = chain;
    for (let n = from; n <= f.n; n++) {
      if (n % SAVE_EVERY === 0 && !chain.saved.has(n)) chain.saved.set(n, part2.save(chain.scene));
      const g = chain.frames[n];
      part2.advance(g.file, g, g.line);
      chain.at = n + 1;
    }
    return chain.scene;
  }

  /** Draw frame `f` (an entry of `frames`) over `page`, which holds the picture before it. */
  function draw(page, f) {
    if (f.mode === 'endscreen') { part2.drawEndScreen(page, f.screen, f.tick); return null; }
    return part2.paint(page, moveTo(f), f.file, f, f.line);
  }

  const onBlack = new Uint16Array(PIXELS), onWhite = new Uint16Array(PIXELS);
  /** The pixels frame `f` leaves as they were (or blends with what was there): those that differ over two backgrounds. */
  function gaps(f, among) {
    onBlack.fill(0); onWhite.fill(0xffff);
    draw(onBlack, f);
    part2.paint(onWhite, chains.get(f.file).scene, f.file, f, f.line);
    return among ? among.filter((p) => onBlack[p] !== onWhite[p]) : onBlack.reduce((list, c, p) => { if (c !== onWhite[p]) list.push(p); return list; }, []);
  }

  /** The page a scene's first frame is drawn over: the previous scene's last picture, black before the part's first. */
  function pageBefore(f) {
    const chain = chains.get(f.file), before = frames[chain.frames[0].i - 1];
    if (!chain.pageBefore) {
      chain.pageBefore = new Uint16Array(PIXELS);
      if (before) drawAfterJump(chain.pageBefore, before);
    }
    return chain.pageBefore;
  }

  /** Draw frame `f` into `page`, whatever it held, as if every frame before it had been drawn. */
  function drawAfterJump(page, f) {
    if (f.mode === 'endscreen' || CLEARS.has(f.file)) return draw(page, f);
    let first = f.i;
    const start = f.i - f.n;
    for (let open = gaps(f); open.length && first > start;) {
      if (f.i - first >= LOOK_BACK && f.n <= SAVE_EVERY) { first = start; break; }
      open = gaps(frames[--first], open);
    }
    if (first === start) page.set(pageBefore(f));
    let stats;
    for (let i = first; i <= f.i; i++) stats = draw(page, frames[i]);
    return stats;
  }

  /** Load one scene that is not loaded yet; false when there is none left. */
  function preload() {
    for (const [file, chain] of chains) if (!chain.scene) { load(file); return true; }
    return false;
  }

  return { entries: part2.entries, xm, clock, frames, end, draw, drawAfterJump, preload, rng };
}
