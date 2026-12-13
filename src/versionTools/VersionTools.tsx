import { useEffect, useMemo, useRef, useState } from 'react';
import { lineage, type Alignment, type Rect, type Stroke } from '../../server/version-pixels.mjs';
import { api, thumbUrl } from '../api';
import { useConfirm } from '../ConfirmDialog';
import { Icon } from '../Icon';
import { useLanguage, type TranslationKey } from '../i18n';
import type { ProjectBundle, ProjectImage } from '../types';
import { CompareImagePicker } from '../CompareImagePicker';
import Preview, { useBlob } from './Preview';
import type { Diff, Scan, Sheet } from './worker';
import { Glyph } from '../basicTools/Controls';
import { ZoomViewport } from '../basicTools/Viewport';
import '../basicTools/basic.css';
import './tools.css';

type Tab = 'diff' | 'paint' | 'sheet' | 'scan';
type Layout = 'pair' | 'lineage' | 'grid';
const normal = { scale: 1, dx: 0, dy: 0 };
const empty: Stroke[] = [];
const percent = (count: number, total: number) => (total ? ((100 * count) / total).toFixed(2) + '%' : '—');

function useJob<T>(job: object | null): { result?: T; progress?: number; error?: TranslationKey } {
  const [state, set] = useState<{ key: object; result?: T; progress?: number; error?: TranslationKey }>();
  useEffect(() => {
    if (!job) return;
    let worker: Worker | undefined;
    const timer = setTimeout(() => {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        set({ key: job, ...data });
        if (data.result || data.error) worker?.terminate();
      };
      worker.onerror = () => {
        set({ key: job, error: 'vt.readError' });
        worker?.terminate();
      };
      worker.postMessage(job);
    }, 160);
    return () => {
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [job]);
  return state?.key === job ? state : {};
}

function Range({
  name,
  value,
  min,
  max,
  change,
  unit = '',
}: {
  name: TranslationKey;
  value: number;
  min: number;
  max: number;
  change: (n: number) => void;
  unit?: string;
}) {
  const { t } = useLanguage();
  return (
    <label className="bt-slider">
      <span>{t(name)}</span>
      <b>
        {value}
        {unit}
      </b>
      <input
        type="range"
        style={{
          background:
            'linear-gradient(to right,var(--accent) ' + (100 * (value - min)) / (max - min) + '%,var(--line) 0)',
        }}
        aria-label={t(name)}
        min={min}
        max={max}
        value={value}
        onChange={(e) => change(+e.target.value)}
      />
    </label>
  );
}

function Stats({
  result,
  clear,
  restore,
}: {
  result: Diff;
  clear: () => void;
  restore: (outside: boolean) => void;
}) {
  const { t } = useLanguage();
  const before = useBlob(result.before),
    after = useBlob(result.after);
  return (
    <>
      <div className="vt-stats">
        <span>
          {t('vt.overall')}
          <b>{percent(result.total, result.pixels)}</b>
        </span>
        {result.before && (
          <>
            <span>
              {t('vt.inside')}
              <b>{percent(result.inside, result.area)}</b>
            </span>
            <span>
              {t('vt.outside')}
              <b>{percent(result.total - result.inside, result.pixels - result.area)}</b>
            </span>
          </>
        )}
      </div>
      {result.before && (
        <>
          <div className="vt-pair">
            <div>
              <img src={before} alt="" />
              {t('vt.before')}
            </div>
            <div>
              <img src={after} alt="" />
              {t('vt.after')}
            </div>
          </div>
          <div className="vt-actions">
            <button onClick={() => restore(false)}>{t('vt.restoreIn')}</button>
            <button disabled={result.area === result.pixels} onClick={() => restore(true)}>
              {t('vt.restoreOut')}
            </button>
            <button onClick={clear}>{t('vt.clear')}</button>
          </div>
        </>
      )}
    </>
  );
}

type Props = {
  bundle: ProjectBundle;
  current: ProjectImage;
  reference: ProjectImage;
  close: () => void;
  started: (taskId: string, imageId: string) => void;
  mergeError: string;
  cancel: () => void;
};
export default function VersionTools({
  bundle: initial,
  current,
  reference,
  close,
  started,
  mergeError,
  cancel,
}: Props) {
  const { t } = useLanguage();
  const confirm = useConfirm();
  const [bundle] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<Tab>('diff');
  const [layout, setLayout] = useState<Layout>('pair');
  const [base, setBase] = useState(current);
  const [source, setSource] = useState(reference);
  const [threshold, setThreshold] = useState(16);
  const [rect, setRect] = useState<Rect>();
  const [fit, setFit] = useState<Alignment>(normal);
  const [overlay, setOverlay] = useState(0);
  const [radius, setRadius] = useState(4);
  const [opacity, setOpacity] = useState(100);
  const [hardness, setHardness] = useState(90);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [redo, setRedo] = useState<Stroke[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (submitted && mergeError) {
      setError(mergeError);
      setSaving(false);
      setSubmitted(false);
    }
  }, [mergeError, submitted]);
  const [filter, setFilter] = useState<'all' | 'current' | 'candidates'>('all');
  const [limit, setLimit] = useState(90);
  const [shown, setShown] = useState(40);
  const [scanOn, setScanOn] = useState(false);

  const images = useMemo(() => new Map(bundle.images.map((i) => [i.id, i])), [bundle]);
  const versions = useMemo(() => new Map(bundle.versions.map((v) => [v.id, v])), [bundle]);
  const label = useMemo(
    () => (image: ProjectImage) => {
      const v = versions.get(image.versionId || '');
      return v
        ? 'V' +
            v.number +
            (v.outputs.length > 1 ? ' · #' + (v.outputs.findIndex((o) => o.id === image.id) + 1) : '')
        : t('vt.asset', { number: bundle.images.indexOf(image) + 1 });
    },
    [versions, t, bundle],
  );
  const version = versions.get(base.versionId || '');
  const refs = bundle.images.filter((i) => i.id !== base.id);
  const brush: Stroke = {
    ...fit,
    id: source.id,
    points: [],
    radius: radius / 100,
    opacity: opacity / 100,
    hardness: hardness / 100,
  };
  const branch = useMemo(() => lineage(base, bundle.versions), [base, bundle]);
  const diffJob = useMemo(
    () => (tab === 'diff' ? { kind: 'diff', base, ref: source, threshold, rect, fit } : null),
    [tab, base, source, threshold, rect, fit],
  );
  const diff = useJob<Diff>(diffJob);
  const scanJob = useMemo(
    () => (scanOn ? { kind: 'scan', items: bundle.images, base } : null),
    [scanOn, bundle, base],
  );
  const scan = useJob<Scan>(scanJob);
  const sheetJob = useMemo(() => {
    if (tab !== 'sheet') return null;
    const list = layout === 'pair' ? [source, base] : layout === 'lineage' ? branch : version?.outputs || [];
    if (list.length < 2) return null;
    return {
      kind: 'sheet',
      layout,
      items: list.map((i, index) => ({
        ...i,
        label: (layout === 'pair' ? t(index ? 'vt.after' : 'vt.before') + '   ' : '') + label(i),
      })),
    };
  }, [tab, layout, source, base, branch, version, label, t]);
  const sheet = useJob<Sheet>(sheetJob);
  const download = useBlob(sheet.result?.blob);
  const matches = useMemo(
    () =>
      scan.result?.matches.filter((m) =>
        filter === 'all'
          ? m.score >= limit
          : filter === 'current'
            ? m.a === base.id || m.b === base.id
            : version?.outputs.some((i) => i.id === m.a) && version.outputs.some((i) => i.id === m.b),
      ) ?? [],
    [scan.result, base, limit, filter, version],
  );

  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const discard = async () =>
    !strokes.length ||
    (await confirm({
      title: t('vt.discard'),
      message: t('vt.discardText'),
      confirmLabel: t('vt.drop'),
      onConfirm: async () => {},
    }));
  async function exit() {
    if (!saving && (await discard())) close();
  }
  function choose(i: ProjectImage) {
    setSource(i);
    setFit(normal);
    setOverlay(0);
    setError('');
  }
  function add(stroke: Stroke) {
    if (
      strokes.reduce((n, s) => n + s.points.length, stroke.points.length) > 60000 ||
      strokes.length >= 120 ||
      new Set([...strokes, stroke].map((s) => s.id)).size > 12
    ) {
      setError(t('err.vt.invalid'));
      return false;
    }
    setStrokes([...strokes, stroke]);
    setRedo([]);
    setError('');
    setOverlay(0);
    return true;
  }
  async function save() {
    if (saving || !strokes.length) return;
    setSaving(true);
    setError('');
    try {
      const result = await api.mergeVersions(bundle.project.id, base.id, strokes);
      setSubmitted(true);
      started(result.taskId, base.id);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }
  function changeTab(next: Tab) {
    setCompare(false);
    setTab(next);
    setError('');
    if (next === 'scan') setScanOn(true);
    else if (!scan.result) setScanOn(false);
  }
  const alignment = (
    <details className="vt-align">
      <summary>{t('vt.align')}</summary>
      <Range
        name="vt.scale"
        min={25}
        max={400}
        value={Math.round(fit.scale * 100)}
        change={(n) => setFit({ ...fit, scale: n / 100 })}
        unit="%"
      />
      {(['dx', 'dy'] as const).map((key) => (
        <Range
          key={key}
          name={`vt.${key}`}
          min={-100}
          max={100}
          value={Math.round(fit[key] * 100)}
          change={(n) => setFit({ ...fit, [key]: n / 100 })}
          unit="%"
        />
      ))}
      <button onClick={() => setFit(normal)}>{t('vt.reset')}</button>
    </details>
  );
  const editing = tab === 'diff' || tab === 'paint';
  const picking = editing || (tab === 'sheet' && layout === 'pair');
  const [compare, setCompare] = useState(false);
  const holdLabel = t(tab === 'paint' ? 'vt.holdBase' : 'vt.holdRef');
  const [view, setView] = useState<'heatmap' | 'split' | 'plain'>('heatmap');
  useEffect(() => {
    const release = () => setCompare(false);
    const keyup = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'm') release();
    };
    window.addEventListener('blur', release);
    window.addEventListener('keyup', keyup);
    return () => {
      window.removeEventListener('blur', release);
      window.removeEventListener('keyup', keyup);
    };
  }, []);
  function history(back: boolean) {
    if (saving || tab !== 'paint') return;
    const stack = back ? strokes : redo;
    if (!stack.length) return;
    if (back) {
      setRedo([...redo, strokes.at(-1)!]);
      setStrokes(strokes.slice(0, -1));
    } else {
      setStrokes([...strokes, redo.at(-1)!]);
      setRedo(redo.slice(0, -1));
    }
    setOverlay(0);
    setError('');
  }
  async function comparePair(target: ProjectImage, next: ProjectImage) {
    if (next.id !== base.id) {
      if (!(await discard())) return;
      setBase(next);
      setStrokes([]);
      setRedo([]);
      setScanOn(false);
    }
    setRect(undefined);
    choose(target);
    changeTab('diff');
  }
  function nudge(key: string, step: number) {
    if (!rect || !base.width || !base.height) return;
    const [x, y, u, v] = rect;
    const dx = Math.max(
      -x,
      Math.min(1 - u, (key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0) / base.width),
    );
    const dy = Math.max(
      -y,
      Math.min(1 - v, (key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0) / base.height),
    );
    if (dx || dy) setRect([x + dx, y + dy, u + dx, v + dy]);
  }
  useEffect(() => {
    // The browser may move focus to the body when a zoom or undo button becomes disabled.
    const shortcut = (e: KeyboardEvent) => {
      const d = dialog.current;
      if (!d?.open || !(e.target instanceof HTMLElement)) return;
      if (
        !d.contains(e.target) &&
        (e.target !== document.body || document.querySelector('dialog:modal:not(.vt-dialog)'))
      )
        return;

      if (saving || e.defaultPrevented || e.isComposing || e.altKey) return;
      const el = e.target as HTMLElement;
      if (el.matches('select,textarea,input:not([type=range])')) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (tab === 'paint' && (key === 'z' || key === 'y')) {
          e.preventDefault();
          history(key === 'z' && !e.shiftKey);
        }
        return;
      }
      if (editing && key === 'm') {
        e.preventDefault();
        setCompare(true);
      }
      if (tab === 'paint' && ['[', ']'].includes(key)) {
        e.preventDefault();
        setRadius((r) => Math.min(25, Math.max(1, r + (key === '[' ? -1 : 1))));
      }
      if (tab !== 'diff' || !rect || el.closest('input,[role=slider],.compare-picker')) return;
      if (key === 'delete') {
        e.preventDefault();
        setRect(undefined);
      }
      if (key.startsWith('arrow')) {
        e.preventDefault();
        nudge(e.key, e.shiftKey ? 10 : 1);
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  });
  const sheetCount = sheetJob?.items.length ?? 0;
  const status =
    tab === 'paint'
      ? t('vt.strokes', { n: strokes.length, k: new Set(strokes.map((s) => s.id)).size })
      : tab === 'sheet'
        ? sheet.result
          ? 'PNG · ' +
            sheet.result.width +
            ' × ' +
            sheet.result.height +
            ' · ' +
            (sheet.result.blob.size / 1024).toFixed(1) +
            ' KB'
          : t(sheet.error ?? (sheetJob ? 'motion.processing' : 'vt.needTwo'))
        : tab === 'scan'
          ? scan.result
            ? t('vt.found', { n: matches.length, k: scan.result.skipped })
            : t(scan.error ?? (scanOn ? 'motion.processing' : 'vt.stopped'))
          : t('vt.comparePair', { ref: label(source), base: label(base) });
  return (
    <dialog
      className="bt-dialog vt-dialog"
      ref={dialog}
      aria-labelledby="vt-title"
      onPaste={(e) => e.preventDefault()}
      onCancel={(e) => {
        e.preventDefault();
        void exit();
      }}
    >
      <header>
        <h2 id="vt-title">
          <Glyph name="diff" />
          {t('vt.title')}
        </h2>
        {tab === 'paint' && (
          <div className="bt-history">
            {[true, false].map((back) => (
              <button
                key={String(back)}
                aria-label={t(back ? 'vt.undo' : 'vt.redo')}
                disabled={saving || !(back ? strokes : redo).length}
                title={t(back ? 'vt.undo' : 'vt.redo') + (back ? ' (Ctrl/⌘ Z)' : ' (Ctrl/⌘ Shift Z)')}
                onClick={() => history(back)}
              >
                <Glyph name={back ? 'undo' : 'redo'} />
              </button>
            ))}
          </div>
        )}
        {editing && (
          <button
            className="bt-compare"
            disabled={saving}
            title={holdLabel + ' (M)'}
            aria-label={holdLabel}
            aria-pressed={compare}
            onPointerDown={(e) => {
              if (e.isPrimary && !e.button) {
                e.currentTarget.setPointerCapture(e.pointerId);
                setCompare(true);
              }
            }}
            onPointerUp={() => setCompare(false)}
            onLostPointerCapture={() => setCompare(false)}
            onPointerCancel={() => setCompare(false)}
            onBlur={() => setCompare(false)}
            onKeyDown={(e) => {
              if (e.key === ' ' || e.key === 'Enter') setCompare(true);
            }}
            onKeyUp={() => setCompare(false)}
          >
            <Glyph name="compare" />
            <span>{holdLabel}</span>
            <kbd>M</kbd>
          </button>
        )}
        <button className="icon-button" aria-label={t('common.close')} onClick={exit} disabled={saving}>
          <Icon name="close" size={17} />
        </button>
      </header>
      <div className="bt-body" inert={saving}>
        <nav aria-label={t('vt.title')}>
          {(['diff', 'paint', 'sheet', 'scan'] as const).map((k) => (
            <button
              key={k}
              aria-label={t(`vt.${k}`)}
              title={t(`vt.${k}`)}
              aria-pressed={tab === k}
              onClick={() => changeTab(k)}
            >
              <Glyph name={k} size={21} />
              <span>{t(`vt.nav.${k}`)}</span>
              {((k === 'paint' && !!strokes.length) || (k === 'diff' && rect)) && <i />}
            </button>
          ))}
        </nav>
        {editing && (
          <div className="bt-view">
            <ZoomViewport
              key={base.id}
              modes={
                tab === 'diff' ? (
                  <>
                    {(['heatmap', 'split', 'plain'] as const).map((k) => (
                      <button key={k} aria-pressed={view === k} onClick={() => setView(k)}>
                        {t(`vt.${k}`)}
                      </button>
                    ))}
                  </>
                ) : (
                  <span>{t('vt.mergePreview')}</span>
                )
              }
            >
              <Preview
                base={base}
                source={source}
                images={images}
                brush={brush}
                rect={rect}
                mode={tab}
                onRect={setRect}
                strokes={tab === 'paint' ? strokes : empty}
                overlay={overlay}
                onStroke={add}
                compare={compare}
                split={tab === 'diff' && view === 'split'}
                heat={view === 'heatmap' ? diff.result?.heat : undefined}
              />
            </ZoomViewport>
          </div>
        )}
        {tab === 'sheet' && (
          <div className="bt-view vt-sheet">
            <ZoomViewport key={layout} modes={<span>{t(`vt.${layout}`)}</span>}>
              {sheet.error ? (
                t(sheet.error)
              ) : !sheetJob ? (
                t('vt.needTwo')
              ) : download ? (
                <img src={download} alt={t('vt.sheet')} />
              ) : (
                t('vt.progress', { n: sheet.progress || 0, total: sheetCount })
              )}
            </ZoomViewport>
          </div>
        )}
        {tab === 'scan' && (
          <div className="vt-list" key={filter + limit}>
            {!scan.result ? (
              <p>
                {scan.error
                  ? t(scan.error)
                  : scanOn
                    ? t('vt.progress', { n: scan.progress || 0, total: bundle.images.length })
                    : t('vt.stopped')}
              </p>
            ) : (
              <>
                {!matches.length && <p>{t('vt.none')}</p>}
                {matches.slice(0, shown).map((m) => {
                  const a = images.get(m.a)!,
                    b = images.get(m.b)!;
                  return (
                    <button
                      aria-label={
                        label(a) +
                        ' / ' +
                        label(b) +
                        ' · ' +
                        (m.exact ? t('vt.exact') : m.score.toFixed(1) + '%') +
                        ' · ' +
                        t('vt.inspect')
                      }
                      key={a.id + ':' + b.id}
                      onClick={async () => {
                        const target = a.id === base.id ? b : a;
                        const next = target === a ? b : a;
                        await comparePair(target, next);
                      }}
                    >
                      {[a, b].map((i) => (
                        <span key={i.id}>
                          <img loading="lazy" src={thumbUrl(i)} alt="" />
                          {label(i)}
                        </span>
                      ))}
                      <strong className={m.exact ? 'exact' : ''}>
                        {m.exact ? t('vt.exact') : m.score.toFixed(1) + '%'}
                      </strong>
                      <span>{t('vt.inspect')} ›</span>
                    </button>
                  );
                })}
                {shown < matches.length && <button onClick={() => setShown(shown + 40)}>{t('vt.more')}</button>}
              </>
            )}
          </div>
        )}
        <aside key={tab}>
          <section>
            <h3>{t(`vt.${tab}`)}</h3>
            <div className="vt-sources">
              {picking && (
                <>
                  <label className="vt-selector">
                    <img src={thumbUrl(source)} alt="" />
                    <span>
                      {t('vt.before')}
                      <select
                        aria-label={t('vt.before')}
                        value={source.id}
                        onChange={(e) => choose(images.get(e.target.value)!)}
                      >
                        {refs.map((i) => (
                          <option value={i.id} key={i.id}>
                            {label(i)}
                          </option>
                        ))}
                      </select>
                      <small>
                        {source.width} × {source.height}
                      </small>
                    </span>
                  </label>
                  {tab === 'diff' && (
                    <button
                      className="vt-swap"
                      title={t('vt.swap')}
                      aria-label={t('vt.swap')}
                      onClick={() => void comparePair(base, source)}
                    >
                      <Glyph name="swap" size={16} />
                    </button>
                  )}
                </>
              )}
              <div className="vt-current">
                <img src={thumbUrl(base)} alt="" />
                <span>
                  {t('vt.after')}
                  <strong>{label(base)}</strong>
                  <small>
                    {base.width} × {base.height}
                  </small>
                </span>
              </div>
            </div>
          </section>
          {tab === 'diff' && (
            <section>
              {diff.result ? (
                <Stats
                  result={diff.result}
                  clear={() => setRect(undefined)}
                  restore={(outside) => {
                    if (add({ ...brush, rect, outside, opacity: 1 })) changeTab('paint');
                  }}
                />
              ) : (
                <p className={rect ? 'vt-wait region' : 'vt-wait'} role={diff.error ? 'alert' : 'status'}>
                  {t(diff.error ?? 'motion.processing')}
                </p>
              )}
              <Range name="vt.threshold" min={0} max={254} value={threshold} change={setThreshold} />
              <p>
                {view === 'heatmap' && <i className="vt-key" />}
                {t(view === 'heatmap' ? 'vt.hint' : view === 'split' ? 'vt.splitHint' : 'vt.rectHint')}
              </p>
              {alignment}
            </section>
          )}
          {tab === 'paint' && (
            <section>
              <div className="vt-heading">
                <h3>{t('vt.brush')}</h3>
                <button
                  onClick={() => {
                    setRadius(4);
                    setOpacity(100);
                    setHardness(90);
                    setOverlay(0);
                  }}
                >
                  <Glyph name="reset" size={14} />
                  {t('vt.resetBrush')}
                </button>
              </div>
              <Range name="vt.radius" min={1} max={25} value={radius} change={setRadius} unit="%" />
              <Range name="vt.hardness" min={0} max={100} value={hardness} change={setHardness} unit="%" />
              <Range name="vt.opacity" min={1} max={100} value={opacity} change={setOpacity} unit="%" />
              <Range
                name="vt.overlay"
                min={0}
                max={100}
                value={Math.round(overlay * 100)}
                change={(n) => setOverlay(n / 100)}
                unit="%"
              />
              <p className="vt-compact-status">{status}</p>
              <p>{t('vt.brushHint')}</p>
              {alignment}
            </section>
          )}
          {tab === 'sheet' && (
            <section>
              {(['pair', 'lineage', 'grid'] as const).map((k) => {
                const n = k === 'pair' ? 2 : k === 'lineage' ? branch.length : version?.outputs.length || 0;
                return (
                  <button
                    className="vt-option"
                    key={k}
                    aria-pressed={layout === k}
                    onClick={() => setLayout(k)}
                    disabled={n < 2}
                    title={n < 2 ? t('vt.needTwo') : undefined}
                  >
                    <span className={'vt-layout ' + k}>
                      {Array.from({ length: k === 'grid' ? 4 : k === 'lineage' ? 3 : 2 }, (_, i) => (
                        <i key={i} />
                      ))}
                    </span>
                    {t(`vt.${k}`)} <small>{n}</small>
                  </button>
                );
              })}
              {picking && <p className="vt-compact-status">{status}</p>}
              <p>{t('vt.sheetHint')}</p>
            </section>
          )}
          {tab === 'scan' && (
            <section>
              {(['all', 'current', 'candidates'] as const).map((k) => (
                <button
                  className="vt-option"
                  key={k}
                  aria-pressed={filter === k}
                  onClick={() => {
                    setFilter(k);
                    setShown(40);
                  }}
                >
                  {t(`vt.${k}`)}
                </button>
              ))}
              {filter === 'all' && (
                <Range
                  name="vt.similar"
                  min={90}
                  max={100}
                  value={limit}
                  change={(n) => {
                    setLimit(n);
                    setShown(40);
                  }}
                  unit="%"
                />
              )}
              <p>{t('vt.scanHint')}</p>
            </section>
          )}
        </aside>
      </div>
      <footer>
        {error && <span role="alert">{error}</span>}
        {saving ? (
          <span className="bt-status" role="status">
            {t('motion.processing')}
          </span>
        ) : picking ? (
          <div className="vt-strip">
            <span>{t('vt.before')}</span>
            <CompareImagePicker
              images={refs}
              label={label}
              selectedId={source.id}
              onSelect={(id) => {
                if (id !== source.id) choose(images.get(id)!);
              }}
            />
          </div>
        ) : (
          <span className="bt-status" role="status">
            {status}
          </span>
        )}
        {!saving && editing && <span className="vt-summary">{status}</span>}
        {submitted && (
          <button className="button secondary" onClick={cancel}>
            {t('ws.cancelTask')}
          </button>
        )}
        {!submitted && tab === 'paint' && (
          <button className="button primary" disabled={saving || !strokes.length} onClick={save}>
            {t('vt.save')}
          </button>
        )}
        {tab === 'sheet' && sheet.result && download && (
          <>
            {picking && <span className="vt-summary">{status}</span>}
            <a className="button primary" download={'Layerive-' + layout + '.png'} href={download}>
              <Icon name="download" size={15} />
              {t('common.download')} PNG
            </a>
          </>
        )}
        {tab === 'scan' && !scan.result && (
          <button className="button secondary" onClick={() => setScanOn(!scanOn)}>
            {t(scanOn ? 'vt.stop' : 'vt.retry')}
          </button>
        )}
      </footer>
    </dialog>
  );
}
