import { useState, useRef, type PointerEvent, type CSSProperties } from 'react';
import { useLanguage } from '../i18n';
import type { ProjectImage } from '../types';
import type { Mask, Box } from './types';
import { Glyph } from './Controls';

export const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const bound = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(v)));
type Drag = { x: number; y: number; box: Box; handle: string; index: number };
export function resize(
  { box, handle, x, y }: Drag,
  px: number,
  py: number,
  w: number,
  h: number,
  ratio: number,
): Box {
  const dx = px - x,
    dy = py - y;
  if (handle === 'move')
    return { ...box, left: bound(box.left + dx, 0, w - box.width), top: bound(box.top + dy, 0, h - box.height) };
  const draw = handle === 'draw';
  const west = draw ? dx < 0 : handle.includes('w'),
    north = draw ? dy < 0 : handle.includes('n');
  const centerX = !draw && !west && !handle.includes('e'),
    centerY = !draw && !north && !handle.includes('s');
  const ax = draw ? x : box.left + (centerX ? 0.5 : west ? 1 : 0) * box.width;
  const ay = draw ? y : box.top + (centerY ? 0.5 : north ? 1 : 0) * box.height;
  const limitW = centerX ? 2 * Math.min(ax, w - ax) : west ? ax : w - ax;
  const limitH = centerY ? 2 * Math.min(ay, h - ay) : north ? ay : h - ay;
  let width = draw ? Math.abs(dx) : box.width + (centerX ? 0 : west ? -dx : dx);
  let height = draw ? Math.abs(dy) : box.height + (centerY ? 0 : north ? -dy : dy);
  if (ratio) {
    const byY = centerX || (!centerY && !draw && Math.abs(dy) * ratio > Math.abs(dx));
    width = Math.min(
      limitW,
      limitH * ratio,
      draw ? Math.min(width, height * ratio) : byY ? height * ratio : width,
    );
    height = width / ratio;
  }
  width = bound(width, 1, limitW);
  height = bound(height, 1, limitH);
  return {
    left: bound(ax - width * (centerX ? 0.5 : west ? 1 : 0), 0, w - width),
    top: bound(ay - height * (centerY ? 0.5 : north ? 1 : 0), 0, h - height),
    width,
    height,
  };
}

export default function Selection({
  image,
  crop,
  masks,
  redact,
  ratio,
  onBox,
  active,
  onActive,
  drawNew,
}: {
  image: ProjectImage;
  crop: Box;
  masks: Mask[];
  redact: boolean;
  ratio: number;
  onBox: (b: Box, index?: number) => void;
  active: number;
  onActive: (v: number) => void;
  drawNew: boolean;
}) {
  const { t } = useLanguage();
  const w = image.width!,
    h = image.height!;
  const [draft, setDraft] = useState<{ index: number; box: Box }>();
  const pointer = useRef<Drag | null>(null);
  function position(e: PointerEvent) {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: bound((w * (e.clientX - r.left)) / r.width, 0, w),
      y: bound((h * (e.clientY - r.top)) / r.height, 0, h),
    };
  }
  function selection(e: PointerEvent) {
    const drag = pointer.current;
    if (!drag || !e.isPrimary) return;
    const { x, y } = position(e);
    if (x === drag.x && y === drag.y) return;
    if (drag.handle === 'draw' && (x === drag.x || y === drag.y)) return;
    return { index: drag.index, box: resize(drag, x, y, w, h, redact ? 0 : ratio) };
  }
  const css = (b: Box): CSSProperties => ({
    left: (100 * b.left) / w + '%',
    top: (100 * b.top) / h + '%',
    width: (100 * b.width) / w + '%',
    height: (100 * b.height) / h + '%',
  });
  const grips = handles.map((handle) => (
    <span key={handle} className={'bt-grip ' + handle} data-handle={handle} />
  ));
  const current = !redact && draft ? draft.box : crop;
  const cropped = crop.width < w || crop.height < h;
  const movable = !drawNew && cropped;
  return (
    <div
      className="bt-source"
      style={{ aspectRatio: w / h, width: 'min(100%, ' + (w / h) * 100 + 'cqh)' }}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        const target = e.target as HTMLElement;
        const mask = target.closest<HTMLElement>('[data-index]');
        const index = mask ? Number(mask.dataset.index) : -1;
        const handle = target.closest<HTMLElement>('[data-handle]')?.dataset.handle || 'draw';
        pointer.current = { ...position(e), index, box: mask ? masks[index] : crop, handle };
        e.currentTarget.setPointerCapture(e.pointerId);
        if (redact) onActive(index);
      }}
      onPointerMove={(e) => {
        if (pointer.current && e.isPrimary) setDraft(selection(e));
      }}
      onPointerUp={(e) => {
        if (!e.isPrimary) return;
        const result = selection(e);
        pointer.current = null;
        setDraft(undefined);
        if (result) onBox(result.box, result.index);
      }}
      onLostPointerCapture={() => {
        pointer.current = null;
        setDraft(undefined);
      }}
    >
      <img src={image.url} alt={t('basic.original')} />
      {masks.map((m, index) => (
        <div
          className={'bt-mask' + (redact && index === active ? ' active' : '')}
          data-index={redact && !drawNew ? index : undefined}
          data-handle={redact && !drawNew ? 'move' : undefined}
          key={index}
          style={css(draft?.index === index ? draft.box : m)}
        >
          <b>{index + 1}</b>
          {redact && index === active && grips}
        </div>
      ))}
      {redact && draft?.index === -1 && <div className="bt-mask" style={css(draft.box)} />}
      {cropped || (draft && !redact) ? (
        <div className="bt-shade">
          <div style={css(current)} />
        </div>
      ) : null}
      {(!redact || cropped) && (
        <div
          className={'bt-crop' + (redact ? ' bt-guide' : '')}
          style={css(current)}
          data-handle={!redact && movable ? 'move' : undefined}
        >
          {!redact && !drawNew && (
            <>
              {grips}
              {movable && (
                <span className="bt-move" title={t('basic.move')}>
                  <Glyph name="move" />
                </span>
              )}
            </>
          )}
        </div>
      )}
      {draft && (
        <div className="bt-live-size">
          {draft.box.width} × {draft.box.height}
        </div>
      )}
    </div>
  );
}
