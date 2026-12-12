import { Worker } from 'node:worker_threads';
import { createHmac, randomBytes } from 'node:crypto';
import { httpError } from './http-request.mjs';
import { parseTextElement, vectorLines } from './vector-text.mjs';

const secret = randomBytes(32);
const errors = {
  failed: '转换失败，请尝试较低精度或更简单的图片',
  complex: '图形过于复杂，请降低精度或减少细节',
  empty: '未识别到轮廓，请切换模式或增加细节',
  busy: '正在处理另一张图片，请稍后重试',
  invalid: '转换参数无效或结果已过期，请重新转换',
};
function failure(code) {
  return httpError(code === 'busy' ? 409 : 422, 'vector.' + code, errors[code]);
}

// Reuse exactly the paths shown to the user without accepting arbitrary SVG uploads.
export function signVector(projectId, imageId, svg) {
  return createHmac('sha256', secret).update(JSON.stringify([projectId, imageId])).update(svg).digest('hex');
}

export function validateVector(svg) {
  if (typeof svg !== 'string' || Buffer.byteLength(svg) > 5_000_000) throw failure('invalid');
  const lines = svg.split('\n', 16103);
  const header = /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="([1-9]\d{0,3})" height="([1-9]\d{0,3})" viewBox="0 0 \1 \2"(?: shape-rendering="crispEdges")?>$/.exec(lines.shift());
  if (!header || +header[1] > 4096 || +header[2] > 4096 || lines.pop() !== '</svg>' ||
      !lines.length || lines.length > 16100) throw failure('invalid');
  let texts = 0;
  for (const line of lines) {
    if (line.startsWith('<text ')) {
      if (++texts > 100 || !parseTextElement(line)) throw failure('invalid');
    } else if (texts || !/^<path d="[MmLlHhVvCcSsQqTtAaZzEe0-9., +\-]+" fill="#[0-9A-Fa-f]{6}"\/>$/.test(line)) throw failure('invalid');
  }
  if (lines.length - texts > 16000) throw failure('invalid');
}

let running = false;
export async function vectorize(file, input, signal, savedSvg) {
  const { mode, quality, detail, smooth, preview = false } = input;
  if (!['auto','logo','ink','art','poster'].includes(mode) || !['fast','standard','high'].includes(quality) ||
      typeof preview !== 'boolean' || [detail, smooth].some(n => !Number.isInteger(n) || n < 0 || n > 10)) throw failure('invalid');
  signal.throwIfAborted();
  if (running) throw failure('busy');
  const worker = new Worker(new URL('./vector-worker.mjs', import.meta.url), {
    workerData: { file, mode, quality, detail, smooth, preview, lines: vectorLines(input.lines), savedSvg },
  });
  running = true;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(preview ? 15000 : 90000)]);
  try {
    const result = await new Promise((resolve, reject) => {
      deadline.addEventListener('abort', () => reject(signal.aborted ? signal.reason : failure('complex')), { once: true });
      worker.once('message', resolve);
      worker.once('error', () => reject(failure('failed')));
      worker.once('exit', () => reject(failure('failed')));
    });
    if (result.error) throw failure(result.error);
    if (!preview) validateVector(result.svg);
    return result;
  } finally {
    await worker.terminate();
    running = false;
  }
}
