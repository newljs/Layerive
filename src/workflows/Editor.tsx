import { useRef, useState } from 'react';
import { Branches, usePreflight } from './Branches';
import { Choices } from './Choices';
import { nodes, formats, problem, allSteps, type Kind } from '../../server/workflows/catalog.mjs';
import { Icon } from '../Icon';
import { useLanguage } from '../i18n';
import type { ModelConfig } from '../types';
import type { Workflow as Flow, WorkflowStep as Step } from '../types';
import { WorkflowPreview, exampleFor } from './WorkflowPreview';
import { CommerceFields } from './CommerceFields';
import { icons, makeStep, usesModel } from './catalog';

export function Sequence({ flow, detailed = false }: { flow: Flow; detailed?: boolean }) {
  const { t, tf } = useLanguage();
  return (
    <div className="wf-sequence">
      {flow.steps.map(({ type, value }, i) => (
        <span key={i}>
          {t(`wf.node.${type}`)}
          {detailed && value
            ? ' (' +
              (nodes[type].choices[value] ||
                (type === 'prompt' ? value : tf('wf.value.' + type + '.' + value, value))) +
              ')'
            : ''}
        </span>
      ))}
      <b>{flow.format.toUpperCase()}</b>
    </div>
  );
}

export function Notice({ flow }: { flow: Flow }) {
  const { t } = useLanguage();
  const count = allSteps(flow).filter((s) => usesModel(s.type)).length;
  return <p className={count ? 'wf-warning' : ''}>{count ? t('wf.cost', { count }) : t('wf.offline')}</p>;
}

type Props = {
  flow: Flow;
  models: ModelConfig[];
  change: (flow: Flow) => void;
  busy: boolean;
  save: () => void;
  run: (test: Flow) => void;
};
export function RunSettings({ flow, models, change }: Pick<Props, 'flow' | 'models' | 'change'>) {
  const { t } = useLanguage();
  const update = (patch: Partial<Flow>) => change({ ...flow, ...patch });
  return (
    <div className="wf-run-settings">
      <label>
        {t('wf.output')}
        <select value={flow.format} onChange={(e) => update({ format: e.target.value })}>
          {formats
            .filter((f) => f.startsWith('svg') === flow.steps.some((s) => s.type === 'vector'))
            .map((f) => (
              <option key={f} value={f}>
                {f.toUpperCase()}
              </option>
            ))}
        </select>
      </label>
      {(['image', 'vision'] as const).map((kind) => {
        if (!allSteps(flow).some((s) => nodes[s.type][kind])) return null;
        const key = kind === 'image' ? 'modelId' : 'visionModelId';
        const options = models.filter(
          (m) => m.type === kind && (kind === 'vision' || m.capabilities.includes('edit_prompt')),
        );
        return (
          <label key={kind}>
            {t(`wf.${kind}`)}
            <select value={flow[key]} onChange={(e) => update({ [key]: e.target.value })}>
              <option value="">{t('wf.default')}</option>
              {options.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
              {flow[key] && !options.some((m) => m.id === flow[key]) && (
                <option disabled value={flow[key]}>
                  {flow[key]}
                </option>
              )}
            </select>
            {!options.length && <p className="wf-warning">{t('wf.modelHint')}</p>}
          </label>
        );
      })}
    </div>
  );
}

export function StepFields({
  step,
  onChange,
  lockMode,
}: {
  step: Step;
  onChange: (step: Step) => void;
  lockMode?: boolean;
}) {
  const { t } = useLanguage();
  const { type, value } = step;
  if (type === 'poster' || type === 'product' || type === 'outfit')
    return <CommerceFields step={step} lockMode={lockMode} onChange={onChange} />;
  const options = nodes[type].choices;
  if (type !== 'prompt' && !Object.keys(options).length) return null;
  if (type !== 'prompt') return <Choices step={step} change={(value) => onChange({ ...step, value })} />;
  return (
    <label className="wf-step-field">
      {t('wf.node.prompt')}
      <textarea
        rows={4}
        maxLength={1000}
        placeholder={t('wf.prompt')}
        value={value}
        onChange={(e) => onChange({ ...step, value: e.target.value })}
      />
    </label>
  );
}

export function Editor({ flow, models, change, busy, save, run }: Props) {
  const { t, tf } = useLanguage();
  const [query, search] = useState('');
  const [target, setTarget] = useState<number>();
  const [selected, select] = useState(0);
  const drag = useRef<number | null>(null);
  const step = flow.steps[selected];
  const matches = (Object.keys(nodes) as Kind[]).filter((kind) =>
    t(`wf.node.${kind}`).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const issue = problem(flow);
  const check = usePreflight(flow);
  const [skip, setSkip] = useState<Set<Step>>(new Set());
  const kept = flow.steps.filter((s) => !skip.has(s));
  const skipped = allSteps(flow).some((s) => skip.has(s));
  const test = skipped
    ? {
        ...flow,
        steps: kept,
        format:
          kept.at(-1)?.type === 'vector' ? flow.format : flow.format.startsWith('svg') ? 'png' : flow.format,
        branches: flow.branches?.map((b) => {
          const steps = b.steps.filter((s) => !skip.has(s));
          return {
            ...b,
            steps,
            format: steps.at(-1)?.type !== 'vector' && b.format.startsWith('svg') ? 'png' : b.format,
            from: flow.steps.slice(0, b.from).filter((s) => !skip.has(s)).length,
          };
        }),
      }
    : flow;
  const toggle = (s: Step) => {
    const next = new Set(skip);
    if (!next.delete(s)) next.add(s);
    setSkip(next);
  };
  const replaceStep = (old: Step, next: Step) => {
    if (skip.has(old)) {
      const updated = new Set(skip);
      updated.delete(old);
      updated.add(next);
      setSkip(updated);
    }
  };
  const debug = (list: Step[], i: number) => {
    const s = list[i];
    const steps =
      s.type === 'ocr' ? [s, list[i + 1]?.type === 'vector' ? list[i + 1] : makeStep('vector', 'poster')] : [s];
    run({
      ...flow,
      name: flow.name.trim() || t(`wf.node.${s.type}`),
      steps,
      branches: undefined,
      format: steps.at(-1)?.type === 'vector' ? 'svg+png' : 'png',
    });
  };
  const update = (changes: Partial<Flow>) => change({ ...flow, ...changes });
  const steps = (list: Step[], index: number) => {
    const svg = list.some((s) => s.type === 'vector');
    update({
      steps: list,
      branches: flow.branches?.map((b) => {
        const anchor = flow.steps[b.from - 1];
        const pos = list.indexOf(anchor);
        return { ...b, from: pos >= 0 ? pos + 1 : Math.min(b.from, list.length) };
      }),
      format: svg === flow.format.startsWith('svg') ? flow.format : svg ? 'svg+png' : 'png',
    });
    select(Math.max(0, Math.min(index, list.length - 1)));
  };
  const move = (from: number, to: number) => {
    const list = [...flow.steps];
    list.splice(to, 0, ...list.splice(from, 1));
    steps(list, to);
  };
  const add = (type: Kind) => {
    const list = [...flow.steps];
    const at =
      type === 'vector'
        ? list.length
        : list.findIndex((s) => s.type === 'vector' || (type !== 'ocr' && s.type === 'ocr'));
    const pos = at < 0 ? list.length : at;
    list.splice(pos, 0, { ...makeStep(type), ...(type === 'poster' && { headline: t('wf.posterDefault') }) });
    steps(list, pos);
  };
  const describe = ({ type, value }: Step) =>
    type === 'prompt' ? value : nodes[type].choices[value] || tf('wf.value.' + type + '.' + value, value);
  const hint =
    step &&
    (
      {
        vector: t('wf.svgNote'),
        background: t('wf.bgNote'),
        square: t('wf.squareNote'),
        remove: t('wf.cutoutNote'),
        resize: t('wf.resizeNote'),
      } as Partial<Record<Kind, string>>
    )[step.type];
  return (
    <>
      <div className="wf-row wf-head wf-editor-head">
        <input
          disabled={busy}
          className="wf-name"
          maxLength={50}
          placeholder={t('wf.name')}
          aria-label={t('wf.name')}
          value={flow.name}
          onChange={(e) => update({ name: e.target.value })}
        />
        <button className="button secondary" disabled={!!problem(test) || busy} onClick={() => run(test)}>
          <Icon name="image" />
          {t('wf.use')}
        </button>
        <button className="button primary" disabled={!!issue || busy} onClick={save}>
          {t('wf.save')}
        </button>
      </div>
      <fieldset disabled={busy} className="wf-editor">
        <section className="wf-panel wf-bank">
          <h2>{t('wf.components')}</h2>
          <label className="wf-search">
            <Icon name="search" size={16} />
            <input
              type="search"
              aria-label={t('wf.findStep')}
              placeholder={t('wf.findStep')}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          {!matches.length && <p>{t('wf.noMatch')}</p>}
          {[false, true].map(
            (ai) =>
              matches.some((kind) => usesModel(kind) === ai) && (
                <div key={String(ai)}>
                  <h3>{t(ai ? 'wf.ai' : 'wf.local')}</h3>
                  {matches
                    .filter((k) => usesModel(k) === ai)
                    .map((type) => (
                      <button
                        key={type}
                        disabled={
                          flow.steps.length >= 10 ||
                          (['vector', 'ocr', 'outfit'].includes(type) &&
                            flow.steps.some((s) => s.type === type))
                        }
                        onClick={() => add(type)}
                      >
                        <Icon name={icons[type]} />
                        {t(`wf.node.${type}`)}
                        <Icon name="plus" size={14} />
                      </button>
                    ))}
                </div>
              ),
          )}
        </section>
        <section className="wf-panel wf-list">
          <div className="wf-row">
            <h2>{t('wf.sequence')}</h2>
            <small>{flow.steps.length} / 10</small>
          </div>
          <p>{t('wf.sortHint')}</p>
          <h3>
            <Icon name="image" />
            {t('wf.input')}
          </h3>
          {!flow.steps.length && <div className="wf-empty">{t('wf.add')}</div>}
          {flow.steps.map((s, i) => (
            <div
              key={i}
              draggable
              className={'wf-step' + (selected === i ? ' selected' : '') + (target === i ? ' drop-target' : '')}
              onDragStart={() => {
                drag.current = i;
              }}
              onDragEnd={() => {
                drag.current = null;
                setTarget(undefined);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (drag.current !== null && drag.current !== i) setTarget(i);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setTarget(undefined);
                if (drag.current !== null) move(drag.current, i);
                drag.current = null;
              }}
            >
              <Icon name="grip" size={16} />
              <button onClick={() => select(i)} aria-pressed={selected === i}>
                <strong>
                  <Icon name={icons[s.type]} size={16} /> {i + 1}. {t(`wf.node.${s.type}`)}
                </strong>
                <small>{skip.has(s) ? t('wf.skipped') : describe(s)}</small>
              </button>
              <button title={t('wf.up')} disabled={!i} onClick={() => move(i, i - 1)}>
                <Icon name="up" />
              </button>
              <button
                title={t('wf.down')}
                disabled={i === flow.steps.length - 1}
                onClick={() => move(i, i + 1)}
              >
                <Icon name="down" />
              </button>
              <button
                title={t('wf.remove')}
                onClick={() =>
                  steps(
                    flow.steps.filter((_, n) => n !== i),
                    selected > i ? selected - 1 : selected,
                  )
                }
              >
                <Icon name="close" />
              </button>
            </div>
          ))}
          <Branches
            flow={flow}
            change={change}
            edit
            debug={debug}
            skip={skip}
            toggle={toggle}
            replaceStep={replaceStep}
          />
          <h3>
            <Icon name="download" />
            {flow.format.toUpperCase()}
          </h3>
          <p role="status" className={issue ? 'wf-warning' : ''}>
            {issue ? tf('err.workflow.' + issue, issue) : t('wf.check')}
          </p>
        </section>
        <section className="wf-panel wf-settings">
          {step && (
            <>
              <h2>
                {selected + 1}. {t(`wf.node.${step.type}`)}
              </h2>
              {exampleFor([step]) && <WorkflowPreview steps={[step]} />}
              <StepFields
                step={step}
                onChange={(next) => {
                  replaceStep(step, next);
                  update({ steps: flow.steps.map((s, i) => (i === selected ? next : s)) });
                }}
              />
              {hint && <p>{hint}</p>}
              {['product', 'prompt', 'poster'].includes(step.type) && <p>{t('wf.variableTip')}</p>}
              <div className="wf-row wf-debug">
                <button className="button secondary" onClick={() => debug(flow.steps, selected)}>
                  {t('wf.debug')}
                </button>
                <button
                  disabled={flow.steps.length >= 10 || ['outfit', 'vector', 'ocr'].includes(step.type)}
                  onClick={() => {
                    const next = flow.steps.slice();
                    next.splice(selected + 1, 0, { ...step });
                    steps(next, selected + 1);
                  }}
                >
                  {t('wf.duplicateStep')}
                </button>
                <button aria-pressed={skip.has(step)} onClick={() => toggle(step)}>
                  {t(skip.has(step) ? 'wf.enable' : 'wf.disable')}
                </button>
              </div>
              <p>{t(skipped ? 'wf.testSkipped' : 'wf.debugHint')}</p>
              {skipped && problem(test) && (
                <p className="wf-warning">{tf('err.workflow.' + problem(test), '')}</p>
              )}
              <hr />
            </>
          )}
          <h2>{t('wf.settings')}</h2>
          <RunSettings flow={flow} models={models} change={change} />
          <label className="wf-check">
            <input type="checkbox" checked={flow.auto} onChange={(e) => update({ auto: e.target.checked })} />
            {t('wf.auto')}
          </label>
          {check.notice}
          <Notice flow={flow} />
        </section>
      </fieldset>
    </>
  );
}
