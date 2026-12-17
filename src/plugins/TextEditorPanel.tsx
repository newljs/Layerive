import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { api } from '../api';
import { useConfirm } from '../ConfirmDialog';
import { Icon } from '../Icon';
import { ImageProcessingOverlay } from '../ImageProcessingOverlay';
import { useLanguage } from '../i18n';
import type { ModelConfig, ProjectImage, TextSegment } from '../types';

type Rect = NonNullable<TextSegment['rect']>;
type Engine = 'paddle' | 'vision' | 'manual';
export type TextDraft = {
  engine: Engine;
  visionModelId?: string;
  segments: TextSegment[];
  elapsed?: number;
  cached?: boolean;
};
type Props = {
  projectId: string;
  textImage: ProjectImage;
  initial?: TextDraft;
  visionModels: ModelConfig[];
  defaultVisionId: string;
  busy: boolean;
  canEdit: boolean;
  onClose: () => void;
  onSubmit: (draft: TextDraft) => Promise<void>;
};

function point(event: PointerEvent<HTMLDivElement>) {
  const bounds = event.currentTarget.getBoundingClientRect();
  const percent = (n: number) => Math.max(0, Math.min(100, n * 100));
  return { x: percent((event.clientX - bounds.left) / bounds.width), y: percent((event.clientY - bounds.top) / bounds.height) };
}
function boxStyle(rect: Rect) {
  return { left: rect.x + '%', top: rect.y + '%', width: rect.width + '%', height: rect.height + '%' };
}
function changed(segment: TextSegment) {
  return segment.text.trim() !== segment.originalText.trim() && Boolean(segment.manual ? segment.text.trim() : segment.originalText.trim());
}

export function TextEditorPanel({ projectId, textImage, initial, visionModels, defaultVisionId, busy, canEdit, onClose, onSubmit }: Props) {
  const { t } = useLanguage();
  const confirm = useConfirm();
  const [draft, setDraft] = useState<TextDraft>(initial ?? { engine: 'paddle', segments: [] });
  const [visionId, setVisionId] = useState(initial?.visionModelId || defaultVisionId || visionModels[0]?.id || '');
  const [pending, setPending] = useState(!initial);
  const [error, setError] = useState('');
  const [drawing, setDrawing] = useState(initial?.engine === 'manual');
  const [rect, setRect] = useState<Rect>();
  const [selected, setSelected] = useState('');
  const start = useRef<{ x: number; y: number } | null>(null);
  const request = useRef<AbortController | null>(null);
  const initialTimer = useRef<number | undefined>(undefined);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const { engine, segments } = draft;
  const count = segments.filter(changed).length;
  const model = visionModels.find(item => item.id === visionId);

  function recognize(mode: Exclude<Engine, 'manual'>, modelId?: string) {
    clearTimeout(initialTimer.current);
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const began = performance.now();
    setSelected('');
    setDrawing(false);
    start.current = null;
    setRect(undefined);
    setError('');
    setPending(true);
    setDraft(prev => ({ engine: mode, visionModelId: modelId, segments: prev.segments.filter(s => s.manual) }));
    void api.recognizeText(projectId, textImage.id, mode, modelId, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      const elapsed = (performance.now() - began) / 1000;
      setDraft(prev => ({ ...prev, cached: result.cached, elapsed, segments: [...result.segments, ...prev.segments] }));
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason.message);
    }).finally(() => {
      if (!controller.signal.aborted) setPending(false);
    });
  }

  useEffect(() => {
    // A restored submission must retain its edits and never trigger a model call.
    if (!initial) initialTimer.current = window.setTimeout(() => recognize('paddle'), 0);
    return () => { clearTimeout(initialTimer.current); request.current?.abort(); };
  }, []);

  async function switchEngine(mode: 'paddle' | 'vision', modelId?: string) {
    if (mode === engine && modelId === draft.visionModelId && !error) {
      setDrawing(false);
      return;
    }
    if (segments.some(s => !s.manual && changed(s)) && !await confirm({
      title: t('ocr.switch'), message: t('ocr.discard'), confirmLabel: t('ocr.switch'), onConfirm: async () => {},
    })) return;
    if (modelId) setVisionId(modelId);
    recognize(mode, modelId);
  }

  function toggleDrawing() {
    if (pending || error) {
      clearTimeout(initialTimer.current);
      request.current?.abort();
      setError('');
      setPending(false);
      setDraft({ engine: 'manual', segments });
    }
    setDrawing(!drawing);
    setRect(undefined);
    start.current = null;
  }

  function select(id: string) {
    setSelected(id);
    const input = inputs.current.get(id);
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: 'nearest' });
    input?.select();
  }
  function update(id: string, patch: Partial<TextSegment>) {
    setDraft(prev => ({ ...prev, segments: prev.segments.map(s => s.id === id ? { ...s, ...patch } : s) }));
  }
  function drag(event: PointerEvent<HTMLDivElement>, finish = false) {
    if (!start.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const a = start.current, b = point(event);
    const area = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
    if (!finish) return setRect(area);
    start.current = null;
    setRect(undefined);
    if (area.width < 1 || area.height < 1) return;
    const id = 'manual-' + crypto.randomUUID();
    const segment = { id, manual: true, rect: area, originalText: '', text: '', context: '手动框选区域' };
    setDraft(prev => ({ ...prev, segments: [...prev.segments, segment] }));
    requestAnimationFrame(() => select(id));
  }

  // A manual replacement can overlap a detected line. Do not inherit stale
  // OCR boxes or invoke vision planning if only hand-drawn fields changed.
  const manualOnly = !segments.some(s => !s.manual && changed(s));
  const invalidOriginal = segments.some(s => !s.manual && !s.originalText.trim());
  const hint = drawing || engine === 'manual' ? t('ocr.draw') : engine === 'vision' ? t('ocr.send') : t('ocr.local');
  const status = draft.cached ? t('ocr.cached') : draft.elapsed !== undefined ? t('ocr.time', { time: draft.elapsed.toFixed(1) }) : '';
  return <div className="modal-backdrop" onMouseDown={event => event.target === event.currentTarget && !busy && onClose()}>
    <section className="text-editor-modal" role="dialog" aria-modal="true" aria-labelledby="text-editor-title"
      onKeyDown={event => { if (event.key === 'Escape' && !busy && !event.nativeEvent.isComposing) onClose(); }}>
      <div className="modal-heading">
        <h2 id="text-editor-title">{t('ws.textEditorTitle')}</h2>
        <button className="icon-button" aria-label={t('common.close')} disabled={busy} onClick={onClose}><Icon name="close" size={16} /></button>
      </div>
      <div className="modal-body text-editor-body">
        <div className="ocr-toolbar">
          <div className="ocr-modes">
            <button aria-pressed={engine === 'paddle' && !drawing} onClick={() => void switchEngine('paddle')}><Icon name="search" size={15} />{t('ocr.paddle')}</button>
            <button aria-pressed={engine === 'vision' && !drawing} disabled={!model} title={model ? t('ocr.send') : t('ws.noVisionModel')}
              onClick={() => void switchEngine('vision', visionId)}><Icon name="sparkle" size={15} />{t('ocr.vision')}</button>
            <button aria-pressed={drawing} onClick={toggleDrawing}><Icon name="box" size={15} />{drawing ? t('ws.finishBox') : t('ws.manualBox')}</button>
          </div>
          <label className="ocr-model">{t('ws.visionModelAria')}
          <select aria-label={t('ws.visionModelAria')} value={visionId} disabled={!visionModels.length}
            onChange={event => engine === 'vision' ? void switchEngine('vision', event.target.value) : setVisionId(event.target.value)}>
            {!visionModels.length && <option value="">{t('ws.noVisionModel')}</option>}
            {visionModels.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
        </div>
        <div className="text-editor-layout">
          <div className={'text-editor-preview' + (drawing ? ' box-mode' : '')} aria-busy={pending}>
            <div className="text-editor-image" style={textImage.width && textImage.height ? { width: `min(100%, ${56 * textImage.width / textImage.height}dvh)` } : undefined}
              onPointerDown={event => {
                if (!drawing || event.button !== 0 || !event.isPrimary) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                start.current = point(event);
              }} onPointerMove={event => drag(event)} onPointerUp={event => drag(event, true)}
              onLostPointerCapture={() => { start.current = null; setRect(undefined); }}>
              <img src={textImage.url} alt={t('ws.textEditImageAlt')} draggable={false} />
              {pending && <ImageProcessingOverlay effect="scan" />}
              {segments.map((s, index) => s.rect && <button key={s.id} disabled={drawing}
                aria-label={t('ws.textIndex', { index: index + 1 }) + ' ' + s.text} aria-pressed={selected === s.id}
                className={'manual-rect recognized-rect' + (changed(s) ? ' modified' : '')} style={boxStyle(s.rect)} onClick={() => select(s.id)} />)}
              {rect && <span className="manual-rect drafting" style={boxStyle(rect)} />}
            </div>
          </div>
          <div className="text-segment-list">
            <div className="ocr-summary" role="status"><strong>{t('ocr.count', { count: segments.length })}</strong><small>{status}</small></div>
            <p className="text-editor-tip">{hint}</p>
            {pending && <div className="text-editor-status" role="status"><span className="spinner" />{t('ws.recognizingText')}</div>}
            {error && <div className="text-editor-status error" role="alert"><strong>{t('ws.recognizeFailed')}</strong><p>{error}</p>
              <button className="button secondary" onClick={() => recognize(engine === 'vision' ? 'vision' : 'paddle', draft.visionModelId)}>{t('ws.reRecognize')}</button></div>}
            {!pending && !error && !segments.length && !drawing && <div className="text-editor-status">{t('ocr.empty')}</div>}
            {segments.map((s, index) => <div className={'text-segment-field recognition-reveal' + (selected === s.id ? ' selected' : '')} key={s.id} onFocus={() => setSelected(s.id)}>
              <span>{s.manual ? t('ws.manualArea') : t('ws.textIndex', { index: index + 1 })}
                {changed(s) && <b>{s.text.trim() ? t('ocr.changed') : t('ocr.delete')}</b>}
                {s.manual && <button className="segment-remove" onClick={() => setDraft({ ...draft, segments: segments.filter(item => item !== s) })}>{t('common.remove')}</button>}
              </span>
              {!s.rect && <small>{s.context}</small>}
              <label className="ocr-source">{t('ocr.original')}
                <input className="segment-original" value={s.originalText} placeholder={s.manual ? t('ws.originalPlaceholder') : t('ocr.required')}
                  aria-invalid={!s.manual && !s.originalText.trim()} onChange={event => update(s.id, { originalText: event.target.value })} />
              </label>
              <input ref={node => { if (node) inputs.current.set(s.id, node); else inputs.current.delete(s.id); }}
                aria-label={t('ws.newTextPlaceholder') + ' ' + (index + 1)} value={s.text} placeholder={s.manual ? t('ws.newTextPlaceholder') : t('ocr.delete')}
                onChange={event => update(s.id, { text: event.target.value })} />
            </div>)}
          </div>
        </div>
      </div>
      <div className="modal-actions text-editor-actions">
        <small>{!canEdit ? t('ws.modelNoEditPrompt') : invalidOriginal ? t('ocr.required') : t('ocr.submit', { count })}</small>
        <button className="button secondary" disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
        <button className="button primary" disabled={busy || !canEdit || invalidOriginal || !count}
          onClick={() => void onSubmit(manualOnly ? { engine: 'manual', segments: segments.filter(s => s.manual) } : draft)}>
          {t('ws.submitTextEdit')}
        </button>
      </div>
    </section>
  </div>;
}
