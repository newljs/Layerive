import sharp from 'sharp';
import { Worker, workerData, parentPort } from 'node:worker_threads';
import { httpError } from './http-request.mjs';

const errors = {
  invalid: '本地工具参数无效，请检查尺寸和选区',
  limit: '单图最多 2400 万像素，单边最长 16384 像素',
  target: '当前尺寸无法压到指定大小，请提高大小上限或缩小尺寸',
  failed: '本地处理失败，请检查图片或调整设置',
  busy: '本地工具正在处理其他图片，请稍后重试',
};
const fail = (code) => httpError(code === 'busy' ? 409 : 422, 'basic.' + code, errors[code]);
const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const validSize = (w, h) => int(w, 1, 16384) && int(h, 1, 16384) && w * h <= 24000000;
const validBox = (box, w, h) =>
  box &&
  int(box.left, 0, w - 1) &&
  int(box.top, 0, h - 1) &&
  int(box.width, 1, w - box.left) &&
  int(box.height, 1, h - box.top);
const color = (s) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);
const layer = (s) =>
  s && int(s.opacity, 1, 100) && int(s.x, 0, 100) && int(s.y, 0, 100) && typeof s.tile === 'boolean';

export function validateBasic(o, w, h) {
  if (!validSize(w, h) || !validSize(o?.width, o?.height)) throw fail('limit');
  if (
    !validBox(o.crop, w, h) ||
    !Array.isArray(o.masks) ||
    o.masks.length > 32 ||
    o.masks.some((m) => !validBox(m, w, h) || !['pixel', 'cover'].includes(m.mode) || !int(m.block, 2, 256)) ||
    ![0, 90, 180, 270].includes(o.angle) ||
    typeof o.flipX !== 'boolean' ||
    typeof o.flipY !== 'boolean' ||
    ![o.brightness, o.contrast, o.saturation].every((n) => int(n, 0, 200)) ||
    !['none', 'alpha', 'edge'].includes(o.bg) ||
    !color(o.color) ||
    !int(o.tolerance, 0, 120) ||
    !['jpeg', 'png', 'webp'].includes(o.format) ||
    !int(o.quality, 1, 100) ||
    !int(o.kb, 0, 102400) ||
    (o.text !== null &&
      (!layer(o.text) ||
        typeof o.text.value !== 'string' ||
        !o.text.value.trim() ||
        o.text.value.length > 160 ||
        /[\x00-\x1f]/.test(o.text.value) ||
        !int(o.text.size, 6, 512) ||
        !color(o.text.color) ||
        typeof o.text.bold !== 'boolean')) ||
    (o.logo !== null &&
      (!layer(o.logo) || typeof o.logo.id !== 'string' || !o.logo.id || !int(o.logo.size, 1, 100)))
  )
    throw fail('invalid');
}

// Flood only border-connected pixels close to the top-left sample. Use the
// alpha channel as the visited mark, since the next stage fills transparency.
function edgeToAlpha(data, w, h, tolerance) {
  const [r, g, b] = data;
  if (!data[3]) return;
  const queue = new Uint32Array(w * h);
  let head = 0,
    tail = 0;
  function visit(index) {
    const i = index * 4;
    if (
      !data[i + 3] ||
      Math.max(Math.abs(r - data[i]), Math.abs(g - data[i + 1]), Math.abs(b - data[i + 2])) > tolerance
    )
      return;
    data[i + 3] = 0;
    queue[tail++] = index;
  }
  for (let x = 0; x < w; x++) {
    visit(x);
    visit(w * (h - 1) + x);
  }
  for (let y = 0; y < h; y++) {
    visit(y * w);
    visit((y + 1) * w - 1);
  }
  while (head < tail) {
    const i = queue[head++];
    if (i % w) visit(i - 1);
    if ((i + 1) % w) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i < w * (h - 1)) visit(i + w);
  }
}

// Solid cover is opaque even on transparent input. Mosaic uses block averages,
// never a single sampled pixel, so tiny selections also collapse to one block.
function redact(data, w, m) {
  const step = m.mode === 'cover' ? 256 : m.block;
  for (let y = m.top; y < m.top + m.height; y += step)
    for (let x = m.left; x < m.left + m.width; x += step) {
      const bottom = Math.min(y + step, m.top + m.height),
        right = Math.min(x + step, m.left + m.width);
      let r = 0,
        g = 0,
        b = 0;
      if (m.mode === 'pixel') {
        for (let row = y; row < bottom; row++)
          for (let col = x; col < right; col++) {
            const i = (row * w + col) * 4,
              alpha = data[i + 3] / 255;
            r += data[i] * alpha;
            g += data[i + 1] * alpha;
            b += data[i + 2] * alpha;
          }
        const n = (bottom - y) * (right - x);
        r = Math.round(r / n);
        g = Math.round(g / n);
        b = Math.round(b / n);
      }
      for (let row = y; row < bottom; row++)
        for (let col = x; col < right; col++) {
          const i = (row * w + col) * 4;
          data[i] = r;
          data[i + 1] = g;
          data[i + 2] = b;
          data[i + 3] = 255;
        }
    }
}

const raw = (data, width, height) => sharp(data, { raw: { width, height, channels: 4 } });
async function overlay(s, file, w, h) {
  let stamp;
  const maxW = s.tile ? Math.max(1, Math.floor(w * 0.44)) : w;
  const maxH = s.tile ? Math.max(1, Math.floor(h * 0.4)) : h;
  if (file) {
    stamp = sharp(file, { limitInputPixels: 24000000 })
      .autoOrient()
      .resize(Math.min(maxW, Math.max(1, Math.round((w * s.size) / 100))), maxH, { fit: 'inside' });
  } else {
    const escaped = s.value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    // Render at a bounded font size, then fit long labels and scale to output pixels.
    const fontSize = Math.min(96, s.size);
    const label = sharp({
      text: {
        text: '<span foreground="' + s.color + '">' + escaped + '</span>',
        font: 'sans ' + (s.bold ? 'bold ' : '') + fontSize,
        rgba: true,
      },
    });
    const meta = await label.metadata();
    stamp = label.resize(Math.min(maxW, Math.max(1, Math.round((meta.width * s.size) / fontSize))), maxH, {
      fit: 'inside',
    });
  }
  const { data, info } = await stamp
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let i = 3; i < data.length; i += 4) data[i] = Math.round((data[i] * s.opacity) / 100);
  const layer = raw(data, info.width, info.height);
  if (s.tile) {
    const padX = Math.min(Math.floor((w - info.width) / 2), Math.round(w * 0.045));
    const padY = Math.min(Math.floor((h - info.height) / 2), Math.round(h * 0.045));
    layer.extend({ top: padY, bottom: padY, left: padX, right: padX, background: '#00000000' });
    return { layer: { input: await layer.png().toBuffer(), tile: true } };
  }
  const left = Math.round(((w - info.width) * s.x) / 100);
  const top = Math.round(((h - info.height) * s.y) / 100);
  return {
    layer: { input: await layer.png().toBuffer(), left, top },
    box: { left, top, width: info.width, height: info.height },
  };
}

async function encode(pixels, o) {
  const make = () => raw(pixels, o.width, o.height);
  if (o.format === 'png') {
    const lossless = await make()
      .png({ compressionLevel: o.kb ? 9 : 6 })
      .toBuffer();
    if (!o.kb || lossless.length <= o.kb * 1024) return lossless;
    for (const colours of [256, 128, 64, 32, 16]) {
      const bytes = await make().png({ palette: true, colours, effort: 3, compressionLevel: 9 }).toBuffer();
      if (bytes.length <= o.kb * 1024) return bytes;
    }
    throw fail('target');
  }
  const attempt = (quality) =>
    o.format === 'jpeg'
      ? make().flatten({ background: '#ffffff' }).jpeg({ quality }).toBuffer()
      : make().webp({ quality }).toBuffer();
  const first = await attempt(o.quality);
  if (!o.kb || first.length <= o.kb * 1024) return first;
  let low = 1,
    high = o.quality - 1,
    best;
  while (low <= high) {
    const q = Math.floor((low + high) / 2);
    const candidate = await attempt(q);
    if (candidate.length <= o.kb * 1024) {
      best = candidate;
      low = q + 1;
    } else high = q - 1;
  }
  if (!best) throw fail('target');
  return best;
}

export async function processBasic({ file, logoFile, options: o }) {
  const source = sharp(file, { limitInputPixels: 24000000, failOn: 'warning' });
  const meta = await source.metadata();
  const { width: w, height: h } = meta.autoOrient;
  validateBasic(o, w, h);
  const input = await source.autoOrient().toColourspace('srgb').ensureAlpha().raw().toBuffer();
  if (o.bg === 'edge') edgeToAlpha(input, w, h, o.tolerance);
  for (const m of o.masks) redact(input, w, m);
  const c = o.crop;
  const crop = await raw(input, w, h)
    .extract({ left: c.left, top: c.top, width: c.width, height: c.height })
    .rotate(o.angle)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = o;
  const transform = raw(crop.data, crop.info.width, crop.info.height)
    .flop(o.flipX)
    .flip(o.flipY)
    .resize(width, height, { fit: 'fill' });
  if (o.brightness !== 100 || o.saturation !== 100)
    transform.modulate({ brightness: o.brightness / 100, saturation: o.saturation / 100 });
  const factor = o.contrast / 100,
    offset = 128 * (1 - factor);
  if (factor !== 1) transform.linear([factor, factor, factor, 1], [offset, offset, offset, 0]);
  const layers = [];
  const bounds = {};
  for (const name of ['logo', 'text']) {
    if (!o[name]) continue;
    const { layer, box } = await overlay(o[name], name === 'logo' ? logoFile : null, width, height);
    if (box) bounds[name] = box;
    layers.push(layer);
  }
  let pixels = await transform.raw().toBuffer();
  if (o.bg !== 'none')
    pixels = await raw(pixels, width, height).flatten({ background: o.color }).ensureAlpha().raw().toBuffer();
  if (layers.length) pixels = await raw(pixels, width, height).composite(layers).raw().toBuffer();
  return { bytes: await encode(pixels, o), width, height, bounds };
}

if (parentPort && workerData?.basicTools) {
  try {
    parentPort.postMessage(await processBasic(workerData.job));
  } catch (error) {
    parentPort.postMessage({ error: error.code === 'basic.target' ? 'target' : 'failed' });
  }
}
let active = 0;
export async function renderBasic(job, signal) {
  signal.throwIfAborted();
  if (active >= 2) throw fail('busy');
  const worker = new Worker(new URL('./basic-tools.mjs', import.meta.url), {
    workerData: { basicTools: true, job },
  });
  active++;
  const abort = () => void worker.terminate();
  try {
    return await new Promise((resolve, reject) => {
      signal.addEventListener('abort', abort, { once: true });
      worker.once('message', (data) => (data.error ? reject(fail(data.error)) : resolve(data)));
      worker.once('error', () => reject(fail('failed')));
      worker.once('exit', () => reject(fail('failed')));
    });
  } finally {
    signal.removeEventListener('abort', abort);
    await worker.terminate();
    active--;
  }
}
