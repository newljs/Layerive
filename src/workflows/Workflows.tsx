import type { LeaveGuard } from '../navigation/MainNavigation';
import { useCallback, useImperativeHandle, useEffect, useRef, useState } from 'react';
import { templates, type Shop } from '../../server/workflows/catalog.mjs';
import { Icon } from '../Icon';
import { useConfirm } from '../ConfirmDialog';
import { LanguageToggle, useLanguage } from '../i18n';
import { useTheme } from '../theme';
import type { ModelConfig } from '../types';
import { WorkflowSymbol } from './WorkflowSymbol';
import { Editor, Sequence } from './Editor';
import { Upload, Results, Status } from './Runner';
import { workflowApi as api } from '../api';
import type { Workflow as Flow, WorkflowRun as Run, WorkflowSummary as Summary } from '../types';
import { emptyFlow, makeStep, usesModel } from './catalog';
import './workflows.css';

type Props = {
  leaveGuard: React.Ref<LeaveGuard>;
  models: ModelConfig[];
  onHome: () => void;
  notify: (message: string, kind?: 'success' | 'error') => void;
};
type Page = 'library' | 'history' | 'editor' | 'upload' | 'detail';

export default function Workflows({ leaveGuard, models, onHome, notify }: Props) {
  const { t, tf, language } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const confirm = useConfirm();
  const [page, setPage] = useState<Page>('library');
  const [flows, setFlows] = useState<Flow[]>([]);
  const [history, setHistory] = useState<Summary[]>([]);
  const [query, search] = useState('');
  const [category, setCategory] = useState<'all' | 'mine' | 'shop' | 'builtin'>('all');
  const [localOnly, setLocalOnly] = useState(false);
  const [recordQuery, searchRecords] = useState('');
  const returnScroll = useRef(0);
  const [draft, setDraft] = useState<Flow>();
  const [flow, setFlow] = useState(emptyFlow);
  const [files, setFiles] = useState<File[]>([]);
  const [reference, setReference] = useState<File>();
  const [customized, setCustomized] = useState(false);
  const [result, setResult] = useState<Run>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [dirty, mark] = useState(false);
  const [origin, setOrigin] = useState<Page>('library');
  const error = useCallback(
    (err: unknown) => notify(err instanceof Error ? err.message : String(err), 'error'),
    [notify],
  );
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
    void window.scrollTo(0, index ? returnScroll.current : 0);
  }, [page, index]);
  const canLeave = async (exit: boolean) => {
    if (lock.current) return false;
    const discard = customized || (dirty && (exit || page === 'editor'));
    if (!files.length && !reference && !discard) return true;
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
    setReference(undefined);
    setCustomized(false);
    if (draft && page !== 'editor') setPage('editor');
    else {
      setDraft(undefined);
      mark(false);
      setPage(origin);
    }
  };
  const edit = (input: Flow) => {
    returnScroll.current = window.scrollY;
    setDraft(input);
    mark(false);
    setOrigin('library');
    setPage('editor');
  };
  const upload = (input: Flow) => {
    if (index) {
      returnScroll.current = window.scrollY;
      setOrigin(page);
    }
    setFiles([]);
    setReference(undefined);
    setCustomized(false);
    setFlow(input);
    setPage('upload');
  };
  const show = (run: Run) => {
    setFiles([]);
    setReference(undefined);
    setCustomized(false);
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
  type Card = Flow & { shop?: Shop };
  const builtin = templates.map(({ steps, format, values, shop }, i) => ({
    ...emptyFlow,
    shop,
    name: shop ? t(`wf.shop.${shop}`) : tf('wf.template.' + i, ''),
    format,
    steps: steps.map((type, n) => ({
      ...makeStep(type, type === 'prompt' ? t('wf.style') : values?.[n]),
      ...(type === 'poster' && { headline: t('wf.posterDefault') }),
    })),
  }));
  const matches = (f: Card) =>
    (!localOnly || !f.steps.some((s) => usesModel(s.type))) &&
    [
      f.name,
      f.format,
      f.shop && t('wf.shop'),
      f.shop && t(`wf.desc.${f.shop}`),
      ...f.steps.map((s) => t(`wf.node.${s.type}`)),
    ]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  const groups = [
    { id: 'mine', items: flows as Card[] },
    { id: 'shop', items: builtin.filter((f) => f.shop) },
    { id: 'builtin', items: builtin.filter((f) => !f.shop) },
  ] as const;
  const visible = groups
    .filter(({ id }) => category === 'all' || id === category)
    .map(({ id, items }) => ({ id, items: items.filter(matches) }))
    .filter(({ items }) => items.length > 0);
  const recordsVisible = history.filter((run) =>
    [run.flow.name, run.flow.format, tf('wf.' + (run.status === 'trial' ? 'sample' : run.status), run.status)]
      .join(' ')
      .toLowerCase()
      .includes(recordQuery.trim().toLowerCase()),
  );
  const resetFilters = () => {
    setCategory('all');
    setLocalOnly(false);
    search('');
  };
  const cards = (list: Card[], section: 'mine' | 'builtin' | 'shop') => (
    <section className="wf-section" key={section}>
      <h2>
        {t(`wf.${section}`)} <small>{list.length}</small>
      </h2>
      <div className="wf-grid">
        {list.map(({ shop, ...item }) => {
          const ai = item.steps.some((s) => usesModel(s.type));
          return (
            <article className="wf-panel wf-card" key={item.id || item.name}>
              <div className="wf-card-heading">
                <WorkflowSymbol shop={shop} type={item.steps[0].type} />
                <div>
                  <h2>
                    <button className="wf-card-link" onClick={() => upload(item)}>
                      {item.name}
                    </button>
                  </h2>
                  <div className="wf-meta">
                    <span className={ai ? 'ai' : 'local'}>
                      <Icon name={ai ? 'sparkle' : 'check'} size={14} />
                      {t(ai ? 'wf.ai' : 'wf.local')}
                    </span>
                    <span>{t('wf.stepsCount', { count: item.steps.length })}</span>
                    {item.auto && <span>{t('wf.automatic')}</span>}
                  </div>
                </div>
              </div>
              {shop && <p>{t(`wf.desc.${shop}`)}</p>}
              <Sequence flow={item} />
              <div className="wf-row wf-actions">
                <button onClick={() => edit(item)}>
                  <Icon name="edit" size={15} />
                  {t('wf.edit')}
                </button>
                {item.id && (
                  <>
                    <button
                      title={t('wf.copy')}
                      onClick={() =>
                        edit({ ...item, id: undefined, name: item.name.slice(0, 36) + ' · ' + t('wf.copy') })
                      }
                    >
                      <Icon name="duplicate" size={16} />
                    </button>
                    <button title={t('wf.delete')} onClick={() => remove(item.id!, item.name)}>
                      <Icon name="trash" size={16} />
                    </button>
                  </>
                )}
                <button className="button secondary" onClick={() => upload(item)}>
                  {t('wf.use')} <span aria-hidden="true">→</span>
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
          <WorkflowSymbol type={r.flow.steps[0].type} />
          <div className="wf-flex">
            <strong>{r.flow.name}</strong>
            <p>
              {new Date(r.updatedAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')} ·{' '}
              {r.flow.format.toUpperCase()}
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
                returnScroll.current = window.scrollY;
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
          {index ? (
            <>
              <button className="wf-home" disabled={busy} onClick={onHome}>
                <Icon name="home" />
                {t('wf.home')}
              </button>
              <div className="wf-tabs wf-flex">
                {(['library', 'history'] as const).map((tab) => (
                  <button
                    key={tab}
                    disabled={busy}
                    aria-pressed={page === tab}
                    onClick={() => {
                      returnScroll.current = 0;
                      setPage(tab);
                    }}
                  >
                    <Icon name={tab === 'library' ? 'grid' : 'logs'} size={17} />
                    {t(`wf.${tab}`)}
                    {tab === 'history' && history.some((run) => run.status === 'running') && (
                      <i aria-label={t('wf.running')} />
                    )}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <button className="wf-back" disabled={busy} onClick={() => leave()}>
                <Icon name="left" />
                {t('wf.exit')}
              </button>
              <strong className="wf-flex">
                {t(page === 'editor' ? 'wf.editFlow' : page === 'upload' ? 'wf.prepare' : 'wf.detail')}
              </strong>
            </>
          )}
          <button title={t('common.toggleTheme')} onClick={toggleTheme}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
          <LanguageToggle />
        </div>
      </header>
      <div className="wf-main">
        {index && (
          <>
            <div className="wf-row wf-head">
              <div className="wf-flex">
                <h1>{t(page === 'library' ? 'wf.title' : 'wf.history')}</h1>
                <p>{t(page === 'library' ? 'wf.intro' : 'wf.onlyRuns')}</p>
              </div>
              {page === 'library' && (
                <button className="button primary" disabled={busy} onClick={() => edit(emptyFlow)}>
                  <Icon name="plus" />
                  {t('wf.new')}
                </button>
              )}
            </div>
            <div className="wf-row wf-filters">
              {page === 'library' && (
                <>
                  <div className="wf-switch">
                    {(['all', 'shop', 'builtin', 'mine'] as const).map((id) => (
                      <button key={id} aria-pressed={category === id} onClick={() => setCategory(id)}>
                        {t(`wf.${id}`)}
                      </button>
                    ))}
                  </div>
                  <label className="wf-local">
                    <input type="checkbox" checked={localOnly} onChange={(e) => setLocalOnly(e.target.checked)} />
                    {t('wf.localOnly')}
                  </label>
                </>
              )}
              <label className="wf-search">
                <Icon name="search" size={17} />
                <input
                  type="search"
                  placeholder={t(page === 'library' ? 'wf.search' : 'wf.recordSearch')}
                  aria-label={t(page === 'library' ? 'wf.search' : 'wf.recordSearch')}
                  value={page === 'library' ? query : recordQuery}
                  onChange={(e) => (page === 'library' ? search(e.target.value) : searchRecords(e.target.value))}
                />
              </label>
            </div>
            {page === 'library' ? (
              <>
                {visible.map(({ id, items }) => cards(items, id))}
                {!visible.length && (
                  <div className="wf-empty">
                    <Icon name="search" />
                    <p>{t(category === 'mine' && !flows.length ? 'wf.noMine' : 'wf.noMatch')}</p>
                    <button onClick={resetFilters}>{t('wf.reset')}</button>
                  </div>
                )}
                {!!history.length && category === 'all' && !localOnly && !query && (
                  <section className="wf-section">
                    <h2>{t('wf.recent')}</h2>
                    {records(history.slice(0, 3))}
                  </section>
                )}
              </>
            ) : recordsVisible.length ? (
              records(recordsVisible)
            ) : (
              <div className="wf-empty">
                <Icon name="logs" />
                <p>{t(history.length ? 'wf.noMatch' : 'wf.empty')}</p>
                {recordQuery && <button onClick={() => searchRecords('')}>{t('wf.reset')}</button>}
              </div>
            )}
          </>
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
                resetFilters();
                returnScroll.current = 0;
                setPage('library');
                notify(t('wf.saved'));
              })
            }
            run={() => upload({ ...draft, auto: false })}
          />
        )}
        {page === 'upload' && (
          <Upload
            {...{ flow, models, files, setFiles, reference, setReference, busy, execute, show, error }}
            change={(next) => {
              setFlow(next);
              setCustomized(true);
            }}
          />
        )}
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
