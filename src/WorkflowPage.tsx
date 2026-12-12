import { Component, lazy, Suspense, type ComponentProps } from 'react';
import { useLanguage } from './i18n';

// Keep the fallback in the entry bundle so it still works if an old tab
// points to a workflow chunk removed by a subsequent build.
const retryKey = 'layerive-workflow-reload';
class ImportFailure extends Error {}
const Workflows = lazy(async () => {
  const module = await import('./workflows/Workflows').catch(cause => {
    throw new ImportFailure('Workflow import failed', { cause });
  });
  try { sessionStorage.removeItem(retryKey); } catch { /* storage unavailable */ }
  return module;
});

function Status({ onHome, failed = false }: { onHome: () => void; failed?: boolean }) {
  const { t } = useLanguage();
  return (
    <main className="workflow-status">
      <h1>{t('wf.title')}</h1>
      <p role={failed ? 'alert' : 'status'}>{t(failed ? 'wf.unavailable' : 'wf.loading')}</p>
      <button className="button secondary" onClick={onHome}>{t('wf.home')}</button>
      {failed && <button className="button primary" onClick={() => window.location.reload()}>{t('common.refresh')}</button>}
    </main>
  );
}

export class WorkflowPage extends Component<ComponentProps<typeof Workflows>> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  componentDidCatch(error: Error) {
    // Only a failed module import can trigger a reload. Never reload a
    // mounted editor or a different page because of a render/API error.
    if (!(error instanceof ImportFailure)) return;
    try {
      if (sessionStorage.getItem(retryKey)) return;
      sessionStorage.setItem(retryKey, '1');
      window.location.reload();
    } catch { /* keep the manual recovery actions */ }
  }

  render() {
    const { onHome } = this.props;
    if (this.state.failed) return <Status onHome={onHome} failed />;
    return (
      <Suspense fallback={<Status onHome={onHome} />}>
        <Workflows {...this.props} />
      </Suspense>
    );
  }
}
