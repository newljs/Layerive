import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { api, type TrashedProject } from '../api';
import { Icon } from '../Icon';
import { useConfirm } from '../ConfirmDialog';
import { useLanguage } from '../i18n';

type Props = {
  children: ReactNode;
  onClose: () => void;
  onRefreshProjects: () => Promise<void>;
  notify: (message: string, kind?: 'success' | 'error') => void;
};

export default function DataDialog({ children, onClose, onRefreshProjects, notify }: Props) {
  const { language, t } = useLanguage();
  const confirm = useConfirm();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const restoreRef = useRef<HTMLInputElement>(null);
  const [trash, setTrash] = useState<TrashedProject[] | null>(null);
  const [trashLoading, setTrashLoading] = useState(false);
  const [trashPending, setTrashPending] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const locale = language === 'zh' ? 'zh-CN' : 'en-US';
  const formatUpdated = (value: string) => new Intl.DateTimeFormat(locale, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value));

  async function restore(file: File) {
    try {
      await confirm({
        title: t('home.restoreTitle'),
        message: t('home.restoreConfirm'),
        detail: t('confirm.backupFile', { name: file.name }),
        confirmLabel: t('confirm.restore'),
        icon: 'data',
        onConfirm: async () => {
          setRestoring(true);
          try {
            await api.restoreBackup(file);
            notify(t('home.restoreDone'), 'success');
            onClose();
            window.setTimeout(() => window.location.reload(), 2500);
          } finally { setRestoring(false); }
        },
      });
    } finally {
      if (restoreRef.current) restoreRef.current.value = '';
    }
  }

  async function loadTrash() {
    setTrashLoading(true);
    try { setTrash((await api.listTrashedProjects()).projects); }
    catch (error) { notify((error as Error).message, 'error'); }
    finally { setTrashLoading(false); }
  }

  async function updateTrash(project: TrashedProject, permanently: boolean) {
    setTrashPending(project.id);
    try {
      if (permanently) await api.purgeProject(project.id);
      else await api.restoreProject(project.id);
      setTrash(current => current?.filter(item => item.id !== project.id) ?? null);
      notify(t(permanently ? 'home.purgeDone' : 'home.restoreProjectDone'));
      if (!permanently) await onRefreshProjects();
    } catch (error) {
      if (permanently) throw error;
      notify((error as Error).message, 'error');
    } finally { setTrashPending(null); }
  }

  const trashSize = new Intl.NumberFormat(locale, {
    style: 'unit', unit: 'megabyte', maximumFractionDigits: 1,
  });

  return (
    <dialog
      ref={dialogRef}
      className="modal-backdrop data-dialog"
      aria-labelledby="data-title"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onMouseDown={event => { if (event.currentTarget === event.target) onClose(); }}
      onPaste={event => event.stopPropagation()}
    >
      <input ref={restoreRef} hidden type="file" accept=".zip" onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) void restore(file);
        event.target.value = '';
      }} />
      <section className="modal-card">
        <div className="modal-heading"><div><p className="eyebrow">DATA</p><h2 id="data-title">{t('home.dataTitle')}</h2></div><button className="icon-button" aria-label={t('common.close')} onClick={onClose}><Icon name="close" size={16} /></button></div>
        <div className="modal-body data-actions">
          <article>
            <h3>{t('home.backupTitle')}</h3>
            <p>{t('home.backupDesc')}</p>
            <button className="button secondary" onClick={() => api.downloadBackup()}>{t('home.backupAction')}</button>
          </article>
          <article>
            <h3>{t('home.restoreTitle')}</h3>
            <p>{t('home.restoreDesc')}</p>
            <button className="button secondary" disabled={restoring} onClick={() => restoreRef.current?.click()}>{restoring ? t('home.restoring') : t('home.restoreAction')}</button>
          </article>
          <article className="trash-section">
            <h3>{t('home.trashTitle')}</h3>
            {trash === null && <button className="button secondary" disabled={trashLoading} onClick={() => void loadTrash()}>
              {t(trashLoading ? 'home.trashLoading' : 'home.trashLoad')}
            </button>}
            {trash?.length === 0 && <p>{t('home.trashEmpty')}</p>}
            {trash?.map(project => <div className="trash-project" key={project.id}>
              <div><strong>{project.name}</strong><p>{formatUpdated(project.deletedAt)} · {trashSize.format(project.bytes / 1_000_000)}</p></div>
              <div className="trash-actions">
                <button className="button secondary" disabled={trashPending !== null} onClick={() => void updateTrash(project, false)}>{t('home.restoreProject')}</button>
                <button className="button secondary danger-hover" disabled={trashPending !== null} onClick={() => void confirm({
                  title: t('home.purgeProject'),
                  message: t('home.purgeConfirm', { name: project.name }),
                  confirmLabel: t('home.purgeProject'),
                  onConfirm: () => updateTrash(project, true),
                })}>{t('home.purgeProject')}</button>
              </div>
            </div>)}
          </article>
        </div>
      </section>
      {children}
    </dialog>
  );
}
