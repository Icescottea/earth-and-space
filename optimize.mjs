// Usage: node optimize.mjs [originalsDir=originals] [outDir=img]
// originals/<folder>/<files>  ->  img/<folder>/<file>-<width>.avif (+ one .jpg fallback) and manifest.js
// Folders: one per project (named like the project, e.g. laterite-house), plus hero, team, studio.
// Set IMG_BASE=https://cdn.example.com/ if the images are hosted elsewhere.
import sharp from 'sharp';
import { readdir, mkdir, stat, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';

const SRC = process.argv[2] || 'originals', OUT = process.argv[3] || 'img';
const WIDTHS = [480, 960, 1600, 2560], FALLBACK = 1600, AVIF_Q = 55, JPG_Q = 78;
const EXT = /\.(tiff?|jpe?g|png|webp|heic|avif)$/i;
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const has = f => stat(f).then(() => true, () => false);
sharp.cache(false); sharp.concurrency(2);

const groups = {};
const folders = (await readdir(SRC, { withFileTypes: true })).filter(d => d.isDirectory()).map(d => d.name).sort();
for (const folder of folders) {
  const g = slug(folder), dir = path.join(OUT, g);
  const files = (await readdir(path.join(SRC, folder))).filter(f => EXT.test(f)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  await mkdir(dir, { recursive: true }); groups[g] = [];
  let n = 0;
  for (const f of files) {
    n++; const id = slug(f.replace(/\.[^.]+$/, '')), file = path.join(SRC, folder, f);
    const open = () => sharp(file, { limitInputPixels: false, failOn: 'none' }).rotate();
    const m = await sharp(file, { limitInputPixels: false }).metadata();
    const swap = m.orientation >= 5, W = swap ? m.height : m.width, H = swap ? m.width : m.height;
    const ws = [...new Set(WIDTHS.map(w => Math.min(w, W)))];          // never upscale
    const jobs = ws.map(w => [`${id}-${w}.avif`, w, 'avif']);
    jobs.push([`${id}-${Math.min(FALLBACK, W)}.jpg`, Math.min(FALLBACK, W), 'jpg']);
    const lq = path.join(dir, id + '.lqip');
    let master;                                                            // decode the big original only once
    const get = async () => master ??= await open().flatten({ background: '#ffffff' }).resize({ width: Math.min(2560, W) }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    const from = async () => { const { data, info } = await get(); return sharp(data, { raw: info }); };
    for (const [name, w, kind] of jobs) {
      const out = path.join(dir, name); if (await has(out)) continue;
      const s = (await from()).resize({ width: w });
      await (kind === 'avif' ? s.avif({ quality: AVIF_Q, effort: 4 }) : s.jpeg({ quality: JPG_Q, mozjpeg: true })).toFile(out);
    }
    if (!(await has(lq))) { const b = await (await from()).resize({ width: 24 }).webp({ quality: 40 }).toBuffer(); await writeFile(lq, 'data:image/webp;base64,' + b.toString('base64')); }
    groups[g].push({ id, w: W, h: H, ws, lqip: await readFile(lq, 'utf8') });
    console.log(`${g} ${n}/${files.length}  ${f}  ${W}x${H}`);
  }
}
await writeFile('manifest.js', 'window.MANIFEST=' + JSON.stringify({ base: process.env.IMG_BASE || OUT + '/', groups }) + ';\n');
console.log('Done. manifest.js written.');