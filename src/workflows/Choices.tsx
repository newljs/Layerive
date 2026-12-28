import { nodes, posterThemes } from '../../server/workflows/catalog.mjs';
import { useLanguage } from '../i18n';
import type { WorkflowStep } from '../types';
import { asset } from './WorkflowPreview';

export function Choices({
  step,
  change,
  locked,
}: {
  step: WorkflowStep;
  change: (value: string) => void;
  locked?: boolean;
}) {
  const { t, tf } = useLanguage();
  const { type, value } = step;
  const choices = nodes[type].choices;
  const images: Record<string, string> = {
    studio: 'studio-after',
    scene: 'scene-after',
    outdoor: 'mountain',
    holiday: 'poster-zh',
    model: 'outfit',
    garment: 'garment',
    natural: 'restore-after',
    vintage: 'restore-after',
    lineart_colorize: 'outline',
    photo_to_lineart: 'outline-after',
    logo: 'logo',
    art: 'style-after',
    ink: 'outline-after',
    auto: 'mountain',
    poster: 'poster-zh',
  };
  const colors: Record<string, string> = { white: '#fff', gray: '#eee', black: '#191919' };
  return (
    <div className="wf-choices" role="group" aria-label={t(`wf.node.${type}`)}>
      <strong>{type === 'poster' ? t('wf.presetColors') : t(`wf.node.${type}`)}</strong>
      <div>
        {Object.keys(choices).map((key) => {
          const theme = posterThemes[key];
          const label = choices[key] || tf('wf.value.' + type + '.' + key, key);
          return (
            <button
              key={key}
              type="button"
              aria-pressed={key === value}
              disabled={locked}
              onClick={() => change(key)}
            >
              {key === 'holiday' ? (
                <i className="wf-holiday" aria-hidden="true">
                  ✧ ✦
                </i>
              ) : type === 'poster' ? (
                <i
                  aria-hidden="true"
                  style={{
                    background: theme.base,
                    color: theme.ink,
                    borderBottom: '5px solid ' + theme.accent,
                  }}
                >
                  Aa
                </i>
              ) : type === 'background' ? (
                <i style={{ background: colors[key] }} />
              ) : type === 'rotate' ? (
                <i aria-hidden="true">
                  <span style={{ transform: 'rotate(' + key + 'deg)' }}>↑</span>
                </i>
              ) : type === 'fit' ? (
                <i>
                  <span
                    style={{
                      aspectRatio: label.replace(':', '/'),
                      height: 26,
                      background: 'currentColor',
                      opacity: 0.65,
                    }}
                  />
                </i>
              ) : images[key] ? (
                <img
                  src={asset(images[key])}
                  alt=""
                  style={{ filter: key === 'vintage' ? 'sepia(0.8)' : undefined }}
                />
              ) : null}
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
