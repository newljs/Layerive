import { useRef, useState } from 'react';
import { nodes, formats, problem, type Kind } from '../../server/workflows/catalog.mjs';
import { Icon } from '../Icon';
import { useLanguage } from '../i18n';
import type { ModelConfig } from '../types';
import type { Workflow as Flow, WorkflowStep as Step } from '../types';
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
              (nodes[type].choices[value] || (type === 'prompt' ? value : tf('wf.value.' + type + '.' + value, value))) +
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
  const count = flow.steps.filter((s) => usesModel(s.type)).length;
  return <p className={count ? 'wf-warning' : ''}>{count ? t('wf.cost', { count }) : t('wf.offline')}</p>;
}

type Props = {
  flow: Flow;
  models: ModelConfig[];
  change: (flow: Flow) => void;
  busy: boolean;
  save: () => void;
  run: () => void;
};
export function Editor({ flow, models, change, busy, save, run }: Props) {
  const { t, tf } = useLanguage();
  const [selected, select] = useState(0);
  const drag = useRef<number | null>(null);
  const step = flow.steps[selected];
  const issue = problem(flow);
  const update = (changes: Partial<Flow>) => change({ ...flow, ...changes });
  const steps = (list: Step[], index: number) => {
    const svg = list.some((s) => s.type === 'vector');
    update({ steps: list, format: svg === flow.format.startsWith('svg') ? flow.format : svg ? 'svg+png' : 'png' });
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
      type === 'vector' ? list.length : list.findIndex((s) => s.type === 'vector' || (type !== 'ocr' && s.type === 'ocr'));
    const pos = at < 0 ? list.length : at;
    list.splice(pos, 0, makeStep(type));
    steps(list, pos);
  };
  const value = (value: string) => update({ steps: flow.steps.map((s, i) => (i === selected ? { ...s, value } : s)) });
  const describe = ({ type, value }: Step) =>
    type === 'prompt' ? value : nodes[type].choices[value] || tf('wf.value.' + type + '.' + value, value);
  const hint =
    step &&
    (
      {
        vector: t('wf.svgNote'),
        background: t('wf.bgNote'),
        square: t('wf.squareNote'),
        resize: t('wf.resizeNote'),
      } as Partial<Record<Kind, string>>
    )[step.type];
  return (
    <>
      <div className="wf-row wf-head">
        <input
          className="wf-name"
          maxLength={50}
          placeholder={t('wf.name')}
          aria-label={t('wf.name')}
          value={flow.name}
          onChange={(e) => update({ name: e.target.value })}
        />
        <button className="button secondary" disabled={!!issue || busy} onClick={run}>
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
          {[false, true].map((ai) => (
            <div key={String(ai)}>
              <h3>{t(ai ? 'wf.ai' : 'wf.local')}</h3>
              {(Object.keys(nodes) as Kind[])
                .filter((k) => usesModel(k) === ai)
                .map((type) => (
                  <button
                    key={type}
                    disabled={
                      flow.steps.length >= 10 ||
                      (['vector', 'ocr'].includes(type) && flow.steps.some((s) => s.type === type))
                    }
                    onClick={() => add(type)}
                  >
                    <Icon name={icons[type]} />
                    {t(`wf.node.${type}`)}
                    <Icon name="plus" size={14} />
                  </button>
                ))}
            </div>
          ))}
        </section>
        <section className="wf-panel wf-list">
          <div className="wf-row">
            <h2>{t('wf.sequence')}</h2>
            <small>{flow.steps.length} / 10</small>
          </div>
          <p>{t('wf.folders')}</p>
          <h3>
            <Icon name="image" />
            {t('wf.input')}
          </h3>
          {!flow.steps.length && <div className="wf-empty">{t('wf.add')}</div>}
          {flow.steps.map((s, i) => (
            <div
              key={i}
              draggable
              className={'wf-step' + (selected === i ? ' selected' : '')}
              onDragStart={() => {
                drag.current = i;
              }}
              onDragEnd={() => {
                drag.current = null;
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (drag.current !== null) move(drag.current, i);
                drag.current = null;
              }}
            >
              <Icon name="grip" size={16} />
              <button onClick={() => select(i)} aria-pressed={selected === i}>
                <strong>
                  {i + 1}. {t(`wf.node.${s.type}`)}
                </strong>
                <small>{describe(s)}</small>
              </button>
              <button title={t('wf.up')} disabled={!i} onClick={() => move(i, i - 1)}>
                <Icon name="up" />
              </button>
              <button title={t('wf.down')} disabled={i === flow.steps.length - 1} onClick={() => move(i, i + 1)}>
                <Icon name="down" />
              </button>
              <button
                title={t('wf.remove')}
                onClick={() =>
                  steps(
                    flow.steps.filter((_, n) => n !== i),
                    i,
                  )
                }
              >
                <Icon name="close" />
              </button>
            </div>
          ))}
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
              {Object.keys(nodes[step.type].choices).length > 0 && (
                <label>
                  {t('wf.options')}
                  <select value={step.value} onChange={(e) => value(e.target.value)}>
                    {Object.keys(nodes[step.type].choices).map((v) => (
                      <option key={v} value={v}>
                        {describe({ ...step, value: v })}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {step.type === 'prompt' && (
                <textarea
                  rows={5}
                  maxLength={1000}
                  placeholder={t('wf.prompt')}
                  aria-label={t('wf.prompt')}
                  value={step.value}
                  onChange={(e) => value(e.target.value)}
                />
              )}
              {hint && <p>{hint}</p>}
              <hr />
            </>
          )}
          <h2>{t('wf.settings')}</h2>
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
            if (!flow.steps.some((s) => nodes[s.type][kind])) return null;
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
          <label className="wf-check">
            <input type="checkbox" checked={flow.auto} onChange={(e) => update({ auto: e.target.checked })} />
            {t('wf.auto')}
          </label>
          <Notice flow={flow} />
        </section>
      </fieldset>
    </>
  );
}
