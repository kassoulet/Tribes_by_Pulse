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
import { parseXm, rowClock, MUSIC_START } from '../data/xmtiming.js';

const SAVE_EVERY = 100;
const LOOK_BACK = 4;                              // near a scene's start: after this many frames go straight to its first
const GAPS_LAST = 8;                              // where one frame has gaps, the next ones have
const PAGE_EVERY = 12;                            // of a scene's first SAVE_EVERY frames, the pages kept for jumps
const WALK = 4 * SAVE_EVERY;                     // frames per slice of `preload`
const PIXELS = 320 * 200;

/** The particle random state each scene with trails starts with, when the parts are played through in order with the frames of
 *  loadmodel.js and part2clock.js: web/tools/test-part2seek.mjs recomputes both and fails if they differ. */
export const TRAIL_STARTS = {
  'SCENE7.EXP': { index: 747, seed: 0xc46b9b3d },
  'GIRL.EXP': { index: 1000, seed: 0xb05e3085 },
};

export function createPart2Live(tp7) {
  const rng = { index: 0, seed: 0 };
  const part2 = createPart2(tp7, { rng });
  const xm = tp7.open('ALEX.XM');
  const clock = rowClock(parseXm(xm));
  // Between the parts the listing only loads files (0x11311d..0x113222: SCRIPT2.UNR and ALEX.XM), and loading takes no time here, so
  // this part's music starts where part 1's script ends.
  const begin = rowClock(parseXm(tp7.open('begin.xm'))).rows.at(-1);
  const start = MUSIC_START + begin.t + begin.speed * 2.5 / begin.bpm;
  const { frames, steps, end } = part2Frames(part2.entries, clock, part2.endScreenOf, start);
  const chains = new Map();                       // scene file -> { frames, steps, at, saved: Map(n -> state before step n) }
  for (const [file, list] of steps) chains.set(file, { frames: [], steps: list, at: 0, saved: new Map() });
  for (const f of frames) if (f.file) chains.get(f.file).frames.push(f);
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

  /** Move `f`'s scene to its step: afterwards the scene is as the original's is when it draws that frame. */
  function moveTo(f) {
    const chain = load(f.file);
    let from = chain.at;                          // steps 0..at-1 have been advanced
    if (active !== chain || f.step < chain.at - 1) from = -1;
    for (const n of chain.saved.keys()) if (n <= f.step && n > from) from = n;
    if (from !== chain.at || active !== chain) part2.restore(chain.scene, chain.saved.get(from));
    active = chain;
    for (let n = from; n <= f.step; n++) {
      if (n % SAVE_EVERY === 0 && !chain.saved.has(n)) chain.saved.set(n, part2.save(chain.scene));
      const g = chain.steps[n];
      part2.advance(g.file, g, g.line);
      chain.at = n + 1;
    }
    return chain.scene;
  }

  /** Draw frame `f` (an entry of `frames`) over `page`, which holds the picture before it. */
  function draw(page, f, guard = null) {
    if (f.mode === 'endscreen') { part2.drawEndScreen(page, f.screen, f.tick); return null; }
    return part2.paint(page, moveTo(f), f.file, f, f.line, f.between, guard);
  }

  const UNPAINTED = 0xf81f, trial = new Uint16Array(PIXELS);
  let inOrder = 0;                                // draw the skipped frames too, up to this one
  /** Draw frame `f` over `page`, which holds frame number `held`, one of the last few: the display skipped the ones between.  They only matter
   *  where `f` leaves gaps, and then mostly the one before `f`.  So draw `f`, or these two, over a marker colour first. */
  function drawSkipping(page, f, held) {
    const chain = load(f.file);
    if (active !== chain) return drawAfterJump(page, f);
    let stats;
    if (f.i > inOrder) {
      const before = part2.save(chain.scene), { at } = chain;
      for (let first = f.i; first > held + 1 && first > f.i - 2; first--) {
        const guard = { colour: UNPAINTED, mixed: false, unpainted: false };
        trial.fill(UNPAINTED);
        for (let i = first; i <= f.i; i++) stats = draw(trial, frames[i], guard);
        if (!guard.mixed && !guard.unpainted) { page.set(trial); return stats; }
        part2.restore(chain.scene, before);
        chain.at = at;
      }
      inOrder = f.i + GAPS_LAST;
    }
    for (let i = held + 1; i <= f.i; i++) stats = draw(page, frames[i]);
    return stats;
  }

  const onBlack = new Uint16Array(PIXELS), onWhite = new Uint16Array(PIXELS);
  /** The pixels frame `f` leaves as they were (or blends with what was there): those that differ over two backgrounds. */
  function gaps(f, among) {
    onBlack.fill(0); onWhite.fill(0xffff);
    draw(onBlack, f);
    part2.paint(onWhite, chains.get(f.file).scene, f.file, f, f.line, f.between);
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
    if (clears(f)) return draw(page, f);
    let first = f.i;
    const start = f.i - f.n;
    for (let open = gaps(f); open.length && first > start;) {
      if (f.i - first >= LOOK_BACK && f.n <= SAVE_EVERY) { first = start; break; }
      open = gaps(frames[--first], open);
    }
    if (first === start) return drawFromStart(page, f);
    let stats;
    for (let i = first; i <= f.i; i++) stats = draw(page, frames[i]);
    return stats;
  }

  /** The same for a scene's first frames, which show what was there before the scene: from its first frame, or from a page kept earlier. */
  function drawFromStart(page, f) {
    const chain = chains.get(f.file), pages = (chain.pages ??= new Map());
    let from = -1;
    for (const n of pages.keys()) if (n < f.n && n > from) from = n;
    page.set(from < 0 ? pageBefore(f) : pages.get(from));
    let stats;
    for (let n = from + 1; n <= f.n; n++) {
      stats = draw(page, chain.frames[n]);
      if (n % PAGE_EVERY === 0 && n <= SAVE_EVERY && !pages.has(n)) pages.set(n, page.slice());
    }
    return stats;
  }

  /** Whether what `f` shows is all its own: end screens and the scenes that clear the page. */
  const clears = (f) => f.mode === 'endscreen' || CLEARS.has(f.file);

  /** Load one scene that is not loaded yet; false when there is none left. */
  function loadNext() {
    for (const [file, chain] of chains) if (!chain.scene) { load(file); return true; }
    return false;
  }

  /** Prepare jumps, a slice per call, false when there is nothing left: load the scenes, then walk each chain to its end once, for the
   *  states saved on the way, for the page the next scene starts over, and for the pages of a scene's first frames. */
  function preload() {
    if (loadNext()) return true;
    for (const chain of chains.values()) {
      const last = chain.frames.length - 1, reached = Math.max(...chain.saved.keys()), lastStep = chain.steps.length - 1;
      if (reached + SAVE_EVERY <= lastStep) { moveTo({ file: chain.steps[0].file, step: Math.min(reached + WALK, lastStep) }); return true; }
      if (CLEARS.has(chain.frames[0].file)) continue;
      if (!chain.pageBefore) { pageBefore(chain.frames[0]); return true; }
      const kept = chain.pages ? Math.max(...chain.pages.keys()) : -PAGE_EVERY;
      if (kept + PAGE_EVERY <= Math.min(SAVE_EVERY, last)) { drawFromStart(onBlack, chain.frames[kept + PAGE_EVERY]); return true; }
    }
    return false;
  }

  return { entries: part2.entries, xm, clock, start, frames, end, draw, drawAfterJump, drawSkipping, clears, loadNext, preload, rng };
}
