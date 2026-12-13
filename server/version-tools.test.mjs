import assert from 'node:assert/strict';
import { test } from 'node:test';
import { difference, lineage, paint, similarity } from './version-pixels.mjs';
import { validateMerge } from './version-merge.mjs';

const stroke = { id: 'b', dx: 0, dy: 0, scale: 1, opacity: 1, hardness: 1, radius: 0.1, points: [0.5, 0.5] };
const pixels = (values) => ({
  width: values.length,
  height: 1,
  data: new Uint8ClampedArray(values.flatMap((v) => [v, 0, 0, 255])),
});

test('change percentages use independent denominators and visible pixels, with a strict threshold', () => {
  const a = pixels([30, 34, 51, 255]),
    b = pixels([30, 30, 30, 0]);
  const result = difference(a, b, stroke, 4, [0, 0, 0.75, 1]);
  assert.deepEqual([result.inside, result.total, result.area, result.pixels], [1, 2, 3, 4]);
  assert.deepEqual([...result.heat.slice(-4)], [255, 0, 36, 255]);
  a.data[15] = b.data[15] = 0;
  assert.equal(difference(a, b, stroke, 4).total, 1);
  b.data[15] = 255;
  assert.equal(difference(a, b, stroke, 4).total, 2);
  assert.equal(similarity(a.data, a.data), 100);
  assert.ok(similarity(a.data, b.data) < 90);
});

test('restore either side, retain alpha, handle clipping and apply opacity once per stroke', () => {
  const base = pixels([0, 0, 0, 0]),
    ref = pixels([255, 255, 255, 255]);
  ref.data[3] = 0;
  const rect = [0.25, 0, 0.75, 1];
  paint(base, ref, { ...stroke, rect, outside: true });
  assert.deepEqual([...base.data], [255, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 255, 255, 0, 0, 255]);
  paint(base, ref, { ...stroke, rect, outside: false, opacity: 0.5 });
  assert.equal(base.data[4], 128);
  const brush = pixels([0, 0, 0, 0]);
  paint(brush, ref, { ...stroke, points: [0.375, 0.5, 0.625, 0.5, 0.375, 0.5], opacity: 0.5 });
  assert.deepEqual([...brush.data], [0, 0, 0, 255, 128, 0, 0, 255, 128, 0, 0, 255, 0, 0, 0, 255]);
  assert.equal(paint(brush, ref, { ...stroke, dx: 1 }), false);
  paint(brush, ref, { ...stroke, dx: 0.25, rect, outside: false });
  assert.equal(brush.data[7], 0);
});

test('version timeline follows the actual multi-output source and terminates on cycles', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((id, i) => ({ id, versionId: i === 2 ? 'child' : 'parent' }));
  const parent = { id: 'parent', selectedImageId: 'a', outputs: [a, b], inputs: [] };
  const child = { id: 'child', parentVersionId: 'parent', outputs: [c], inputs: [b] };
  assert.deepEqual(lineage(c, [parent, child]), [b, c]);
  parent.parentVersionId = 'child';
  assert.deepEqual(lineage(c, [parent, child]), [b, c]);
});

test('merge input has bounded geometry and source count', () => {
  const input = { imageId: 'a', strokes: [stroke] };
  assert.deepEqual(validateMerge(input), ['b']);
  for (const bad of [
    { points: [] },
    { id: 'a' },
    { dx: -2 },
    { points: [1, NaN] },
    { scale: 0 },
    { rect: [1, 0, 0, 1], outside: false },
    { opacity: 2 },
  ]) {
    assert.throws(() => validateMerge({ ...input, strokes: [{ ...stroke, ...bad }] }), { code: 'vt.invalid' });
  }
  assert.throws(
    () =>
      validateMerge({ ...input, strokes: Array.from({ length: 13 }, (_, id) => ({ ...stroke, id: String(id) })) }),
    { code: 'vt.invalid' },
  );
});
