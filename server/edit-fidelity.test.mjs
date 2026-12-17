import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { precisionEditConstraints, textColorReference } from './edit-fidelity.mjs';

test('text edits sample the current flat colors and ignore transparent areas and tiny accents', async () => {
  const swatch = (background, left, width) => ({
    input: { create: { width, height: 300, channels: 3, background } }, left, top: 0,
  });
  const bytes = await sharp({ create: { width: 1200, height: 300, channels: 4, background: '#00000000' } })
    .composite([swatch('#f7f7f7', 0, 40), swatch('#fcfeff', 40, 460), swatch('#018476', 500, 300), swatch('#eb7123', 800, 200), swatch('#ff00ff', 1000, 2)])
    .png().toBuffer();
  const prompt = await textColorReference(bytes);
  assert.deepEqual(prompt.match(/#[a-f0-9]{6}/g), ['#fcfeff', '#018476', '#eb7123']);
  assert.match(prompt, /纯色色块/);
  const transparent = await sharp({ create: { width: 64, height: 64, channels: 4, background: '#00000000' } }).png().toBuffer();
  assert.equal(await textColorReference(transparent), '');
});

test('only scoped edits receive color protection', () => {
  for (const operation of ['edit_text', 'remove_element', 'remove_watermark', 'remove_background', 'fusion', 'local_edit', 'outpaint', 'enhance']) {
    assert.match(precisionEditConstraints(operation), /RGB.*绝对亮度/, operation);
  }
  for (const operation of ['recipe_colorize', 'extract_asset', 'edit_prompt', 'batch_edit', 'text_to_image']) {
    assert.equal(precisionEditConstraints(operation), '', operation);
  }
});
