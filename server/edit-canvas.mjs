import sharp from 'sharp';
import { httpError } from './http-request.mjs';
import { normalizeSenseNovaInput, SENSENOVA_SIZE_STEP } from './local-edit.mjs';

const decodeOptions = { limitInputPixels: 40_000_000, failOn: 'warning' };
const formats = ['png', 'jpeg', 'webp'];

function ratioDistance(left, right) {
  return Math.abs(Math.log((left.width * right.height) / (left.height * right.width)));
}

function nearestEditSize(sizes, source) {
  const distance = size => {
    const [width, height] = size.split('x').map(Number);
    return ratioDistance(source, { width, height });
  };
  return sizes.reduce((best, size) => distance(size) < distance(best) ? size : best);
}

export async function prepareEditCanvas(image, bytes, sizes, senseNova) {
  const metadata = await sharp(bytes, decodeOptions).metadata().catch(() => ({}));
  const source = metadata.autoOrient;
  if (!source?.width || !source.height || !formats.includes(metadata.format) || metadata.pages > 1) {
    throw httpError(400, 'image.invalidEditSource', '此操作仅支持可读取的静态 PNG、JPEG、WebP 图片');
  }
  const size = nearestEditSize(sizes, source);
  if (!senseNova) return { image: { ...image, buffer: bytes }, size, source, canvas: source };

  if (Math.max(source.width / source.height, source.height / source.width) > 3) {
    throw httpError(422, 'image.unsupportedEditCanvas', '当前图片比例超出日日新保留原画布编辑的范围，请更换图片模型');
  }
  const { buffer, mime_type, width, height } = await normalizeSenseNovaInput(bytes, undefined, { fillCanvas: true });
  return {
    image: { ...image, buffer, mime_type, width, height, senseNovaNormalized: true },
    size, source, canvas: { width, height },
  };
}

function matchesFrame(result, frame, senseNova) {
  const distance = ratioDistance(result, frame);
  if (distance <= Math.log(1.01)) return true;

  // SenseNova's auto output can land on a different 32px grid size from
  // the input. Allow one step per axis around a single uniform scale,
  // capped at 3% so small images cannot admit large changes of aspect.
  const step = SENSENOVA_SIZE_STEP;
  if (!senseNova || result.width % step || result.height % step || distance > Math.log(1.03)) return false;
  return Math.abs(result.width * frame.height - result.height * frame.width) <= step * (frame.width + frame.height);
}

export async function restoreEditCanvas({ source, canvas, image }, output) {
  const result = sharp(output.bytes, decodeOptions);
  const { format, autoOrient, orientation, pages } = await result.metadata().catch(() => ({}));
  if (!autoOrient?.width || !autoOrient.height || !formats.includes(format) || pages > 1) {
    throw httpError(502, 'image.invalidOutput', '模型返回的图片损坏或格式不受支持');
  }
  // Accept minor rounding differences and the original aspect ratio when a
  // provider already reversed its own canvas alignment. Both frames cover the
  // full source image, so there is no padding to include in the saved output.
  const senseNova = image?.senseNovaNormalized;
  if (!matchesFrame(autoOrient, canvas, senseNova) && !matchesFrame(autoOrient, source, senseNova)) {
    throw httpError(422, 'image.changedEditCanvas', '图片模型改变了画布比例，已保留原图。请重试或更换图片编辑模型。');
  }
  const mimeType = 'image/' + format;
  if (autoOrient.width === source.width && autoOrient.height === source.height && (!orientation || orientation === 1)) {
    return { ...output, mimeType, ...source };
  }
  const bytes = await result.autoOrient().resize(source.width, source.height, { fit: 'fill' }).toFormat(format).toBuffer();
  return { ...output, bytes, mimeType, ...source };
}
