// Sample the original sRGB pixels, before flattening or tracing. A colour bin
// collects compression noise, but the returned RGB is an actual stroke pixel.
export function strokeColor({ data, width, height }, rect) {
  const left = Math.floor(rect.x * width / 100), top = Math.floor(rect.y * height / 100);
  const right = Math.min(width, Math.ceil((rect.x + rect.width) * width / 100));
  const bottom = Math.min(height, Math.ceil((rect.y + rect.height) * height / 100));
  if (right - left < 2 || bottom - top < 2) return;
  const dx = Math.ceil((right - left) / 256), dy = Math.ceil((bottom - top) / 96);
  const offset = (x, y) => (y * width + x) * 4;

  // A flat border is a better background reference than a single edge pixel
  // (tight boxes often touch a glyph). On gradients use each column instead.
  const border = new Map();
  let background, peak = 0, edges = 0;
  function observe(i) {
    const key = data[i + 3] < 128 ? -1 : (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    const count = (border.get(key) || 0) + 1;
    border.set(key, count);
    edges++;
    if (count > peak) { peak = count; background = i; }
  }
  for (let x = left; x < right; x += dx) {
    observe(offset(x, top));
    observe(offset(x, bottom - 1));
  }
  for (let y = top; y < bottom; y += dy) {
    observe(offset(left, y));
    observe(offset(right - 1, y));
  }

  const flat = peak * 2 >= edges;
  const bins = new Map(), colors = new Map();
  let samples = 0;
  for (let x = left; x < right; x += dx) {
    const a = flat ? background : offset(x, top);
    const b = flat ? background : offset(x, bottom - 1);
    for (let y = top; y < bottom; y += dy) {
      samples++;
      const i = offset(x, y);
      if (data[i + 3] < 128) continue;
      const t = (y - top) / (bottom - top - 1);
      const delta = c => data[i + c] - (data[a + c] * (1 - t) + data[b + c] * t);
      const contrast = data[a + 3] < 128 && data[b + 3] < 128 ? data[i + 3] ** 2
        : delta(0) ** 2 + delta(1) ** 2 + delta(2) ** 2 + delta(3) ** 2;
      if (contrast < 36) continue;
      // Prefer solid coverage over the more numerous blended pixels of thin type.
      const weight = contrast ** 2;
      const rgb = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      const key = rgb & 0xf0f0f0;
      const bin = bins.get(key) || { score: 0, peak: 0, count: 0 };
      const color = colors.get(rgb) || { score: 0, count: 0 };
      color.score += weight;
      color.count++;
      colors.set(rgb, color);
      if (color.score > bin.peak) { bin.peak = color.score; bin.rgb = rgb; }
      bin.score += weight;
      bin.count++;
      bins.set(key, bin);
    }
  }
  let best, score = 0;
  for (const bin of bins.values()) {
    if (bin.count < Math.max(3, samples * 0.005)) continue;
    // Repeated identical pixels are stronger evidence than scattered shades.
    const rank = bin.score + 2 * bin.peak;
    if (rank > score) { score = rank; best = bin; }
  }
  if (!best) return;
  // On a textured background a handful of unrelated shades isn't a fill.
  if (!flat && best.count < 12 && colors.get(best.rgb).count < 3) return;
  let fill = best.rgb;
  if (flat) {
    // Two antialiased edges can outnumber a one-pixel core in the same bin.
    let strongest = 0;
    for (const [rgb, color] of colors) {
      if ((rgb & 0xf0f0f0) !== (best.rgb & 0xf0f0f0) || color.score < best.peak / 3) continue;
      const strength = color.score / color.count;
      if (strength > strongest) { strongest = strength; fill = rgb; }
    }
  }
  return '#' + fill.toString(16).padStart(6, '0');
}
