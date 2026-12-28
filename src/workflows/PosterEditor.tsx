import { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  posterOrder,
  posterSize,
  posterThemes,
  substitute,
  variables,
} from '../../server/workflows/catalog.mjs';
import { useConfirm } from '../ConfirmDialog';
import { workflowApi } from '../api';
import { useLanguage } from '../i18n';
import { Icon } from '../Icon';
import type { PosterBox, PosterLayout, PosterText, WorkflowStep } from '../types';
import { asset, sampleFiles } from './WorkflowPreview';
import { emptyFlow } from './catalog';
import { useFileURL } from './ImageStage';
import { PosterArt } from './PosterArt';
import { bound, usePosterHistory } from './posterTools';
import './poster.css';

export const PosterInput = createContext<{ file?: File; values?: Record<string, string> }>({});

function resize(layout: PosterLayout, width: number, height: number): PosterLayout {
  const scale = <T extends PosterBox>(b: T) => {
    const x = bound((b.x * width) / layout.width, 0, width - 1);
    const y = bound((b.y * height) / layout.height, 0, height - 1);
    return {
      ...b,
      x,
      y,
      w: bound((b.w * width) / layout.width, 1, width - x),
      h: bound((b.h * height) / layout.height, 1, height - y),
    };
  };
  return { ...layout, width, height, photo: scale(layout.photo), texts: layout.texts.map(scale) };
}

function initial(step: WorkflowStep): PosterLayout {
  if (step.layout) return step.layout;
  const theme = posterThemes[step.value];
  const texts: PosterText[] = [step.headline, step.subtitle].flatMap((text, i) =>
    text
      ? [
          {
            x: 84,
            y: i ? 298 : 124,
            w: 1032,
            h: i ? 66 : 130,
            text,
            font: 'sans' as const,
            color: theme.ink,
            align: 'center' as const,
            bold: !i,
          },
        ]
      : [],
  );
  return {
    width: 1200,
    height: 1600,
    color: theme.base,
    photo: { x: 72, y: 440, w: 1056, h: 1056 },
    fit: 'contain',
    texts,
  };
}

function NumberField({
  label,
  value,
  min,
  max,
  update,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  update: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <label>
      {label}
      <input
        type="number"
        min={min}
        max={max}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={() => {
          if (draft) update(bound(+draft, min, max));
          setDraft(undefined);
        }}
      />
    </label>
  );
}

type Props = { step: WorkflowStep; onChange: (s: WorkflowStep) => void };
export function PosterFields({ step, onChange }: Props) {
  const { t } = useLanguage();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const { layout } = step;
  return (
    <div className="wf-poster-entry">
      <div className="wf-row">
        <strong>{t('wf.node.poster')}</strong>
        {layout && (
          <button
            type="button"
            onClick={() =>
              void confirm({
                title: t('wf.posterPreset'),
                message: t('wf.discardLayout'),
                icon: 'layers',
                confirmLabel: t('wf.posterPreset'),
                onConfirm: async () =>
                  onChange({
                    type: 'poster',
                    value: 'coral',
                    headline: layout.texts[0]?.text.trim().slice(0, 24) || t('wf.posterDefault'),
                    subtitle: layout.texts[1]?.text.trim().slice(0, 48) || '',
                  }),
              })
            }
          >
            {t('wf.posterPreset')}
          </button>
        )}
      </div>
      <button type="button" className="wf-poster-open" onClick={() => setOpen(true)}>
        <Icon name={layout ? 'edit' : 'layers'} size={20} />
        <span>
          <strong>{t(layout ? 'wf.editLayout' : 'wf.value.poster.custom')}</strong>
          <small>
            {layout
              ? layout.width +
                ' × ' +
                layout.height +
                ' px · ' +
                t('wf.textCount', { n: layout.texts.length })
              : t('wf.layoutIntro')}
          </small>
        </span>
        <Icon name="left" size={16} />
      </button>
      {layout &&
        layout.texts.map(
          (text, i) =>
            !text.hidden && (
              <label key={i}>
                {t('wf.textLayer', { n: i + 1 })}
                <input
                  maxLength={100}
                  disabled={text.locked}
                  value={text.text}
                  onChange={(e) =>
                    onChange({
                      ...step,
                      layout: {
                        ...layout,
                        texts: layout.texts.map((b, j) => (i === j ? { ...b, text: e.target.value } : b)),
                      },
                    })
                  }
                />
              </label>
            ),
        )}
      {open && <Designer step={step} onChange={onChange} close={() => setOpen(false)} />}
    </div>
  );
}

function RenderedPoster({ layout }: { layout: PosterLayout }) {
  const { t } = useLanguage();
  const { file, values } = useContext(PosterInput);
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ layout: PosterLayout; blob?: Blob; error?: string }>();
  const current = result?.layout === layout ? result : undefined;
  const url = useFileURL(current?.blob);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(async () => {
      try {
        const input = file || (await sampleFiles('poster', false, t('wf.sampleError')))[0];
        if (signal.aborted) return;
        const flow = {
          ...emptyFlow,
          name: 'preview',
          steps: [{ type: 'poster' as const, value: 'custom', layout }],
        };
        const row = Object.fromEntries(
          variables(flow).map((k) => [
            k,
            values && Object.hasOwn(values, k) && values[k].trim() ? values[k] : '{{' + k + '}}',
          ]),
        );
        const blob = await workflowApi.preview(
          { ...flow, steps: substitute(flow.steps, row) },
          input,
          signal,
        );
        if (!signal.aborted) setResult({ layout, blob });
      } catch (err) {
        if (!signal.aborted) setResult({ layout, error: err instanceof Error ? err.message : String(err) });
      }
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [layout, file, values, attempt, t]);
  if (current?.error)
    return (
      <div role="alert" className="wf-warning">
        {current.error}
        <button
          onClick={() => {
            setResult(undefined);
            retry(attempt + 1);
          }}
        >
          {t('wf.retryPreview')}
        </button>
      </div>
    );
  return url ? (
    <img className="wf-poster-render" alt={t('wf.preview')} src={url} />
  ) : (
    <small role="status">{t('wf.rendering')}</small>
  );
}

function Designer({ step, onChange, close }: Props & { close: () => void }) {
  const { t } = useLanguage();
  const confirm = useConfirm();
  const { layout, active, select, change, separate, undo, redo, canUndo, canRedo } = usePosterHistory(() =>
    initial(step),
  );
  const [snap, setSnap] = useState(true);
  const [hideBoxes, setHideBoxes] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [clean, showClean] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const { file } = useContext(PosterInput);
  const source = useFileURL(file, true);
  const { width, height, photo, background, texts, fit, color } = layout;
  const text = texts[active - 1];
  const box = text || photo;
  const boxes = [photo, ...texts];
  const order = posterOrder(layout);
  const position = order.indexOf(active);
  const layerList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = layerList.current;
    const item = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list || !item) return;
    const bounds = list.getBoundingClientRect();
    const row = item.getBoundingClientRect();
    if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom + 4;
    if (row.top < bounds.top) list.scrollTop -= bounds.top - row.top + 4;
  }, [active, position]);
  useEffect(() => {
    modal.current?.showModal();
  }, []);
  const patch = (p: Partial<PosterLayout>, next?: number, gesture?: string) =>
    change((old) => ({ ...old, ...p }), next, gesture);
  const edit = (index: number, p: Partial<PosterText>, gesture?: string) => {
    change(
      (old) =>
        index === 0
          ? { ...old, photo: { ...old.photo, ...p } }
          : { ...old, texts: old.texts.map((b, i) => (i === index - 1 ? { ...b, ...p } : b)) },
      undefined,
      gesture,
    );
  };
  const changeSize = (w: number, h: number) => {
    if (!posterSize(w, h)) return setError(t('wf.canvasLimit'));
    setError('');
    change((old) => resize(old, w, h));
  };
  const upload = async (file?: File) => {
    if (!file || busy) return;
    if (file.size > 10 * 1024 * 1024) return setError(t('ws.uploadTooLarge'));
    setBusy(true);
    setError('');
    try {
      const result = await workflowApi.uploadPoster(file);
      change((old) => ({ ...resize(old, result.width, result.height), background: result.background }));
      showClean(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('err.workflow.background'));
    } finally {
      setBusy(false);
    }
  };
  const add = (copy?: PosterText) => {
    if (texts.length >= 8) return;
    const w = Math.max(1, Math.round(width * 0.8));
    const h = Math.max(1, Math.round(height * 0.085));
    const extra: PosterText = {
      x: Math.floor((width - w) / 2),
      y: bound(height * (0.096 + texts.length * 0.112), 0, height - h),
      w,
      h,
      text: t('wf.textLayer', { n: texts.length + 1 }),
      bold: true,
      font: 'sans',
      color: texts[0]?.color || '#262235',
      align: 'center',
    };
    const next = texts.length + 1;
    const item = copy
      ? {
          ...copy,
          hidden: false,
          locked: false,
          x: Math.min(width - copy.w, copy.x + 20),
          y: Math.min(height - copy.h, copy.y + 20),
        }
      : extra;
    patch({ texts: [...texts, item], order: [...order, next] }, next);
    showClean(false);
    setHideBoxes(false);
  };
  const remove = () => {
    if (!text || text.locked) return;
    patch(
      {
        texts: texts.filter((_, i) => i !== active - 1),
        order: order.filter((n) => n !== active).map((n) => (n > active ? n - 1 : n)),
      },
      0,
    );
  };
  const reorder = (delta: number) => {
    const next = order.slice();
    next.splice(position, 1);
    next.splice(position + delta, 0, active);
    patch({ order: next });
  };
  const apply = () => {
    onChange({ type: 'poster', value: 'custom', layout });
    modal.current?.close();
  };
  const dismiss = async () => {
    if (busy) return;
    if (
      canUndo &&
      JSON.stringify(layout) !== JSON.stringify(initial(step)) &&
      !(await confirm({
        title: t('wf.discardPoster'),
        message: t('wf.unsavedPoster'),
        icon: 'layers',
        confirmLabel: t('wf.discardChanges'),
        onConfirm: async () => {},
      }))
    )
      return;
    modal.current?.close();
  };
  const fields = { x: width - box.w, y: height - box.h, w: width - box.x, h: height - box.y };
  return (
    <dialog
      className="wf-poster-dialog"
      ref={modal}
      onClose={close}
      onCancel={(e) => {
        e.preventDefault();
        void dismiss();
      }}
      onBlurCapture={separate}
      onKeyDown={(e) => {
        if (
          busy ||
          e.nativeEvent.isComposing ||
          e.target instanceof HTMLTextAreaElement ||
          (e.target instanceof HTMLInputElement && ['text', 'number'].includes(e.target.type))
        )
          return;
        const key = e.key.toLowerCase();
        if (e.ctrlKey || e.metaKey) {
          if (key === 'z' || key === 'y') {
            e.preventDefault();
            if (key === 'y' || e.shiftKey) redo();
            else undo();
          } else if (key === 'd' && text) {
            e.preventDefault();
            add(text);
          }
          return;
        }
        if (
          box.locked ||
          clean ||
          hideBoxes ||
          box.hidden ||
          e.target instanceof HTMLSelectElement ||
          e.target instanceof HTMLInputElement
        )
          return;
        if (key === 'delete' && text) {
          e.preventDefault();
          remove();
        }
        if (!['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) return;
        e.preventDefault();
        if (!e.repeat) separate();
        const step = e.shiftKey ? 10 : 1;
        edit(
          active,
          {
            x: bound(
              box.x + step * Number(key === 'arrowright') - step * Number(key === 'arrowleft'),
              0,
              fields.x,
            ),
            y: bound(
              box.y + step * Number(key === 'arrowdown') - step * Number(key === 'arrowup'),
              0,
              fields.y,
            ),
          },
          'nudge',
        );
      }}
      aria-label={t('wf.value.poster.custom')}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void upload(e.dataTransfer.files[0]);
      }}
    >
      <div className="wf-row wf-poster-bar">
        <h2>{t('wf.value.poster.custom')}</h2>
        <button
          title={t('vt.undo') + ' (Ctrl+Z)'}
          aria-label={t('vt.undo')}
          disabled={busy || !canUndo}
          onClick={undo}
        >
          <Icon name="undo" />
        </button>
        <button
          title={t('vt.redo') + ' (Ctrl+Y)'}
          aria-label={t('vt.redo')}
          disabled={busy || !canRedo}
          onClick={redo}
        >
          <Icon name="redo" />
        </button>
        <button
          title={t('wf.snap')}
          aria-label={t('wf.snap')}
          aria-pressed={snap}
          onClick={() => setSnap(!snap)}
        >
          <Icon name="snap" />
          <span>{t('wf.snap')}</span>
        </button>
        <button
          title={t(hideBoxes ? 'wf.showBoxes' : 'wf.hideBoxes')}
          aria-label={t(hideBoxes ? 'wf.showBoxes' : 'wf.hideBoxes')}
          aria-pressed={hideBoxes}
          disabled={clean}
          onClick={() => setHideBoxes(!hideBoxes)}
        >
          <Icon name={hideBoxes ? 'eyeOff' : 'box'} />
        </button>
        <button
          title={t(clean ? 'wf.editLayout' : 'wf.renderPoster')}
          aria-label={t(clean ? 'wf.editLayout' : 'wf.renderPoster')}
          aria-pressed={clean}
          onClick={() => showClean(!clean)}
        >
          <Icon name={clean ? 'edit' : 'eye'} />
          <span>{t(clean ? 'wf.editLayout' : 'wf.renderPoster')}</span>
        </button>
        <button aria-label={t('wf.close')} disabled={busy} onClick={() => void dismiss()}>
          <Icon name="close" />
        </button>
      </div>
      <div className="wf-poster-body">
        <div className="wf-poster-stage">
          <div className="wf-poster-board">
            {clean ? (
              <RenderedPoster layout={layout} />
            ) : (
              <PosterArt
                layout={layout}
                product={source || asset('poster')}
                active={busy || hideBoxes ? undefined : active}
                select={select}
                move={(i, p) => edit(i, p, 'drag')}
                finish={separate}
                snap={snap}
              />
            )}
          </div>
          <small>
            {width} × {height} px ·{' '}
            {clean
              ? t(file ? 'wf.renderCurrent' : 'wf.renderSample')
              : t(source ? 'wf.layoutCurrent' : 'wf.layoutExample')}
          </small>
        </div>
        <fieldset disabled={busy} className="wf-poster-controls">
          <strong>{t('wf.posterCanvas')}</strong>
          <input
            type="file"
            ref={picker}
            hidden
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              void upload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button className="wf-poster-drop" onClick={() => picker.current?.click()}>
            <Icon name="image" size={20} />
            {t(busy ? 'wf.posterUploading' : background ? 'wf.swapPoster' : 'wf.uploadPoster')}
          </button>
          {background ? (
            <div className="wf-row">
              <small>{t('wf.backdropFit')}</small>
              <button onClick={() => patch({ background: undefined })}>{t('wf.clearPoster')}</button>
            </div>
          ) : (
            <small>{t('wf.posterLimit')}</small>
          )}
          <div className="wf-poster-numbers">
            <NumberField
              label={t('basic.width')}
              value={width}
              min={1}
              max={8192}
              update={(w) => changeSize(w, height)}
            />
            <NumberField
              label={t('basic.height')}
              value={height}
              min={1}
              max={8192}
              update={(h) => changeSize(width, h)}
            />
            <label>
              {t('wf.paperColor')}
              <input
                type="color"
                value={color}
                onChange={(e) => patch({ color: e.target.value }, undefined, 'paper')}
              />
            </label>
          </div>
          <div className="wf-row wf-poster-layers">
            <strong>{t('wf.posterLayers')}</strong>
            <button disabled={texts.length >= 8} onClick={() => add()}>
              <Icon name="plus" size={15} />
              {t('wf.newText')}
            </button>
          </div>
          <div className="wf-layer-list" ref={layerList} role="group" aria-label={t('wf.posterLayers')}>
            {order
              .slice()
              .reverse()
              .map((i) => {
                const layer = boxes[i];
                const name = i === 0 ? t('wf.photoBox') : t('wf.textLayer', { n: i });
                const visibility = t(layer.hidden ? 'wf.showLayer' : 'wf.hideLayer');
                const lock = t(layer.locked ? 'wf.unlockLayer' : 'wf.lockLayer');
                return (
                  <div key={i} className="wf-layer" aria-current={i === active} data-hidden={!!layer.hidden}>
                    <button
                      className="wf-layer-name"
                      aria-pressed={active === i}
                      title={name}
                      onClick={() => {
                        select(i);
                        showClean(false);
                        setHideBoxes(false);
                      }}
                    >
                      <Icon name={i === 0 ? 'image' : 'type'} size={16} />
                      <span>{i ? texts[i - 1].text.trim() || name : name}</span>
                    </button>
                    <button
                      title={visibility}
                      aria-label={visibility + ' · ' + name}
                      onClick={() => edit(i, { hidden: !layer.hidden })}
                    >
                      <Icon name={layer.hidden ? 'eyeOff' : 'eye'} size={16} />
                    </button>
                    <button
                      title={lock}
                      aria-label={lock + ' · ' + name}
                      onClick={() => edit(i, { locked: !layer.locked })}
                    >
                      <Icon name={layer.locked ? 'lock' : 'unlock'} size={16} />
                    </button>
                  </div>
                );
              })}
          </div>
          <div className="wf-row wf-layer-actions">
            <strong>{active ? t('wf.textLayer', { n: active }) : t('wf.photoBox')}</strong>
            <button
              title={t('wf.layerUp')}
              aria-label={t('wf.layerUp')}
              disabled={box.locked || position === order.length - 1}
              onClick={() => reorder(1)}
            >
              <Icon name="up" size={16} />
            </button>
            <button
              title={t('wf.layerDown')}
              aria-label={t('wf.layerDown')}
              disabled={box.locked || position === 0}
              onClick={() => reorder(-1)}
            >
              <Icon name="down" size={16} />
            </button>
            <button
              title={t('wf.copyText')}
              aria-label={t('wf.copyText')}
              disabled={!text || texts.length >= 8}
              onClick={() => add(text)}
            >
              <Icon name="duplicate" size={16} />
            </button>
            <button
              title={t('wf.deleteText')}
              aria-label={t('wf.deleteText')}
              disabled={!text || box.locked}
              onClick={remove}
            >
              <Icon name="trash" size={16} />
            </button>
          </div>
          {box.locked && <small>{t('wf.lockHint')}</small>}
          <fieldset className="wf-layer-settings" disabled={box.locked} key={active}>
            {text ? (
              <>
                <label>
                  {t('wf.textLayer', { n: active })}
                  <input
                    maxLength={100}
                    value={text.text}
                    onChange={(e) => edit(active, { text: e.target.value }, 'typing')}
                  />
                </label>
                <div className="wf-row">
                  <input
                    type="color"
                    aria-label={t('wf.inkColor')}
                    value={text.color}
                    onChange={(e) => edit(active, { color: e.target.value }, 'ink')}
                  />
                  <select
                    aria-label={t('wf.textAlign')}
                    value={text.align}
                    onChange={(e) => edit(active, { align: e.target.value as PosterText['align'] })}
                  >
                    {(['left', 'center', 'right'] as const).map((v) => (
                      <option key={v} value={v}>
                        {t(`wf.align.${v}`)}
                      </option>
                    ))}
                  </select>
                  <button aria-pressed={text.bold} onClick={() => edit(active, { bold: !text.bold })}>
                    {t('basic.bold')}
                  </button>
                </div>
                <div className="wf-poster-font">
                  <label>
                    {t('wf.fontFamily')}
                    <select
                      value={text.font || ''}
                      onChange={(e) =>
                        edit(active, { font: (e.target.value || undefined) as PosterText['font'] })
                      }
                    >
                      <option value="">{t('wf.font.system')}</option>
                      {(['sans', 'serif', 'monospace'] as const).map((font) => (
                        <option key={font} value={font}>
                          {t(`wf.font.${font}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <NumberField
                    label={t('wf.tracking')}
                    min={0}
                    max={50}
                    value={text.tracking || 0}
                    update={(tracking) => edit(active, { tracking })}
                  />
                </div>
                <div className="wf-row">
                  <label className="wf-size-auto">
                    <input
                      type="checkbox"
                      checked={!text.fontSize}
                      onChange={(e) =>
                        edit(active, { fontSize: e.target.checked ? undefined : Math.min(512, text.h) })
                      }
                    />
                    {t('wf.autoSize')}
                  </label>
                  {text.fontSize && (
                    <NumberField
                      label={t('wf.sizeLimit')}
                      min={1}
                      max={512}
                      value={text.fontSize}
                      update={(fontSize) => edit(active, { fontSize })}
                    />
                  )}
                </div>
                <small>{t('wf.posterVariables')}</small>
              </>
            ) : (
              <>
                <div className="wf-switch">
                  {(['contain', 'cover'] as const).map((v) => (
                    <button key={v} aria-pressed={fit === v} onClick={() => patch({ fit: v })}>
                      {t(`wf.fit.${v}`)}
                    </button>
                  ))}
                </div>
                <small>{t('wf.photoHint')}</small>
              </>
            )}
            <div className="wf-poster-numbers wf-poster-coords" key={active}>
              {(['x', 'y', 'w', 'h'] as const).map((k) => (
                <NumberField
                  key={k}
                  label={k.toUpperCase()}
                  value={box[k]}
                  min={k === 'x' || k === 'y' ? 0 : 1}
                  max={fields[k]}
                  update={(v) => edit(active, { [k]: v })}
                />
              ))}
            </div>
          </fieldset>
          <small>{t('wf.dragPoster')}</small>
        </fieldset>
      </div>
      <div className="wf-row wf-poster-bar">
        <div className="wf-flex">
          {error && (
            <span role="alert" className="wf-warning">
              {error}
            </span>
          )}
        </div>
        <button disabled={busy} onClick={() => void dismiss()}>
          {t('common.cancel')}
        </button>
        <button className="button primary" disabled={busy} onClick={apply}>
          <Icon name="check" size={16} />
          {t('wf.applyPoster')}
        </button>
      </div>
    </dialog>
  );
}
