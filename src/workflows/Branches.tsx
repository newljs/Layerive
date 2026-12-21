import { useEffect, useState } from 'react';
import { allSteps, nodes, problem, formats, type Kind } from '../../server/workflows/catalog.mjs';
import { workflowApi } from '../api';
import { useLanguage } from '../i18n';
import type { Workflow, WorkflowBranch, WorkflowStep } from '../types';
import { makeStep, usesModel } from './catalog';
import { StepFields } from './Editor';
import { Icon } from '../Icon';

export function usePreflight(flow: Workflow) {
  const { t } = useLanguage();
  const need = allSteps(flow).some((s) => usesModel(s.type));
  const key = need && !problem(flow) ? JSON.stringify(flow) : '';
  const [state, set] = useState<{
    key: string;
    error?: string;
    image?: string;
    vision?: string;
    pair?: boolean;
  }>();
  useEffect(() => {
    if (!key) return;
    let stopped = false;
    const timer = setTimeout(
      () =>
        workflowApi
          .check(JSON.parse(key))
          .then((result) => {
            if (!stopped) set({ key, ...result });
          })
          .catch((error) => {
            if (!stopped) set({ key, error: error.message });
          }),
      200,
    );
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [key]);
  const ready = !need || (!!key && state?.key === key && !state.error);
  const notice =
    key &&
    (state?.key !== key ? (
      <small>{t('wf.checking')}</small>
    ) : state.error ? (
      <p className="wf-warning" role="alert">
        {state.error}
      </p>
    ) : (
      <div className="wf-check-ok">
        <Icon name="check" size={14} /> {t('wf.modelReady')} ·{' '}
        {[state.image, state.vision].filter(Boolean).join(' / ')}
        {allSteps(flow).some((s) => s.type === 'remove') && <div>{t('wf.transparentCheck')}</div>}
        {state.pair && <p>{t('wf.pairCheck')}</p>}
      </div>
    ));
  return { ready, notice };
}

export function Branches({
  flow,
  change,
  edit = false,
  debug,
  skip,
  toggle,
  replaceStep,
}: {
  replaceStep?: (s: WorkflowStep, next: WorkflowStep) => void;
  skip?: Set<WorkflowStep>;
  toggle?: (step: WorkflowStep) => void;
  flow: Workflow;
  change: (f: Workflow) => void;
  edit?: boolean;
  debug?: (steps: WorkflowStep[], index: number) => void;
}) {
  const { t } = useLanguage();
  const list = flow.branches || [];
  const apply = (branches: WorkflowBranch[]) =>
    change({ ...flow, branches: branches.length ? branches : undefined });
  return (
    <div className="wf-branches">
      {list.length > 0 && (
        <strong>
          <Icon name="branch" size={16} /> {t('wf.outputs', { n: list.length + 1 })}
        </strong>
      )}
      {list.map((b, i) => {
        const patch = (value: Partial<WorkflowBranch>) =>
          apply(list.map((entry, n) => (n === i ? { ...b, ...value } : entry)));
        const steps = (next: WorkflowStep[]) => {
          const svg = next.some((s) => s.type === 'vector');
          patch({
            steps: next,
            format: svg === b.format.startsWith('svg') ? b.format : svg ? 'svg+png' : 'png',
          });
        };
        const move = (j: number, to: number) => {
          const next = b.steps.slice();
          next.splice(to, 0, ...next.splice(j, 1));
          steps(next);
        };
        return (
          <details key={i} open={edit || undefined}>
            <summary>
              {b.name || t('wf.branch', { n: i + 1 })} · {b.format.toUpperCase()}
            </summary>
            {edit && (
              <>
                <label>
                  {t('wf.bname')}
                  <input maxLength={32} value={b.name} onChange={(e) => patch({ name: e.target.value })} />
                </label>
                <label>
                  {t('wf.from')}
                  <select value={b.from} onChange={(e) => patch({ from: +e.target.value })}>
                    <option value={0}>{t('wf.input')}</option>
                    {flow.steps.map(
                      (s, j) =>
                        !['vector', 'ocr'].includes(s.type) && (
                          <option key={j} value={j + 1}>
                            {j + 1}. {t(`wf.node.${s.type}`)}
                          </option>
                        ),
                    )}
                  </select>
                </label>
              </>
            )}
            {!edit && (
              <small>
                {t('wf.from')} ·{' '}
                {b.from ? b.from + '. ' + t(`wf.node.${flow.steps[b.from - 1].type}`) : t('wf.input')}
              </small>
            )}
            {b.steps.map((s, j) => (
              <div key={j} className="wf-tail">
                <div className="wf-row">
                  <b className="wf-flex">
                    {j + 1}. {t(`wf.node.${s.type}`)}
                  </b>
                  {edit && (
                    <>
                      <button title={t('wf.up')} disabled={!j} onClick={() => move(j, j - 1)}>
                        ↑
                      </button>
                      <button
                        title={t('wf.down')}
                        disabled={j === b.steps.length - 1}
                        onClick={() => move(j, j + 1)}
                      >
                        ↓
                      </button>
                      <button title={t('wf.remove')} onClick={() => steps(b.steps.filter((_, n) => n !== j))}>
                        <Icon name="close" size={16} />
                      </button>
                    </>
                  )}
                </div>
                <StepFields
                  step={s}
                  onChange={(next) => {
                    replaceStep?.(s, next);
                    steps(b.steps.map((old, n) => (n === j ? next : old)));
                  }}
                />
                {debug && (
                  <div className="wf-row">
                    <button onClick={() => debug(b.steps, j)}>{t('wf.debug')}</button>
                    <button
                      disabled={b.steps.length + b.from >= 10 || ['vector', 'ocr'].includes(s.type)}
                      onClick={() => steps([...b.steps.slice(0, j + 1), { ...s }, ...b.steps.slice(j + 1)])}
                    >
                      {t('wf.duplicateStep')}
                    </button>
                    <button aria-pressed={skip?.has(s)} onClick={() => toggle?.(s)}>
                      {t(skip?.has(s) ? 'wf.enable' : 'wf.disable')}
                    </button>
                  </div>
                )}
              </div>
            ))}
            {edit && (
              <select
                aria-label={t('wf.components')}
                value=""
                disabled={b.steps.length + b.from >= 10}
                onChange={(e) => {
                  const type = e.target.value as Kind;
                  steps([
                    ...b.steps,
                    { ...makeStep(type), ...(type === 'poster' && { headline: t('wf.posterDefault') }) },
                  ]);
                }}
              >
                <option value="" disabled>
                  ＋ {t('wf.components')}
                </option>
                {(Object.keys(nodes) as Kind[])
                  .filter((k) => k !== 'outfit')
                  .map((k) => (
                    <option value={k} key={k}>
                      {t(`wf.node.${k}`)}
                    </option>
                  ))}
              </select>
            )}
            <label>
              {t('wf.output')}
              <select value={b.format} onChange={(e) => patch({ format: e.target.value })}>
                {formats
                  .filter((f) => f.startsWith('svg') === b.format.startsWith('svg'))
                  .map((f) => (
                    <option key={f} value={f}>
                      {f.toUpperCase()}
                    </option>
                  ))}
              </select>
            </label>
            {edit && (
              <button onClick={() => apply(list.filter((_, n) => n !== i))}>{t('wf.removeBranch')}</button>
            )}
          </details>
        );
      })}
      {edit && (
        <>
          <button
            className="button secondary"
            disabled={list.length >= 3}
            onClick={() =>
              apply([
                ...list,
                {
                  name: t('wf.branch', { n: list.length + 1 }),
                  from: 0,
                  steps: [makeStep('resize')],
                  format: 'png',
                },
              ])
            }
          >
            <Icon name="branch" />
            {t('wf.addBranch')}
          </button>
          <p>{t('wf.branchHint')}</p>
        </>
      )}
    </div>
  );
}
