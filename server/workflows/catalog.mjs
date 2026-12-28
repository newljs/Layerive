// Pure data and validation shared with the editor. No user-supplied code or endpoints.
export const nodes = {
  resize: { choices: { 1024: '1024 px', 1600: '1600 px', 2048: '2048 px', 4096: '4096 px' } },
  fit: { choices: { '1080x1440': '3:4', '1080x1920': '9:16', '1920x1080': '16:9', '1080x1080': '1:1' } },
  square: { choices: { 1024: '1024 × 1024', 1600: '1600 × 1600', 2048: '2048 × 2048' } },
  background: { choices: { white: '', gray: '', black: '' } },
  rotate: { choices: { 90: '90°', 180: '180°', 270: '270°' } },
  grayscale: { choices: {} },
  poster: { choices: { coral: '', forest: '', night: '' } },
  outfit: { image: true, vision: true, choices: { model: '', garment: '' } },
  product: { image: true, choices: { studio: '', scene: '', outdoor: '', holiday: '' } },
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
// Pango on Windows can resolve all generic families to one face. Use the
// same allowlisted fallback lists in the SVG editor and the local renderer.
export const posterFonts = {
  sans: 'Arial,Microsoft YaHei,PingFang SC,Noto Sans CJK SC,sans-serif',
  serif: 'Times New Roman,SimSun,Songti SC,Noto Serif CJK SC,serif',
  monospace: 'Courier New,Menlo,DejaVu Sans Mono,Noto Sans Mono CJK SC,SimSun,monospace',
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
  { steps: ['enhance'], format: 'png' },
  { steps: ['colorize'], values: ['lineart_colorize'], format: 'png' },
  { steps: ['vector'], values: ['logo'], format: 'svg+png' },
  { steps: ['grayscale'], format: 'jpeg' },
  { steps: ['fit'], values: ['1080x1080'], format: 'jpeg', extra: 'sizes' },
  { steps: ['product'], values: ['studio'], format: 'jpeg', extra: 'scenes' },
  { steps: ['remove', 'square', 'background'], format: 'jpeg', extra: 'pack' },
  { steps: ['poster'], format: 'jpeg', extra: 'prices' },
];
export const issues = {
  branches: '最多 3 个附加分支，请检查分支名称、起点、步骤和格式',
  variables: '请检查变量名及每张图片的变量值',
  layout: '请检查自由排版的画布、底图、商品和文字框，每行文字最多 100 字',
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
const line = (text, max) => typeof text === 'string' && text.length <= max && !/[\x00-\x1f\x7f]/.test(text);
export function posterSize(width, height) {
  return (
    [width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 8192) && width * height <= 40_000_000
  );
}

// Bottom to top. Index zero is the product, positive indices refer to texts[i - 1].
export function posterOrder(layout) {
  return layout.order ?? Array.from({ length: layout.texts.length + 1 }, (_, i) => i);
}

function validLayout(layout) {
  if (!layout || !posterSize(layout.width, layout.height)) return false;
  const { background, color, photo, fit, texts, width, height } = layout;
  const hex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
  const box = (b) =>
    b &&
    (b.hidden === undefined || typeof b.hidden === 'boolean') &&
    (b.locked === undefined || typeof b.locked === 'boolean') &&
    [b.x, b.y, b.w, b.h].every(Number.isInteger) &&
    b.x >= 0 &&
    b.y >= 0 &&
    b.w > 0 &&
    b.h > 0 &&
    b.x + b.w <= width &&
    b.y + b.h <= height;
  return (
    (background === undefined ||
      (typeof background?.id === 'string' &&
        /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(background.id) &&
        Number.isSafeInteger(background.size) &&
        background.size > 0)) &&
    hex(color) &&
    box(photo) &&
    ['contain', 'cover'].includes(fit) &&
    Array.isArray(texts) &&
    texts.length <= 8 &&
    (layout.order === undefined ||
      (Array.isArray(layout.order) &&
        layout.order.length === texts.length + 1 &&
        new Set(layout.order).size === layout.order.length &&
        layout.order.every((n) => Number.isInteger(n) && n >= 0 && n <= texts.length))) &&
    texts.every(
      (t) =>
        box(t) &&
        line(t.text, 100) &&
        hex(t.color) &&
        typeof t.bold === 'boolean' &&
        (t.font === undefined || (typeof t.font === 'string' && Object.hasOwn(posterFonts, t.font))) &&
        (t.fontSize === undefined || (Number.isInteger(t.fontSize) && t.fontSize >= 1 && t.fontSize <= 512)) &&
        (t.tracking === undefined || (Number.isInteger(t.tracking) && t.tracking >= 0 && t.tracking <= 50)) &&
        ['left', 'center', 'right'].includes(t.align),
    )
  );
}

function linearProblem(flow) {
  if (typeof flow?.name !== 'string' || !flow.name.trim() || flow.name.length > 50) return 'name';
  if (!Array.isArray(flow.steps) || !flow.steps.length || flow.steps.length > 10) return 'count';
  if (!formats.includes(flow.format)) return 'invalid';
  for (const [index, step] of flow.steps.entries()) {
    if (typeof step?.type !== 'string' || !Object.hasOwn(nodes, step.type) || typeof step.value !== 'string')
      return 'invalid';
    if (step.type === 'poster' && step.value === 'custom') {
      if (!validLayout(step.layout)) return 'layout';
      continue;
    }
    if (step.layout !== undefined) return 'layout';
    if (step.type === 'poster') {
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
    } else if (Object.keys(choices).length ? !Object.hasOwn(choices, step.value) : step.value !== '')
      return 'invalid';
    if (step.type === 'ocr' && flow.steps[index + 1]?.type !== 'vector') return 'ocr';
    if (step.type === 'vector' && index !== flow.steps.length - 1) return 'vector';
  }
  if (flow.format.startsWith('svg') !== (flow.steps.at(-1).type === 'vector')) return 'vector';
  return null;
}

// Extra outputs share a prefix of the main path, then run their own steps.
export function pathFor(flow, branch = 0) {
  if (!branch) return { steps: flow.steps, format: flow.format };
  const { from, steps, format } = flow.branches[branch - 1];
  return { steps: [...flow.steps.slice(0, from), ...steps], format };
}
// Keep the last surviving shared step as the anchor. Deletion must never
// silently pull a later operation into a branch.
export function rebaseBranches(flow, steps) {
  return flow.branches?.map((branch) => {
    const anchor = flow.steps.slice(0, branch.from).findLast((s) => steps.includes(s));
    return { ...branch, from: anchor ? steps.indexOf(anchor) + 1 : 0 };
  });
}

export function trialSpec(flow, skip) {
  const keep = (path) => {
    const steps = path.steps.filter((s) => !skip.has(s));
    const format = steps.at(-1)?.type !== 'vector' && path.format.startsWith('svg') ? 'png' : path.format;
    return { ...path, steps, format };
  };
  const main = keep(flow);
  const branches = rebaseBranches(flow, main.steps)
    ?.filter((b) => !b.steps.length || b.steps.some((s) => !skip.has(s)))
    .map(keep);
  return { ...main, branches: branches?.length ? branches : undefined };
}

export function blockedByMain(run, index) {
  const item = run.items[index];
  if (!item?.branch) return false;
  const from = run.flow.branches[item.branch - 1].from;
  return run.items[index - item.branch].files.length <= from;
}

export function allSteps(flow) {
  return flow.steps.concat(...(flow.branches || []).map((b) => b.steps));
}
const token = /\{\{\s*([\p{L}\p{N}_-]{1,32})\s*\}\}/gu;
function mapCopy(step, transform) {
  const next = { ...step };
  if (step.layout) {
    next.layout = {
      ...step.layout,
      texts: step.layout.texts.map((t) => t.hidden ? t : { ...t, text: transform(t.text) }),
    };
    return next;
  }
  const fields = { poster: ['headline', 'subtitle'], prompt: ['value'], product: ['instruction'] };
  for (const field of fields[step.type] || [])
    if (typeof step[field] === 'string') next[field] = transform(step[field]);
  return next;
}
export function variables(flow) {
  const keys = new Set();
  for (const step of allSteps(flow))
    mapCopy(step, (text) => {
      for (const match of text.matchAll(token)) keys.add(match[1]);
      return text;
    });
  return [...keys];
}
export function substitute(steps, row) {
  return steps.map((step) =>
    mapCopy(step, (text) => text.replace(token, (_, key) => (Object.hasOwn(row, key) ? row[key] : ''))),
  );
}
export function rowProblem(flow, row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return 'variables';
  const keys = variables(flow);
  if (
    keys.some(
      (k) => !Object.hasOwn(row, k) || typeof row[k] !== 'string' || !row[k].trim() || row[k].length > 1000,
    )
  )
    return 'variables';
  for (let i = 0; i <= (flow.branches?.length || 0); i++) {
    const { steps, format } = pathFor(flow, i);
    const issue = linearProblem({ name: flow.name, steps: substitute(steps, row), format });
    if (issue) return issue;
  }
  return null;
}
export function problem(flow) {
  const issue = linearProblem(flow);
  if (issue) return issue;
  if (flow.branches !== undefined) {
    if (!Array.isArray(flow.branches) || flow.branches.length > 3) return 'branches';
    for (const [i, b] of flow.branches.entries()) {
      if (
        !Number.isInteger(b?.from) ||
        b.from < 0 ||
        b.from > flow.steps.length ||
        typeof b.name !== 'string' ||
        !b.name.trim() ||
        b.name.length > 32 ||
        !Array.isArray(b.steps) ||
        !b.steps.length ||
        b.steps.some((s) => s?.type === 'outfit') ||
        ['vector', 'ocr'].includes(flow.steps[b.from - 1]?.type) ||
        linearProblem({ name: b.name, ...pathFor(flow, i + 1) })
      )
        return 'branches';
    }
  }
  if (variables(flow).length > 20) return 'variables';
  return null;
}
