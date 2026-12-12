import type { LeaveGuard } from '../navigation/MainNavigation';
import { useCallback, useImperativeHandle, useEffect, useRef, useState } from 'react';
import { templates } from '../../server/workflows/catalog.mjs';
import { Icon } from '../Icon';
import { useConfirm } from '../ConfirmDialog';
import { LanguageToggle, useLanguage } from '../i18n';
import { useTheme } from '../theme';
import type { ModelConfig } from '../types';
import { Editor, Sequence } from './Editor';
import { Upload, Results, Status } from './Runner';
import { workflowApi as api } from '../api';
import type { Workflow as Flow, WorkflowRun as Run, WorkflowSummary as Summary } from '../types';
import { emptyFlow, icons, makeStep, usesModel } from './catalog';
import './workflows.css';

type Props = { leaveGuard: React.Ref<LeaveGuard>; models: ModelConfig[]; onHome: () => void; notify: (message: string, kind?: 'success' | 'error') => void };
type Page = 'library' | 'history' | 'editor' | 'upload' | 'detail';

export default function Workflows({ leaveGuard, models, onHome, notify }: Props) {
  const { t, tf, language } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const confirm = useConfirm();
  const [page, setPage] = useState<Page>('library');
  const [flows, setFlows] = useState<Flow[]>([]);
  const [history, setHistory] = useState<Summary[]>([]);
  const [query, search] = useState('');
  const [draft, setDraft] = useState<Flow>();
  const [flow, setFlow] = useState(emptyFlow);
  const [files, setFiles] = useState<File[]>([]);
  const [result, setResult] = useState<Run>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [dirty, mark] = useState(false);
  const [origin, setOrigin] = useState<Page>('library');
  const error = useCallback((err: unknown) => notify(err instanceof Error ? err.message : String(err), 'error'), [notify]);
  const execute = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await action();
    } catch (err) {
      error(err);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  };
  const index = page === 'library' || page === 'history';
  useEffect(() => {
    if (!index || busy) return;
    let stopped = false;
    let timer: number;
    const refresh = async () => {
      try {
        const { runs } = await api.history();
        if (stopped) return;
        setHistory(runs);
        if (runs.some((r) => r.status === 'running')) timer = window.setTimeout(refresh, 2500);
      } catch (err) {
        if (!stopped) error(err);
      }
    };
    api
      .flows()
      .then((data) => {
        if (!stopped) setFlows(data.flows);
      })
      .catch(error);
    void refresh();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [index, busy, error]);
  useEffect(() => {
    if (page !== 'detail' || busy || result?.status !== 'running') return;
    let stopped = false;
    let timer: number;
    const check = () => {
      timer = window.setTimeout(async () => {
        try {
          const next = await api.get(result.id);
          if (!stopped) setResult(next);
        } catch (err) {
          if (!stopped) {
            error(err);
            check();
          }
        }
      }, 1200);
    };
    check();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [page, busy, result, error]);
  useEffect(() => {
    // Edge 153 returns a Promise here. React only accepts a cleanup function or undefined.
    void window.scrollTo(0, 0);
  }, [page]);
  const canLeave = async (exit: boolean) => {
    if (lock.current) return false;
    const discard = dirty && (exit || page === 'editor');
    if (!files.length && !discard) return true;
    return confirm({
      title: t('wf.exit'),
      message: t(discard ? 'wf.unsaved' : 'wf.clearFiles'),
      confirmLabel: t('wf.leave'),
      onConfirm: async () => {},
    });
  };
  useImperativeHandle(leaveGuard, () => () => canLeave(true));

  const leave = async () => {
    if (!(await canLeave(false))) return;
    setFiles([]);
    if (draft && page !== 'editor') setPage('editor');
    else {
      setDraft(undefined);
      mark(false);
      setPage(origin);
    }
  };
  const edit = (input: Flow) => {
    setDraft(input);
    mark(false);
    setOrigin('library');
    setPage('editor');
  };
  const upload = (input: Flow) => {
    if (index) setOrigin(page);
    setFiles([]);
    setFlow(input);
    setPage('upload');
  };
  const show = (run: Run) => {
    setResult(run);
    setPage('detail');
  };
  const remove = async (id: string, name?: string) => {
    const isRun = name === undefined;
    if (
      await confirm({
        title: t('wf.delete'),
        message: isRun ? t('wf.deleteRun') : t('wf.deleteFlow', { name }),
        confirmLabel: t('wf.delete'),
        onConfirm: async () => {
          await api.delete(id, isRun);
        },
      })
    ) {
      if (isRun) setHistory((old) => old.filter((r) => r.id !== id));
      else setFlows((old) => old.filter((f) => f.id !== id));
    }
  };
  const builtin = templates.map(({ steps, format, values }, i) => ({
    ...emptyFlow,
    name: tf('wf.template.' + i, ''),
    format,
    steps: steps.map((type, n) => makeStep(type, type === 'prompt' ? t('wf.style') : values?.[n])),
  }));
  const matches = (f: Flow) =>
    [f.name, f.format, ...f.steps.map((s) => t(`wf.node.${s.type}`))]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  const cards = (list: Flow[], mine = false) =>
    list.some(matches) && (
      <section>
        <h2>{t(mine ? 'wf.mine' : 'wf.builtin')}</h2>
        <div className="wf-grid">
          {list.filter(matches).map((item, i) => {
            const ai = item.steps.some((s) => usesModel(s.type));
            return (
              <article className="wf-panel wf-card" key={item.id || i}>
                <div className="wf-row">
                  <span className={'wf-symbol ' + item.steps[0].type}>
                    <Icon name={icons[item.steps[0].type]} size={22} />
                  </span>
                  <span className="wf-flex">{t(ai ? 'wf.ai' : 'wf.local')}</span>
                  {mine && (
                    <>
                      <button
                        title={t('wf.copy')}
                        onClick={() => edit({ ...item, id: undefined, name: item.name.slice(0, 36) + ' · ' + t('wf.copy') })}
                      >
                        <Icon name="duplicate" />
                      </button>
                      <button title={t('wf.delete')} onClick={() => remove(item.id!, item.name)}>
                        <Icon name="trash" />
                      </button>
                    </>
                  )}
                </div>
                <h2>{item.name}</h2>
                <Sequence flow={item} />
                <div className="wf-row wf-actions">
                  <button onClick={() => edit(item)}>
                    <Icon name="edit" />
                    {t('wf.edit')}
                  </button>
                  <button className="button secondary" onClick={() => upload(item)}>
                    {t('wf.use')} →
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    );
  const records = (rows: Summary[]) => (
    <div className="wf-records">
      {rows.map((r) => (
        <div className="wf-panel wf-row" key={r.id}>
          <div className="wf-flex">
            <strong>{r.flow.name}</strong>
            <p>
              {new Date(r.updatedAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')} · {r.flow.format.toUpperCase()}
            </p>
          </div>
          <Status status={r.status} />
          <span>
            {r.completed} / {r.count}
          </span>
          <button
            disabled={busy}
            onClick={() =>
              execute(async () => {
                setOrigin(page);
                show(await api.get(r.id));
              })
            }
          >
            {t('wf.detail')} →
          </button>
          <button title={t('wf.delete')} disabled={busy || r.status === 'running'} onClick={() => remove(r.id)}>
            <Icon name="trash" />
          </button>
        </div>
      ))}
    </div>
  );
  return (
    <main className="wf">
      <header>
        <div className="wf-row">
          <button disabled={busy} onClick={onHome}>
            <Icon name="home" />
            {t('wf.home')}
          </button>
          <strong className="wf-flex">
            <Icon name="branch" />
            {t('wf.title')}
          </strong>
          <button title={t('common.toggleTheme')} onClick={toggleTheme}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
          <LanguageToggle />
        </div>
      </header>
      <div className="wf-main">
        {index ? (
          <>
            <div className="wf-row wf-head">
              <div className="wf-flex">
                <h1>{t('wf.title')}</h1>
                <p>{t('wf.intro')}</p>
              </div>
              <button className="button primary" onClick={() => edit(emptyFlow)}>
                <Icon name="plus" />
                {t('wf.new')}
              </button>
            </div>
            <div className="wf-row wf-tabs">
              <button aria-pressed={page === 'library'} onClick={() => setPage('library')}>
                {t('wf.library')}
              </button>
              <button aria-pressed={page === 'history'} onClick={() => setPage('history')}>
                {t('wf.history')}
              </button>
              {page === 'library' && (
                <input
                  type="search"
                  placeholder={t('wf.search')}
                  aria-label={t('wf.search')}
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              )}
            </div>
            {page === 'library' ? (
              <>
                {cards(flows, true)}
                {cards(builtin)}
                {![...flows, ...builtin].some(matches) && <p>{t('wf.noMatch')}</p>}
                {!!history.length && !query && (
                  <section>
                    <h2>{t('wf.recent')}</h2>
                    {records(history.slice(0, 3))}
                  </section>
                )}
              </>
            ) : history.length ? (
              records(history)
            ) : (
              <p>{t('wf.empty')}</p>
            )}
          </>
        ) : (
          <button className="wf-back" disabled={busy} onClick={() => leave()}>
            <Icon name="left" />
            {t('wf.exit')}
          </button>
        )}
        {page === 'editor' && draft && (
          <Editor
            flow={draft}
            change={(next) => {
              setDraft(next);
              mark(true);
            }}
            busy={busy}
            models={models}
            save={() =>
              execute(async () => {
                await api.save(draft);
                setDraft(undefined);
                mark(false);
                search('');
                setPage('library');
              })
            }
            run={() => upload({ ...draft, auto: false })}
          />
        )}
        {page === 'upload' && <Upload {...{ flow, files, setFiles, busy, execute, show, error }} />}
        {page === 'detail' && result && (
          <Results
            run={result}
            busy={busy}
            again={() => upload(result.flow)}
            act={(action, i) => execute(async () => show(await api.act(result.id, action, i)))}
          />
        )}
      </div>
    </main>
  );
}
