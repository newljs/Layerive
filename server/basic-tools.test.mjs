import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { processBasic, validateBasic } from './basic-tools.mjs';

const defaults = (width, height) => ({
  crop: { left: 0, top: 0, width, height },
  width,
  height,
  angle: 0,
  flipX: false,
  flipY: false,
  masks: [],
  bg: 'none',
  color: '#123456',
  tolerance: 0,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  text: null,
  logo: null,
  format: 'png',
  quality: 95,
  kb: 0,
});
async function process(file, options, logoFile) {
  const { bytes } = await processBasic({ file, options, logoFile });
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixel = (x, y) => [...data.subarray(4 * (info.width * y + x), 4 * (info.width * y + x + 1))];
  return { data, info, pixel, bytes };
}
const rgba = (values, width) =>
  sharp(Buffer.from(values.flatMap((v) => [v, 0, 0, 255])), {
    raw: { width, height: values.length / width, channels: 4 },
  })
    .png()
    .toBuffer();

test('crop, clockwise rotation, mirror, resizing and redactions use oriented source pixels', async () => {
  const file = await rgba([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 4);
  const options = { ...defaults(2, 3), angle: 90, crop: { left: 1, top: 1, width: 3, height: 2 } };
  const reds = (r) => [...r.data].filter((_, i) => i % 4 === 0);
  assert.deepEqual(reds(await process(file, options)), [10, 6, 11, 7, 12, 8]);
  assert.deepEqual(reds(await process(file, { ...options, flipX: true })), [6, 10, 7, 11, 8, 12]);
  assert.deepEqual(reds(await process(file, { ...options, flipY: true })), [12, 8, 11, 7, 10, 6]);
  assert.deepEqual(
    reds(
      await process(file, {
        ...options,
        masks: [
          { left: 1, top: 1, width: 3, height: 1, mode: 'pixel', block: 4 },
          { left: 1, top: 2, width: 1, height: 1, mode: 'cover', block: 4 },
        ],
      }),
    ),
    [0, 7, 11, 7, 12, 7],
  );
  const { info } = await process(file, { ...options, width: 40, height: 15 });
  assert.deepEqual([info.width, info.height], [40, 15]);
  const jpeg = await sharp(file).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const oriented = await process(jpeg, defaults(3, 4));
  assert.deepEqual(oriented.data, await sharp(jpeg).autoOrient().ensureAlpha().raw().toBuffer());
});
test('replace edge-connected color, preserve islands, fill alpha and adjust tones', async () => {
  const file = await rgba(
    [0, 0, 0, 0, 0, 0, 100, 100, 100, 0, 0, 100, 0, 100, 0, 0, 100, 100, 100, 0, 0, 0, 0, 0, 0],
    5,
  );
  const result = await process(file, { ...defaults(5, 5), bg: 'edge' });
  assert.deepEqual(result.pixel(0, 0), [18, 52, 86, 255]);
  assert.deepEqual(result.pixel(2, 2), [0, 0, 0, 255]);
  const tone = await process(file, { ...defaults(5, 5), brightness: 120, saturation: 0, contrast: 85 });
  const [r, g, b] = tone.pixel(1, 1);
  assert.equal(r, g);
  assert.equal(g, b);
  const clear = await sharp({ create: { width: 1, height: 1, channels: 4, background: '#00000000' } })
    .png()
    .toBuffer();
  assert.deepEqual((await process(clear, { ...defaults(1, 1), bg: 'alpha' })).pixel(0, 0), [18, 52, 86, 255]);
  assert.deepEqual(
    (await process(clear, { ...defaults(1, 1), format: 'jpeg' })).pixel(0, 0),
    [255, 255, 255, 255],
  );
});
test('watermark layers can be placed, tiled, blended and contain literal markup', async () => {
  const file = await sharp({ create: { width: 140, height: 70, channels: 4, background: '#ffffff' } })
    .png()
    .toBuffer();
  const logoFile = await sharp({ create: { width: 10, height: 10, channels: 4, background: '#ff0000' } })
    .png()
    .toBuffer();
  const logo = { x: 100, y: 100, id: 'logo', size: 20, opacity: 50, tile: false };
  const options = { ...defaults(140, 70), logo };
  const { bounds } = await processBasic({ file, options, logoFile });
  assert.deepEqual(bounds.logo, { left: 112, top: 42, width: 28, height: 28 });
  const placed = await process(file, options, logoFile);
  assert.deepEqual(placed.pixel(0, 0), [255, 255, 255, 255]);
  const [red, green, blue, alpha] = placed.pixel(139, 69);
  assert.equal(red, 255);
  assert.equal(alpha, 255);
  assert.ok(Math.abs(green - 127) <= 1 && Math.abs(blue - 127) <= 1);
  const text = { x: 0, y: 0, opacity: 100, color: '#000000', value: '<A&B>', bold: true, size: 20, tile: true };
  const stamped = await process(file, { ...options, logo: { ...logo, tile: true }, text }, logoFile);
  assert.ok(stamped.data.includes(0));
  assert.notDeepEqual(stamped.data, placed.data);
});
test('compression respects explicit byte limits, refuses impossible sizes, rejects invalid settings', async () => {
  const file = await sharp(randomBytes(128 * 128 * 3), { raw: { width: 128, height: 128, channels: 3 } })
    .png()
    .toBuffer();
  const o = defaults(128, 128);
  for (const format of ['png', 'webp', 'jpeg']) {
    const { bytes } = await process(file, { ...o, format, kb: 15 });
    assert.equal((await sharp(bytes).metadata()).format, format);
    assert.ok(bytes.length <= 15 * 1024);
  }
  await assert.rejects(process(file, { ...o, kb: 1 }), { code: 'basic.target' });
  for (const bad of [
    { angle: 5 },
    { crop: { ...o.crop, left: 1 } },
    { masks: [{}] },
    { format: 'svg' },
    { quality: 0 },
    { kb: -1 },
    { text: {} },
    { logo: {} },
    { bg: 'bad' },
    { tolerance: 255 },
  ])
    assert.throws(() => validateBasic({ ...o, ...bad }, 128, 128), { code: 'basic.invalid' });
  assert.throws(() => validateBasic({ ...o, width: 6000, height: 6000 }, 128, 128), { code: 'basic.limit' });
});
