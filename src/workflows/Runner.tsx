import { useEffect, useRef, useState } from 'react';
import { problem } from '../../server/workflows/catalog.mjs';
import { Icon } from '../Icon';
import { useLanguage } from '../i18n';
import { Sequence, Notice, RunSettings, StepFields } from './Editor';
import { workflowApi as api } from '../api';
import type { Workflow as Flow, WorkflowRun as Run, ModelConfig } from '../types';

function Thumb({ file }: { file: File }) {
  const [src, set] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(file);
    set(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <img src={src} alt="" />;
}

type UploadProps = {
  flow: Flow;
  models: ModelConfig[];
  change: (flow: Flow) => void;
  reference?: File;
  setReference: (file?: File) => void;
  files: File[];
  setFiles: (files: File[]) => void;
  busy: boolean;
  execute: (action: () => Promise<void>) => void;
  show: (run: Run) => void;
  error: (message: string) => void;
};
export function Upload({
  flow,
  models,
  change,
  reference,
  setReference,
  files,
  setFiles,
  busy,
  execute,
  show,
  error,
}: UploadProps) {
  const { t, tf } = useLanguage();
  const outfit = flow.steps.find((s) => s.type === 'outfit');
  const fixedModel = outfit?.value === 'model';
  const referenceInput = useRef<HTMLInputElement>(null);
  const issue = problem(flow);
  const ready = !issue && (!outfit || !!reference);
  const [dragging, setDragging] = useState<'batch' | 'shared'>();
  const preview = useRef<HTMLDialogElement>(null);
  const [photo, setPhoto] = useState<File>();
  const dropZone = (key: 'batch' | 'shared') => ({
    'data-drag': dragging === key,
    onDragOver: (event: React.DragEvent) => {
      event.preventDefault();
      if (!busy && event.dataTransfer.types.includes('Files')) setDragging(key);
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(undefined);
    },
    onDrop: (event: React.DragEvent) => {
      event.preventDefault();
      setDragging(undefined);
      receive(event.dataTransfer.files, key === 'shared');
    },
  });
  const [manual, setManual] = useState(!flow.auto);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const start = (batch: File[], trial = false, common = reference) =>
    execute(async () => {
      setIndex(0);
      const draft = await api.create(flow);
      try {
        if (outfit && common) await api.upload(draft.id, common, 'reference');
        for (const [i, file] of batch.entries()) {
          await api.upload(draft.id, file);
          setIndex(i + 1);
        }
      } catch (err) {
        await api.delete(draft.id, true).catch(() => {});
        throw err;
      }
      try {
        show(await api.act(draft.id, trial ? 'trial' : 'start'));
      } catch (err) {
        show(await api.get(draft.id));
        throw err;
      }
    });
  const receive = (added: FileList, shared = false) => {
    if (busy || !added.length) return;
    const batch = shared ? Array.from(added) : [...files, ...added];
    if (shared && batch.length !== 1) return error(t('err.workflow.reference'));
    if (
      batch.length > 50 ||
      batch.some((f) => !['image/png', 'image/jpeg', 'image/webp'].includes(f.type) || f.size > 10 * 1024 * 1024)
    )
      return error(t('wf.fileError'));
    if (shared) {
      setReference(batch[0]);
      if (!manual && !issue && files.length) start(files, false, batch[0]);
    } else {
      setFiles(batch);
      if (!manual && ready) start(batch);
    }
  };
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (e.clipboardData?.files.length && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        receive(e.clipboardData.files, !!outfit && document.activeElement?.classList.contains('wf-shared'));
      }
    };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  });
  return (
    <section className="wf-upload">
      <div className="wf-upload-heading">
        <h1>{flow.name}</h1>
        <Sequence flow={flow} />
      </div>
      <div className="wf-upload-grid">
        <section className="wf-panel wf-options">
          <h2>
            <Icon name="sliders" />
            {t('wf.settings')}
          </h2>
          <Notice flow={flow} />
          {flow.steps.some((s) => s.type === 'remove') && <p>{t('wf.cutoutNote')}</p>}
          <fieldset className="wf-parameters" disabled={busy}>
            {flow.steps.map((step, i) => (
              <StepFields
                key={i}
                step={step}
                lockMode={!!reference || !!files.length}
                onChange={(next) => change({ ...flow, steps: flow.steps.map((s, n) => (n === i ? next : s)) })}
              />
            ))}
            <RunSettings flow={flow} models={models} change={change} />
          </fieldset>
          <p>{t('wf.batchOnly')}</p>
          {issue && <p className="wf-warning">{tf('err.workflow.' + issue, issue)}</p>}
          {flow.steps.some((s) => s.type === 'ocr') && <p>{t('wf.svgNote')}</p>}
          {flow.auto && (
            <label className="wf-check">
              <input type="checkbox" disabled={busy} checked={manual} onChange={(e) => setManual(e.target.checked)} />
              {t('wf.manual')}
            </label>
          )}
          {!manual && <p className="wf-warning">{t(outfit ? 'wf.autoPair' : 'wf.autoNote')}</p>}
        </section>
        <section className="wf-panel wf-materials">
          <h2>
            <Icon name="image" />
            {t('wf.input')}
          </h2>
          {outfit && (
            <>
              <input
                ref={referenceInput}
                type="file"
                hidden
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  if (e.target.files) receive(e.target.files, true);
                  e.target.value = '';
                }}
              />
              <h3>{t(fixedModel ? 'wf.oneModel' : 'wf.oneGarment')}</h3>
              <div className="wf-row">
                <button
                  className="wf-shared"
                  disabled={busy}
                  onClick={() => referenceInput.current?.click()}
                  {...dropZone('shared')}
                >
                  {reference ? (
                    <>
                      <Thumb file={reference} />
                      <span>{reference.name}</span>
                    </>
                  ) : (
                    <>
                      <Icon name="plus" />
                      {t('wf.pickOne')}
                    </>
                  )}
                </button>
                {reference && (
                  <button disabled={busy} onClick={() => setReference()}>
                    {t('wf.remove')}
                  </button>
                )}
              </div>
              <h3>{t(fixedModel ? 'wf.manyGarments' : 'wf.manyModels')}</h3>
            </>
          )}
          <input
            ref={input}
            type="file"
            multiple
            hidden
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              if (e.target.files) receive(e.target.files);
              e.target.value = '';
            }}
          />
          <button className="wf-drop" disabled={busy} onClick={() => input.current?.click()} {...dropZone('batch')}>
            <span className="wf-drop-icon">
              <Icon name={files.length ? 'plus' : 'gallery'} size={26} />
            </span>
            <strong>{t(dragging === 'batch' ? 'wf.release' : files.length ? 'wf.moreImages' : 'wf.pick')}</strong>
            <small>{t('wf.limits')}</small>
          </button>
          <div className="wf-row">
            <strong>
              {busy ? t('wf.uploading', { n: index, total: files.length }) : t('wf.selected', { count: files.length })}
            </strong>
            {!!files.length && (
              <button disabled={busy} onClick={() => setFiles([])}>
                {t('wf.clear')}
              </button>
            )}
          </div>
          {busy && <progress max={files.length || 1} value={index} aria-label={t('wf.input')} />}
          {files.length > 1 && <p>{t('wf.firstHint')}</p>}
          <div className="wf-files">
            {files.map((f, i) => (
              <div key={i}>
                <button
                  className="wf-thumb"
                  disabled={busy}
                  title={t('wf.preview')}
                  aria-label={t('wf.preview') + ' ' + f.name}
                  onClick={() => {
                    setPhoto(f);
                    preview.current?.showModal();
                  }}
                >
                  <Thumb file={f} />
                </button>
                <span title={f.name}>{f.name}</span>
                {files.length > 1 &&
                  (i === 0 ? (
                    <small>{t('wf.first')}</small>
                  ) : (
                    <button
                      disabled={busy}
                      title={t('wf.makeFirst')}
                      aria-label={t('wf.makeFirst') + ' ' + f.name}
                      onClick={(e) => {
                        setFiles([f, ...files.filter((_, n) => n !== i)]);
                        const list = e.currentTarget.closest('.wf-files');
                        if (list) list.scrollTop = 0;
                      }}
                    >
                      <Icon name="up" size={16} />
                    </button>
                  ))}
                <button
                  title={t('wf.remove')}
                  disabled={busy}
                  onClick={() => setFiles(files.filter((_, n) => i !== n))}
                >
                  <Icon name="close" />
                </button>
              </div>
            ))}
          </div>
          <dialog ref={preview} className="wf-view" aria-label={t('wf.preview')} onClose={() => setPhoto(undefined)}>
            <div className="wf-row">
              <strong>{photo?.name}</strong>
              <button title={t('wf.close')} onClick={() => preview.current?.close()}>
                <Icon name="close" />
              </button>
            </div>
            {photo && <Thumb file={photo} />}
          </dialog>
        </section>
      </div>
      <div className="wf-row wf-run-actions">
        <p>{!ready && outfit && !reference ? t('err.workflow.reference') : t('wf.onlyRuns')}</p>
        <button
          className="button secondary"
          disabled={busy || !ready || !files.length}
          onClick={() => start(files, true)}
        >
          {t('wf.trial')}
        </button>
        <button className="button primary" disabled={busy || !ready || !files.length} onClick={() => start(files)}>
          {t('wf.start', { count: files.length })}
        </button>
      </div>
    </section>
  );
}

export function Status({ status }: { status: string }) {
  const { tf } = useLanguage();
  return <span className={'wf-status ' + status}>{tf('wf.' + (status === 'trial' ? 'sample' : status), status)}</span>;
}

export function Results({
  run,
  busy,
  act,
  again,
}: {
  run: Run;
  busy: boolean;
  act: (action: string, index?: number) => void;
  again: () => void;
}) {
  const { t, tf } = useLanguage();
  const { flow, status, completed, count } = run;
  const dialog = useRef<HTMLDialogElement>(null);
  const [image, view] = useState<{ src: string; name: string }>();
  const [filter, setFilter] = useState<'all' | 'done' | 'pending' | 'failed'>('all');
  const failed = run.items.filter((item) => item.status === 'failed').length;
  const counts = { all: count, done: completed, failed, pending: count - completed - failed };
  const retry = ['trial', 'partial'].includes(status);
  const path = api.resultPath(run.id);
  const sharedUrl = path + '/files/reference/0/png';
  const label = (n: number) =>
    !n ? t('wf.source') : flow.steps[n - 1] ? t(`wf.node.${flow.steps[n - 1].type}`) : t('wf.output');
  return (
    <>
      <section className="wf-panel wf-overview">
        <div className="wf-row">
          <h1>{flow.name}</h1>
          <Status status={status} />
        </div>
        <Sequence flow={flow} detailed />
        {run.referenceName && (
          <div className="wf-row wf-reference">
            <button
              className="wf-thumb"
              onClick={() => {
                view({ src: sharedUrl, name: run.referenceName! });
                dialog.current?.showModal();
              }}
            >
              <img src={sharedUrl + '?thumb'} alt={run.referenceName} />
            </button>
            <p>{t('wf.sharedFile', { name: run.referenceName })}</p>
          </div>
        )}
        <progress max={count || 1} value={completed + failed} aria-label={t('wf.processed')} />
        <div className="wf-row" aria-live="polite">
          <strong>
            {t('wf.progress', { done: completed, total: count })}
            {failed > 0 && (
              <span className="wf-warning">
                {' '}
                · {t('wf.failed')} {failed}
              </span>
            )}
          </strong>
          {status === 'running' ? (
            <>
              <button disabled={busy || run.pausing} className="button secondary" onClick={() => act('pause')}>
                {t(run.pausing ? 'wf.pausing' : 'wf.pause')}
              </button>
              <button disabled={busy} className="button secondary" onClick={() => act('cancel')}>
                {t('wf.cancel')}
              </button>
            </>
          ) : (
            <>
              <button disabled={busy} className="button secondary" onClick={again}>
                {t('wf.again')}
              </button>
              {retry && run.items.some((item) => item.status === 'failed') && (
                <button disabled={busy} className="button secondary" onClick={() => act('retry')}>
                  {t('wf.retryAll')}
                </button>
              )}
              {status === 'draft' && !!count && (!flow.steps.some((s) => s.type === 'outfit') || run.referenceName) && (
                <button disabled={busy} className="button primary" onClick={() => act('start')}>
                  {t('wf.start', { count })}
                </button>
              )}
              {['trial', 'paused', 'canceled', 'interrupted'].includes(status) && (
                <button disabled={busy} className="button primary" onClick={() => act('resume')}>
                  {t(status === 'trial' ? 'wf.continue' : 'wf.resume')}
                </button>
              )}
            </>
          )}
          {!!completed && (
            <a className="button secondary" download href={path + '/zip'}>
              <Icon name="download" />
              {t('wf.zip')}
            </a>
          )}
        </div>
        {status === 'trial' && <p>{t('wf.trialNote')}</p>}
        <p>{t('wf.onlyRuns')}</p>
        {status === 'draft' && <Notice flow={flow} />}
      </section>
      <dialog ref={dialog} className="wf-view" onClose={() => view(undefined)}>
        <div className="wf-row">
          <strong>{image?.name}</strong>
          <button title={t('wf.close')} onClick={() => dialog.current?.close()}>
            <Icon name="close" />
          </button>
        </div>
        {image && <img src={image.src} alt={image.name} />}
      </dialog>
      {count > 1 && (
        <div className="wf-switch wf-results-filter">
          {(['all', 'done', 'pending', 'failed'] as const).map((key) => (
            <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
              {t(`wf.${key}`)} <span>{counts[key]}</span>
            </button>
          ))}
        </div>
      )}
      {count > 1 && !counts[filter] && (
        <div className="wf-empty">
          <p>{t('wf.noItems')}</p>
          <button onClick={() => setFilter('all')}>{t('wf.all')}</button>
        </div>
      )}
      {run.items.map((item, i) => {
        const group = item.status === 'running' || item.status === 'waiting' ? 'pending' : item.status;
        if (filter !== 'all' && filter !== group) return null;
        const file = (n: number, ext: string) => path + '/files/' + i + '/' + n + '/' + ext;
        const last = item.files.length - 1;
        const done = item.status === 'done';
        const preview = (n: number) => {
          const ext = item.files[n].find((e) => e !== 'svg');
          return ext ? (
            <button
              className="wf-thumb"
              title={label(n)}
              onClick={() => {
                view({ src: file(n, ext), name: item.name + ' · ' + label(n) });
                dialog.current?.showModal();
              }}
            >
              <img loading="lazy" src={file(n, ext) + '?thumb'} alt={label(n)} />
            </button>
          ) : null;
        };
        return (
          <section className="wf-panel wf-item" key={i}>
            <div className="wf-row">
              <div className="wf-pair">
                {preview(0)}
                {last > 0 && item.files[last].length > 0 && (
                  <>
                    <span aria-hidden="true">→</span>
                    {preview(last)}
                  </>
                )}
              </div>
              <div className="wf-flex">
                <strong>
                  {i + 1}. {item.name}
                </strong>
                <p>
                  <Status status={item.status} /> {!done && label(last + 1)}
                </p>
                {item.error && (
                  <p className="wf-warning">
                    {item.error === 'fusion.notApplicable'
                      ? t('wf.outfitRejected')
                      : tf('err.' + item.error, t('err.workflow.failed'))}
                  </p>
                )}
              </div>
              {done &&
                flow.format.split('+').map((ext) => (
                  <a key={ext} className="button secondary" href={file(last, ext) + '?download'} download>
                    <Icon name="download" />
                    {ext.toUpperCase()}
                  </a>
                ))}
              {retry && item.status === 'failed' && (
                <button className="button secondary" disabled={busy} onClick={() => act('retry', i)}>
                  {t('wf.retry')}
                </button>
              )}
            </div>
            {last > 0 && (
              <details>
                <summary>{t('wf.inspect')}</summary>
                <div className="wf-previews">
                  {item.files.map(
                    (file, n) =>
                      file.length > 0 && (
                        <div key={n}>
                          {preview(n)}
                          <p>
                            {n}. {label(n)}
                          </p>
                        </div>
                      ),
                  )}
                </div>
              </details>
            )}
          </section>
        );
      })}
    </>
  );
}
