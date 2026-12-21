import type { Workflow as Flow, WorkflowStep as Step } from '../types';
import { nodes, type Kind } from '../../server/workflows/catalog.mjs';
import type { IconName } from '../Icon';

export const icons: Record<Kind, IconName> = {
  resize: 'sliders',
  fit: 'grid',
  square: 'grid',
  background: 'layers',
  rotate: 'image',
  grayscale: 'moon',
  poster: 'gallery',
  outfit: 'shirt',
  product: 'box',
  enhance: 'sparkle',
  remove: 'background',
  colorize: 'gem',
  prompt: 'edit',
  ocr: 'eye',
  vector: 'vector',
};
export const emptyFlow: Flow = {
  name: '',
  steps: [],
  format: 'png',
  auto: false,
  modelId: '',
  visionModelId: '',
};
export const usesModel = (type: Kind) => !!(nodes[type].image || nodes[type].vision);
export const makeStep = (type: Kind, value?: string): Step => ({
  type,
  value: value || Object.keys(nodes[type].choices)[0] || '',
});
