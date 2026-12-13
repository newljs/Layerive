import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { paint, placement, type Stroke, type Rect } from '../../server/version-pixels.mjs';
import type { ProjectImage } from '../types';
import { handles, resize } from '../basicTools/Selection';
import { useLanguage } from '../i18n';

export function useBlob(blob?: Blob) {
  const [url, setUrl] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    if (!blob) {
      setUrl(undefined);
      return;
    }
    const next = URL.createObjectURL(blob);
    setUrl({ blob, url: next });
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url?.blob === blob ? url?.url : undefined;
}

function Divider({ position, change }: { position: number; change: (v: number) => void }) {
  const { t } = useLanguage();
  const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)));
  function move(e: PointerEvent<HTMLDivElement>) {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = e.currentTarget.parentElement!.getBoundingClientRect();
    change(clamp((100 * (e.clientX - r.left)) / r.width));
  }
  return (
    <div
      role="slider"
      tabIndex={0}
      className="vt-divider"
      style={{ left: position + '%' }}
      aria-label={t('vt.split')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={position}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.isPrimary && !e.button) e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={move}
      onDoubleClick={() => change(50)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 10 : 1;
        const next: Record<string, number> = {
          ArrowLeft: position - step,
          ArrowRight: position + step,
          ArrowDown: position - step,
          ArrowUp: position + step,
          Home: 0,
          End: 100,
          PageUp: position + 10,
          PageDown: position - 10,
        };
        if (Object.hasOwn(next, e.key)) {
          e.preventDefault();
          change(clamp(next[e.key]));
        }
      }}
    >
      <i>‹ ›</i>
    </div>
  );
}

type Props = {
  split: boolean;
  compare: boolean;
  base: ProjectImage;
  source: ProjectImage;
  images: Map<string, ProjectImage>;
  strokes: Stroke[];
  brush: Stroke;
  rect?: Rect;
  heat?: Blob;
  mode: 'diff' | 'paint';
  overlay: number;
  onRect: (r: Rect) => void;
  onStroke: (stroke: Stroke) => void;
};

async function load(image: ProjectImage) {
  const element = new Image();
  element.src = image.url;
  await element.decode();
  const canvas = document.createElement('canvas');
  const ratio = Math.min(1, 1200 / Math.max(element.naturalWidth, element.naturalHeight));
  canvas.width = Math.max(1, Math.round(element.naturalWidth * ratio));
  canvas.height = Math.max(1, Math.round(element.naturalHeight * ratio));
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(element, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export default function Preview({
  base,
  source,
  split,
  compare,
  images,
  strokes,
  brush,
  rect,
  heat,
  mode,
  overlay,
  onRect,
  onStroke,
}: Props) {
  const { t } = useLanguage();
  const canvas = useRef<HTMLCanvasElement>(null);
  const url = useBlob(heat);
  const [position, setPosition] = useState(50);
  const handle = useRef('draw');
  const [draft, setDraft] = useState<Rect>();
  const drag = useRef<Stroke | null>(null);
  const cursor = useRef<HTMLSpanElement>(null);
  const [error, setError] = useState(false);
  const [ready, setReady] = useState(false);
  const cache = useRef(new Map<string, ImageData>());
  const render = useRef<{ frame: ImageData; ref: ImageData; baseId: string; applied: Stroke[] } | null>(null);
  const drawing = mode === 'paint';
  const frameId = useRef(0);
  const [ratio, setRatio] = useState((base.width || 1) / (base.height || 1));

  useEffect(() => {
    let active = true;
    const used = new Set([base.id, source.id, ...strokes.map((s) => s.id)]);
    for (const key of cache.current.keys()) if (!used.has(key)) cache.current.delete(key);
    const get = async (id: string) => {
      const data = cache.current.get(id) ?? (await load(images.get(id)!));
      if (active) cache.current.set(id, data);
      return data;
    };
    setReady(false);
    setError(false);
    drag.current = null;
    setDraft(undefined);
    const preview = async () => {
      const original = await get(base.id);
      const ref = await get(source.id);
      if (!active) return;
      const { width, height } = original;
      const previous = render.current;
      const reuse = previous?.baseId === base.id && previous.applied.every((s, index) => strokes[index] === s);
      const frame = new ImageData((reuse ? previous.frame : original).data.slice(), width, height);
      if (drawing)
        for (const stroke of strokes.slice(reuse ? previous.applied.length : 0)) {
          const pixels = await get(stroke.id);
          if (!active) return;
          paint(frame, pixels, stroke);
        }
      const c = canvas.current!;
      c.width = width;
      c.height = height;
      c.getContext('2d')!.putImageData(frame, 0, 0);
      render.current = { frame, ref, baseId: base.id, applied: strokes };
      setRatio(width / height);
      setReady(true);
    };
    void preview().catch(() => {
      if (active) setError(true);
    });
    return () => {
      active = false;
      cancelAnimationFrame(frameId.current);
    };
  }, [base, source, strokes, images, drawing]);

  const region = draft ?? rect;
  const { frame, ref } = render.current ?? {};
  const fit = frame && ref && placement(frame.width, frame.height, ref, brush);
  function point(e: PointerEvent) {
    const r = e.currentTarget.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    const x = clamp((e.clientX - r.left) / r.width),
      y = clamp((e.clientY - r.top) / r.height);
    if (cursor.current) {
      const diameter = brush.radius * 2 * Math.min(r.width, r.height);
      Object.assign(cursor.current.style, {
        width: diameter + 'px',
        height: diameter + 'px',
        left: x * 100 + '%',
        top: y * 100 + '%',
      });
    }
    return [x, y];
  }
  // Work in source pixels, even when the preview is downsampled or zoomed.
  function selection(x: number, y: number, u: number, v: number): Rect {
    const w = base.width || frame!.width,
      h = base.height || frame!.height;
    const [l, t, r, b] = rect ?? [0, 0, 1, 1];
    const box = { left: l * w, top: t * h, width: (r - l) * w, height: (b - t) * h };
    const next = resize({ box, handle: handle.current, index: -1, x: x * w, y: y * h }, u * w, v * h, w, h, 0);
    return [next.left / w, next.top / h, (next.left + next.width) / w, (next.top + next.height) / h];
  }
  function move(e: PointerEvent) {
    if (!e.isPrimary) return;
    const [x, y] = point(e);
    const stroke = drag.current;
    if (!stroke || !frame || !ref) return;
    const p = stroke.points;
    if (!drawing) {
      setDraft(selection(p[0], p[1], x, y));
      return;
    }
    const spacing = Math.max(0.8, stroke.radius * Math.min(frame.width, frame.height) * 0.08);
    if (Math.hypot((x - p.at(-2)!) * frame.width, (y - p.at(-1)!) * frame.height) >= spacing) p.push(x, y);
    cancelAnimationFrame(frameId.current);
    frameId.current = requestAnimationFrame(() => {
      if (!drag.current) return;
      const preview = new ImageData(frame.data.slice(), frame.width, frame.height);
      paint(preview, ref, stroke);
      canvas.current!.getContext('2d')!.putImageData(preview, 0, 0);
    });
  }
  function finish(e: PointerEvent, cancel = false) {
    if (!drag.current || !e.isPrimary) return;
    move(e);
    const stroke = drag.current;
    drag.current = null;
    setDraft(undefined);
    cancelAnimationFrame(frameId.current);
    if (frame) canvas.current!.getContext('2d')!.putImageData(frame, 0, 0);
    if (cancel) return;
    if (drawing) {
      const [x, y] = point(e);
      if (x !== stroke.points.at(-2) || y !== stroke.points.at(-1)) stroke.points.push(x, y);
      onStroke(stroke);
    } else {
      const [x, y] = point(e);
      const r = selection(stroke.points[0], stroke.points[1], x, y);
      if (
        handle.current === 'draw'
          ? x !== stroke.points[0] && y !== stroke.points[1]
          : x !== stroke.points[0] || y !== stroke.points[1]
      )
        onRect(r);
    }
  }
  return (
    <>
      {error ? (
        <p role="alert">{t('vt.readError')}</p>
      ) : (
        <div
          className={'vt-image ' + (drawing ? 'is-brush' : '')}
          style={{ aspectRatio: ratio, width: 'min(100%, ' + ratio * 100 + 'cqh)' }}
          onPointerDown={(e) => {
            if (!ready || compare || !e.isPrimary || e.button !== 0) return;
            handle.current = (e.target as HTMLElement).dataset.handle || 'draw';
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { ...brush, points: point(e) };
            move(e);
          }}
          onPointerMove={move}
          onPointerUp={(e) => finish(e)}
          onPointerCancel={(e) => finish(e, true)}
          onLostPointerCapture={(e) => finish(e, true)}
        >
          <canvas ref={canvas} />
          {drawing && compare && (
            <div className="vt-layer">
              <img src={base.url} alt={t('vt.after')} />
            </div>
          )}
          {fit && frame && (drawing ? overlay > 0 && !compare : split || compare) && (
            <div
              className={'vt-layer' + (drawing ? ' vt-overlay' : '')}
              style={{
                opacity: drawing ? overlay : 1,
                clipPath: split && !compare ? 'inset(0 ' + (100 - position) + '% 0 0)' : undefined,
              }}
            >
              <img
                src={source.url}
                alt={t('vt.before')}
                style={{
                  left: (100 * fit.x) / frame.width + '%',
                  top: (100 * fit.y) / frame.height + '%',
                  width: (100 * fit.w) / frame.width + '%',
                  height: (100 * fit.h) / frame.height + '%',
                }}
              />
            </div>
          )}
          {!drawing && !compare && url && <img src={url} alt={t('vt.diff')} />}
          {!drawing && !compare && region && (
            <span
              className="vt-box"
              data-handle="move"
              style={{
                left: region[0] * 100 + '%',
                top: region[1] * 100 + '%',
                width: (region[2] - region[0]) * 100 + '%',
                height: (region[3] - region[1]) * 100 + '%',
              }}
            >
              {handles.map((k) => (
                <span className={'bt-grip ' + k} key={k} data-handle={k} />
              ))}
            </span>
          )}
          {split && !compare && (
            <>
              <Divider position={position} change={setPosition} />
              {position > 21 && <b className="vt-tag">{t('vt.before')}</b>}
              {position < 79 && <b className="vt-tag right">{t('vt.after')}</b>}
            </>
          )}
          {compare && <b className="vt-tag">{t(drawing ? 'vt.after' : 'vt.before')}</b>}
          {drawing && !compare && <span className="vt-cursor" ref={cursor} />}
        </div>
      )}
    </>
  );
}
