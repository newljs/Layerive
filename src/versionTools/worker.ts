import {
  bounds,
  difference,
  placement,
  similarity,
  type Alignment,
  type Rect,
} from '../../server/version-pixels.mjs';

type Item = { id: string; url: string; label: string; versionId?: string | null; width?: number; height?: number };
type Job =
  | { kind: 'diff'; base: Item; ref: Item; fit: Alignment; threshold: number; rect?: Rect }
  | { kind: 'scan'; items: Item[]; base: Item }
  | { kind: 'sheet'; items: Item[]; layout: 'pair' | 'lineage' | 'grid' };

export type Diff = {
  heat: Blob;
  before?: Blob;
  after?: Blob;
  inside: number;
  area: number;
  total: number;
  pixels: number;
};
export type Match = { a: string; b: string; score: number; exact: boolean };
export type Scan = { matches: Match[]; skipped: number };
export type Sheet = { blob: Blob; width: number; height: number };

async function file(item: Item) {
  const response = await fetch(item.url);
  if (!response.ok) throw Error();
  return response.blob();
}
function canvas(w: number, h: number) {
  const c = new OffscreenCanvas(w, h);
  return c.getContext('2d', { willReadFrequently: true })!;
}
async function pixels(item: Item) {
  const bitmap = await createImageBitmap(await file(item));
  try {
    const { width: w, height: h } = bitmap;
    if (w * h > 24_000_000 || Math.max(w, h) > 16384) throw Error('size');
    const ctx = canvas(w, h);
    ctx.drawImage(bitmap, 0, 0);
    const result = ctx.getImageData(0, 0, w, h);
    ctx.canvas.width = 1;
    return result;
  } finally {
    bitmap.close();
  }
}

async function analyze(job: Extract<Job, { kind: 'diff' }>): Promise<Diff> {
  const base = await pixels(job.base);
  const ref = await pixels(job.ref);
  const { width: w, height: h } = base;
  const { heat, ...stats } = difference(base, ref, job.fit, job.threshold, job.rect);
  const ctx = canvas(w, h);
  ctx.putImageData(new ImageData(heat, w, h), 0, 0);
  const result: Diff = { ...stats, heat: await ctx.canvas.convertToBlob() };
  if (job.rect) {
    const [l, t, r, b] = bounds(w, h, job.rect);
    const ratio = Math.min(1, 900 / Math.max(r - l, b - t));
    const crop = canvas(Math.max(1, Math.round((r - l) * ratio)), Math.max(1, Math.round((b - t) * ratio)));
    const fit = placement(w, h, ref, job.fit);
    async function render(image: ImageData, x: number, y: number, width: number, height: number) {
      ctx.canvas.width = image.width;
      ctx.canvas.height = image.height;
      ctx.putImageData(image, 0, 0);
      crop.clearRect(0, 0, crop.canvas.width, crop.canvas.height);
      crop.imageSmoothingEnabled = false;
      crop.drawImage(ctx.canvas, (x - l) * ratio, (y - t) * ratio, width * ratio, height * ratio);
      return crop.canvas.convertToBlob();
    }
    result.before = await render(ref, fit.x, fit.y, fit.w, fit.h);
    result.after = await render(base, 0, 0, w, h);
  }
  return result;
}

async function scan(job: Extract<Job, { kind: 'scan' }>): Promise<Scan> {
  const signatures: { id: string; versionId?: string | null; hash: string; data: Uint8ClampedArray }[] = [];
  const matches: Match[] = [];
  let skipped = 0;
  const ctx = canvas(32, 32);
  for (const item of job.items) {
    try {
      const blob = await file(item);
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())).join('.');
      const bitmap = await createImageBitmap(blob);
      ctx.clearRect(0, 0, 32, 32);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, 32, 32);
      bitmap.close();
      const data = ctx.getImageData(0, 0, 32, 32).data;
      for (const other of signatures) {
        const exact = hash === other.hash;
        const score = exact ? 100 : similarity(data, other.data);
        if (
          score >= 90 ||
          other.id === job.base.id ||
          item.id === job.base.id ||
          (item.versionId && item.versionId === job.base.versionId && other.versionId === item.versionId)
        ) {
          matches.push({ a: other.id, b: item.id, score, exact });
        }
      }
      signatures.push({ id: item.id, versionId: item.versionId, hash, data });
    } catch {
      skipped++;
    }
    postMessage({ progress: signatures.length + skipped });
  }
  matches.sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score);
  return { matches, skipped };
}

async function sheet({ items, layout }: Extract<Job, { kind: 'sheet' }>): Promise<Sheet> {
  const cols = layout === 'pair' ? 2 : layout === 'grid' ? Math.ceil(Math.sqrt(items.length)) : 1;
  const rows = Math.ceil(items.length / cols);
  const aspect = Math.max(
    ...items.map((item) => Math.max(0.4, Math.min(1.5, (item.height || 1) / (item.width || 1)))),
  );
  const cell = Math.floor(
    Math.min(
      layout === 'grid' ? 600 : 1200,
      15900 / cols,
      15900 / (rows * (aspect + 0.1)),
      Math.sqrt(23000000 / (cols * rows * (aspect + 0.1))),
    ),
  );
  if (cell < 112) throw Error('size');
  const gap = Math.round(cell * 0.025),
    label = Math.round(cell * 0.08);
  const tileHeight = Math.round(cell * aspect);
  const width = cell * cols,
    height = (tileHeight + label) * rows;
  const ctx = canvas(width, height);
  ctx.fillStyle = '#f4f5f9';
  ctx.fillRect(0, 0, width, height);
  ctx.textAlign = 'center';
  ctx.font = '600 ' + Math.max(11, Math.round(cell * 0.036)) + 'px sans-serif';
  for (const [i, item] of items.entries()) {
    const bitmap = await createImageBitmap(await file(item));
    const x = (i % cols) * cell,
      y = Math.floor(i / cols) * (tileHeight + label);
    const ratio = Math.min((cell - 2 * gap) / bitmap.width, (tileHeight - 2 * gap) / bitmap.height);
    const w = bitmap.width * ratio,
      h = bitmap.height * ratio;
    ctx.fillStyle = '#fff';
    ctx.fillRect(x + gap, y + gap, cell - gap * 2, tileHeight - gap * 2);
    ctx.drawImage(bitmap, x + (cell - w) / 2, y + (tileHeight - h) / 2, w, h);
    bitmap.close();
    ctx.fillStyle = '#222738';
    ctx.fillText(item.label, x + cell / 2, y + tileHeight + label * 0.51, cell - 2 * gap);
    postMessage({ progress: i + 1 });
  }
  return { blob: await ctx.canvas.convertToBlob(), width, height };
}

self.onmessage = async ({ data: job }: MessageEvent<Job>) => {
  try {
    const result = await (job.kind === 'scan' ? scan(job) : job.kind === 'diff' ? analyze(job) : sheet(job));
    postMessage({ result });
  } catch (error) {
    postMessage({ error: error instanceof Error && error.message === 'size' ? 'vt.size' : 'vt.readError' });
  }
};
