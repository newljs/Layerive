import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recognizePaddle } from './paddle-ocr.mjs';

test('local OCR handles contention and releases the worker on cancellation', async () => {
  const controller = new AbortController();
  const second = new AbortController();
  const active = recognizePaddle('unused.png', controller.signal);
  await assert.rejects(recognizePaddle('other.png', second.signal), { code: 'ocr.busy' });
  controller.abort();
  await assert.rejects(active, { name: 'AbortError' });
  await assert.rejects(recognizePaddle('unused.png', controller.signal), { name: 'AbortError' });
  const next = recognizePaddle('other.png', second.signal);
  second.abort();
  await assert.rejects(next, { name: 'AbortError' });
});
