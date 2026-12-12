import { useEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';
import { useLanguage } from '../i18n';
import { Sequence, Notice } from './Editor';
import { workflowApi as api } from '../api';
import type { Workflow as Flow, WorkflowRun as Run } from '../types';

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
  files: File[];
  setFiles: (files: File[]) => void;
  busy: boolean;
  execute: (action: () => Promise<void>) => void;
  show: (run: Run) => void;
  error: (message: string) => void;
};
export function Upload({ flow, files, setFiles, busy, execute, show, error }: UploadProps) {
  const { t } = useLanguage();
  const [manual, setManual] = useState(!flow.auto);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const start = (batch: File[], trial = false) =>
    execute(async () => {
      setIndex(1);
      const draft = await api.create(flow);
      try {
        for (const [i, file] of batch.entries()) {
          setIndex(i + 1);
          await api.upload(draft.id, file);
        }
      } catch (err) {
        await api.delete(draft.id, true).catch(() => {});
        throw err;
      }
      setFiles([]);
      try {
        show(await api.act(draft.id, trial ? 'trial' : 'start'));
      } catch (err) {
        show(await api.get(draft.id));
        throw err;
      }
    });
  const receive = (added: FileList) => {
    if (busy || !added.length) return;
    const batch = [...files, ...added];
    if (
      batch.length > 50 ||
      batch.some((f) => !['image/png', 'image/jpeg', 'image/webp'].includes(f.type) || f.size > 10 * 1024 * 1024)
    )
      return error(t('wf.fileError'));
    setFiles(batch);
    if (!manual) start(batch);
  };
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (e.clipboardData?.files.length && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        receive(e.clipboardData.files);
      }
    };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  });
  return (
    <section className="wf-panel wf-upload">
      <h1>{flow.name}</h1>
      <Sequence flow={flow} detailed />
      <Notice flow={flow} />
      {flow.steps.some((s) => s.type === 'ocr') && <p>{t('wf.svgNote')}</p>}
      {flow.auto && (
        <label className="wf-check">
          <input type="checkbox" disabled={busy} checked={manual} onChange={(e) => setManual(e.target.checked)} />
          {t('wf.manual')}
        </label>
      )}
      {!manual && <p className="wf-warning">{t('wf.autoNote')}</p>}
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
      <button
        className="wf-drop"
        disabled={busy}
        onClick={() => input.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          receive(e.dataTransfer.files);
        }}
      >
        <Icon name="image" size={38} />
        <strong>{t('wf.pick')}</strong>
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
      <div className="wf-files">
        {files.map((f, i) => (
          <div key={i}>
            <Thumb file={f} />
            <span>{f.name}</span>
            <button title={t('wf.remove')} disabled={busy} onClick={() => setFiles(files.filter((_, n) => i !== n))}>
              <Icon name="close" />
            </button>
          </div>
        ))}
      </div>
      <div className="wf-row">
        <p>{t('wf.onlyRuns')}</p>
        <button className="button secondary" disabled={busy || !files.length} onClick={() => start(files, true)}>
          {t('wf.trial')}
        </button>
        <button className="button primary" disabled={busy || !files.length} onClick={() => start(files)}>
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
  const retry = ['trial', 'partial'].includes(status);
  const path = api.resultPath(run.id);
  const label = (n: number) =>
    !n ? t('wf.source') : flow.steps[n - 1] ? t(`wf.node.${flow.steps[n - 1].type}`) : t('wf.output');
  return (
    <>
      <section className="wf-panel">
        <div className="wf-row">
          <h1>{flow.name}</h1>
          <Status status={status} />
        </div>
        <Sequence flow={flow} detailed />
        <progress max={count || 1} value={completed} />
        <div className="wf-row" aria-live="polite">
          <strong>{t('wf.progress', { done: completed, total: count })}</strong>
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
              {status === 'draft' && !!count && (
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
      {run.items.map((item, i) => {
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
                {last > 0 && preview(last)}
              </div>
              <div className="wf-flex">
                <strong>
                  {i + 1}. {item.name}
                </strong>
                <p>
                  <Status status={item.status} /> {!done && label(last + 1)}
                </p>
                {item.error && <p className="wf-warning">{tf('err.' + item.error, t('err.workflow.failed'))}</p>}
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
                  {item.files.map((_, n) => (
                    <div key={n}>
                      {preview(n)}
                      <p>
                        {n}. {label(n)}
                      </p>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </section>
        );
      })}
    </>
  );
}
