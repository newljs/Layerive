import { randomUUID, createHash } from 'node:crypto';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

// Share the decode budget across both views. A cache hit never waits for a decoder.
const jobs = new Map();
const waiting = [];
let decoding = 0;
function oncePerKey(key, render) {
  if (jobs.has(key)) return jobs.get(key);
  const job = (async () => {
    if (decoding >= 2) await new Promise((resolve) => waiting.push(resolve));
    else decoding++;
    try {
      return await render();
    } finally {
      jobs.delete(key);
      if (waiting.length) waiting.shift()();
      else decoding--;
    }
  })();
  jobs.set(key, job);
  return job;
}

export async function projectThumbnail(projectRoot, source, width) {
  // Include the subdirectory and extension. Imported projects can reuse a basename.
  const relative = path.relative(projectRoot, source);
  const hash = createHash('sha256').update(relative).digest('hex');
  const file = path.join(projectRoot, 'thumbnails', hash + '_w' + width + path.extname(source));
  try {
    return await readFile(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return oncePerKey(file, async () => {
    const image = sharp(source);
    const meta = await image.metadata();
    if (meta.autoOrient.width <= width || meta.pages > 1) return null;
    const bytes = await image.autoOrient().resize({ width, withoutEnlargement: true }).toBuffer();
    // Never recreate a project directory after a concurrent purge.
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, bytes, { flag: 'wx' });
      await rename(temp, file);
    } catch {
      await unlink(temp).catch(() => {});
    }
    return bytes;
  });
}

// Workflow files are immutable and UUID-named. Keep disposable previews out of backups.
const previews = new Map();
let used = 0;
export function workflowThumbnail(source) {
  const hit = previews.get(source);
  if (hit) {
    previews.delete(source);
    previews.set(source, hit);
    return hit;
  }
  return oncePerKey(source, async () => {
    const bytes = await sharp(source)
      .resize(280, 280, { fit: 'inside', withoutEnlargement: true })
      .webp()
      .toBuffer();
    previews.set(source, bytes);
    used += bytes.length;
    while (used > 16 * 1024 * 1024 || previews.size > 512) {
      const oldest = previews.keys().next().value;
      used -= previews.get(oldest).length;
      previews.delete(oldest);
    }
    return bytes;
  });
}
