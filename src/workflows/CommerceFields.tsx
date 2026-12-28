import { useLanguage } from '../i18n';
import type { WorkflowStep } from '../types';
import { PosterFields } from './PosterEditor';
import { Choices } from './Choices';
import { posterThemes } from '../../server/workflows/catalog.mjs';

type Props = {
  step: WorkflowStep;
  onChange: (step: WorkflowStep) => void;
  lockMode?: boolean;
};

export function CommerceFields({ step, onChange, lockMode }: Props) {
  const { t } = useLanguage();
  const { type, value } = step;
  if (type !== 'poster' && type !== 'outfit' && type !== 'product') return null;
  const update = (patch: Partial<WorkflowStep>) => onChange({ ...step, ...patch });
  const colors = posterThemes[value];
  return (
    <div className="wf-commerce">
      {type === 'poster' && <PosterFields step={step} onChange={onChange} />}
      {!step.layout && (
        <Choices step={step} change={(value) => update({ value })} locked={lockMode && type === 'outfit'} />
      )}
      {type === 'poster' && !step.layout && (
        <>
          <label>
            {t('wf.headline')}
            <input
              maxLength={24}
              required
              value={step.headline ?? ''}
              onChange={(e) => update({ headline: e.target.value })}
            />
          </label>
          <label>
            {t('wf.subtitle')}
            <input
              maxLength={48}
              value={step.subtitle ?? ''}
              onChange={(e) => update({ subtitle: e.target.value })}
            />
          </label>
          <div className="wf-copy" style={{ background: colors.base, color: colors.ink }} aria-hidden="true">
            <span style={{ color: colors.accent }}>— ✦ —</span>
            <strong>{step.headline}</strong>
            {step.subtitle && <span>{step.subtitle}</span>}
          </div>
          <p>{t('wf.posterNote')}</p>
        </>
      )}
      {type === 'product' && (
        <>
          <label>
            {t('wf.productPrompt')}
            <textarea
              rows={2}
              maxLength={1000}
              placeholder={t('wf.productExample')}
              value={step.instruction ?? ''}
              onChange={(e) => update({ instruction: e.target.value })}
            />
          </label>
          <p>{t('wf.productNote')}</p>
        </>
      )}
      {type === 'outfit' && <p>{t(lockMode ? 'wf.lockMode' : 'wf.outfitNote')}</p>}
    </div>
  );
}
