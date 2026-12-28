import sharp from 'sharp';
import { posterFonts, posterOrder, posterThemes } from './catalog.mjs';

function escapedText(copy) {
  return copy.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

// Only the fixed markup sets colors. Render customer copy as literal text, then
// fit the measured glyphs (including CJK and wide Latin characters) to the panel.
async function caption(copy, color, headline, y) {
  const escaped = escapedText(copy);
  const text = '<span foreground="' + color + '">' + escaped + '</span>';
  const { data, info } = await sharp({
    text: { text, font: headline ? 'sans bold 124' : 'sans 54', rgba: true },
  })
    .resize(1060, headline ? 128 : 58, { fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer({ resolveWithObject: true });
  return { input: data, left: Math.round((1200 - info.width) / 2), top: Math.round(y - info.height / 2) };
}

async function customPoster(image, layout, background) {
  const { width, height, photo, fit, texts, color } = layout;
  const base = background
    ? sharp(background, { limitInputPixels: 40_000_000 })
        .resize(width, height, { fit: 'cover' })
        .flatten({ background: color })
        .toColourspace('srgb')
    : sharp({ create: { width, height, channels: 3, background: color } });
  const layers = [];
  for (const index of posterOrder(layout)) {
    if (index === 0) {
      if (!photo.hidden) {
        const product = await image.resize(photo.w, photo.h, { fit, background: '#00000000' }).png().toBuffer();
        layers.push({ input: product, left: photo.x, top: photo.y });
      }
      continue;
    }
    const box = texts[index - 1];
    if (box.hidden || !box.text.trim()) continue;
    // Pango spacing is in 1/1024 points. Measure at 128 so large requested
    // sizes and long variable values don't require a huge source raster.
    const spacing = box.tracking ? ' letter_spacing="' + Math.round(box.tracking * 128 * 1024 / 100) + '"' : '';
    const glyphs = sharp({
      text: {
        text: '<span foreground="' + box.color + '"' + spacing + '>' + escapedText(box.text) + '</span>',
        font: (box.font ? posterFonts[box.font] : 'sans') + (box.bold ? ' bold 128' : ' 128'),
        rgba: true,
      },
    });
    let w = box.w, h = box.h;
    if (box.fontSize) {
      const meta = await glyphs.metadata();
      w = Math.min(w, Math.max(1, Math.round(meta.width * box.fontSize / 128)));
      h = Math.min(h, Math.max(1, Math.round(meta.height * box.fontSize / 128)));
    }
    const { data, info } = await glyphs
      .resize(w, h, { fit: 'inside' })
      .png()
      .toBuffer({ resolveWithObject: true });
    const offset = { left: 0, center: 0.5, right: 1 }[box.align];
    layers.push({
      input: data,
      left: box.x + Math.round((box.w - info.width) * offset),
      top: box.y + Math.round((box.h - info.height) / 2),
    });
  }
  return (layers.length ? base.composite(layers) : base).png().toBuffer();
}

export async function poster(image, { value, headline, subtitle, layout }, background) {
  if (layout) return customPoster(image, layout, background);
  const { ink, base, accent } = posterThemes[value];
  const frame = Buffer.from(`<svg width="1200" height="1600" xmlns="http://www.w3.org/2000/svg">
    <rect width="1200" height="1600" fill="${base}"/>
    <g fill="${accent}">
      <path d="M600 34q4 24 28 28-24 4-28 28-4-24-28-28 24-4 28-28"/>
      <rect x="450" y="60" width="100" height="4"/><rect x="650" y="60" width="100" height="4"/>
      <circle cx="1180" cy="1510" r="290"/><circle cx="15" cy="1630" r="210"/>
    </g>
    <rect x="44" y="444" width="1112" height="1112" rx="36" fill="#fff"/>
  </svg>`);
  const photo = await image.resize(1056, 1056, { fit: 'contain', background: '#ffffff' }).png().toBuffer();
  const layers = [
    { input: photo, top: 472, left: 72 },
    await caption(headline, ink, true, subtitle ? 205 : 255),
  ];
  if (subtitle) layers.push(await caption(subtitle, ink, false, 347));
  return sharp(frame).composite(layers).png().toBuffer();
}

export function productPrompt({ value, instruction }) {
  const style =
    value === 'studio'
      ? '制作电商棚拍主图。使用明亮的中性无缝背景、柔和侧光和真实接触阴影，清理杂物，主体居中，四周留出安全边距。'
      : '制作电商生活场景图。根据商品用途搭建可信的使用环境，搭配少量符合比例的道具与自然光，背景适当虚化，商品是唯一视觉主角。';
  return [
    style,
    value === 'outdoor' && '户外自然场景，林间柔和日光，石材台面，远处绿植虚化。',
    value === 'holiday' && '节日礼赠场景，红金丝带与暖色散景，少量礼盒点缀。',
    instruction,
    '只输出一张正方形商品实拍图。完整呈现原商品，严格保持数量、外形、比例、配色、材质、纹理、包装、品牌标志和原有文字。不要裁切或遮挡商品，不添加促销文案、价格、水印、边框或拼图。',
  ]
    .filter(Boolean)
    .join('\n');
}
