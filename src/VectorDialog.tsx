import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type VectorOptions, type VectorResult, type VectorLine } from './api';
import { VectorTextOverlay } from './VectorTextOverlay';
import { Icon } from './Icon';
import { useLanguage } from './i18n';
import type { ProjectBundle, ProjectImage } from './types';
import './vector.css';

const defaults: VectorOptions = { mode: 'auto', quality: 'standard', detail: 5, smooth: 4 };
const sizes = { fast: 1024, standard: 2048, high: 4096 };

export default function VectorDialog({ projectId, image, close, saved, vision }: {
  vision?: { id: string; name: string } | null;
  projectId: string; image: ProjectImage; close: () => void; saved: (data: ProjectBundle) => void;
}) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const [options, setOptions] = useState(defaults);
  const [stage, setStage] = useState<'preview' | 'full' | 'idle'>(image.sourceType === 'vector' ? 'idle' : 'preview');
  const [result, setResult] = useState<VectorResult>();
  const [original, setOriginal] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState(0);
  const [drawing, setDrawing] = useState<'add' | 'replace'>();
  const [reading, setReading] = useState(false);
  const [loading, setLoading] = useState(image.sourceType === 'vector');
  const recognition = useRef<AbortController | null>(null);
  const lines = options.lines || [];
  const active = lines[selected];
  const locked = stage === 'full' || saving || reading || loading;

  useEffect(() => {
    if (image.sourceType !== 'vector') return;
    const controller = new AbortController();
    const signal = controller.signal;
    api.savedVectorText(projectId, image.id, signal).then(({ lines }) => {
      if (signal.aborted) return;
      if (lines.length) {
        setOptions({ ...defaults, lines, reuseText: true });
        setEditing(true);
        setOriginal(true);
      }
      setStage('preview');
    }).catch(err => { if (!signal.aborted) setError(err.message); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [projectId, image.id, image.sourceType]);

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => { recognition.current?.abort(); node.close(); };
  }, []);

  useEffect(() => {
    if (stage === 'idle') return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        // A cancelled preview can take a moment to release its worker.
        for (let retry = 0; ; retry++) {
          try {
            const next = await api.vectorize(projectId, image.id, options, stage === 'preview', signal);
            if (!signal.aborted) setResult(next);
            break;
          } catch (err) {
            if (signal.aborted || retry >= 3 || !(err instanceof ApiError) || err.code !== 'vector.busy') throw err;
            await new Promise(resolve => setTimeout(resolve, 180));
          }
        }
      } catch (err) {
        if (!signal.aborted) setError((err as Error).message);
      } finally {
        if (!signal.aborted) setStage('idle');
      }
    }, stage === 'preview' ? 350 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [projectId, image.id, options, stage]);

  async function recognize() {
    if (!vision || reading) return;
    const controller = new AbortController();
    recognition.current = controller;
    setReading(true);
    setError('');
    setStage('idle');
    try {
      const response = await api.recognizeVectorText(projectId, image.id, vision.id, controller.signal);
      if (controller.signal.aborted) return;
      change({ lines: response.segments.map(({ text, rect, color, bold }) =>
        ({ text, rect, color: color || '#111111', bold: Boolean(bold) })) });
      setSelected(0);
      setOriginal(true);
    } catch (err) {
      if (!controller.signal.aborted) setError((err as Error).message);
    } finally {
      if (recognition.current === controller) setReading(false);
    }
  }

  function updateLine(patch: Partial<VectorLine>) {
    change({ lines: lines.map((line, i) => i === selected ? { ...line, ...patch } : line) });
  }

  function selectLine(index: number) {
    setSelected(index);
    setOriginal(true);
    setDrawing(undefined);
  }

  function draw(rect: VectorLine['rect']) {
    if (drawing === 'add') {
      change({ lines: [...lines, { text: t('svg.newText'), rect, color: '#111111', bold: false }] });
      selectLine(lines.length);
    } else {
      updateLine({ rect });
      selectLine(selected);
    }
  }

  function change(patch: Partial<VectorOptions>) {
    setOptions({ ...options, ...patch });
    setOriginal(false);
    setError('');
    setResult(undefined);
    setStage((patch.lines ?? lines).some(line => !line.text.trim()) ? 'idle' : 'preview');
  }

  async function save() {
    if (!result?.svg || saving) return;
    setSaving(true);
    setError('');
    try { saved(await api.saveVector(projectId, image.id, result)); }
    catch (err) { setError((err as Error).message); setSaving(false); }
  }

  function download() {
    if (!result?.svg) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([result.svg], { type: 'image/svg+xml' }));
    a.download = 'layerive-' + image.id.slice(0, 8) + '.svg';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  const showSource = original || !result;
  const poster = options.mode === 'poster' || (options.mode === 'auto' && result?.style === 'poster');
  return <dialog className="vector-dialog" ref={dialog} aria-labelledby="vector-title"
    onCancel={e => { e.preventDefault(); if (!saving) close(); }}
    onPaste={e => e.stopPropagation()}>
    <header>
      <Icon name="vector" size={23} />
      <div><h2 id="vector-title">{t('svg.title')}</h2><small>{lines.length ? t('svg.textCount', { count: lines.length }) : t('svg.local')}</small></div>
      <button className="icon-button" aria-label={t('common.close')} disabled={saving} onClick={close}><Icon name="close" size={17} /></button>
    </header>
    <div className="vector-body">
      <section>
        <div className="vector-options">
          <button aria-pressed={showSource} onClick={() => setOriginal(true)}>{t('svg.original')}</button>
          <button aria-pressed={!showSource} disabled={!result || reading} onClick={() => { setDrawing(undefined); setOriginal(false); }}>{t(result?.svg ? 'svg.final' : 'svg.preview')}</button>
        </div>
        <div className="vector-stage">
          <img src={showSource ? image.url : 'data:image/png;base64,' + result.preview} alt={t(showSource ? 'svg.original' : 'svg.preview')} />
          {editing && showSource && !locked && <VectorTextOverlay image={image} lines={lines} selected={selected}
            drawing={!!drawing} choose={selectLine} finish={draw} />}
          {(reading || drawing || stage !== 'idle') && <span role="status">{t(reading ? 'svg.reading' : drawing ? 'svg.drawHint' : stage === 'preview' ? 'svg.previewing' : 'svg.working')}</span>}
        </div>
        <small aria-live="polite">{showSource ? `${image.width} × ${image.height}` :
          <>{result.width} × {result.height} · {t('svg.stats', { paths: result.paths, colors: result.colors })}
            {result.svg && ' · ' + (result.bytes / 1024).toFixed(1) + ' KB'}</>}</small>
      </section>
      <fieldset disabled={locked}>
        <div className="vector-options">
          <button aria-pressed={!editing} disabled={options.reuseText} onClick={() => { setEditing(false); setDrawing(undefined); setOriginal(false); }}>{t('svg.settings')}</button>
          <button aria-pressed={editing} onClick={() => { setEditing(true); setOriginal(true); }}>{t('svg.editable')}</button>
        </div>
        {editing ? <div className="vector-text">
          {!lines.length && <>
            <small>{vision ? t('svg.send', { name: vision.name }) : t('svg.noVision')}</small>
            <button className="button primary" disabled={!vision || !!drawing} onClick={recognize}>{t('svg.recognize')}</button>
          </>}
          <small>{t(options.reuseText ? 'svg.native' : 'svg.textHint')}</small>
          {active && <>
            <select aria-label={t('svg.editable')} value={selected} onChange={event => selectLine(+event.target.value)}>
              {lines.map((line, i) => <option key={i} value={i}>{i + 1} / {lines.length} · {line.text}</option>)}
            </select>
            <input aria-label={t('svg.content')} type="text" maxLength={500} value={active.text} placeholder={t('svg.content')}
              onChange={event => updateLine({ text: event.target.value })} />
            <div className="vector-format">
              <input type="color" aria-label={t('svg.color')} disabled={options.mode === 'ink'} value={active.color} onChange={event => updateLine({ color: event.target.value })} />
              <label><input type="checkbox" checked={active.bold} onChange={event => updateLine({ bold: event.target.checked })} />{t('svg.bold')}</label>
            </div>
            {!options.reuseText && <div className="vector-options">
              <button onClick={() => { setDrawing('replace'); setOriginal(true); }}>{t('svg.redraw')}</button>
              <button onClick={() => { change({ lines: lines.filter((_, i) => i !== selected) }); selectLine(Math.max(0, selected - 1)); }}>{t('svg.skip')}</button>
            </div>}
          </>}
          {!options.reuseText && <button className="button secondary" disabled={!drawing && lines.length >= 100}
            onClick={() => { setOriginal(true); setDrawing(drawing ? undefined : 'add'); }}>
            {t(drawing ? 'common.cancel' : 'svg.addLine')}
          </button>}
        </div> : <>
        <strong>{t('svg.mode')}</strong>
        <div className="vector-options modes">
          {(['auto','logo','ink','art','poster'] as const).map(mode =>
            <button key={mode} aria-pressed={options.mode === mode} onClick={() => change({ mode })}>{t(`svg.${mode}`)}</button>)}
        </div>
        <small>
          {options.mode === 'auto' && result && <b>{t(`svg.${result.style}`)} · </b>}
          {t(lines.length ? 'svg.textHint' : poster ? 'svg.posterHint' : options.mode === 'ink' ? 'svg.inkHint' : 'svg.hint')}
        </small>
        <strong>{t('svg.quality')}</strong>
        <div className="vector-options">
          {(['fast','standard','high'] as const).map(quality =>
            <button key={quality} aria-pressed={options.quality === quality} onClick={() => change({ quality })}>{t(`svg.${quality}`)}</button>)}
        </div>
        <small>{t('svg.limit', { size: sizes[options.quality] })}</small>
        {(['detail','smooth'] as const).map(key => <label key={key}>
          {t(poster && key === 'smooth' ? 'svg.merge' : `svg.${key}`)}<output>{options[key]}</output>
          <input type="range" min="0" max="10" value={options[key]} onChange={event => change({ [key]: +event.target.value })} />
        </label>)}
        </>}
      </fieldset>
    </div>
    {error && <div role="alert">{error}</div>}
    <footer>
      <button className="button secondary" disabled={locked} onClick={() => { setDrawing(undefined); setSelected(0); setEditing(false); change({ ...defaults, lines: [], reuseText: false }); }}>{t(options.reuseText ? 'svg.retrace' : 'svg.reset')}</button>
      {reading ? <button className="button secondary" onClick={() => recognition.current?.abort()}>{t('common.cancel')}</button> : result?.svg ? <>
        <button className="button secondary" disabled={!!drawing} onClick={download}>{t('svg.download')}</button>
        <button className="button primary" disabled={saving || !!drawing} onClick={save}>{t(saving ? 'svg.saving' : 'svg.save')}</button>
      </> : <button className="button primary" disabled={loading || !!drawing || lines.some(line => !line.text.trim())} onClick={() => {
        setError(''); setOriginal(false); setStage(stage === 'full' ? 'idle' : 'full');
      }}>{t(stage === 'full' ? 'common.cancel' : 'svg.start')}</button>}
    </footer>
  </dialog>;
}
