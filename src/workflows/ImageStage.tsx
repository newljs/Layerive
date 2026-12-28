import { useEffect, useRef, useState, type ReactNode } from 'react';
import { workflowApi } from '../api';
import { Icon } from '../Icon';
import { useLanguage } from '../i18n';
import type { Workflow } from '../types';
import { emptyFlow, usesModel } from './catalog';

export function useFileURL(file?: Blob, thumb = false) {
  const remote = file && workflowApi.sourceURL(file, thumb);
  const [current, setCurrent] = useState<{ file: Blob; url: string }>();
  useEffect(() => {
    if (!file || remote) {
      setCurrent(undefined);
      return;
    }
    const url = URL.createObjectURL(file);
    setCurrent({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file, remote]);
  if (remote) return remote;
  return current && current.file === file ? current.url : undefined;
}

export function Thumb({ file }: { file: File }) {
  return <img loading="lazy" draggable={false} src={useFileURL(file, true)} alt="" />;
}

type Mode = 'before' | 'after' | 'pair' | 'split';
const fit = { zoom: 1, x: 0, y: 0 };
function constrain(zoom: number, x: number, y: number) {
  const limit = (zoom - 1) * 50;
  const bound = (v: number) => Math.min(limit, Math.max(-limit, v));
  return { zoom, x: bound(x), y: bound(y) };
}
type FrameProps = {
  before?: string;
  after?: string;
  label: string;
  footer?: ReactNode;
};
export function ImageStage({ before, after, label, footer }: FrameProps) {
  const { t } = useLanguage();
  const [mode, setMode] = useState<Mode>('pair');
  const [expanded, expand] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (expanded) dialog.current?.showModal();
  }, [expanded]);
  const [split, setSplit] = useState(50);
  const [view, setView] = useState(fit);
  const [sizes, setSizes] = useState<Record<string, string>>({});
  const drag = useRef<{ startX: number; startY: number; view: typeof fit } | null>(null);
  const shown = after ? mode : 'before';
  const changeZoom = (delta: number) =>
    setView((v) => constrain(Math.min(6, Math.max(1, v.zoom + delta)), v.x, v.y));
  const splitAt = (value: number) => setSplit(Math.max(0, Math.min(100, value)));
  const slide = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.parentElement!.getBoundingClientRect();
    splitAt(Math.round((100 * (e.clientX - rect.left)) / rect.width));
  };
  const frame = (src: string | undefined, title: string, clipped = false) => (
    <div
      className="wf-plane"
      style={clipped ? { clipPath: `inset(0 ${100 - split}% 0 0)` } : undefined}
      onPointerDown={(e) => {
        if (view.zoom === 1 || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { startX: e.clientX, startY: e.clientY, view };
      }}
      onPointerMove={(e) => {
        if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const { startX, startY, view: start } = drag.current;
        setView(
          constrain(
            start.zoom,
            start.x + ((e.clientX - startX) * 100) / e.currentTarget.clientWidth,
            start.y + ((e.clientY - startY) * 100) / e.currentTarget.clientHeight,
          ),
        );
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onDoubleClick={() => setView(view.zoom > 1 ? fit : { ...fit, zoom: 2 })}
    >
      {src && (
        <img
          key={src}
          src={src}
          alt={title}
          draggable={false}
          style={{ transform: `translate(${view.x}%,${view.y}%) scale(${view.zoom})` }}
          onLoad={({ currentTarget: im }) => {
            const size = im.naturalWidth + ' × ' + im.naturalHeight;
            setSizes((old) => ({
              ...(before && { [before]: old[before] }),
              ...(after && { [after]: old[after] }),
              [src]: size,
            }));
          }}
        />
      )}
    </div>
  );
  const labels = { before: t('wf.source'), after: label, pair: t('ws.sideBySide'), split: t('ws.slider') };
  const content = (
    <section className="wf-stage-view">
      <div className="wf-row wf-canvas-tools">
        {after ? (
          <div className="wf-switch">
            {(['before', 'after', 'pair', 'split'] as const).map((key) => (
              <button key={key} aria-pressed={mode === key} onClick={() => setMode(key)}>
                {labels[key]}
              </button>
            ))}
          </div>
        ) : (
          <strong>{labels.before}</strong>
        )}
        <div className="wf-zoom">
          <button disabled={view.zoom === 1} title={t('common.zoomOut')} onClick={() => changeZoom(-0.5)}>
            <Icon name="minus" />
          </button>
          <button title={t('basic.fit')} onClick={() => setView(fit)}>
            {view.zoom * 100}%
          </button>
          <button disabled={view.zoom === 6} title={t('common.zoomIn')} onClick={() => changeZoom(0.5)}>
            <Icon name="plus" />
          </button>
          <button
            ref={launcher}
            title={t(expanded ? 'wf.close' : 'wf.expand')}
            onClick={() => (expanded ? dialog.current?.close() : expand(true))}
          >
            <Icon name={expanded ? 'close' : 'box'} />
          </button>
        </div>
      </div>
      <div className={'wf-viewport wf-mode-' + shown} data-zoom={view.zoom > 1}>
        {shown !== 'after' && frame(before, labels.before, shown === 'split')}
        {shown !== 'before' && frame(after, labels.after)}
        {shown === 'split' && (
          <div
            className="wf-divider"
            tabIndex={0}
            role="slider"
            aria-label={t('ws.sliderAria')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={split}
            style={{ left: split + '%' }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              slide(e);
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) slide(e);
            }}
            onKeyDown={(e) => {
              const by = e.shiftKey ? 10 : 1;
              const keys: Record<string, number> = {
                ArrowLeft: split - by,
                ArrowRight: split + by,
                Home: 0,
                End: 100,
              };
              if (Object.hasOwn(keys, e.key)) {
                e.preventDefault();
                splitAt(keys[e.key]);
              }
            }}
          >
            <span aria-hidden="true">‹ ›</span>
          </div>
        )}
        {shown !== 'after' && <small>{labels.before}</small>}
        {shown !== 'before' && <small className="wf-right">{labels.after}</small>}
      </div>
      <div className="wf-row wf-caption">
        <small>
          {before && sizes[before]}
          {after && sizes[after] && (before && sizes[before] ? ' → ' : '') + sizes[after]}
        </small>
        {footer}
      </div>
    </section>
  );
  return expanded ? (
    <dialog
      ref={dialog}
      className="wf-inspect"
      aria-label={t('wf.preview')}
      onClose={() => {
        expand(false);
        requestAnimationFrame(() => launcher.current?.focus());
      }}
    >
      {content}
    </dialog>
  ) : (
    content
  );
}

export function LocalStage({ file, flow, paused }: { file: File; flow: Workflow; paused: boolean }) {
  const { t } = useLanguage();
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ file: File; spec: string; blob?: Blob; error?: string }>();
  const source = useFileURL(file);
  const firstModel = flow.steps.findIndex((step) => usesModel(step.type));
  const steps = firstModel < 0 ? flow.steps : flow.steps.slice(0, firstModel);
  // Model choices and later instructions must never be sent or invalidate a local preview.
  const spec =
    !paused && steps.length
      ? JSON.stringify({
          ...emptyFlow,
          name: 'preview',
          steps,
          format: firstModel < 0 ? flow.format : 'png',
        })
      : '';
  useEffect(() => {
    if (!spec) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const blob = await workflowApi.preview(JSON.parse(spec), file, controller.signal);
        if (!controller.signal.aborted) setResult({ file, spec, blob });
      } catch (err) {
        if (!controller.signal.aborted)
          setResult({ file, spec, error: String(err instanceof Error ? err.message : err) });
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [file, spec, attempt]);
  const current = result?.file === file && result.spec === spec ? result : undefined;
  const after = useFileURL(current?.blob);
  const note =
    firstModel === 0
      ? t('wf.aiPreview')
      : firstModel > 0
        ? t('wf.prefix', { count: firstModel })
        : flow.format.startsWith('svg')
          ? t('wf.svgPreview')
          : current?.blob
            ? flow.format.toUpperCase() + ' · ' + (current.blob.size / 1024).toFixed(1) + ' KB'
            : '';
  return (
    <ImageStage
      before={source}
      after={after}
      label={t('wf.live')}
      footer={
        current?.error ? (
          <div className="wf-warning" role="alert">
            {current.error}{' '}
            <button
              onClick={() => {
                setResult(undefined);
                retry(attempt + 1);
              }}
            >
              {t('wf.retryPreview')}
            </button>
          </div>
        ) : (
          <small role="status">{paused ? '' : spec && !after ? t('wf.rendering') : note}</small>
        )
      }
    />
  );
}
