import type { LeaveGuard } from '../navigation/MainNavigation';
import { useCallback, useMemo, useImperativeHandle, useEffect, useRef, useState } from 'react';
import { storageGet, storageSet } from '../localPreferences';
import type { Rows } from './Variables';
import { templates, type Shop, allSteps, pathFor } from '../../server/workflows/catalog.mjs';
import { Icon } from '../Icon';
import { useConfirm } from '../ConfirmDialog';
import { LanguageToggle, useLanguage } from '../i18n';
import { useTheme } from '../theme';
import type { ModelConfig } from '../types';
import { WorkflowSymbol } from './WorkflowSymbol';
import { WorkflowPreview, exampleFor, runImages } from './WorkflowPreview';
import { Editor, Sequence } from './Editor';
import { Upload } from './Runner';
import { Results, Status } from './Results';
import { workflowApi as api } from '../api';
import type { Workflow as Flow, WorkflowRun as Run, WorkflowSummary as Summary, WorkflowListing } from '../types';
import { emptyFlow, makeStep, usesModel } from './catalog';
import './workflows.css';
import './stage.css';
import './production.css';
const starKey = 'layerive-workflow-stars';
function readStars(): string[] {
  try {
    const list = JSON.parse(storageGet(starKey) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
const statuses = ['all', 'running', 'queued', 'trial', 'draft', 'paused', 'interrupted', 'partial', 'canceled', 'completed'];
const pending = (r?: Summary) => r?.status === 'running' || r?.status === 'queued';

type Props = {
  leaveGuard: React.Ref<LeaveGuard>;
  models: ModelConfig[];
  onHome: () => void;
  notify: (message: string, kind?: 'success' | 'error') => void;
};
// Run snapshots have no saved workflow ID. Only reuse results for matching definitions.
const signature = (f: Flow) => JSON.stringify([f.name, f.steps, f.format, f.branches]);
type Page = 'library' | 'history' | 'editor' | 'upload' | 'detail';

export default function Workflows({ leaveGuard, models, onHome, notify }: Props) {
  const { t, tf, language } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const confirm = useConfirm();
  const [page, setPage] = useState<Page>('library');
  const [flows, setFlows] = useState<Flow[]>([]);
  const [listing, setListing] = useState<WorkflowListing & { key?: string }>({ runs: [], counts: {} });
  const [failedRequest, setFailedRequest] = useState('');
  const [recordPage, setRecordPage] = useState(1);
  const [revision, refreshListing] = useState(0);
  const { counts, runs: history, pages = 1 } = listing;
  const hasPending = !!(counts.running || counts.queued);
  const [query, search] = useState('');
  const [category, setCategory] = useState<'all' | 'mine' | 'shop' | 'builtin' | 'favorites'>('all');
  const [stars, star] = useState(readStars);
  const [rows, setRows] = useState<Rows>(new Map());
  const [localOnly, setLocalOnly] = useState(false);
  const [recordStatus, filterStatus] = useState('all');
  const [recordQuery, searchRecords] = useState('');
  const returnScroll = useRef(0);
  const [draft, setDraft] = useState<Flow>();
  const [flow, setFlow] = useState(emptyFlow);
  const [files, setFiles] = useState<File[]>([]);
  const [reference, setReference] = useState<File>();
  const [customized, setCustomized] = useState(false);
  const [result, setResult] = useState<Run>();
  const [attempts, setAttempts] = useState<string[]>([]);
  const editingRun = useRef({ id: '', branch: 0 });
  const [selected, setSelected] = useState(0);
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
    api.flows().then(({ flows }) => {
      if (!stopped) setFlows(flows);
    }).catch((err) => { if (!stopped) error(err); });
    return () => { stopped = true; };
  }, [index, busy, error]);
  const statusLabel = (s: string) => tf('wf.' + (s === 'trial' ? 'sample' : s), s);
  const params = new URLSearchParams({ page: String(recordPage), status: recordStatus, q: recordQuery });
  if (recordQuery.trim()) for (const s of statuses) params.set('label.' + s, statusLabel(s));
  const requestKey = page === 'library' ? 'view=library' : params.toString();
  useEffect(() => {
    if (!index || busy) return;
    const controller = new AbortController();
    let timer: number;
    let tag: string | undefined;
    setFailedRequest('');
    const refresh = async () => {
      try {
        const update = await api.history(requestKey, controller.signal, tag);
        if (controller.signal.aborted) return;
        if (update) {
          tag = update.tag;
          const { data } = update;
          setListing({ ...data, key: requestKey });
          if (data.page) setRecordPage(data.page);
          if (!data.counts.running && !data.counts.queued) return;
        }
        timer = window.setTimeout(refresh, 2500);
      } catch (err) {
        if (!controller.signal.aborted) {
          setFailedRequest(requestKey);
          error(err);
        }
      }
    };
    if (page === 'history' && recordQuery) timer = window.setTimeout(refresh, 180);
    else void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [index, page, busy, error, requestKey, revision]);
  useEffect(() => {
    if ((page !== 'detail' && page !== 'upload') || busy || !result || !pending(result)) return;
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
    if ((result || attempts.length || (!files.length && !reference)) && !discard) return true;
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
    setRows(new Map());
    setFiles([]);
    setReference(undefined);
    setResult(undefined);
    setAttempts([]);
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
    setRows(new Map());
    setFiles([]);
    setReference(undefined);
    setCustomized(false);
    setFlow(input);
    setSelected(0);
    setResult(undefined);
    setAttempts([]);
    setPage('upload');
  };
  const reuse = (run: Run, restart?: { index: number; step: number; single?: boolean }) =>
    execute(async () => {
      const item = restart && run.items[restart.index];
      let next = { ...run.flow, auto: false };
      if (restart && item) {
        const path = pathFor(next, item.branch);
        const start = restart.step;
        const steps = path.steps.slice(
          start,
          restart.single ? start + (path.steps[start].type === 'ocr' ? 2 : 1) : undefined,
        );
        next = {
          ...next,
          steps,
          branches: undefined,
          format: steps.at(-1)?.type === 'vector' ? path.format : restart.single ? 'png' : path.format,
        };
      }
      const batch: File[] = [];
      const data: Rows = new Map();
      for (const [index, row] of run.items.entries()) {
        if (restart ? index !== restart.index : !!row.branch) continue;
        const file = api.original({ id: run.id, index, step: restart?.step || 0 }, row.name);
        batch.push(file);
        data.set(file, row.values || {});
      }
      const ref =
        run.referenceName && next.steps.some((s) => s.type === 'outfit')
          ? api.original({ id: run.id, index: 'reference', step: 0 }, run.referenceName)
          : undefined;
      upload(next);
      setFiles(batch);
      setRows(data);
      setReference(ref);
    });
  const show = (run: Run) => {
    setCustomized(false);
    setResult(run);
    if (page === 'upload') {
      if (!result) {
        setSelected((current) => (run.trial ? 0 : current * (1 + (run.flow.branches?.length || 0))));
        setAttempts((ids) => [...ids, run.id]);
      }
    } else {
      setPage('detail');
    }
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
      if (isRun) refreshListing((n) => n + 1);
      else setFlows((old) => old.filter((f) => f.id !== id));
    }
  };
  type Card = Flow & { shop?: Shop; template?: number; extra?: string };
  const builtin = templates.map(({ steps, format, values, shop, extra }, i) => ({
    template: i,
    extra,
    ...emptyFlow,
    shop,
    name: shop ? t(`wf.shop.${shop}`) : tf('wf.template.' + i, ''),
    format,
    branches:
      extra === 'sizes'
        ? ['1080x1440', '1080x1920', '1920x1080'].map((s) => ({
            name: s,
            from: 0,
            steps: [makeStep('fit', s)],
            format: 'jpeg',
          }))
        : extra === 'scenes'
          ? ['scene', 'outdoor'].map((s) => ({
              name: tf('wf.value.product.' + s, s),
              from: 0,
              steps: [makeStep('product', s)],
              format: 'jpeg',
            }))
          : extra === 'pack'
            ? [
                { name: t('wf.shop.scene'), from: 1, steps: [makeStep('product', 'scene')], format: 'jpeg' },
                {
                  name: t('wf.shop.poster'),
                  from: 1,
                  steps: [{ ...makeStep('poster'), headline: t('wf.posterDefault') }],
                  format: 'jpeg',
                },
              ]
            : undefined,
    steps: steps.map((type, n) => ({
      ...makeStep(type, type === 'prompt' ? t('wf.style') : values?.[n]),
      ...(type === 'poster' &&
        (extra === 'prices'
          ? { headline: '{{' + t('wf.productVar') + '}}', subtitle: '{{' + t('wf.priceVar') + '}}' }
          : { headline: t('wf.posterDefault') })),
    })),
  }));
  const describe = (f: Card) => {
    if (f.extra) return tf('wf.desc.' + f.extra, '');
    const example = exampleFor(f.steps);
    return !f.id && example ? t(`wf.desc.${example}`) : '';
  };
  const latest = useMemo(() => {
    const runs = new Map<string, Summary>();
    for (const run of listing.previews || []) {
      if (!run.preview) continue;
      const key = signature(run.flow);
      if (!runs.has(key)) runs.set(key, run);
    }
    return runs;
  }, [listing.previews]);
  const keyFor = (f: Card) => f.id || 'template-' + f.template;
  const isStar = (f: Card) => stars.includes(keyFor(f));
  const matches = (f: Card) =>
    (category !== 'favorites' || isStar(f)) &&
    (!localOnly || !allSteps(f).some((s) => usesModel(s.type))) &&
    [f.name, f.format, f.shop && t('wf.shop'), describe(f), ...allSteps(f).map((s) => t(`wf.node.${s.type}`))]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  const commerce = (f: Card) => !!f.shop || ['pack', 'scenes', 'prices'].includes(f.extra || '');
  const groups = [
    { id: 'mine', items: flows as Card[] },
    { id: 'shop', items: builtin.filter(commerce) },
    { id: 'builtin', items: builtin.filter((f) => !commerce(f)) },
  ] as const;
  const visible = groups
    .filter(({ id }) => category === 'all' || category === 'favorites' || id === category)
    .map(({ id, items }) => ({
      id,
      items: items.filter(matches).sort((a, b) => Number(isStar(b)) - Number(isStar(a))),
    }))
    .filter(({ items }) => items.length > 0);
  const goToPage = (n: number) => {
    setRecordPage(n);
    void window.scrollTo(0, 0);
  };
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
        {list.map((card) => {
          const { shop, template, extra, ...item } = card;
          const ai = allSteps(item).some((s) => usesModel(s.type));
          const run = item.id ? latest.get(signature(item)) : undefined;
          return (
            <article className="wf-panel wf-card" key={item.id || item.name}>
              <WorkflowPreview
                steps={item.steps}
                run={run}
                outputs={
                  item.branches && [
                    extra === 'sizes'
                      ? '1:1'
                      : extra === 'pack'
                        ? t('wf.shop.white')
                        : extra === 'scenes'
                          ? t('wf.value.product.studio')
                          : t('wf.main'),
                    ...item.branches.map((b) =>
                      extra === 'sizes'
                        ? (
                            { '1080x1440': '3:4', '1080x1920': '9:16', '1920x1080': '16:9' } as Record<
                              string,
                              string
                            >
                          )[b.name]
                        : b.name,
                    ),
                  ]
                }
              />
              <div className="wf-card-heading">
                <h3>
                  <button className="wf-card-link" disabled={busy} onClick={() => upload(item)}>
                    {item.name}
                  </button>
                </h3>
                <span className={ai ? 'ai' : 'local'}>
                  <Icon name={ai ? 'sparkle' : 'check'} size={14} />
                  {t(ai ? 'wf.ai' : 'wf.local')}
                </span>
              </div>
              {item.id ? <Sequence flow={item} /> : <p>{describe(card)}</p>}
              <div className="wf-row wf-actions">
                <small>
                  {item.branches
                    ? t('wf.outputs', { n: item.branches.length + 1 })
                    : t('wf.stepsCount', { count: item.steps.length })}{' '}
                  · {item.format.toUpperCase()}
                </small>
                <button
                  className="wf-star"
                  aria-pressed={isStar(card)}
                  title={t(isStar(card) ? 'wf.unstar' : 'wf.star')}
                  onClick={() => {
                    const key = keyFor(card);
                    const next = isStar(card) ? stars.filter((s) => s !== key) : [key, ...stars];
                    star(next);
                    storageSet(starKey, JSON.stringify(next));
                  }}
                >
                  <Icon name={isStar(card) ? 'starFilled' : 'star'} size={17} />
                </button>
                {item.auto && <small>{t('wf.automatic')}</small>}
                <button
                  title={t('wf.edit')}
                  aria-label={t('wf.edit') + ' ' + item.name}
                  onClick={() => edit(item)}
                >
                  <Icon name="edit" size={16} />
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
      {rows
        .slice()
        .sort((a, b) => {
          const order = (r: Summary) => (r.status === 'running' ? 0 : (r.position ?? Infinity));
          return order(a) - order(b);
        })
        .map((r) => (
          <div className="wf-panel wf-row" key={r.id}>
            {r.preview ? (
              <img className="wf-record-cover" loading="lazy" src={runImages(r)?.after} alt="" />
            ) : (
              <WorkflowSymbol
                shop={builtin.find((f) => f.name === r.flow.name)?.shop}
                type={r.flow.steps[0].type}
              />
            )}
            <div className="wf-flex">
              <strong>{r.flow.name}</strong>
              {r.error && <p className="wf-warning">{tf('err.' + r.error, t('err.workflow.failed'))}</p>}
              <p>
                {new Date(r.updatedAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')} ·{' '}
                {r.flow.format.toUpperCase()}
              </p>
            </div>
            <Status status={r.status} />
            {r.position && (
              <>
                <small>#{r.position}</small>
                <button
                  disabled={busy}
                  onClick={() =>
                    execute(async () => {
                      await api.act(r.id, 'cancel');
                    })
                  }
                >
                  {t('wf.cancel')}
                </button>
              </>
            )}
            <span>
              {r.completed} / {r.count}
            </span>
            <button
              disabled={busy}
              onClick={() =>
                execute(async () => {
                  returnScroll.current = window.scrollY;
                  setOrigin(page);
                  setSelected(0);
                  show(await api.get(r.id));
                })
              }
            >
              {t('wf.detail')} →
            </button>
            <button title={t('wf.delete')} disabled={busy || pending(r)} onClick={() => remove(r.id)}>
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
              <h1>{t('wf.title')}</h1>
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
                    {tab === 'history' && hasPending && <i aria-label={t('wf.running')} />}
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
                {t(page === 'editor' ? 'wf.editFlow' : page === 'upload' ? 'wf.studio' : 'wf.detail')}
              </strong>
            </>
          )}
          {index && (
            <button className="wf-home" disabled={busy} onClick={onHome}>
              <Icon name="home" />
              {t('wf.home')}
            </button>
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
            <div className="wf-row wf-filters">
              {page === 'history' && (
                <>
                  <select
                    aria-label={t('wf.history')}
                    value={recordStatus}
                    onChange={(e) => { filterStatus(e.target.value); setRecordPage(1); }}
                  >
                    {statuses.map((s) => (
                      <option key={s} value={s}>
                        {statusLabel(s)} · {counts[s] || 0}
                      </option>
                    ))}
                  </select>
                  <p>{t('wf.onlyRuns')}</p>
                </>
              )}
              {page === 'library' && (
                <>
                  <div className="wf-switch">
                    {(['all', 'shop', 'builtin', 'mine', 'favorites'] as const).map((id) => (
                      <button key={id} aria-pressed={category === id} onClick={() => setCategory(id)}>
                        {t(`wf.${id}`)}
                      </button>
                    ))}
                  </div>
                  <label className="wf-local">
                    <input
                      type="checkbox"
                      checked={localOnly}
                      onChange={(e) => setLocalOnly(e.target.checked)}
                    />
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
                  onChange={(e) => {
                    if (page === 'library') search(e.target.value);
                    else {
                      searchRecords(e.target.value);
                      setRecordPage(1);
                    }
                  }}
                />
              </label>
              {page === 'library' && (
                <button className="button primary" disabled={busy} onClick={() => edit(emptyFlow)}>
                  <Icon name="plus" />
                  {t('wf.new')}
                </button>
              )}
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
                {listing.key === requestKey && !!history.length && category === 'all' && !localOnly && !query && (
                  <section className="wf-section">
                    <h2>{t('wf.recent')}</h2>
                    {records(history.slice(0, 3))}
                  </section>
                )}
              </>
            ) : failedRequest === requestKey ? (
              <div className="wf-empty">
                <button onClick={() => refreshListing((n) => n + 1)}>{t('wf.reloadHistory')}</button>
              </div>
            ) : listing.key !== requestKey ? (
              <div className="wf-empty" role="status">{t('wf.sampleLoading')}</div>
            ) : history.length ? (
              <>
                {records(history)}
                {pages > 1 && (
                  <nav className="wf-row wf-pagination" aria-label={t('wf.history')}>
                    <button disabled={busy || recordPage <= 1} onClick={() => goToPage(recordPage - 1)}>
                      {t('wf.previousPage')}
                    </button>
                    <span aria-live="polite">{t('wf.pageCount', { page: recordPage, pages, total: listing.total || 0 })}</span>
                    <button disabled={busy || recordPage >= pages} onClick={() => goToPage(recordPage + 1)}>
                      {t('wf.nextPage')}
                    </button>
                  </nav>
                )}
              </>
            ) : (
              <div className="wf-empty">
                <Icon name="logs" />
                <p>{t(counts.all ? 'wf.noMatch' : 'wf.empty')}</p>
                {(recordQuery || recordStatus !== 'all') && (
                  <button
                    onClick={() => {
                      searchRecords('');
                      filterStatus('all');
                      setRecordPage(1);
                    }}
                  >
                    {t('wf.reset')}
                  </button>
                )}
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
            run={(test) => upload({ ...test, auto: false })}
          />
        )}
        {page === 'upload' && !result && (
          <Upload
            {...{ flow, models, files, reference, busy, execute, show, error, rows }}
            queued={hasPending}
            changeRows={(next) => {
              setRows(next);
              setCustomized(true);
            }}
            selected={selected}
            select={setSelected}
            backToResults={
              attempts.length
                ? async () => {
                    if (customized && !(await canLeave(false))) return;
                    execute(async () => {
                      const restored = await api.get(editingRun.current.id);
                      setResult(restored);
                      setSelected(
                        selected * (1 + (restored.flow.branches?.length || 0)) + editingRun.current.branch,
                      );
                      setCustomized(false);
                    });
                  }
                : undefined
            }
            setFiles={(next) => {
              setRows((old) => new Map(next.map((f) => [f, old.get(f) || {}])));
              setFiles(next);
              setAttempts([]);
            }}
            setReference={(next) => {
              setReference(next);
              setAttempts([]);
            }}
            change={(next) => {
              setFlow(next);
              setCustomized(true);
            }}
          />
        )}
        {result && (
          <Results
            run={result}
            reuse={(restart) => reuse(result, restart)}
            notify={notify}
            busy={busy}
            selected={selected}
            select={setSelected}
            attempts={attempts}
            switchAttempt={(id) => execute(async () => show(await api.get(id)))}
            adjust={
              page === 'upload'
                ? (current) => {
                    editingRun.current = { id: result.id, branch: result.items[current]?.branch ?? 0 };
                    setSelected(Math.floor(current / (1 + (result.flow.branches?.length || 0))));
                    setRows(
                      new Map(
                        files.map((f, i) => [
                          f,
                          result.items[i * (1 + (result.flow.branches?.length || 0))]?.values || {},
                        ]),
                      ),
                    );
                    setFlow(result.flow);
                    setResult(undefined);
                  }
                : undefined
            }
            again={() => upload(result.flow)}
            act={(action, i) => execute(async () => show(await api.act(result.id, action, i)))}
          />
        )}
      </div>
    </main>
  );
}
