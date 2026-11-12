// Downloads the original Shaka Sno photos from the old site's CDN into public/images/.
// Skips files that already exist, so once they're committed this does nothing.
// Never fails the build: a missing photo just logs a warning.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'https://assets.cdn.filesafe.space/iZFhCZ9aqVDDXEgictmh/media';
const images = {
  'logo.png': '69befafbecc2ea241375ed02',
  'og-image.png': '69caa330ca19f878b0a41bd8',
  'rainbow.png': '69d92dc815a505b679289f34',
  'special.png': '6a973bbd9b2eaead5c25426f',
  'sunset-on-the-peach.png': '69bf0ac93b3a58d033bcd98d',
  'hawaiian-delight.png': '69befb835596d12dd5dc8c91',
  'cherry-bomb.png': '69befb599bd13963abe0021a',
  'footer-art.png': '6a8711aecdd4b797a3e2e930',
  'menu-board.png': '69bf0eaaad14004b39d36ded',
};

const dir = join(process.cwd(), 'public', 'images');
mkdirSync(dir, { recursive: true });

let fetched = 0;
for (const [file, id] of Object.entries(images)) {
  const dest = join(dir, file);
  if (existsSync(dest)) continue;
  try {
    const res = await fetch(`${BASE}/${id}.png`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
    fetched++;
    console.log(`fetched ${file}`);
  } catch (err) {
    console.warn(`warning: could not fetch ${file} (${err.message})`);
  }
}
if (fetched) console.log(`fetched ${fetched} image(s). Commit public/images/ so the site no longer depends on the old host.`);
