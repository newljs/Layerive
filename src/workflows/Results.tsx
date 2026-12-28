import { useRef, useState } from 'react';
import { workflowApi as api } from '../api';
import { Icon } from '../Icon';
import { useLanguage } from '../i18n';
import type { WorkflowRun as Run } from '../types';
import { Notice, Sequence } from './Editor';
import { blockedByMain, pathFor, substitute } from '../../server/workflows/catalog.mjs';
import { ProjectSave } from './ProjectSave';
import { ImageStage } from './ImageStage';

export function Status({ status }: { status: string }) {
  const { tf } = useLanguage();
  return (
    <span className={'wf-status ' + status}>
      {tf('wf.' + (status === 'trial' ? 'sample' : status), status)}
    </span>
  );
}

export function Results({
  reuse,
  notify,
  run,
  busy,
  act,
  again,
  selected,
  select,
  attempts,
  switchAttempt,
  adjust,
}: {
  reuse: (restart?: { index: number; step: number; single?: boolean }) => void;
  notify: (message: string, kind?: 'success' | 'error') => void;
  selected: number;
  select: (index: number) => void;
  attempts: string[];
  switchAttempt: (id: string) => void;
  adjust?: (index: number) => void;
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
  const pending = status === 'queued' || status === 'running';
  const [inspect, choose] = useState<{ i: number; step: number; run: string }>();
  const visible = run.items.flatMap(({ status }, i) => {
    const group = status === 'waiting' || status === 'running' ? 'pending' : status;
    return filter === 'all' || filter === group ? [i] : [];
  });
  const index = visible.includes(selected) ? selected : visible[0];
  const item = run.items[index];
  const blocked = blockedByMain(run, index);
  const route = pathFor(flow, item?.branch);
  const steps = item?.values ? substitute(route.steps, item.values) : route.steps;
  const label = (n: number) =>
    !n ? t('wf.source') : steps[n - 1] ? t(`wf.node.${steps[n - 1].type}`) : t('wf.output');
  const branchName = (n?: number) => (n ? flow.branches![n - 1].name : t('wf.main'));
  const file = (i: number, n: number, ext: string) => path + '/files/' + i + '/' + n + '/' + ext;
  const bitmap = (i: number, n: number) => {
    const ext = run.items[i].files[n].find((e) => e !== 'svg');
    return ext ? file(i, n, ext) : undefined;
  };
  const last = item ? item.files.length - 1 : 0;
  const done = item?.status === 'done';
  const debug = inspect && inspect.i === index && inspect.run === run.id ? inspect.step : undefined;
  const outputIndex = debug === undefined ? last : debug + (steps[debug]?.type === 'ocr' ? 2 : 1);
  const result = outputIndex > 0 && outputIndex <= last ? bitmap(index, outputIndex) : undefined;
  return (
    <section className="wf-upload">
      <div className="wf-upload-heading">
        <h1>{flow.name}</h1>
        <Status status={status} />
        {attempts.length > 1 && (
          <select
            aria-label={t('wf.attempts')}
            value={run.id}
            disabled={busy || pending}
            onChange={(e) => {
              setFilter('all');
              switchAttempt(e.target.value);
            }}
          >
            {attempts.map((id, n) => (
              <option value={id} key={id}>
                {t('wf.attempt', { number: n + 1 })}
              </option>
            ))}
          </select>
        )}
      </div>
      <div className="wf-upload-grid">
        <section className="wf-panel wf-options wf-overview">
          <div className="wf-option-body">
            <h2>
              <Icon name="logs" />
              {t('wf.progress', { done: completed, total: count })}
            </h2>
            <progress max={count || 1} value={completed + failed} aria-label={t('wf.processed')} />
            {failed > 0 && (
              <p className="wf-warning">
                {t('wf.failed')} · {failed}
              </p>
            )}
            {run.position && <p>{t('wf.position', { n: run.position })}</p>}
            {run.error && (
              <p className="wf-warning" role="alert">
                {tf('err.' + run.error, t('err.workflow.failed'))}
              </p>
            )}
            {flow.branches && <strong>{branchName(item?.branch)}</strong>}
            <Sequence flow={{ ...flow, steps, format: route.format }} detailed />
            {steps.map((s, i) =>
              s.type === 'poster' || s.instruction ? (
                <p key={i}>
                  {s.layout
                    ? [s.layout.width + ' × ' + s.layout.height, ...s.layout.texts.filter((b) => !b.hidden).map((b) => b.text)]
                        .filter(Boolean)
                        .join(' · ')
                    : [s.headline, s.subtitle, s.instruction].filter(Boolean).join(' · ')}
                </p>
              ) : null,
            )}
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
            {status === 'trial' && <p>{t('wf.trialNote')}</p>}
            <p>{t('wf.onlyRuns')}</p>
            {status === 'draft' && <Notice flow={flow} />}
            {item && (
              <div className="wf-item">
                <h3>
                  {index + 1}. {item.name}
                </h3>
                <p>
                  <Status status={item.status} /> {!done && label(last + 1)}
                </p>
                {item.error && (
                  <p className="wf-warning">
                    {item.error === 'fusion.notApplicable'
                      ? t('wf.outfitRejected')
                      : item.error === 'workflow.prefix' && !blocked
                        ? t('wf.prefixReady')
                        : tf('err.' + item.error, t('err.workflow.failed'))}
                  </p>
                )}
                {retry &&
                  item.status === 'failed' &&
                  item.error !== 'workflow.prefix' &&
                  last < steps.length && (
                    <button
                      disabled={busy}
                      onClick={() => reuse({ index, step: steps[last - 1]?.type === 'ocr' ? last - 1 : last })}
                    >
                      {t('wf.againFrom')}
                    </button>
                  )}
                {retry && item.status === 'failed' && blocked && (
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() => {
                      setFilter('all');
                      select(index - item.branch!);
                    }}
                  >
                    {t('wf.openMain')}
                  </button>
                )}
                {retry && item.status === 'failed' && !blocked && (
                  <button className="button secondary" disabled={busy} onClick={() => act('retry', index)}>
                    {t('wf.retry')}
                  </button>
                )}
                {last > 0 && (
                  <div className="wf-inspector">
                    <label>
                      {t('wf.stepIO')}
                      <select
                        value={debug ?? -1}
                        onChange={(e) =>
                          choose(
                            +e.target.value < 0 ? undefined : { i: index, step: +e.target.value, run: run.id },
                          )
                        }
                      >
                        <option value={-1}>{t('wf.result')}</option>
                        {steps.map(
                          (s, n) =>
                            steps[n - 1]?.type !== 'ocr' &&
                            n < last && (
                              <option value={n} key={n}>
                                {n + 1}. {label(n + 1)}
                                {s.type === 'ocr' ? ' + ' + label(n + 2) : ''}
                              </option>
                            ),
                        )}
                      </select>
                    </label>
                    {!pending && debug !== undefined && (
                      <div className="wf-row">
                        <button disabled={busy} onClick={() => reuse({ index, step: debug, single: true })}>
                          {t('wf.debug')}
                        </button>
                        <button disabled={busy} onClick={() => reuse({ index, step: debug })}>
                          {t('wf.againFrom')}
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {last > 0 && (
                  <details>
                    <summary>{t('wf.inspect')}</summary>
                    <div className="wf-previews">
                      {item.files.map((_, n) => {
                        const src = bitmap(index, n);
                        return (
                          src && (
                            <div key={n}>
                              <button
                                className="wf-thumb"
                                title={label(n)}
                                onClick={() => {
                                  view({ src, name: item.name + ' · ' + label(n) });
                                  dialog.current?.showModal();
                                }}
                              >
                                <img src={src + '?thumb'} loading="lazy" alt={label(n)} />
                              </button>
                              <p>
                                {n}. {label(n)}
                              </p>
                            </div>
                          )
                        );
                      })}
                    </div>
                  </details>
                )}
              </div>
            )}
          </div>
          <div className="wf-run-actions">
            <div className="wf-row">
              {pending ? (
                <>
                  {status === 'running' && (
                    <button
                      disabled={busy || run.pausing}
                      className="button secondary"
                      onClick={() => act('pause')}
                    >
                      {t(run.pausing ? 'wf.pausing' : 'wf.pause')}
                    </button>
                  )}
                  <button disabled={busy} className="button secondary" onClick={() => act('cancel')}>
                    {t('wf.cancel')}
                  </button>
                </>
              ) : (
                <>
                  {adjust && (
                    <button
                      disabled={busy}
                      className={status === 'completed' ? 'button primary' : 'button secondary'}
                      onClick={() => adjust(index ?? selected)}
                    >
                      <Icon name="sliders" />
                      {t('wf.adjust')}
                    </button>
                  )}
                  {!adjust && count > 0 && (
                    <button disabled={busy} className="button primary" onClick={() => reuse()}>
                      {t('wf.reuse')}
                    </button>
                  )}
                  <button disabled={busy} className={adjust ? '' : 'button secondary'} onClick={again}>
                    {t('wf.again')}
                  </button>
                  {retry && run.items.some((item) => item.status === 'failed') && (
                    <button disabled={busy} className="button secondary" onClick={() => act('retry')}>
                      {t('wf.retryAll')}
                    </button>
                  )}
                  {status === 'draft' &&
                    !!count &&
                    (!flow.steps.some((s) => s.type === 'outfit') || run.referenceName) && (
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
              {!!completed && !pending && (
                <ProjectSave key={run.id} run={run} index={done ? index : undefined} notify={notify} />
              )}
              {!!completed && (
                <a className="button secondary" download href={path + '/zip'}>
                  <Icon name="download" />
                  {t('wf.zip')}
                </a>
              )}
            </div>
          </div>
        </section>
        <section className="wf-panel wf-stage">
          {item && (
            <ImageStage
              before={bitmap(index, debug || 0)}
              after={result}
              label={debug === undefined ? t(done ? 'wf.result' : 'wf.intermediate') : label(outputIndex)}
              footer={
                debug !== undefined ? (
                  <small>
                    {label(debug)} → {label(outputIndex)}
                  </small>
                ) : done ? (
                  route.format.split('+').map((ext) => (
                    <a
                      key={ext}
                      className="button secondary"
                      download
                      href={file(index, last, ext) + '?download'}
                    >
                      <Icon name="download" />
                      {ext.toUpperCase()}
                    </a>
                  ))
                ) : (
                  <Status status={item.status} />
                )
              }
            />
          )}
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
          {visible.length > 0 && (
            <div className="wf-tiles wf-results-list">
              {visible.map((i) => {
                const row = run.items[i];
                const n = row.status === 'done' ? row.files.length - 1 : 0;
                return (
                  <div key={i} className="wf-tile" data-current={i === index}>
                    <button
                      className="wf-tile-main"
                      aria-pressed={i === index}
                      aria-label={i + 1 + '. ' + row.name}
                      title={flow.branches ? branchName(row.branch) + ' · ' + row.name : row.name}
                      onClick={() => select(i)}
                    >
                      <img loading="lazy" src={bitmap(i, n) + '?thumb'} alt="" />
                      <span>
                        {i + 1}
                        {flow.branches ? ' · ' + branchName(row.branch) : ''}
                      </span>
                      <Status status={row.status} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {!count && <p>{t('wf.noItems')}</p>}
        </section>
      </div>
    </section>
  );
}
