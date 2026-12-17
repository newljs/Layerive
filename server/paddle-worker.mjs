import { parentPort } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import * as ort from 'onnxruntime-web';
import { PaddleOcrService, parseRecognitionDictionary } from 'paddleocr';
import sharp from 'sharp';

// Use the Node WASM backend on all targets, including Alpine and Electron.
ort.env.wasm.numThreads = 1;
const assets = new URL('.', import.meta.resolve('pdfmarkdown-ppocrv5-models/package.json'));
const [detector, recognizer, dictionary] = await Promise.all([
  readFile(new URL('detection/PP-OCRv5_mobile_det_infer.ort', assets)),
  readFile(new URL('recognition/PP-OCRv5_mobile_rec_infer.onnx', assets)),
  readFile(new URL('recognition/ppocrv5_dict.txt', assets), 'utf8'),
]);
// This export has an empty second line. The decoder supplies the CTC blank
// itself. Keep real spaces (including the first full-width space) intact.
const service = await PaddleOcrService.createInstance({
  ort, modelPreset: 'PP-OCRv5_mobile',
  detection: { modelBuffer: detector.buffer, maxSideLength: 960, maxCandidates: 256 },
  recognition: { modelBuffer: recognizer.buffer, charactersDictionary: parseRecognitionDictionary(dictionary).filter(Boolean) },
});

// Paddle returns geometry, not a fill. Estimate the stroke colour from the
// most common contrasting pixels against the perimeter, sampling at most
// about 8k pixels per box. SVG users can correct the estimate before export.
function textColor(data, width, height, box) {
  const left = Math.max(0, Math.floor(box.x)), top = Math.max(0, Math.floor(box.y));
  const right = Math.min(width - 1, Math.ceil(box.x + box.width));
  const bottom = Math.min(height - 1, Math.ceil(box.y + box.height));
  const bins = new Map();
  let background, foreground, best = 0;
  const dx = Math.max(1, Math.ceil((right - left) / 128));
  const dy = Math.max(1, Math.ceil((bottom - top) / 64));
  for (let y = top; y <= bottom; y += dy) {
    for (let x = left; x <= right; x += dx) {
      const i = (y * width + x) * 3;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      let bin = bins.get(key);
      if (!bin) {
        bin = { r, g, b, count: 0, edges: 0 };
        bins.set(key, bin);
      }
      bin.count++;
      if (x === left || x + dx > right || y === top || y + dy > bottom) {
        if (++bin.edges > (background?.edges || 0)) background = bin;
      }
    }
  }
  for (const bin of bins.values()) {
    const contrast = Math.hypot(bin.r - background.r, bin.g - background.g, bin.b - background.b);
    const score = contrast * bin.count;
    if (contrast > 40 && score > best) { foreground = bin; best = score; }
  }
  return foreground ? '#' + Buffer.from([foreground.r, foreground.g, foreground.b]).toString('hex') : '#111111';
}

parentPort.on('message', async file => {
  try {
    const { data, info: { width, height } } = await sharp(file, { limitInputPixels: 64000000 })
      .autoOrient().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: 'white' }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    const lines = await service.recognize({ data, width, height });
    const segments = [];
    const percent = (n, size) => Math.max(0, Math.min(100, 100 * n / size));
    for (const { text, box, confidence } of lines) {
      if (!text.trim() || confidence < 0.45) continue;
      const x = percent(box.x, width), y = percent(box.y, height);
      const rect = { x, y, width: percent(box.x + box.width, width) - x, height: percent(box.y + box.height, height) - y };
      if (rect.width > 0 && rect.height > 0) {
        segments.push({ text: text.trim(), rect, color: textColor(data, width, height, box) });
      }
    }
    parentPort.postMessage({ segments });
  } catch {
    parentPort.postMessage({ error: true });
  }
});
