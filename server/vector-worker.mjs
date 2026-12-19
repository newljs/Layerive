import { parentPort, workerData } from 'node:worker_threads';
import sharp from 'sharp';
import tracer from '@visioncortex/vtracer';
import { looksLikePoster, posterPaths } from './vector-poster.mjs';
import { typeset, replaceSavedText } from './vector-text.mjs';

async function trace({ file, mode, quality, preview, detail, smooth, lines, savedSvg }) {
  if (savedSvg) {
    const svg = replaceSavedText(savedSvg, lines);
    const { width, height } = await sharp(Buffer.from(savedSvg)).metadata();
    return render(svg, width, height, 'native', (svg.match(/<path /g) || []).length, preview);
  }
  const image = sharp(file, { limitInputPixels: 64_000_000 });
  const meta = await image.metadata();
  if (!['jpeg', 'png', 'webp'].includes(meta.format)) throw new Error();
  const auto = mode === 'auto';
  if (auto && Math.min(meta.width, meta.height) >= 256) {
    const sample = await image.clone().autoOrient().resize(640, 640, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#fff' }).greyscale().raw().toBuffer({ resolveWithObject: true });
    if (looksLikePoster(sample.data, sample.info.width)) mode = 'poster';
  }
  const limit = { fast: 1024, standard: 2048, high: 4096 }[quality];
  const edge = preview ? Math.min(mode === 'poster' ? 1280 : 640, limit) : limit;
  const { data, info: { width, height } } = await image.autoOrient()
    .resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  // Sample coarse colour bins to distinguish flat artwork from textured images.
  const bins = new Set();
  const stride = 4 * Math.max(1, Math.floor(width * height / 16000));
  for (let i = 0; i < data.length; i += stride) {
    if (data[i + 3] >= 128) bins.add((data[i] >> 4) * 256 + (data[i + 1] >> 4) * 16 + (data[i + 2] >> 4));
  }
  const curveStyle = bins.size <= 32 ? 'logo' : 'art';
  let style = mode === 'auto' ? curveStyle : mode;
  const ink = style === 'ink';
  // VTracer's binary tracer ignores alpha. Make transparent pixels white for it.
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) data.fill(ink ? 255 : 0, i, i + 4);
    else data[i + 3] = 255;
  }
  const text = typeset(data, width, height, lines, ink);
  let paths;
  if (style === 'poster') {
    paths = posterPaths(data, width, height, detail, smooth);
    if (!paths && auto) style = curveStyle;
  }
  if (style !== 'poster') paths = traceCurves(data, width, height, style, detail, smooth);
  if (!paths || paths.length > 16000) return { error: 'complex' };
  if (!paths.length && !text.length) return { error: 'empty' };
  // Avoid translucent seams between adjacent filled regions at fractional zoom.
  const rendering = style === 'poster' ? ' shape-rendering="crispEdges"' : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"${rendering}>\n${paths.concat(text).join('\n')}\n</svg>`;
  return render(svg, width, height, style, paths.length, preview);
}

async function render(svg, width, height, style, paths, preview) {
  const bytes = Buffer.byteLength(svg);
  if (bytes > 5_000_000) return { error: 'complex' };
  const colors = new Set(svg.match(/fill="#[\da-f]{6}"/gi)).size;
  const thumb = await sharp(Buffer.from(svg)).resize(900, 900, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  return { style, bytes, svg: preview ? undefined : svg, preview: thumb.toString('base64'), width, height, paths, colors };
}

function traceCurves(data, width, height, style, detail, smooth) {
  const ink = style === 'ink';
  // Removing the only lettering can leave a fully transparent canvas.
  // VTracer traps on empty colour input, but the text alone is a valid SVG.
  if (!ink) {
    let alpha = 3;
    while (alpha < data.length && !data[alpha]) alpha += 4;
    if (alpha >= data.length) return [];
  }
  const raw = tracer.convertPixels(data, width, height, {
    clustering: ink ? 'bw' : 'color-cluster',
    ...(ink ? { binaryThreshold: 155 } : {
      colorPrecision: (style === 'logo' ? 5 : 6) + Math.floor(detail / 4),
      layerDifference: (style === 'logo' ? 36 : 26) - detail * 2,
      maxColors: (style === 'logo' ? 8 : 32) + detail * (style === 'logo' ? 3 : 10),
    }),
    filterSpeckle: Math.min(Math.floor(Math.min(width, height) / 24), 10 - detail),
    simplify: smooth / 4, pathPrecision: 2, optimize: 1,
  });
  return raw.length > 5_000_000 ? null : raw.match(/<path [^>]+\/>/g) || [];
}

trace(workerData).then(result => parentPort.postMessage(result))
  .catch(() => parentPort.postMessage({ error: 'failed' }));
