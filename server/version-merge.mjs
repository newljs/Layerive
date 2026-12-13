import { Worker, parentPort, workerData } from 'node:worker_threads';
import sharp from 'sharp';
import { paint } from './version-pixels.mjs';
import { httpError } from './http-request.mjs';

const within = (n, min = 0, max = 1) => Number.isFinite(n) && n >= min && n <= max;
export function validateMerge(input) {
  const invalid = () => httpError(422, 'vt.invalid', '请检查合并参数或减少笔画后再试');
  if (
    !input ||
    typeof input.imageId !== 'string' ||
    !Array.isArray(input.strokes) ||
    !within(input.strokes.length, 1, 120)
  )
    throw invalid();
  let count = 0;
  const ids = new Set();
  for (const s of input.strokes) {
    if (
      !s ||
      typeof s.id !== 'string' ||
      s.id === input.imageId ||
      !within(s.scale, 0.25, 4) ||
      !within(s.dx, -1) ||
      !within(s.dy, -1) ||
      !within(s.opacity, 0.01) ||
      !within(s.hardness) ||
      !within(s.radius, 0.001, 0.25)
    )
      throw invalid();
    ids.add(s.id);
    if (s.rect) {
      const r = s.rect;
      if (
        !Array.isArray(r) ||
        r.length !== 4 ||
        r.some((x) => !within(x)) ||
        r[0] >= r[2] ||
        r[1] >= r[3] ||
        typeof s.outside !== 'boolean'
      )
        throw invalid();
    } else {
      if (!Array.isArray(s.points) || !s.points.length || s.points.length % 2 || s.points.some((x) => !within(x)))
        throw invalid();
      count += s.points.length / 2;
    }
  }
  if (count > 30000 || ids.size > 12) throw invalid();
  return [...ids];
}

async function decode(file) {
  const { data, info } = await sharp(file, { limitInputPixels: 24_000_000, failOn: 'warning' })
    .autoOrient()
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

async function render({ baseFile, files, strokes }) {
  const base = await decode(baseFile);
  let last, source;
  for (const stroke of strokes) {
    if (stroke.id !== last) {
      source = await decode(files.get(stroke.id));
      last = stroke.id;
    }
    if (!paint(base, source, stroke)) throw new Error('Empty selection');
  }
  const { width, height } = base;
  const bytes = await sharp(base.data, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
  parentPort.postMessage({ bytes, width, height });
}

if (parentPort && workerData?.versionMerge) await render(workerData);

export function renderMerge(job, signal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./version-merge.mjs', import.meta.url), {
    workerData: { ...job, versionMerge: true },
  });
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('Worker stopped')));
    worker.once('exit', () => signal.removeEventListener('abort', abort));
  }).finally(() => worker.terminate());
}
