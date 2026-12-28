import { useState } from 'react';
import type { Shop } from '../../server/workflows/catalog.mjs';
import { workflowApi } from '../api';
import { Icon } from '../Icon';
import { translate, useLanguage, type Language } from '../i18n';
import type { WorkflowStep, WorkflowSummary } from '../types';
import { PosterArt } from './PosterArt';
import { WorkflowSymbol } from './WorkflowSymbol';

type Example =
  | Shop
  | 'resize'
  | 'editable'
  | 'restore'
  | 'outline'
  | 'style'
  | 'enhance'
  | 'line'
  | 'logo'
  | 'mono'
  | 'sizes';
export const asset = (name: string) =>
  name === 'logo' ? '/icons/icon-512.png' : new URL(`./examples/${name}.webp`, import.meta.url).href;

// Infer examples from the operation, including when the user switches product modes.
export function exampleFor(steps: WorkflowStep[]): Example | undefined {
  const [first, second, third] = steps;
  if (!first) return;
  if (
    first.type === 'prompt' &&
    ![translate('zh', 'wf.style'), translate('en', 'wf.style')].includes(first.value)
  )
    return;
  if (
    steps.length === 3 &&
    first.type === 'remove' &&
    second.type === 'square' &&
    third.type === 'background' &&
    third.value === 'white'
  )
    return 'white';
  if (steps.length === 2) {
    if (first.type === 'ocr' && second.type === 'vector' && second.value !== 'ink') return 'editable';
    if (first.type === 'prompt' && second.type === 'resize') return 'style';
    if (first.type === 'colorize' && first.value === 'photo_to_lineart' && second.type === 'vector')
      return 'outline';
    if (first.type === 'colorize' && ['natural', 'vintage'].includes(first.value) && second.type === 'enhance')
      return 'restore';
  }
  if (steps.length !== 1) return;
  switch (first.type) {
    case 'grayscale':
      return 'mono';
    case 'fit':
      return 'sizes';
    case 'vector':
      return first.value === 'logo' ? 'logo' : undefined;
    case 'product':
      return first.value === 'scene' ? 'scene' : 'studio';
    case 'poster':
    case 'outfit':
    case 'resize':
    case 'enhance':
      return first.type;
    case 'remove':
      return 'cutout';
    case 'prompt':
      return 'style';
    case 'ocr':
      return 'editable';
    case 'colorize':
      if (first.value === 'photo_to_lineart') return 'outline';
      return first.value === 'lineart_colorize' ? 'line' : 'restore';
  }
}

const inputs: Record<string, string> = { line: 'outline-after', mono: 'mountain', sizes: 'mountain' };
export async function sampleFiles(example: Example, fixedModel: boolean, error: string) {
  const read = async (name: string) => {
    const response = await fetch(asset(name));
    const blob = await response.blob();
    if (!response.ok || !['image/png', 'image/webp', 'application/octet-stream'].includes(blob.type))
      throw new Error(error);
    return name === 'logo'
      ? new File([blob], 'logo.png', { type: 'image/png' })
      : new File([blob], name + '.webp', { type: 'image/webp' });
  };
  if (example === 'resize') return [await read('mountain')];
  if (example !== 'outfit') return [await read(inputs[example] || example)];
  return Promise.all((fixedModel ? ['garment', 'outfit'] : ['outfit', 'garment']).map(read));
}

export function runImages(run: WorkflowSummary) {
  if (!run.preview) return;
  const { index, step, ext } = run.preview;
  const path = workflowApi.resultPath(run.id) + '/files/' + index;
  return { before: path + '/0/png?thumb', after: path + '/' + step + '/' + ext + '?thumb' };
}

function exampleImages(example: Example, language: Language) {
  const before = asset(inputs[example] || example);
  if (example === 'logo') return { before, after: '/app-icon.svg' };
  if (inputs[example]) return { before, after: example === 'line' ? asset('outline') : before };
  const after =
    example === 'poster'
      ? asset('poster-' + language)
      : example === 'editable' || example === 'resize'
        ? before
        : asset(example + '-after');
  return { before, after };
}

export function WorkflowPreview({
  steps,
  run,
  outputs,
}: {
  steps: WorkflowStep[];
  run?: WorkflowSummary;
  outputs?: string[];
}) {
  const { language, t } = useLanguage();
  const [failed, setFailed] = useState<string>();
  const actual = run && runImages(run);
  const example = !actual && exampleFor(steps);
  const pair = actual || (example && exampleImages(example, language));
  if (!pair || failed === pair.after)
    return (
      <div className="wf-diagram" aria-hidden="true">
        {steps.slice(0, 3).map(({ type }, i) => (
          <WorkflowSymbol type={type} key={i} />
        ))}
        {steps.length > 3 && <b>+{steps.length - 3}</b>}
      </div>
    );

  const fail = () => setFailed(pair.after);
  const resizing = example === 'resize' && steps[0].value === '1024';
  return (
    <div className={'wf-comparison ' + (actual ? 'wf-actual' : 'wf-demo-' + example)}>
      <div>
        <img src={pair.before} alt="" loading="lazy" onError={fail} />
        {example === 'outfit' && (
          <img className="wf-garment" src={asset('garment')} alt="" loading="lazy" onError={fail} />
        )}
        <span>{resizing ? '1600 px' : t('wf.source')}</span>
      </div>
      <div>
        {!actual && steps[0].layout ? (
          <PosterArt layout={steps[0].layout} product={pair.before} />
        ) : (
          <img src={pair.after} alt="" loading="lazy" onError={fail} />
        )}
        {example === 'editable' && <i aria-hidden="true" />}
        {!!outputs?.length && !actual && (
          <div className="wf-output-list">
            {outputs.map((v, i) => (
              <em key={i}>{v}</em>
            ))}
          </div>
        )}
        <span>
          {example === 'logo' ? 'SVG' : resizing ? '1024 px' : t(actual ? 'wf.lastResult' : 'wf.effect')}
        </span>
      </div>
      <b>
        <Icon name="left" size={18} strokeWidth={2.2} />
      </b>
    </div>
  );
}
