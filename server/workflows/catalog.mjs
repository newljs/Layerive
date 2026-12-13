// Pure data and validation shared with the editor. No user-supplied code or endpoints.
export const nodes = {
  resize: { choices: { 1024: '1024 px', 1600: '1600 px', 2048: '2048 px', 4096: '4096 px' } },
  square: { choices: { 1024: '1024 × 1024', 1600: '1600 × 1600', 2048: '2048 × 2048' } },
  background: { choices: { white: '', gray: '', black: '' } },
  rotate: { choices: { 90: '90°', 180: '180°', 270: '270°' } },
  grayscale: { choices: {} },
  poster: { choices: { coral: '', forest: '', night: '' } },
  outfit: { image: true, vision: true, choices: { model: '', garment: '' } },
  product: { image: true, choices: { studio: '', scene: '' } },
  enhance: { image: true, choices: {} },
  remove: { image: true, vision: true, choices: {} },
  colorize: {
    image: true,
    vision: true,
    choices: { natural: '', vintage: '', lineart_colorize: '', photo_to_lineart: '' },
  },
  prompt: { image: true, choices: {} },
  ocr: { vision: true, choices: {} },
  vector: { choices: { poster: '', auto: '', logo: '', art: '', ink: '' } },
};
export const posterThemes = {
  coral: { base: '#ffe7d7', ink: '#9f241e', accent: '#ff643f' },
  forest: { base: '#e2f1e4', ink: '#134b3b', accent: '#46a882' },
  night: { base: '#181c39', ink: '#f5e3be', accent: '#e3ad63' },
};
export const formats = ['png', 'jpeg', 'webp', 'svg', 'svg+png'];
export const templates = [
  { steps: ['resize'], format: 'webp' },
  { steps: ['ocr', 'vector'], format: 'svg+png' },
  { shop: 'white', steps: ['remove', 'square', 'background'], format: 'jpeg' },
  { steps: ['colorize', 'enhance'], format: 'png' },
  { steps: ['colorize', 'vector'], values: ['photo_to_lineart', 'ink'], format: 'svg+png' },
  { steps: ['prompt', 'resize'], values: ['', '1600'], format: 'jpeg' },
  { shop: 'poster', steps: ['poster'], format: 'jpeg' },
  { shop: 'outfit', steps: ['outfit'], format: 'png' },
  { shop: 'cutout', steps: ['remove'], format: 'png' },
  { shop: 'studio', steps: ['product'], values: ['studio'], format: 'jpeg' },
  { shop: 'scene', steps: ['product'], values: ['scene'], format: 'jpeg' },
];
export const issues = {
  poster: '海报标题需 1–24 个字符，副标题最多 48 个字符',
  outfit: '每个工作流只能添加一次模特换衣',
  reference: '请上传一张共用的模特或服装图片',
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
    if (step.type === 'poster') {
      const line = (text, max) => typeof text === 'string' && text.length <= max && !/[\x00-\x1f\x7f]/.test(text);
      if (!line(step.headline, 24) || !step.headline.trim() || !line(step.subtitle ?? '', 48)) return 'poster';
    }
    if (step.type === 'outfit' && flow.steps.slice(0, index).some((s) => s.type === 'outfit')) return 'outfit';
    if (
      step.type === 'product' &&
      step.instruction !== undefined &&
      (typeof step.instruction !== 'string' || step.instruction.length > 1000)
    )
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
