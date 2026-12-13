// Normalized coordinates keep the reduced preview and the full-size render in sync.
export function placement(width, height, source, { scale, dx, dy }) {
  const ratio = Math.min(width / source.width, height / source.height) * scale;
  const w = Math.max(1, Math.round(source.width * ratio));
  const h = Math.max(1, Math.round(source.height * ratio));
  return { w, h, x: Math.round((width - w) / 2 + dx * width), y: Math.round((height - h) / 2 + dy * height) };
}

export function bounds(width, height, rect) {
  const [x, y, u, v] = rect;
  return [Math.floor(x * width), Math.floor(y * height), Math.ceil(u * width), Math.ceil(v * height)];
}

// Compute the maximum coverage of a stroke so slowing the pointer doesn't increase opacity.
export function paint(base, source, stroke) {
  const { width, height, data } = base;
  const fit = placement(width, height, source, stroke);
  const mask = new Uint8Array(width * height);
  let left = width,
    right = 0,
    top = height,
    bottom = 0;
  if (stroke.rect) {
    const [l, t, r, b] = bounds(width, height, stroke.rect);
    [left, top, right, bottom] = stroke.outside ? [0, 0, width, height] : [l, t, r, b];
    if (stroke.outside) mask.fill(255);
    for (let y = t; y < b; y++) mask.fill(stroke.outside ? 0 : 255, y * width + l, y * width + r);
  } else {
    const radius = Math.max(0.75, stroke.radius * Math.min(width, height));
    const fade = Math.max(0.001, radius * (1 - stroke.hardness));
    const points = stroke.points;
    let ax = points[0] * width,
      ay = points[1] * height;
    for (let i = 0; i < points.length; i += 2) {
      const bx = points[i] * width,
        by = points[i + 1] * height;
      const vx = bx - ax,
        vy = by - ay,
        dist = vx * vx + vy * vy || 1;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - radius));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - radius));
      const x1 = Math.min(width, Math.ceil(Math.max(ax, bx) + radius));
      const y1 = Math.min(height, Math.ceil(Math.max(ay, by) + radius));
      left = Math.min(left, x0);
      top = Math.min(top, y0);
      right = Math.max(right, x1);
      bottom = Math.max(bottom, y1);
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          if (mask[y * width + x] === 255) continue;
          const px = x + 0.5 - ax,
            py = y + 0.5 - ay;
          const t = Math.max(0, Math.min(1, (px * vx + py * vy) / dist));
          const d = Math.sqrt((px - t * vx) ** 2 + (py - t * vy) ** 2);
          const j = y * width + x;
          if (d < radius) mask[j] = Math.max(mask[j], Math.round(255 * Math.min(1, (radius - d) / fade)));
        }
      ax = bx;
      ay = by;
    }
  }
  let touched = false;
  for (let y = Math.max(top, fit.y); y < Math.min(bottom, fit.y + fit.h); y++) {
    const row = Math.floor(((y - fit.y + 0.5) * source.height) / fit.h) * source.width;
    for (let x = Math.max(left, fit.x); x < Math.min(right, fit.x + fit.w); x++) {
      const index = y * width + x;
      if (!mask[index]) continue;
      touched = true;
      const i = index * 4,
        j = (row + Math.floor(((x - fit.x + 0.5) * source.width) / fit.w)) * 4;
      const weight = (mask[index] / 255) * stroke.opacity;
      const a = data[i + 3] * (1 - weight),
        b = source.data[j + 3] * weight;
      for (let k = 0; k < 3; k++)
        data[i + k] =
          weight === 1
            ? source.data[j + k]
            : Math.round((data[i + k] * a + source.data[j + k] * b) / (a + b || 1));
      data[i + 3] = Math.round(a + b);
    }
  }
  return touched;
}

// Compare visible (premultiplied) RGB and alpha. Ignore hidden RGB under fully transparent pixels.
export function difference(base, source, alignment, threshold, rect) {
  const { width, height, data } = base;
  const fit = placement(width, height, source, alignment);
  const [l, t, r, b] = bounds(width, height, rect || [0, 0, 1, 1]);
  let total = 0,
    inside = 0;
  const heat = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const sx = Math.floor(((x - fit.x + 0.5) * source.width) / fit.w);
      const sy = Math.floor(((y - fit.y + 0.5) * source.height) / fit.h);
      const j = (sy * source.width + sx) * 4;
      const a = data[i + 3],
        c = sx < 0 || sy < 0 || sx >= source.width || sy >= source.height ? 0 : source.data[j + 3];
      let d = Math.abs(a - c);
      for (let k = 0; k < 3; k++)
        d = Math.max(d, Math.round(Math.abs(data[i + k] * a - (c ? source.data[j + k] * c : 0)) / 255));
      if (d > threshold) {
        total++;
        if (x >= l && x < r && y >= t && y < b) inside++;
        heat[i] = 255;
        heat[i + 1] = Math.round(208 * (1 - d / 255));
        heat[i + 2] = 36;
      } else {
        const v = 24 + ((data[i] + data[i + 1] + data[i + 2]) * a) / 1800;
        heat[i] = v;
        heat[i + 1] = v + 4;
        heat[i + 2] = v + 12;
      }
      heat[i + 3] = 255;
    }
  return { heat, total, inside, area: (r - l) * (b - t), pixels: width * height };
}

// Color and structure of small thumbnails. Scores are only a visual heuristic.
export function similarity(a, b) {
  let error = 0;
  for (let i = 0; i < a.length; i += 4) {
    const aa = a[i + 3] / 255,
      ab = b[i + 3] / 255;
    for (let c = 0; c < 3; c++) error += (a[i + c] * aa - b[i + c] * ab) ** 2;
    error += 3 * (a[i + 3] - b[i + 3]) ** 2;
  }
  return Math.max(0, 100 - (100 * Math.sqrt(error / (a.length * 0.75))) / 255);
}

export function lineage(image, versions) {
  const result = [],
    seen = new Set();
  const map = new Map(versions.map((v) => [v.id, v]));
  while (image && !seen.has(image.id)) {
    result.unshift(image);
    seen.add(image.id);
    const version = map.get(image.versionId);
    const parent = map.get(version?.parentVersionId);
    if (!parent) break;
    image =
      version.inputs.find((i) => i.versionId === parent.id) ||
      parent.outputs.find((i) => i.id === parent.selectedImageId) ||
      parent.outputs[0];
  }
  return result;
}
