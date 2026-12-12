// Sample the same small reference at both preview and export time.
// Look for sharp local contrast interspersed with uniform background.
export function looksLikePoster(pixels, width) {
  let flat = 0, edges = 0, total = 0;
  for (let i = width + 1; i < pixels.length; i++) {
    if (i % width === 0) continue;
    const contrast = Math.max(Math.abs(pixels[i] - pixels[i - 1]), Math.abs(pixels[i] - pixels[i - width]));
    if (contrast < 8) flat++;
    if (contrast >= 70) edges++;
    total++;
  }
  return flat > total * 0.35 && edges > total * 0.045 && flat + edges > total * 0.68;
}

// Poster artwork often has one-pixel strokes. Keep their exact borders and
// original antialiasing shades instead of fitting splines through them.
export function posterPaths(data, width, height, detail, smooth) {
  const pitch = width + 2;
  const labels = new Uint16Array(pitch * (height + 2));
  const step = Math.round(22 - detail * 1.4);
  const tolerance = smooth;
  const palette = new Map();
  const groups = [null]; // transparent padding
  for (let y = 0; y < height; y++) {
    let p = (y + 1) * pitch + 1;
    let i = y * width * 4;
    for (let x = 0; x < width; x++, p++, i += 4) {
      if (!data[i + 3]) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const key = (Math.round(r / step) << 12) | (Math.round(g / step) << 6) | Math.round(b / step);
      let group = palette.get(key);
      if (!group) {
        if (groups.length > 16000) return null;
        group = { id: groups.length, r: 0, g: 0, b: 0, n: 0, loops: [], x: 0, y: 0 };
        palette.set(key, group);
        groups.push(group);
      }
      // Suppress paper grain without discarding isolated contrasting marks.
      if (tolerance) {
        const left = groups[labels[p - 1]], above = groups[labels[p - pitch]];
        if (left && close(left, r, g, b, tolerance)) group = left;
        else if (above && close(above, r, g, b, tolerance)) group = above;
      }
      labels[p] = group.id;
      group.r += r;
      group.g += g;
      group.b += b;
      group.n++;
    }
  }

  // Walk every boundary with the filled region on the right. Inner rings
  // consequently have the opposite winding and cut holes in the compound path.
  const seen = new Uint8Array(labels.length);
  const forward = [1, pitch, -1, -pitch];
  let size = 0;
  for (let y = 1; y <= height; y++) {
    for (let x = 1; x <= width; x++) {
      const start = y * pitch + x;
      const id = labels[start];
      if (!id || labels[start - pitch] === id || seen[start] & 1) continue;
      let p = start, direction = 0, run = 0;
      const group = groups[id];
      // After Z the current point is the previous ring's start.
      let loop = 'm' + (x - 1 - group.x) + ',' + (y - 1 - group.y);
      group.x = x - 1;
      group.y = y - 1;
      do {
        seen[p] |= 1 << direction;
        const next = p + forward[direction];
        const left = (direction + 3) % 4;
        const diagonal = next + forward[left];
        run++;
        if (labels[next] === id && labels[diagonal] !== id) {
          p = next;
          continue;
        }
        const segment = (direction % 2 ? 'v' : 'h') + (direction < 2 ? run : -run);
        run = 0;
        if (labels[next] === id) {
          p = diagonal;
          direction = left;
        } else {
          direction = (direction + 1) % 4;
        }
        if (p !== start || direction !== 0) loop += segment;
        if (loop.length + size > 5_000_000) return null;
      } while (p !== start || direction !== 0);
      group.loops.push(loop + 'Z');
      size += loop.length + 1;
    }
  }
  const paths = [];
  size = 128; // reserve space for SVG root and closing tag
  for (const group of groups.slice(1)) {
    if (!group.n) continue;
    const fill = [group.r, group.g, group.b].map(sum => Math.round(sum / group.n).toString(16).padStart(2, '0')).join('');
    const path = `<path d="${group.loops.join('')}" fill="#${fill}"/>`;
    size += path.length + 1;
    if (size > 5_000_000) return null;
    paths.push(path);
  }
  return paths;
}

function close(group, r, g, b, tolerance) {
  return Math.abs(group.r - r * group.n) <= tolerance * group.n &&
    Math.abs(group.g - g * group.n) <= tolerance * group.n &&
    Math.abs(group.b - b * group.n) <= tolerance * group.n;
}
