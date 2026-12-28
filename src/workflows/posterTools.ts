import { useRef, useState } from 'react';
import type { PosterBox, PosterLayout } from '../types';

export function bound(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.round(n)));
}

type Snapshot = { layout: PosterLayout; active: number };
type History = { past: Snapshot[]; current: Snapshot; future: Snapshot[]; group?: string };

export function usePosterHistory(initial: () => PosterLayout) {
  const [state, set] = useState<History>(() => ({
    past: [],
    current: { layout: initial(), active: 0 },
    future: [],
  }));
  const sequence = useRef(0);
  const separate = () => {
    sequence.current++;
  };
  const select = (active: number) => {
    separate();
    set((s) => ({ ...s, current: { ...s.current, active } }));
  };
  const change = (update: (layout: PosterLayout) => PosterLayout, active?: number, gesture?: string) => {
    const group = gesture && gesture + sequence.current;
    set((s) => {
      const layout = update(s.current.layout);
      if (JSON.stringify(layout) === JSON.stringify(s.current.layout)) return s;
      return {
        past: group && s.group === group ? s.past : [...s.past.slice(-59), s.current],
        current: { layout, active: active ?? s.current.active },
        future: [],
        group,
      };
    });
  };
  const undo = () =>
    set((s) =>
      s.past.length
        ? {
            past: s.past.slice(0, -1),
            current: s.past[s.past.length - 1],
            future: [s.current, ...s.future],
          }
        : s,
    );
  const redo = () =>
    set((s) =>
      s.future.length
        ? {
            past: [...s.past, s.current],
            current: s.future[0],
            future: s.future.slice(1),
          }
        : s,
    );
  return {
    ...state.current,
    change,
    separate,
    select,
    undo,
    redo,
    canUndo: !!state.past.length,
    canRedo: !!state.future.length,
  };
}

type Axis = 'x' | 'y';
export type Guides = Partial<Record<Axis, number>>;

export function dragBox(
  layout: PosterLayout,
  index: number,
  origin: PosterBox,
  dx: number,
  dy: number,
  resizing: boolean,
  proportional: boolean,
  threshold: number,
) {
  const { width, height } = layout;
  const { x, y, w, h } = origin;
  const guides: Guides = {};
  const others = [layout.photo, ...layout.texts].filter((b, i) => i !== index && !b.hidden);
  function snap(axis: Axis, value: number, max: number) {
    const start = axis === 'x' ? x : y;
    const size = axis === 'x' ? w : h;
    const dim = axis === 'x' ? 'w' : 'h';
    const limit = axis === 'x' ? width : height;
    const min = resizing ? 1 : 0;
    let result = bound(value, min, max);
    if (threshold <= 0) return result;
    const targets = [0, limit / 2, limit];
    for (const b of others) targets.push(b[axis], b[axis] + b[dim] / 2, b[axis] + b[dim]);
    let best = Infinity;
    for (const target of targets) {
      for (const offset of resizing ? [start] : [0, size / 2, size]) {
        const candidate = Math.round(target - offset);
        const distance = Math.abs(value - candidate);
        if (candidate >= min && candidate <= max && distance <= threshold && distance < best) {
          result = candidate;
          guides[axis] = target;
          best = distance;
        }
      }
    }
    return result;
  }
  if (!resizing) {
    return { box: { x: snap('x', x + dx, width - w), y: snap('y', y + dy, height - h), w, h }, guides };
  }
  if (proportional) {
    const scale = Math.min(
      (width - x) / w,
      (height - y) / h,
      Math.max(0, 1 + (dx * w + dy * h) / (w * w + h * h)),
    );
    return { box: { x, y, w: bound(w * scale, 1, width - x), h: bound(h * scale, 1, height - y) }, guides };
  }
  return { box: { x, y, w: snap('x', w + dx, width - x), h: snap('y', h + dy, height - y) }, guides };
}
