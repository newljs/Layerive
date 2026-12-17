import sharp from 'sharp';
import { looksLikePoster } from './vector-poster.mjs';

// A canvas-preserving operation can intentionally recolor the entire image.
// Conversely, outpainting needs to protect the original even as the canvas grows.
const scopes = new Map([
  ['edit_text', '只改指定字形，定位框不是重绘范围。旧笔画露出的空隙按紧邻底色和纹理补齐，保留其他文字、底板、边框、箭头、连线和标志。'],
  ['remove_watermark', '只修补已确认水印遮挡的像素，按相邻底色、纹理和光照复原，保留非水印文字及标志。'],
  ['remove_element', '仅在指定删除目标、其专属痕迹及其遮挡范围内按周围底色、纹理与光照修补，保留其余内容。'],
  ['local_edit', '仅在选区内按要求修改，接缝从选区内侧匹配原图光照和底色，框外保持原样。'],
  ['fusion', '以图1为底图，仅在融合对象及必要的接合、投影处适配光照和色彩，保留图1其余区域，不套用图2的整体色调。'],
  ['remove_background', '只移除背景并处理透明边缘，保留前景原色与明暗，不为主体重新打光。'],
  ['enhance', '只改善细节、对焦和噪点，保留各区域原有明暗与光影，尤其是背景、品牌色和文字填色，不添加描边。'],
  ['outpaint', '仅生成新增画布区域，原图范围内不重绘、不裁切、不重新打光。'],
]);

export function precisionEditConstraints(operation) {
  const scope = scopes.get(operation);
  if (!scope) return '';
  return scope + '\n未修改区域保持输入图1各位置的 RGB 值和绝对亮度。禁止全图调色、提亮或压暗，保持曝光、对比度、色相、饱和度、色温、白平衡和 Gamma 不变，不加滤镜或 HDR。';
}

// Sample the current source before provider resizing. Use the most frequent sampled color
// from each frequent bin, excluding transparency and high-contrast boundaries.
export async function textColorReference(bytes) {
  const { data, info } = await sharp(bytes).autoOrient()
    .resize(640, 640, { fit: 'inside', withoutEnlargement: true, kernel: 'nearest' })
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const gray = new Uint8Array(info.width * info.height);
  const bins = new Map();
  const frequencies = new Map();
  for (let p = 0; p < gray.length; p++) {
    const i = p * 4;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    gray[p] = (77 * r + 150 * g + 29 * b) >> 8;
    if (data[i + 3] !== 255 || p % info.width === 0 || data[i - 1] !== 255) continue;
    if (Math.max(Math.abs(r - data[i - 4]), Math.abs(g - data[i - 3]), Math.abs(b - data[i - 2])) > 4) continue;
    const key = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4);
    const color = (r << 16) | (g << 8) | b;
    const frequency = (frequencies.get(color) || 0) + 1;
    frequencies.set(color, frequency);
    const bin = bins.get(key) || { count: 0, peak: 0 };
    bin.count++;
    if (frequency > bin.peak) {
      bin.peak = frequency;
      bin.rgb = [r, g, b];
    }
    bins.set(key, bin);
  }
  const colors = [];
  let area = 0;
  for (const { count, rgb } of [...bins.values()].sort((a, b) => b.count - a.count)) {
    if (count < gray.length * 0.015) break;
    area += count;
    if (colors.length < 6 && !colors.some(c => c.every((value, channel) => Math.abs(value - rgb[channel]) < 24))) {
      colors.push(rgb);
    }
  }
  if (!colors.length) return '';
  const palette = colors.map(rgb => '#' + Buffer.from(rgb).toString('hex')).join('、');
  const diagram = looksLikePoster(gray, info.width) || (colors.length >= 2 && area > gray.length * 0.5);
  return (diagram ? '图表及版式中的白底、纯色色块保持均匀，不增加渐变、纸纹、暗角或色偏。\n' : '')
    + `原图大面积颜色采样：${palette}。仅供核对原位置的颜色，不按色卡重涂，不把色值写入画面。`;
}
