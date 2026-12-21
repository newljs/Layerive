import { useState, useRef } from 'react';
import { api, workflowApi } from '../api';
import type { Project, WorkflowRun } from '../types';
import { useLanguage } from '../i18n';
import { Icon } from '../Icon';

export function ProjectSave({
  run,
  index,
  notify,
}: {
  run: WorkflowRun;
  index?: number;
  notify: (message: string, kind?: 'success' | 'error') => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [projects, list] = useState<Project[]>([]);
  const [project, choose] = useState('');
  const [name, rename] = useState(run.flow.name);
  const [all, selectAll] = useState(false);
  const [saving, save] = useState(false);
  const [error, setError] = useState('');
  const { t } = useLanguage();
  const open = async () => {
    choose('');
    selectAll(index === undefined);
    setError('');
    list([]);
    dialog.current?.showModal();
    try {
      list((await api.listProjects()).projects);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const submit = async () => {
    if (saving) return;
    save(true);
    setError('');
    try {
      const result = await workflowApi.project(
        run.id,
        all || index === undefined ? 'all' : index,
        project,
        name,
      );
      dialog.current?.close();
      notify(t('wf.projectSaved', { n: result.count }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      save(false);
    }
  };
  return (
    <>
      <button className="button primary" onClick={open}>
        <Icon name="plus" />
        {t('wf.project')}
      </button>
      <dialog
        className="wf-save"
        ref={dialog}
        onCancel={(e) => {
          if (saving) e.preventDefault();
        }}
      >
        <div className="wf-row">
          <h2 className="wf-flex">{t('wf.project')}</h2>
          <button aria-label={t('wf.close')} disabled={saving} onClick={() => dialog.current?.close()}>
            <Icon name="close" />
          </button>
        </div>
        <fieldset disabled={saving}>
          <select aria-label={t('wf.project')} value={project} onChange={(e) => choose(e.target.value)}>
            <option value="">{t('wf.createProject')}</option>
            {projects.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {!project && (
            <label>
              {t('wf.projectName')}
              <input value={name} maxLength={80} onChange={(e) => rename(e.target.value)} />
            </label>
          )}
          <select
            aria-label={t('wf.output')}
            value={all ? 'all' : 'one'}
            onChange={(e) => selectAll(e.target.value === 'all')}
          >
            {index !== undefined && (
              <option value="one">
                {t('wf.thisResult')} · {run.items[index].name}
              </option>
            )}
            <option value="all">
              {t('wf.allResults')} · {run.completed}
            </option>
          </select>
          <p>{t('wf.projectHint')}</p>
          {error && (
            <p role="alert" className="wf-warning">
              {error}
            </p>
          )}
          <button className="button primary" disabled={!project && !name.trim()} onClick={submit}>
            {t('wf.project')}
          </button>
        </fieldset>
      </dialog>
    </>
  );
}
