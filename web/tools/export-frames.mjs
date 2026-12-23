// Export the frames the readable port paints exactly, for the player (`web/index.html`) to show.
//
//   node web/tools/export-frames.mjs [~/tmp/claude/tribes-agent/fb12.json ...]
//
// Each capture is run through test-frame.mjs, which recomposes the whole 320x200 page from the port's own writers and
// says how many of the 64000 pixels differ from the emulator's copy.  A frame is exported only if it is exact: the
// player must not show a frame the port does not agree with.  The PNGs and manifest.json land in web/frames/ and are
// committed, so the site has them; regenerating them needs the captures (re/ scripts, see README).
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const framesDir = path.join(here, '..', 'frames');
const captures = process.argv.slice(2);
if (!captures.length) {
  console.error('usage: node web/tools/export-frames.mjs CAPTURE.json [...]');
  process.exit(2);
}

fs.mkdirSync(framesDir, { recursive: true });
for (const cap of captures) {
  const name = path.basename(cap, '.json');
  try {
    const out = execFileSync(process.execPath, [path.join(here, 'test-frame.mjs'), cap], {
      env: { ...process.env, EXPORT: framesDir, EXPORT_NAME: name },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const line = out.split('\n').find((l) => l.includes('/64000 pixels')) || out.trim();
    console.log(`${name}: ${line}`);
  } catch (e) {
    console.error(`${name}: failed (${(e.stdout || '').split('\n').filter((l) => l.includes('/64000')).join(' ')}${e.message})`);
  }
}

// merge the sidecars each run wrote, keeping only the exact frames
const frames = [];
for (const f of fs.readdirSync(framesDir).filter((f) => f.endsWith('.json') && f !== 'manifest.json')) {
  const rec = JSON.parse(fs.readFileSync(path.join(framesDir, f), 'utf8'));
  if (!rec.exact) { fs.rmSync(path.join(framesDir, f)); fs.rmSync(path.join(framesDir, rec.file), { force: true }); continue; }
  frames.push({ t: rec.t, file: rec.file, hash: rec.hash, exact: true });
}
frames.sort((a, b) => a.t - b.t);
fs.writeFileSync(path.join(framesDir, 'manifest.json'), JSON.stringify({
  width: 320, height: 200, aspect: '4:3',
  note: 'frames painted by web/js/render, 64000/64000 pixels exact against the emulator',
  frames,
}, null, 1) + '\n');
console.log(`${frames.length} frames in ${path.relative(process.cwd(), path.join(framesDir, 'manifest.json'))}`);
