import { useRef, useState, type PointerEvent } from 'react';
import { posterFonts, posterOrder } from '../../server/workflows/catalog.mjs';
import { workflowApi } from '../api';
import type { PosterBox, PosterLayout, PosterText } from '../types';
import { dragBox, type Guides } from './posterTools';

// Estimate ink bounds during a gesture. The preview uses the server's system fonts.
let measure: CanvasRenderingContext2D | null;
function Lettering({ box }: { box: PosterText }) {
  measure ??= document.createElement('canvas').getContext('2d');
  if (!measure || !box.text.trim()) return null;
  const weight = box.bold ? 700 : 400;
  const font = box.font ? posterFonts[box.font] : 'sans-serif';
  measure.font = weight + ' 100px ' + font;
  const {
    width,
    actualBoundingBoxAscent: top,
    actualBoundingBoxDescent: bottom,
  } = measure.measureText(box.text);
  const spacing = box.tracking || 0;
  const extent = width + Math.max(0, Array.from(box.text).length - 1) * spacing;
  const scale = Math.min(
    box.w / Math.max(1, extent),
    box.h / Math.max(1, top + bottom),
    (box.fontSize ?? Infinity) / 100,
  );
  const offset = { left: 0, center: 0.5, right: 1 }[box.align];
  return (
    <text
      x={box.x + (box.w - extent * scale) * offset}
      y={box.y + (box.h + (top - bottom) * scale) / 2}
      fill={box.color}
      fontSize={100 * scale}
      letterSpacing={spacing * scale}
      fontWeight={weight}
      fontFamily={font}
      xmlSpace="preserve"
    >
      {box.text}
    </text>
  );
}

type Props = {
  layout: PosterLayout;
  product: string;
  active?: number;
  snap?: boolean;
  select?: (index: number) => void;
  move?: (index: number, box: PosterBox) => void;
  finish?: () => void;
};

export function PosterArt({ layout, product, active, select, move, snap, finish }: Props) {
  const { width, height, background, photo, texts, fit, color } = layout;
  const drag = useRef<
    | { index: number; x: number; y: number; scale: number; box: PosterBox; resize: boolean; pointer: number }
    | undefined
  >(undefined);
  const [guides, setGuides] = useState<Guides>({});
  const boxes = [photo, ...texts];
  const order = posterOrder(layout).filter((i) => !boxes[i].hidden);
  const start = (e: PointerEvent<SVGElement>, index: number, resize = false) => {
    const svg = e.currentTarget.ownerSVGElement!;
    const scale = svg.getScreenCTM()?.a;
    if (!scale || !e.isPrimary || e.button !== 0 || boxes[index].locked) return;
    e.preventDefault();
    svg.focus({ preventScroll: true });
    svg.setPointerCapture(e.pointerId);
    select?.(index);
    drag.current = {
      index,
      x: e.clientX,
      y: e.clientY,
      scale,
      box: boxes[index],
      resize,
      pointer: e.pointerId,
    };
  };
  const update = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    const { box, guides } = dragBox(
      layout,
      d.index,
      d.box,
      (e.clientX - d.x) / d.scale,
      (e.clientY - d.y) / d.scale,
      d.resize,
      e.shiftKey,
      snap && !e.altKey ? 5 / d.scale : 0,
    );
    setGuides(guides);
    move?.(d.index, box);
  };
  const selected = active !== undefined ? boxes[active] : undefined;
  return (
    <svg
      className="wf-poster-art"
      width="100%"
      height="100%"
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      tabIndex={active === undefined ? undefined : -1}
      onPointerMove={update}
      onLostPointerCapture={(e) => {
        if (drag.current?.pointer !== e.pointerId) return;
        drag.current = undefined;
        setGuides({});
        finish?.();
      }}
    >
      <rect width={width} height={height} fill={color} />
      {background && (
        <image
          href={workflowApi.posterURL(background.id)}
          width={width}
          height={height}
          preserveAspectRatio="xMidYMid slice"
        />
      )}
      {order.map((i) =>
        i === 0 ? (
          <image
            key={0}
            href={product}
            x={photo.x}
            y={photo.y}
            width={photo.w}
            height={photo.h}
            preserveAspectRatio={fit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice'}
          />
        ) : (
          <Lettering key={i} box={texts[i - 1]} />
        ),
      )}
      {active !== undefined &&
        order.map((i) => {
          const { x, y, w, h, locked } = boxes[i];
          return (
            <rect
              key={i}
              x={x}
              y={y}
              width={w}
              height={h}
              fill="transparent"
              pointerEvents={locked ? 'none' : 'all'}
              cursor="move"
              stroke={active === i ? '#7654ff' : '#89849b'}
              strokeWidth={active === i ? 2 : 1}
              strokeDasharray={active === i ? undefined : '4 4'}
              vectorEffect="non-scaling-stroke"
              onPointerDown={(e) => start(e, i)}
            />
          );
        })}
      {selected && active !== undefined && !selected.hidden && !selected.locked && (
        <g cursor="nwse-resize" onPointerDown={(e) => start(e, active, true)}>
          {[true, false].map((hit) => (
            <circle
              key={String(hit)}
              cx={selected.x + selected.w}
              cy={selected.y + selected.h}
              r={Math.max(width, height) * 0.012}
              fill={hit ? 'transparent' : '#7654ff'}
              stroke={hit ? 'transparent' : '#fff'}
              strokeWidth={hit ? 16 : 2}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>
      )}
      <g stroke="#e42d91" strokeWidth={1.5} pointerEvents="none">
        {guides.x !== undefined && (
          <line x1={guides.x} x2={guides.x} y2={height} vectorEffect="non-scaling-stroke" />
        )}
        {guides.y !== undefined && (
          <line y1={guides.y} y2={guides.y} x2={width} vectorEffect="non-scaling-stroke" />
        )}
      </g>
    </svg>
  );
}
