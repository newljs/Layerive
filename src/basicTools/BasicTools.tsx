import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, readFileAsDataUrl, thumbUrl } from '../api';
import type { ProjectBundle, ProjectImage } from '../types';
import { useLanguage, type TranslationKey } from '../i18n';
import { Icon } from '../Icon';
import { useConfirm } from '../ConfirmDialog';
import { defaults, type BasicOptions, type Box, type Caption, type Logo, type Mask, type Position } from './types';
import Selection from './Selection';
import { Glyph, Placement, useEdits } from './Controls';
import Viewport from './Viewport';
import type { LayerBounds } from './types';
import './basic.css';

const tabs = ['crop', 'resize', 'adjust', 'mask', 'stamp', 'export'] as const;
type Tab = (typeof tabs)[number];
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));
function size(bytes: number) {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(2) + ' MB' : (bytes / 1024).toFixed(1) + ' KB';
}
function NumberField({
  label,
  value,
  min = 1,
  max = 16384,
  change,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  change: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const finish = () => {
    if (draft && Number.isFinite(+draft)) {
      const n = clamp(+draft, min, max);
      if (n !== value) change(n);
    }
    setDraft(undefined);
  };
  return (
    <label className="bt-num">
      {label}
      <input
        type="number"
        min={min}
        max={max}
        value={draft ?? value}
        onChange={(e) => {
          const s = e.target.value;
          setDraft(s);
          if (s && +s >= min && +s <= max) change(Math.round(+s));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={finish}
      />
    </label>
  );
}
function Range({
  name,
  value,
  min = 0,
  max = 100,
  suffix = '%',
  change,
}: {
  name: TranslationKey;
  value: number;
  min?: number;
  max?: number;
  suffix?: string;
  change: (v: number) => void;
}) {
  const { t } = useLanguage();
  return (
    <label className="bt-slider">
      <span>{t(name)}</span>
      <b>
        {value}
        {suffix}
      </b>
      <input
        type="range"
        value={value}
        min={min}
        max={max}
        style={{
          background:
            'linear-gradient(to right, var(--accent) ' + (100 * (value - min)) / (max - min) + '%, var(--line) 0)',
        }}
        onChange={(e) => change(+e.target.value)}
      />
    </label>
  );
}
function Section({ name, children }: { name: TranslationKey; children: ReactNode }) {
  const { t } = useLanguage();
  return (
    <section>
      <h3>{t(name)}</h3>
      {children}
    </section>
  );
}
function Location({ layer, change }: { layer: Position; change: (v: Partial<Position>) => void }) {
  const { t } = useLanguage();
  return (
    <>
      <Range name="vt.opacity" min={1} value={layer.opacity} change={(opacity) => change({ opacity })} />
      <label>
        <input type="checkbox" checked={layer.tile} onChange={(e) => change({ tile: e.target.checked })} />{' '}
        {t('basic.tile')}
      </label>
      {!layer.tile && (
        <>
          <Range name="basic.x" value={layer.x} change={(x) => change({ x })} />
          <Range name="basic.y" value={layer.y} change={(y) => change({ y })} />
        </>
      )}
    </>
  );
}
type Props = {
  image: ProjectImage;
  images: ProjectImage[];
  uploaded: (bundle: ProjectBundle) => void;
  close: () => void;
  cancel: () => void;
  started: (id: string) => void;
  taskError: string;
};

function usePreview(image: ProjectImage, options: BasicOptions, retry: number) {
  const [result, setResult] = useState<{
    settings: BasicOptions;
    bounds?: LayerBounds;
    retry: number;
    url?: string;
    bytes?: number;
    error?: string;
  }>();
  useEffect(
    () => () => {
      if (result?.url) URL.revokeObjectURL(result.url);
    },
    [result?.url],
  );
  useEffect(() => {
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { blob, bounds } = await api.previewBasic(image.projectId, image.id, options, abort.signal);
        if (abort.signal.aborted) return;
        const url = URL.createObjectURL(blob);
        setResult({ settings: options, retry, url, bounds, bytes: blob.size });
      } catch (e) {
        if (!abort.signal.aborted) setResult({ settings: options, retry, error: (e as Error).message });
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [image.id, image.projectId, options, retry]);
  const current = result?.settings === options && result.retry === retry ? result : undefined;
  return { current, display: result?.url };
}

export default function BasicTools({ image, images, uploaded, close, cancel, started, taskError }: Props) {
  const { t } = useLanguage();
  const confirm = useConfirm();
  const dialog = useRef<HTMLDialogElement>(null);
  const w = image.width!,
    h = image.height!;
  const [initial] = useState(() => defaults(w, h));
  const { o, ratioIndex, patch: commit, step, boundary, canUndo, canRedo } = useEdits(initial);
  const [compare, setCompare] = useState(false);
  const [activeMask, setActiveMask] = useState(-1);
  const [drawNew, setDrawNew] = useState(false);
  const selected = o.masks[activeMask];
  const [tab, setTab] = useState<Tab>('crop');
  const [showResult, setShowResult] = useState(false);
  const [locked, setLocked] = useState(true);
  const ratios = [0, w / h, 1, 4 / 3, 3 / 4, 4 / 5, 16 / 9, 9 / 16, 3 / 2];
  const ratio = ratios[ratioIndex];
  const [maskMode, setMode] = useState<Mask['mode']>('pixel');
  const [block, setBlock] = useState(16);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [mark, setMark] = useState<'text' | 'logo'>('text');
  const { current: preview, display } = usePreview(image, o, retry);
  const selecting = tab === 'crop' || tab === 'mask';
  const resultView = showResult || !selecting;
  const outputChanged =
    o.width !== (o.angle % 180 ? o.crop.height : o.crop.width) ||
    o.height !== (o.angle % 180 ? o.crop.width : o.crop.height);
  const changes = {
    crop: JSON.stringify(o.crop) !== JSON.stringify(initial.crop),
    resize: outputChanged || !!o.angle || o.flipX || o.flipY,
    adjust: o.brightness !== 100 || o.saturation !== 100 || o.contrast !== 100 || o.bg !== 'none',
    mask: !!o.masks.length,
    stamp: !!(o.logo || o.text),
    export: o.format !== 'png' || o.quality !== 90 || o.kb > 0,
  };
  const busy = saving || uploading;
  const dirty = JSON.stringify(o) !== JSON.stringify(initial);
  const fileName = 'Layerive-' + o.width + 'x' + o.height + '.' + (o.format === 'jpeg' ? 'jpg' : o.format);
  const logo = images.find((i) => i.id === o.logo?.id);
  const originalWidth = o.angle % 180 ? o.crop.height : o.crop.width;
  const originalHeight = o.angle % 180 ? o.crop.width : o.crop.height;
  const text = o.text ?? {
    value: '',
    size: clamp(o.width * 0.055, 6, 512),
    opacity: 100,
    color: '#ffffff',
    x: 50,
    y: 50,
    bold: true,
    tile: false,
  };

  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  useEffect(() => {
    if (submitted && taskError) {
      setError(taskError);
      setSaving(false);
      setSubmitted(false);
    }
  }, [submitted, taskError]);
  function patch(values: Partial<BasicOptions>, nextRatio?: number) {
    setError('');
    const focus = document.activeElement;
    const continuous =
      focus instanceof HTMLInputElement && ['range', 'number', 'color', 'text'].includes(focus.type);
    commit(values, continuous, nextRatio);
  }
  function travel(back: boolean) {
    if (busy || (back ? !canUndo : !canRedo)) return;
    setActiveMask(-1);
    setDrawNew(false);
    setError('');
    step(back);
  }
  function updateMask(values: Partial<Mask>) {
    if (selected) patch({ masks: o.masks.map((m, i) => (i === activeMask ? { ...m, ...values } : m)) });
  }
  function removeMask(index: number) {
    patch({ masks: o.masks.filter((_, i) => i !== index) });
    setActiveMask(-1);
  }
  useEffect(() => {
    const release = () => setCompare(false);
    const keyUp = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'm') release();
    };
    window.addEventListener('blur', release);
    window.addEventListener('keyup', keyUp);
    return () => {
      window.removeEventListener('blur', release);
      window.removeEventListener('keyup', keyUp);
    };
  }, []);
  function openTab(next: Tab) {
    setTab(next);
    setDrawNew(false);
    setShowResult(false);
    setError('');
  }
  function reset() {
    commit(initial, false, 0);
    setActiveMask(-1);
    setDrawNew(false);
    setLocked(true);
    setShowResult(false);
    setError('');
    setMode('pixel');
    setBlock(16);
    setMark('text');
  }
  async function exit() {
    if (busy) return;
    if (
      !dirty ||
      (await confirm({
        title: t('basic.discard'),
        message: t('basic.discardText'),
        confirmLabel: t('vt.drop'),
        onConfirm: async () => {},
      }))
    )
      close();
  }
  function crop(box: Box, nextRatio?: number) {
    const width = o.angle % 180 ? box.height : box.width,
      height = o.angle % 180 ? box.width : box.height;
    if (box.width === o.crop.width && box.height === o.crop.height) patch({ crop: box }, nextRatio);
    else patch({ crop: box, width, height }, nextRatio);
    setShowResult(false);
  }
  function preset(index: number) {
    const n = ratios[index];
    setDrawNew(false);
    setShowResult(false);
    if (!n) return patch({}, index);
    const width = clamp(h * n, 1, w),
      height = clamp(width / n, 1, h);
    crop({ width, height, left: Math.floor((w - width) / 2), top: Math.floor((h - height) / 2) }, index);
  }
  function cropField(key: keyof Box, n: number) {
    const box = { ...o.crop, [key]: n };
    if (ratio && key === 'width') {
      box.height = clamp(n / ratio, 1, h);
      box.width = clamp(box.height * ratio, 1, w);
    }
    if (ratio && key === 'height') {
      box.width = clamp(n * ratio, 1, w);
      box.height = clamp(box.width / ratio, 1, h);
    }
    box.left = Math.min(box.left, w - box.width);
    box.top = Math.min(box.top, h - box.height);
    crop(box);
  }
  function select(box: Box, index = -1) {
    if (tab === 'crop') {
      crop(box);
      setDrawNew(false);
    } else if (index >= 0) patch({ masks: o.masks.map((m, i) => (i === index ? { ...m, ...box } : m)) });
    else if (o.masks.length < 32) {
      setActiveMask(o.masks.length);
      setDrawNew(false);
      patch({ masks: [...o.masks, { ...box, mode: maskMode, block }] });
    } else setError(t('basic.maxMasks'));
  }
  function resize(axis: 'width' | 'height', n: number) {
    if (!locked) {
      patch({ [axis]: n });
      return;
    }
    const scale = n / (axis === 'width' ? originalWidth : originalHeight);
    patch({
      width: Math.max(1, Math.round(originalWidth * scale)),
      height: Math.max(1, Math.round(originalHeight * scale)),
    });
  }
  function rotate(direction: number) {
    patch({ angle: (o.angle + direction + 360) % 360, width: o.height, height: o.width });
  }
  function caption(values: Partial<Caption>) {
    const next = { ...text, ...values };
    patch({ text: next.value.length ? next : null });
  }
  function chooseLogo(id: string) {
    patch({ logo: id ? { size: 22, x: 96, y: 95, opacity: 80, tile: false, ...o.logo, id } : null });
  }
  function changeLogo(values: Partial<Logo>) {
    if (o.logo) patch({ logo: { ...o.logo, ...values } });
  }
  async function upload(file?: File) {
    if (!file || busy) return;
    setUploading(true);
    setError('');
    try {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
        throw Error(t('ws.uploadTypeUnsupported'));
      if (file.size > 10485760) throw Error(t('ws.uploadTooLarge'));
      const bundle = await api.uploadImage(image.projectId, {
        referenceOnly: true,
        data: await readFileAsDataUrl(file),
        mimeType: file.type,
        name: file.name,
      });
      const asset = bundle.images.find(
        (i) => i.sourceType === 'fusion_reference' && !images.some((old) => old.id === i.id),
      );
      if (!asset) throw Error(t('plugin.uploadFailed'));
      uploaded(bundle);
      chooseLogo(asset.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }
  async function save() {
    if (!preview?.url || busy) return;
    setSaving(true);
    setError('');
    try {
      const task = await api.saveBasic(image.projectId, image.id, o);
      setSubmitted(true);
      started(task.taskId);
    } catch (e) {
      setSaving(false);
      setError((e as Error).message);
    }
  }

  return (
    <dialog
      className="bt-dialog"
      ref={dialog}
      aria-labelledby="bt-title"
      onPaste={(e) => e.stopPropagation()}
      onPointerDownCapture={boundary}
      onFocusCapture={boundary}
      onKeyDown={(e) => {
        if (busy || e.nativeEvent.isComposing) return;
        const el = e.target as HTMLElement;
        if (el.matches('input[type=text],input[type=number],textarea,select')) return;
        const key = e.key.toLowerCase();
        if (e.ctrlKey || e.metaKey) {
          if (key === 'z' || key === 'y') {
            e.preventDefault();
            travel(key === 'z' && !e.shiftKey);
          }
          return;
        }
        if (key === 'm' && !e.altKey) {
          e.preventDefault();
          setCompare(true);
        }
        if (key === 'delete' && tab === 'mask' && selected && !showResult) {
          e.preventDefault();
          removeMask(activeMask);
        }
        if (!el.matches('input') && selecting && !showResult && key.startsWith('arrow')) {
          const box = tab === 'crop' ? o.crop : selected;
          if (!box) return;
          e.preventDefault();
          const n = e.shiftKey ? 10 : 1;
          const left = clamp(
            box.left + (key === 'arrowleft' ? -n : key === 'arrowright' ? n : 0),
            0,
            w - box.width,
          );
          const top = clamp(box.top + (key === 'arrowup' ? -n : key === 'arrowdown' ? n : 0), 0, h - box.height);
          if (tab === 'crop') patch({ crop: { ...box, left, top } });
          else updateMask({ left, top });
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        void exit();
      }}
    >
      <header>
        <h2 id="bt-title">
          <Icon name="sliders" size={18} />
          {t('basic.title')}
        </h2>
        <div className="bt-history">
          {([true, false] as const).map((back) => (
            <button
              key={String(back)}
              disabled={busy || (back ? !canUndo : !canRedo)}
              title={t(back ? 'vt.undo' : 'vt.redo') + (back ? ' (Ctrl/⌘ Z)' : ' (Ctrl/⌘ Shift Z)')}
              aria-label={t(back ? 'vt.undo' : 'vt.redo')}
              onClick={() => travel(back)}
            >
              <Glyph name={back ? 'undo' : 'redo'} />
            </button>
          ))}
          <button
            className="bt-reset"
            disabled={busy || (!dirty && !ratioIndex)}
            onClick={reset}
            title={t('basic.reset')}
            aria-label={t('basic.reset')}
          >
            <Glyph name="reset" size={16} />
            <span>{t('basic.reset')}</span>
          </button>
        </div>
        <button
          className="bt-compare"
          disabled={busy}
          aria-label={t('basic.hold')}
          title={t('basic.hold') + ' (M)'}
          aria-pressed={compare}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setCompare(true);
          }}
          onPointerUp={() => setCompare(false)}
          onLostPointerCapture={() => setCompare(false)}
          onPointerCancel={() => setCompare(false)}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') setCompare(true);
          }}
          onKeyUp={() => setCompare(false)}
          onBlur={() => setCompare(false)}
        >
          <Glyph name="compare" />
          <span>{t('basic.hold')}</span>
          <kbd>M</kbd>
        </button>
        <button className="icon-button" aria-label={t('common.close')} disabled={busy} onClick={exit}>
          <Icon name="close" size={17} />
        </button>
      </header>
      <div className="bt-body" inert={busy}>
        <nav aria-label={t('basic.title')}>
          {tabs.map((name) => (
            <button
              key={name}
              aria-label={t(`basic.${name}`)}
              title={t(`basic.${name}`)}
              aria-pressed={name === tab}
              onClick={() => openTab(name)}
            >
              <Glyph name={name} size={21} />
              <span>{t(`basic.nav.${name}`)}</span>
              {changes[name] && <i />}
            </button>
          ))}
        </nav>
        <div className="bt-view">
          <Viewport
            selecting={selecting}
            result={showResult}
            onResult={setShowResult}
            compare={compare}
            original={image.url}
          >
            {!resultView ? (
              <Selection
                key={tab}
                image={image}
                crop={o.crop}
                masks={o.masks}
                redact={tab === 'mask'}
                ratio={ratio}
                onBox={select}
                active={activeMask}
                onActive={setActiveMask}
                drawNew={drawNew}
              />
            ) : display ? (
              <Placement
                options={o}
                mark={mark}
                bounds={tab === 'stamp' ? preview?.bounds : undefined}
                move={(point) => (mark === 'text' ? caption(point) : changeLogo(point))}
              >
                <img src={display} alt={t('basic.result')} aria-busy={!preview} />
              </Placement>
            ) : (
              <span role="status">{preview?.error || t('motion.processing')}</span>
            )}
          </Viewport>
        </div>
        <aside key={tab}>
          {tab === 'crop' && (
            <Section name="basic.crop">
              <div className="bt-ratios">
                {ratios.map((n, i) => (
                  <button key={i} aria-pressed={ratioIndex === i} onClick={() => preset(i)}>
                    <span>
                      {!i ? (
                        <Glyph name="crop" size={21} />
                      ) : (
                        <i
                          style={{
                            aspectRatio: n,
                            width: n >= 1 ? 27 : undefined,
                            height: n < 1 ? 22 : undefined,
                          }}
                        />
                      )}
                    </span>
                    {
                      [t('basic.free'), t('basic.sourceRatio'), '1:1', '4:3', '3:4', '4:5', '16:9', '9:16', '3:2'][
                        i
                      ]
                    }
                  </button>
                ))}
              </div>
              <p>{t('basic.cropHint')}</p>
              <button
                aria-pressed={drawNew}
                onClick={() => {
                  setShowResult(false);
                  setDrawNew(!drawNew);
                }}
              >
                <Icon name="box" size={14} />
                {t('basic.redraw')}
              </button>
            </Section>
          )}
          {tab === 'crop' && (
            <Section name="basic.precise">
              <div className="bt-fields">
                {(['left', 'top', 'width', 'height'] as const).map((k) => (
                  <NumberField
                    key={k}
                    label={t(`basic.${k}`)}
                    value={o.crop[k]}
                    min={k === 'left' || k === 'top' ? 0 : 1}
                    max={{ left: w - o.crop.width, top: h - o.crop.height, width: w, height: h }[k]}
                    change={(n) => cropField(k, n)}
                  />
                ))}
              </div>
              <button
                onClick={() => {
                  setDrawNew(false);
                  crop(initial.crop, 0);
                }}
              >
                {t('basic.full')}
              </button>
            </Section>
          )}
          {tab === 'resize' && (
            <>
              <Section name="basic.dimensions">
                <p>
                  {t('basic.originalLabel')}　{w} × {h} px
                </p>
                <div className="bt-fields">
                  {(['width', 'height'] as const).map((axis) => (
                    <NumberField
                      key={axis}
                      label={t(`basic.${axis}`)}
                      value={o[axis]}
                      change={(n) => resize(axis, n)}
                    />
                  ))}
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={locked}
                    onChange={(e) => {
                      setLocked(e.target.checked);
                      if (e.target.checked)
                        patch({ height: Math.max(1, Math.round((o.width * originalHeight) / originalWidth)) });
                    }}
                  />{' '}
                  {t('basic.lock')}
                </label>
                <div className="bt-choices">
                  {[25, 50, 75, 100, 150, 200].map((n) => (
                    <button
                      key={n}
                      aria-pressed={
                        o.width === Math.round((originalWidth * n) / 100) &&
                        o.height === Math.round((originalHeight * n) / 100)
                      }
                      onClick={() =>
                        patch({
                          width: Math.max(1, Math.round((originalWidth * n) / 100)),
                          height: Math.max(1, Math.round((originalHeight * n) / 100)),
                        })
                      }
                    >
                      {n}%
                    </button>
                  ))}
                </div>
              </Section>
              <Section name="basic.turn">
                <div className="bt-fields">
                  <button onClick={() => rotate(-90)}>↶ 90°</button>
                  <button onClick={() => rotate(90)}>↷ 90°</button>
                  <button aria-pressed={o.flipX} onClick={() => patch({ flipX: !o.flipX })}>
                    {t('basic.flipX')}
                  </button>
                  <button aria-pressed={o.flipY} onClick={() => patch({ flipY: !o.flipY })}>
                    {t('basic.flipY')}
                  </button>
                </div>
              </Section>
            </>
          )}
          {tab === 'adjust' && (
            <>
              <Section name="basic.adjust">
                {(['brightness', 'contrast', 'saturation'] as const).map((k) => (
                  <Range key={k} name={`basic.${k}`} value={o[k]} max={200} change={(v) => patch({ [k]: v })} />
                ))}
                <button onClick={() => patch({ brightness: 100, contrast: 100, saturation: 100 })}>
                  {t('basic.resetTone')}
                </button>
              </Section>
              <Section name="basic.bg">
                <select
                  aria-label={t('basic.bg')}
                  value={o.bg}
                  onChange={(e) => patch({ bg: e.target.value as BasicOptions['bg'] })}
                >
                  {(['none', 'alpha', 'edge'] as const).map((b) => (
                    <option key={b} value={b}>
                      {t(`basic.${b}`)}
                    </option>
                  ))}
                </select>
                {o.bg !== 'none' && (
                  <div className="bt-swatches">
                    {['#ffffff', '#1e232e', '#ffeadb', '#e9e5ff', '#c4e4ff', '#dbf6ed'].map((color) => (
                      <button
                        key={color}
                        aria-label={color}
                        title={color}
                        aria-pressed={o.color === color}
                        style={{ background: color }}
                        onClick={() => patch({ color })}
                      />
                    ))}
                  </div>
                )}
                {o.bg !== 'none' && (
                  <label>
                    {t('basic.color')}{' '}
                    <input type="color" value={o.color} onChange={(e) => patch({ color: e.target.value })} />{' '}
                    {o.color.toUpperCase()}
                  </label>
                )}
                {o.bg === 'edge' && (
                  <>
                    <p>{t('basic.edgeHint')}</p>
                    <Range
                      name="basic.tolerance"
                      value={o.tolerance}
                      max={120}
                      suffix=""
                      change={(tolerance) => patch({ tolerance })}
                    />
                  </>
                )}
              </Section>
            </>
          )}
          {tab === 'mask' && (
            <Section name="basic.mask">
              <p>{t('basic.maskHint')}</p>
              <div className="bt-fields">
                {(['pixel', 'cover'] as const).map((m) => (
                  <button
                    key={m}
                    aria-pressed={(selected?.mode ?? maskMode) === m}
                    onClick={() => {
                      setMode(m);
                      updateMask({ mode: m });
                    }}
                  >
                    {t(`basic.${m}`)}
                  </button>
                ))}
              </div>
              {(selected?.mode ?? maskMode) === 'pixel' && (
                <Range
                  name="basic.block"
                  value={selected?.block ?? block}
                  min={2}
                  max={128}
                  suffix=" px"
                  change={(n) => {
                    setBlock(n);
                    updateMask({ block: n });
                  }}
                />
              )}
              <p>{t('basic.maskNote')}</p>
              {o.masks.length > 0 && (
                <button
                  aria-pressed={drawNew}
                  onClick={() => {
                    setActiveMask(-1);
                    setDrawNew(!drawNew);
                    setShowResult(false);
                  }}
                >
                  <Icon name="plus" size={14} />
                  {t('basic.newMask')}
                </button>
              )}
              {o.masks.map((m, i) => (
                <div className="bt-item" key={i}>
                  <button
                    aria-pressed={i === activeMask}
                    onClick={() => {
                      setActiveMask(i);
                      setDrawNew(false);
                      setShowResult(false);
                    }}
                  >
                    {i + 1} · {t(`basic.${m.mode}`)} · {m.width} × {m.height}
                  </button>
                  <button aria-label={t('basic.remove') + ' ' + (i + 1)} onClick={() => removeMask(i)}>
                    <Icon name="trash" size={15} />
                  </button>
                </div>
              ))}
            </Section>
          )}
          {tab === 'stamp' && (
            <>
              <div className="bt-fields">
                {(['text', 'logo'] as const).map((k) => (
                  <button key={k} aria-pressed={mark === k} onClick={() => setMark(k)}>
                    {t(`basic.${k}`)}
                  </button>
                ))}
              </div>
              {o[mark] && !o[mark]?.tile && (
                <p className="bt-drag-help">
                  <Glyph name="move" size={15} />
                  {t('basic.dragMark')}
                </p>
              )}
              {mark === 'text' ? (
                <Section name="basic.text">
                  <input
                    type="text"
                    aria-label={t('basic.text')}
                    maxLength={160}
                    placeholder={t('basic.type')}
                    value={text.value}
                    onChange={(e) => caption({ value: e.target.value })}
                  />
                  {o.text && (
                    <>
                      <label>
                        {t('basic.color')}{' '}
                        <input
                          type="color"
                          value={text.color}
                          onChange={(e) => caption({ color: e.target.value })}
                        />
                        <input
                          type="checkbox"
                          checked={text.bold}
                          onChange={(e) => caption({ bold: e.target.checked })}
                        />{' '}
                        {t('basic.bold')}
                      </label>
                      <Range
                        name="basic.font"
                        value={text.size}
                        min={6}
                        max={512}
                        suffix=" px"
                        change={(size) => caption({ size })}
                      />
                      <Location layer={text} change={caption} />
                      <button onClick={() => patch({ text: null })}>{t('basic.remove')}</button>
                    </>
                  )}
                </Section>
              ) : (
                <Section name="basic.logo">
                  <p>{t('basic.uploadHint')}</p>
                  <label className="bt-file">
                    <Icon name="image" size={20} />
                    {t('basic.logoFile')}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      aria-label={t('basic.logo')}
                      onChange={(e) => {
                        void upload(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <select
                    value={o.logo?.id ?? ''}
                    aria-label={t('basic.choose')}
                    onChange={(e) => chooseLogo(e.target.value)}
                  >
                    <option value="">{t('basic.choose')}</option>
                    {images.map((im, i) => (
                      <option key={im.id} value={im.id}>
                        {t('vt.asset', { number: i + 1 })} · {im.width} × {im.height}
                      </option>
                    ))}
                  </select>
                  {o.logo && logo && (
                    <>
                      <img className="bt-logo" src={thumbUrl(logo)} alt="" />
                      <Range
                        name="basic.logoWidth"
                        min={1}
                        value={o.logo.size}
                        change={(size) => changeLogo({ size })}
                      />
                      <Location layer={o.logo} change={changeLogo} />
                      <button onClick={() => patch({ logo: null })}>{t('basic.remove')}</button>
                    </>
                  )}
                </Section>
              )}
            </>
          )}
          {tab === 'export' && (
            <Section name="basic.export">
              <div className="bt-summary">
                <div>
                  <span>{t('basic.originalLabel')}</span>
                  <strong>{size(image.fileSize)}</strong>
                </div>
                <div>
                  <span>
                    {o.format.toUpperCase()} · {o.width} × {o.height}
                  </span>
                  <strong>{preview?.bytes ? size(preview.bytes) : '—'}</strong>
                </div>
                {preview?.bytes && image.fileSize > 0 && (
                  <small>
                    {t('basic.delta')} {preview.bytes > image.fileSize ? '+' : ''}
                    {(100 * (preview.bytes / image.fileSize - 1)).toFixed(1)}%
                  </small>
                )}
              </div>
              <div className="bt-choices">
                {(['png', 'jpeg', 'webp'] as const).map((format) => (
                  <button key={format} aria-pressed={o.format === format} onClick={() => patch({ format })}>
                    {format.toUpperCase()}
                  </button>
                ))}
              </div>
              {o.format === 'jpeg' && <p>{t('basic.jpegHint')}</p>}
              {o.format !== 'png' && (
                <Range name="basic.quality" min={1} value={o.quality} change={(quality) => patch({ quality })} />
              )}
              <label>
                <input
                  type="checkbox"
                  checked={o.kb > 0}
                  onChange={(e) => patch({ kb: e.target.checked ? 500 : 0 })}
                />{' '}
                {t('basic.limit')}
              </label>
              {o.kb > 0 && (
                <>
                  <NumberField label={t('basic.kb')} value={o.kb} max={102400} change={(kb) => patch({ kb })} />
                  <div className="bt-choices">
                    {[200, 500, 1024].map((kb) => (
                      <button key={kb} onClick={() => patch({ kb })}>
                        {kb === 1024 ? '1 MB' : kb + ' KB'}
                      </button>
                    ))}
                  </div>
                  <p>{t(o.format === 'png' ? 'basic.pngHint' : 'basic.limitHint')}</p>
                </>
              )}
            </Section>
          )}
        </aside>
      </div>
      <footer>
        <div className="bt-status" aria-live="polite">
          {preview?.error ? (
            <>
              <span role="alert">{preview.error}</span>
              <button onClick={() => setRetry((n) => n + 1)}>{t('basic.retry')}</button>
            </>
          ) : (
            <button
              className="bt-output"
              title={t('basic.export')}
              disabled={busy}
              onClick={() => openTab('export')}
            >
              <b>{o.format.toUpperCase()}</b>
              <span>
                <strong>
                  {o.width} × {o.height}
                </strong>
                <small>{preview?.bytes ? size(preview.bytes) : t('motion.processing')}</small>
              </span>
              <Icon name="down" size={13} />
            </button>
          )}
        </div>
        {error && <span role="alert">{error}</span>}
        {submitted ? (
          <button className="button primary" onClick={cancel}>
            {t('ws.cancelTask')}
          </button>
        ) : (
          <>
            {preview?.url && !busy ? (
              <a
                className="button secondary"
                aria-label={t('common.download')}
                title={t('common.download')}
                download={fileName}
                href={preview.url}
              >
                <Icon name="download" size={15} />
                <span>{t('common.download')}</span>
              </a>
            ) : (
              <button className="button secondary" disabled aria-label={t('common.download')}>
                <Icon name="download" size={15} />
                <span>{t('common.download')}</span>
              </button>
            )}
            <button className="button primary" disabled={!preview?.url || busy} onClick={save}>
              {t(saving ? 'motion.processing' : 'vt.save')}
            </button>
          </>
        )}
      </footer>
    </dialog>
  );
}
