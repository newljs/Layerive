import { Worker } from 'node:worker_threads';
import { httpError } from './http-request.mjs';

export const paddleModel = Object.freeze({
  id: 'local:paddleocr',
  name: 'PaddleOCR · PP-OCRv5 Mobile',
  fingerprint: 'ppocrv5-mobile:1.0.0:960:v1',
});

let worker;
let idle;
let busy = false;

function dispose() {
  clearTimeout(idle);
  void worker?.terminate();
  worker = undefined;
}

// Keep the WASM heap out of the HTTP process's main thread. Only a single
// inference may own the worker, including during startup and cancellation.
export async function recognizePaddle(file, signal) {
  signal.throwIfAborted();
  if (busy) throw httpError(409, 'ocr.busy', '飞桨正在识别其他图片，请稍后重试');
  busy = true;
  clearTimeout(idle);
  try {
    if (!worker) {
      worker = new Worker(new URL('./paddle-worker.mjs', import.meta.url));
      const instance = worker;
      // A worker can emit a late startup error after its caller has aborted.
      instance.on('error', () => { if (worker === instance) worker = undefined; });
      instance.once('exit', () => { if (worker === instance) worker = undefined; });
    }
    const current = worker;
    current.ref();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
    const segments = await new Promise((resolve, reject) => {
      function cleanup() {
        deadline.removeEventListener('abort', abort);
        current.off('error', failed);
        current.off('exit', failed);
        current.off('message', done);
      }
      function abort() { cleanup(); reject(deadline.reason); }
      function failed() { cleanup(); reject(new Error('PaddleOCR worker stopped')); }
      function done(result) {
        if (result.error) return failed();
        cleanup();
        resolve(result.segments);
      }
      current.once('error', failed);
      current.once('exit', failed);
      current.once('message', done);
      deadline.addEventListener('abort', abort, { once: true });
      current.postMessage(file);
    });
    current.unref();
    idle = setTimeout(dispose, 180000).unref();
    return segments;
  } catch (error) {
    dispose();
    signal.throwIfAborted();
    if (error.name === 'TimeoutError') throw httpError(504, 'ocr.timeout', '本地识别超时，请手动框选或选择大模型');
    throw httpError(422, 'ocr.failed', '飞桨识别失败，请重试、手动框选或选择大模型');
  } finally {
    busy = false;
  }
}
