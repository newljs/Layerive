import { useRef, useState, type PointerEvent } from 'react';
import type { VectorLine } from './api';
import type { ProjectImage } from './types';

type Rect = VectorLine['rect'];

export function VectorTextOverlay({ image, lines, selected, drawing, choose, finish }: {
  image: ProjectImage; lines: VectorLine[]; selected: number; drawing: boolean;
  choose: (index: number) => void; finish: (rect: Rect) => void;
}) {
  const width = image.width || 1, height = image.height || 1;
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<Rect>();
  function point(event: PointerEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM()!;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: Math.max(0, Math.min(100, p.x * 100 / width)), y: Math.max(0, Math.min(100, p.y * 100 / height)) };
  }
  function move(event: PointerEvent<SVGSVGElement>, done: boolean) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const p = point(event);
    const rect = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), width: Math.abs(p.x - start.x), height: Math.abs(p.y - start.y) };
    if (!done) return setDraft(rect);
    drag.current = null;
    setDraft(undefined);
    if (rect.width * width >= 200 && rect.height * height >= 200) finish(rect);
  }
  function box(rect: Rect, index: number) {
    return <rect key={index} x={rect.x * width / 100} y={rect.y * height / 100}
      width={rect.width * width / 100} height={rect.height * height / 100}
      className={index === selected || index === -1 ? 'active' : ''}
      vectorEffect="non-scaling-stroke" onClick={() => !drawing && choose(index)} />;
  }
  return <svg className={'vector-boxes' + (drawing ? ' drawing' : '')} viewBox={`0 0 ${width} ${height}`}
    onPointerDown={event => {
      if (!drawing || event.button !== 0 || drag.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { ...point(event), id: event.pointerId };
    }}
    onPointerMove={event => move(event, false)} onPointerUp={event => move(event, true)}
    onPointerCancel={() => { drag.current = null; setDraft(undefined); }}>
    {lines.map((line, i) => box(line.rect, i))}
    {draft && box(draft, -1)}
  </svg>;
}
