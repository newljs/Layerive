import { parentPort } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import * as ort from 'onnxruntime-web';
import { PaddleOcrService, parseRecognitionDictionary } from 'paddleocr';
import sharp from 'sharp';
import { sampleLineColors } from './vector-text.mjs';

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
        segments.push({ text: text.trim(), rect });
      }
    }
    await sampleLineColors(file, segments);
    parentPort.postMessage({ segments });
  } catch {
    parentPort.postMessage({ error: true });
  }
});
