import { useEffect, useRef, useState } from 'react';
import { PosterInput } from './PosterEditor';
import { Variables, type Rows } from './Variables';
import { Branches, usePreflight } from './Branches';
import {
  problem,
  variables,
  rowProblem,
  pathFor,
  substitute,
  allSteps,
} from '../../server/workflows/catalog.mjs';
import { WorkflowPreview, exampleFor, sampleFiles } from './WorkflowPreview';
import { Icon } from '../Icon';
import { BatchGrid } from './BatchGrid';
import { LocalStage, Thumb } from './ImageStage';
import { usesModel } from './catalog';
import { useLanguage } from '../i18n';
import { Sequence, Notice, RunSettings, StepFields } from './Editor';
import { workflowApi as api } from '../api';
import type { Workflow as Flow, WorkflowRun as Run, ModelConfig } from '../types';

type UploadProps = {
  rows: Rows;
  changeRows: (r: Rows) => void;
  queued: boolean;
  flow: Flow;
  selected: number;
  select: (index: number) => void;
  backToResults?: () => void;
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
  rows,
  changeRows,
  queued,
  flow,
  selected,
  select,
  backToResults,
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
  const example = exampleFor(flow.steps);
  const [loadingSample, setLoadingSample] = useState(false);
  const loadSample = () => {
    if (files.length || reference || !example) return;
    execute(async () => {
      setLoadingSample(true);
      try {
        const [file, shared] = await sampleFiles(example, fixedModel, t('wf.sampleError'));
        setManual(true);
        setReference(shared);
        select(0);
        setFiles([file]);
      } finally {
        setLoadingSample(false);
      }
    });
  };
  const referenceInput = useRef<HTMLInputElement>(null);
  const issue = problem(flow);
  const check = usePreflight(flow);
  const keys = variables(flow);
  const [previewPath, choose] = useState(0);
  const path = pathFor(flow, previewPath);
  const broken = keys.length ? files.findIndex((f) => !!rowProblem(flow, rows.get(f) || {})) : -1;
  const ready = !issue && check.ready && broken === -1 && (!outfit || !!reference);
  const [dragging, setDragging] = useState<'batch' | 'shared'>();
  const current = files[selected] ?? files[0];
  const dropZone = (key: 'batch' | 'shared') => ({
    'data-drag': dragging === key,
    onDragOver: (event: React.DragEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (!busy && event.dataTransfer.types.includes('Files')) setDragging(key);
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(undefined);
    },
    onDrop: (event: React.DragEvent) => {
      event.preventDefault();
      event.stopPropagation();
      setDragging(undefined);
      receive(event.dataTransfer.files, key === 'shared');
    },
  });
  const [manualMode, setManual] = useState(!!backToResults || !flow.auto);
  const manual = manualMode || keys.length > 0;
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const start = (batch: File[], trial = false, common = reference) =>
    execute(async () => {
      setIndex(0);
      const draft = await api.create(flow);
      try {
        if (outfit && common) await api.upload(draft.id, common, 'reference');
        for (const [i, file] of batch.entries()) {
          await api.upload(draft.id, file, undefined, rows.get(file));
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
      Array.from(added).some(
        (f) => !['image/png', 'image/jpeg', 'image/webp'].includes(f.type) || f.size > 10 * 1024 * 1024,
      )
    )
      return error(t('wf.fileError'));
    if (shared) {
      setReference(batch[0]);
      if (!manual && !issue && files.length) start(files, false, batch[0]);
    } else {
      if (!files.length) select(0);
      setFiles(batch);
      if (!manual && !issue && (!outfit || reference)) start(batch);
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
        {backToResults && (
          <button className="button secondary" disabled={busy} onClick={backToResults}>
            <Icon name="left" />
            {t('wf.backToResults')}
          </button>
        )}
      </div>
      <div className="wf-upload-grid">
        <section className="wf-panel wf-options">
          <div className="wf-option-body">
            <h2>
              <Icon name="sliders" />
              {t('wf.settings')}
            </h2>
            {!allSteps(flow).some((s) => usesModel(s.type)) && <Notice flow={flow} />}
            {flow.steps.some((s) => s.type === 'remove') && <p>{t('wf.cutoutNote')}</p>}
            <fieldset className="wf-parameters" disabled={busy}>
              <PosterInput.Provider value={{ file: current, values: rows.get(current) }}>
                {flow.steps.map((step, i) => (
                  <StepFields
                    key={i}
                    step={step}
                    lockMode={!!reference || !!files.length}
                    onChange={(next) =>
                      change({ ...flow, steps: flow.steps.map((s, n) => (n === i ? next : s)) })
                    }
                  />
                ))}
                <Branches flow={flow} change={change} />
              </PosterInput.Provider>
              {keys.length > 0 && (
                <Variables {...{ files, rows, keys, selected, execute }} change={changeRows} />
              )}
              <RunSettings flow={flow} models={models} change={change} />
            </fieldset>
            {check.notice}
            <p>{t('wf.batchOnly')}</p>
            {issue && <p className="wf-warning">{tf('err.workflow.' + issue, issue)}</p>}
            {flow.steps.some((s) => s.type === 'ocr') && <p>{t('wf.svgNote')}</p>}
            {flow.auto && !keys.length && (
              <label className="wf-check">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={manual}
                  onChange={(e) => setManual(e.target.checked)}
                />
                {t('wf.manual')}
              </label>
            )}
          </div>
          <div className="wf-run-actions">
            {busy && !loadingSample && index > 0 && (
              <>
                <small>{t('wf.uploading', { n: index, total: files.length })}</small>
                <progress max={files.length || 1} value={index} aria-label={t('wf.input')} />
              </>
            )}
            {allSteps(flow).some((s) => usesModel(s.type)) ? <Notice flow={flow} /> : <p>{t('wf.onlyRuns')}</p>}
            {queued && <p>{t('wf.queueHint')}</p>}
            {broken >= 0 && !issue && (
              <button className="wf-warning" onClick={() => select(broken)}>
                {t('wf.varRow', { n: broken + 1 })} ·{' '}
                {tf('err.workflow.' + rowProblem(flow, rows.get(files[broken]) || {}), '')}
              </button>
            )}
            {outfit && !reference && <p>{t('err.workflow.reference')}</p>}
            <div className="wf-row">
              <button
                className="button secondary"
                disabled={busy || !ready || !files.length}
                onClick={() => start(files, true)}
              >
                {t('wf.trial')}
              </button>
              <button
                className="button primary"
                disabled={busy || !ready || !files.length}
                onClick={() => start(files)}
              >
                <Icon name="sparkle" size={18} />
                {files.length ? t('wf.start', { count: files.length }) : t('wf.run')}
              </button>
            </div>
          </div>
        </section>
        <div className="wf-stage">
          <section className="wf-panel wf-materials" {...dropZone('batch')}>
            {!manual && <p className="wf-warning">{t(outfit ? 'wf.autoPair' : 'wf.autoNote')}</p>}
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
            {current ? (
              <>
                {flow.branches && (
                  <div className="wf-switch wf-paths">
                    {[t('wf.main'), ...flow.branches.map((b) => b.name)].map((name, i) => (
                      <button key={i} aria-pressed={previewPath === i} onClick={() => choose(i)}>
                        {name}
                      </button>
                    ))}
                  </div>
                )}
                <LocalStage
                  file={current}
                  flow={{
                    ...flow,
                    ...path,
                    branches: undefined,
                    steps: substitute(path.steps, rows.get(current) || {}),
                  }}
                  paused={busy || !!issue || !!rowProblem(flow, rows.get(current) || {})}
                />
                <BatchGrid
                  files={files}
                  current={current}
                  busy={busy}
                  add={() => input.current?.click()}
                  view={select}
                  change={(next) => {
                    select(
                      next.includes(current)
                        ? next.indexOf(current)
                        : Math.max(0, Math.min(selected, next.length - 1)),
                    );
                    setFiles(next);
                  }}
                />
                {dragging === 'batch' && <div className="wf-drop-message">{t('wf.release')}</div>}
              </>
            ) : (
              <>
                {!outfit && (
                  <h2>
                    <Icon name="image" />
                    {t('wf.input')}
                  </h2>
                )}
                <button className="wf-drop" disabled={busy} onClick={() => input.current?.click()}>
                  <span className="wf-drop-icon">
                    <Icon name="gallery" size={26} />
                  </span>
                  <strong>{t(dragging === 'batch' ? 'wf.release' : 'wf.pick')}</strong>
                  <small>{t('wf.limits')}</small>
                </button>
                {example && !reference && (
                  <div className="wf-sample">
                    <div className="wf-row">
                      <h2>{t('wf.effect')}</h2>
                      <button className="button secondary" onClick={loadSample} disabled={busy}>
                        <Icon name="image" />
                        {t(loadingSample ? 'wf.sampleLoading' : 'wf.useSample')}
                      </button>
                    </div>
                    <WorkflowPreview steps={flow.steps} />
                    <p>{t('wf.sampleHint')}</p>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}
