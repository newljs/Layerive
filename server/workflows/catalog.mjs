// Pure data and validation shared with the editor. No user-supplied code or endpoints.
export const nodes = {
  resize: { choices: { 1024: '1024 px', 1600: '1600 px', 2048: '2048 px', 4096: '4096 px' } },
  square: { choices: { 1024: '1024 × 1024', 1600: '1600 × 1600', 2048: '2048 × 2048' } },
  background: { choices: { white: '', gray: '', black: '' } },
  rotate: { choices: { 90: '90°', 180: '180°', 270: '270°' } },
  grayscale: { choices: {} },
  enhance: { image: true, choices: {} },
  remove: { image: true, vision: true, choices: {} },
  colorize: { image: true, vision: true, choices: { natural: '', vintage: '', lineart_colorize: '', photo_to_lineart: '' } },
  prompt: { image: true, choices: {} },
  ocr: { vision: true, choices: {} },
  vector: { choices: { poster: '', auto: '', logo: '', art: '', ink: '' } },
};
export const formats = ['png', 'jpeg', 'webp', 'svg', 'svg+png'];
export const templates = [
  { steps: ['resize'], format: 'webp' },
  { steps: ['ocr', 'vector'], format: 'svg+png' },
  { steps: ['remove', 'square', 'background'], format: 'jpeg' },
  { steps: ['colorize', 'enhance'], format: 'png' },
  { steps: ['colorize', 'vector'], values: ['photo_to_lineart', 'ink'], format: 'svg+png' },
  { steps: ['prompt', 'resize'], values: ['', '1600'], format: 'jpeg' },
];
export const issues = {
  name: '请输入 1–50 字的名称',
  count: '请添加 1–10 个步骤',
  invalid: '步骤或参数无效',
  prompt: '请填写改图提示词（最多 1000 字）',
  vector: '转 SVG 只能作为最后一步，且输出须包含 SVG',
  ocr: '文字识别后须直接转 SVG',
};
export function problem(flow) {
  if (typeof flow?.name !== 'string' || !flow.name.trim() || flow.name.length > 50) return 'name';
  if (!Array.isArray(flow.steps) || !flow.steps.length || flow.steps.length > 10) return 'count';
  if (!formats.includes(flow.format)) return 'invalid';
  for (const [index, step] of flow.steps.entries()) {
    if (typeof step?.type !== 'string' || !Object.hasOwn(nodes, step.type) || typeof step.value !== 'string')
      return 'invalid';
    const choices = nodes[step.type].choices;
    if (step.type === 'prompt') {
      if (!step.value.trim() || step.value.length > 1000) return 'prompt';
    } else if (Object.keys(choices).length ? !Object.hasOwn(choices, step.value) : step.value !== '') return 'invalid';
    if (step.type === 'ocr' && flow.steps[index + 1]?.type !== 'vector') return 'ocr';
    if (step.type === 'vector' && index !== flow.steps.length - 1) return 'vector';
  }
  if (flow.format.startsWith('svg') !== (flow.steps.at(-1).type === 'vector')) return 'vector';
  return null;
}
