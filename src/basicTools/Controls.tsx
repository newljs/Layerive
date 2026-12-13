import { useRef, useState, type ReactNode, type PointerEvent } from 'react';
import { useLanguage } from '../i18n';
import type { BasicOptions, Box, LayerBounds } from './types';

const paths = {
  diff: (
    <path d="M12 3v18M8 5H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h4M16 5h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-4M4 15l3-4 2 2m6-3 2-2 4 5" />
  ),
  paint: <path d="M9 13 18 3a2.2 2.2 0 0 1 3 3l-10 9M3 20c3 0 1-7 6-7s4 9-6 7Z" />,
  sheet: <path d="M3 3h7v8H3zM14 3h7v5h-7zM3 15h7v6H3zM14 12h7v9h-7z" />,
  scan: (
    <>
      <path d="M5 17H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v1M12 20H8V8h12v4m-1 7 3 3" />
      <circle cx="16.5" cy="16.5" r="3.5" />
    </>
  ),
  swap: <path d="M3 8h17l-4-4M21 16H4l4 4" />,
  crop: (
    <>
      <path d="M6 3v13a2 2 0 0 0 2 2h13M3 6h13a2 2 0 0 1 2 2v13" />
      <path d="M10 14 21 3" />
    </>
  ),
  resize: (
    <>
      <path d="M4 11V4h7m9 9v7h-7M4 4l6 6m10 10-6-6" />
      <path d="M4 15v5h5M15 4h5v5" opacity=".6" />
    </>
  ),
  adjust: (
    <>
      <circle cx="9" cy="9" r="6" />
      <circle cx="15" cy="9" r="6" />
      <circle cx="12" cy="15" r="6" />
    </>
  ),
  mask: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <path d="M9 3v18m6-18v18M3 9h18M3 15h18" />
      <path fill="currentColor" stroke="none" d="M9 9h6v6H9zm6 6h5v5h-5zM4 4h5v5H4z" />
    </>
  ),
  stamp: <path d="M4 8V5h16v3m-8-3v15m-4 0h8" />,
  export: <path d="M12 3v12m-5-5 5 5 5-5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" />,
  undo: <path d="m8 4-5 5 5 5M4 9h10a6 6 0 0 1 0 12h-2" />,
  redo: <path d="m16 4 5 5-5 5m4-5H10a6 6 0 0 0 0 12h2" />,
  reset: <path d="M4 10a8 8 0 1 1 2 8M4 4v6h6" />,
  compare: (
    <path d="M12 2v20M9 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h4m6 0h4a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-4M3 16l4-4 2 2m6-3 2-2 4 4" />
  ),
  fit: <path d="M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5" />,
  move: <path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3" />,
  pan: (
    <path d="M7 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-7 7c-3 0-5-2-6-4l-3-5c-1-2 1-3 2-2l2 2" />
  ),
};
export function Glyph({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

type Edit = { options: BasicOptions; ratioIndex: number };
type History = { past: Edit[]; present: Edit; future: Edit[]; group?: number };
export function useEdits(initial: BasicOptions) {
  const [history, set] = useState<History>({ past: [], present: { options: initial, ratioIndex: 0 }, future: [] });
  const group = useRef(0);
  function boundary() {
    group.current++;
  }
  function patch(values: Partial<BasicOptions>, continuous = false, ratioIndex?: number) {
    const id = continuous ? group.current : undefined;
    set((prev) => {
      const options = { ...prev.present.options, ...values };
      const same = JSON.stringify(prev.present.options) === JSON.stringify(options);
      const present = {
        options: same ? prev.present.options : options,
        ratioIndex: ratioIndex ?? prev.present.ratioIndex,
      };
      if (same && present.ratioIndex === prev.present.ratioIndex) return prev;
      const past = continuous && prev.group === id ? prev.past : [...prev.past.slice(-49), prev.present];
      return { past, present, future: [], group: id };
    });
  }
  function step(back: boolean) {
    boundary();
    set(({ past, present, future }) => {
      if (back && past.length)
        return { past: past.slice(0, -1), present: past.at(-1)!, future: [present, ...future] };
      if (!back && future.length) return { past: [...past, present], present: future[0], future: future.slice(1) };
      return { past, present, future };
    });
  }
  return {
    o: history.present.options,
    ratioIndex: history.present.ratioIndex,
    patch,
    step,
    boundary,
    canUndo: !!history.past.length,
    canRedo: !!history.future.length,
  };
}

export function Placement({
  bounds,
  options,
  mark,
  move,
  children,
}: {
  bounds?: LayerBounds;
  options: BasicOptions;
  mark: 'text' | 'logo';
  move: (point: { x: number; y: number }) => void;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  const active = bounds?.[mark];
  const { width: w, height: h } = options;
  const previous = useRef<{ x: number; y: number } | undefined>(undefined);
  const [ghost, setGhost] = useState<Box>();
  const box = ghost ?? active;
  const position = (e: PointerEvent) => {
    if (!previous.current || !active) return;
    const r = e.currentTarget.parentElement!.getBoundingClientRect();
    return {
      ...active,
      left: Math.min(
        w - active.width,
        Math.max(0, active.left + ((e.clientX - previous.current.x) * w) / r.width),
      ),
      top: Math.min(
        h - active.height,
        Math.max(0, active.top + ((e.clientY - previous.current.y) * h) / r.height),
      ),
    };
  };
  return (
    <div className="bt-placement" style={{ aspectRatio: w / h, width: 'min(100%, ' + (w / h) * 100 + 'cqh)' }}>
      {children}
      {box && active && (
        <div
          className="bt-placement-box"
          title={t('basic.dragMark')}
          style={{
            left: (box.left * 100) / w + '%',
            top: (box.top * 100) / h + '%',
            width: (box.width * 100) / w + '%',
            height: (box.height * 100) / h + '%',
          }}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            previous.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            if (previous.current && e.isPrimary) setGhost(position(e));
          }}
          onPointerUp={(e) => {
            if (!e.isPrimary) return;
            const end = position(e);
            previous.current = undefined;
            setGhost(undefined);
            const layer = options[mark];
            if (end && layer)
              move({
                x: end.left === active.left ? layer.x : Math.round((end.left * 100) / (w - end.width)),
                y: end.top === active.top ? layer.y : Math.round((end.top * 100) / (h - end.height)),
              });
          }}
          onLostPointerCapture={() => {
            previous.current = undefined;
            setGhost(undefined);
          }}
        >
          {ghost && (
            <span>
              <Glyph name="move" size={16} />
            </span>
          )}
        </div>
      )}
    </div>
  );
}
