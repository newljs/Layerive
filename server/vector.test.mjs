import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { validateVector, vectorize } from './vector.mjs';
import { svgRecognition, typeset, vectorLines } from './vector-text.mjs';

test('SVG limits never truncate the shared recognition cache', () => {
  const line = { text: 'A', rect: { x: 1, y: 1, width: 5, height: 2 } };
  const cache = [{ text: 'unpositioned' }, { ...line, text: 'a'.repeat(501) }, ...Array(105).fill(line)];
  const result = svgRecognition(cache);
  assert.equal(result.skipped, 7);
  assert.equal(cache.length, 107);
  assert.equal(vectorLines(result.segments).length, 100);
  assert.equal(result.segments[0].color, '#111111');
  const full = { ...line, rect: { x: 0, y: 0, width: 100, height: 100 } };
  assert.equal(svgRecognition([full, line]).skipped, 1);
  assert.deepEqual(svgRecognition([]), { segments: [], skipped: 0 });
});

test('editable SVG text removes original glyph pixels only inside the box and escapes markup', () => {
  const line = { text: 'A & <script>中文', color: '#AABBCC', bold: true, rect: { x: 20, y: 20, width: 60, height: 60 } };
  const pixels = Buffer.alloc(400, 255);
  pixels[0] = 12;
  pixels[4 * 55] = 0;
  const [tag] = typeset(pixels, 10, 10, vectorLines([line]), false);
  assert.equal(pixels[0], 12);
  assert.equal(pixels[4 * 55], 255);
  assert.match(tag, /A &amp; &lt;script&gt;中文/);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10">\n${tag}\n</svg>`;
  validateVector(svg);
  assert.throws(() => validateVector(svg.replace('xml:space', 'onclick')));
  assert.throws(() => validateVector(svg.replace('&lt;script&gt;', '<script>')));
  assert.throws(() => vectorLines([{ ...line, color: 'url(x)' }]));
  assert.throws(() => vectorLines([{ ...line, rect: { ...line.rect, width: 90 } }]));
});

test('local vector tracing preserves transparent margins, bounds output and supports cancellation', async () => {
  const dir = await mkdtemp(path.resolve(import.meta.dirname, '../work/vector-test-'));
  const file = path.join(dir, 'source.png');
  const rect = await sharp({ create: { width: 300, height: 250, channels: 4, background: '#17244c' } }).png().toBuffer();
  await sharp({ create: { width: 1280, height: 640, channels: 4, background: '#00000000' } })
    .composite([{ input: rect }]).png().toFile(file);
  const options = { mode: 'auto', quality: 'fast', detail: 5, smooth: 3 };
  const controller = new AbortController();
  const job = vectorize(file, options, controller.signal);
  controller.abort();
  await assert.rejects(job);
  const signal = new AbortController().signal;
  const preview = await vectorize(file, { ...options, preview: true }, signal);
  assert.equal(preview.width, 640);
  assert.equal(preview.svg, undefined);
  for (const mode of ['ink','art','logo','auto','poster']) {
    const result = await vectorize(file, { ...options, mode }, signal);
    assert.equal(result.width, 1024);
    assert.equal(result.height, 512);
    assert.ok(result.paths > 0);
    const pixels = await sharp(Buffer.from(result.svg)).ensureAlpha().raw().toBuffer();
    assert.equal(pixels[3], 0);
    assert.equal(pixels[(256 * 1024 + 512) * 4 + 3], 255);
    assert.throws(() => validateVector(result.svg.replace('<path', '<path onclick="alert(1)"')));
  }
});

test('poster mode keeps thin strokes, holes and diagonal contacts at native resolution', async () => {
  const dir = await mkdtemp(path.resolve(import.meta.dirname, '../work/vector-test-'));
  const file = path.join(dir, 'poster.png');
  const width = 704, height = 288;
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const u = x % 16, v = y % 16;
      if ((u === 2 || u === 12) && v >= 2 && v <= 12 ||
          (v === 2 || v === 12) && u >= 2 && u <= 12 ||
          (u === v && u > 3 && u < 11)) data.writeUInt32BE(0x075C43FF, offset);
      if (u === 7 && v === 9) data.writeUInt32BE(0x00000000, offset);
    }
  }
  await sharp(data, { raw: { width, height, channels: 4 } }).png().toFile(file);
  const options = { mode: 'auto', quality: 'standard', detail: 5, smooth: 4 };
  const signal = new AbortController().signal;
  const preview = await vectorize(file, { ...options, preview: true }, signal);
  assert.equal(preview.style, 'poster');
  assert.equal(preview.width, width);
  const result = await vectorize(file, options, signal);
  assert.equal(result.style, 'poster');
  assert.equal(result.paths, 2);
  assert.doesNotMatch(result.svg, /<image|data:/);
  assert.throws(() => validateVector(result.svg.replace('crispEdges', 'crispEdges" onload="bad')));
  const pixels = await sharp(Buffer.from(result.svg)).ensureAlpha().raw().toBuffer();
  assert.ok(data.equals(pixels));
});
