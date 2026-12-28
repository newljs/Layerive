import path from 'node:path';
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { validateVector } from '../vector.mjs';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { db, DATA_ROOT, now, uid } from '../db.mjs';
import { httpError } from '../http-request.mjs';
import { allSteps, issues, problem, pathFor, rowProblem } from './catalog.mjs';

export const flowRoot = path.join(DATA_ROOT, 'workflows');
export const validId = (value) =>
  typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
const posterRoot = path.join(flowRoot, 'posters');
export function posterPath(id) {
  if (!validId(id)) throw httpError(400, 'workflow.layout', '无效的海报底图');
  return path.join(posterRoot, id);
}

export async function storePoster(png) {
  const id = uid();
  await mkdir(posterRoot, { recursive: true });
  await writeFile(posterPath(id), png, { flag: 'wx' });
  return { id, size: png.length };
}

function backgrounds(flow) {
  return allSteps(flow)
    .map((step) => step.layout?.background)
    .filter(Boolean);
}

// Uploads are immutable. A template and any number of runs can share a file.
// Sweep only at startup so drafts in other windows remain usable during editing.
function sweepPosters() {
  if (!existsSync(posterRoot)) return;
  const unused = new Set(readdirSync(posterRoot).filter(validId));
  if (!unused.size) return;
  for (const { flow } of db
    .prepare(
      "SELECT definition AS flow FROM workflows UNION ALL SELECT json_extract(state,'$.flow') FROM workflow_runs",
    )
    .iterate()) {
    for (const bg of backgrounds(JSON.parse(flow))) unused.delete(bg.id);
  }
  for (const id of unused) {
    try {
      unlinkSync(posterPath(id));
    } catch (err) {
      console.warn('Cannot clear unused poster', err.code);
    }
  }
}

export function checkedSpec(input) {
  const flow = spec(input);
  for (const bg of backgrounds(flow)) {
    const file = statSync(posterPath(bg.id), { throwIfNoEntry: false });
    if (!file?.isFile() || file.size !== bg.size)
      throw httpError(400, 'workflow.background', '海报底图缺失，请重新上传');
  }
  return flow;
}

function cleanLayout({ width, height, color, background, photo, fit, texts, order }) {
  const box = ({ x, y, w, h, locked, hidden }) => ({
    x, y, w, h, ...(locked && { locked }), ...(hidden && { hidden }),
  });
  return {
    width,
    height,
    color,
    ...(background && { background: { id: background.id, size: background.size } }),
    photo: box(photo),
    fit,
    ...(order && { order }),
    texts: texts.map((t) => ({
      ...box(t), text: t.text, color: t.color, align: t.align, bold: t.bold,
      ...(t.font && { font: t.font }),
      ...(t.fontSize && { fontSize: t.fontSize }),
      ...(t.tracking && { tracking: t.tracking }),
    })),
  };
}

export function spec(input) {
  const issue = problem(input);
  if (issue) throw httpError(400, 'workflow.' + issue, issues[issue]);
  const model = (id) => (typeof id === 'string' ? id.slice(0, 200) : '');
  const clean = (steps) =>
    steps.map(({ type, value, headline, subtitle, instruction, layout }) => ({
      type,
      value,
      ...(layout && { layout: cleanLayout(layout) }),
      ...(type === 'poster' && !layout && { headline: headline.trim(), subtitle: subtitle?.trim() || '' }),
      ...(type === 'product' && instruction?.trim() && { instruction: instruction.trim() }),
    }));
  return {
    name: input.name.trim(),
    steps: clean(input.steps),
    ...(input.branches?.length && {
      branches: input.branches.map((b) => ({
        name: b.name.trim(),
        from: b.from,
        format: b.format,
        steps: clean(b.steps),
      })),
    }),
    format: input.format,
    auto: input.auto === true,
    modelId: model(input.modelId),
    visionModelId: model(input.visionModelId),
  };
}

export function initWorkflows() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workflows (id TEXT PRIMARY KEY, definition TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workflow_runs (id TEXT PRIMARY KEY, state TEXT NOT NULL, updated_at TEXT NOT NULL);
  `);
  sweepPosters();
  for (const row of db
    .prepare("SELECT id,state FROM workflow_runs WHERE json_extract(state,'$.status') IN ('running','queued')")
    .all()) {
    const run = JSON.parse(row.state);
    run.status = 'interrupted';
    delete run.pausing;
    for (const item of run.items) if (item.status === 'running') item.status = 'waiting';
    persist(run);
  }
}

// Keep only the public summary, never the file list, OCR output or per-image variables.
// All run writes go through persist/removeRun. Rebuild lazily after a restart or restore.
let summaries;
export let historyRevision = uid();
export function invalidateHistory() {
  historyRevision = uid();
}

export function runSummaries() {
  if (!summaries) {
    const entries = new Map();
    for (const row of db.prepare('SELECT state FROM workflow_runs').iterate()) {
      const run = JSON.parse(row.state);
      entries.set(run.id, summary(run));
    }
    summaries = entries;
  }
  return [...summaries.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}

export function persist(run) {
  run.updatedAt = now();
  db.prepare('INSERT OR REPLACE INTO workflow_runs VALUES (?,?,?)').run(
    run.id,
    JSON.stringify(run),
    run.updatedAt,
  );
  if (summaries) summaries.set(run.id, summary(run));
  invalidateHistory();
}
export function loadRun(id) {
  const row = db.prepare('SELECT state FROM workflow_runs WHERE id=?').get(id);
  if (!row || !validId(id)) throw httpError(404, 'workflow.missing', '运行记录不存在');
  const run = JSON.parse(row.state);
  if (id !== run.id) throw httpError(400, 'workflow.invalid', '运行记录无效');
  return run;
}
export function assetPath(run, asset) {
  if (!validId(run.id) || !validId(asset?.id)) throw httpError(404, 'workflow.missing', '文件不存在');
  return path.join(flowRoot, run.id, asset.id);
}
export async function storeFile(run, bytes) {
  const asset = { id: uid(), size: bytes.length };
  await mkdir(path.join(flowRoot, run.id), { recursive: true });
  await writeFile(assetPath(run, asset), bytes, { flag: 'wx' });
  return asset;
}
export function sourcePath(run, item) {
  const files = item.files.findLast((entry) => entry.png);
  return assetPath(run, files.png);
}

export async function removeRun(run) {
  db.prepare('DELETE FROM workflow_runs WHERE id=?').run(run.id);
  summaries?.delete(run.id);
  invalidateHistory();
  await rm(path.join(flowRoot, run.id), { recursive: true, force: true });
}

export function summary(run) {
  const { id, flow, status, updatedAt, items, trial } = run;
  const index = items.findIndex((item) => item.status === 'done');
  const files = items[index]?.files;
  const ext = files && ['png', 'jpeg', 'webp'].find((key) => files.at(-1)?.[key]);
  return {
    id,
    flow,
    status,
    updatedAt,
    trial: !!trial,
    pausing: !!run.pausing,
    ...(run.error && { error: run.error }),
    count: items.length,
    completed: items.filter((i) => i.status === 'done').length,
    ...(ext && { preview: { index, step: files.length - 1, ext } }),
  };
}

export function publicRun(run) {
  return {
    ...summary(run),
    referenceName: run.reference?.name,
    items: run.items.map(({ name, status, error, files, branch, values }) => ({
      branch,
      values,
      name,
      status,
      error,
      files: files.map((file) => Object.keys(file)),
    })),
  };
}

export function verifyWorkflowAssets(database, root, required) {
  const exists = (name) =>
    database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const checkBackgrounds = (flow) => {
    for (const bg of backgrounds(flow)) required(root, 'data/workflows/', 'posters/' + bg.id, bg.size);
  };
  if (exists('workflows')) {
    for (const row of database.prepare('SELECT id,definition FROM workflows').iterate()) {
      if (!validId(row.id)) throw new Error('Invalid workflow ID');
      checkBackgrounds(spec(JSON.parse(row.definition)));
    }
  }
  if (!exists('workflow_runs')) return;
  for (const row of database.prepare('SELECT id,state FROM workflow_runs').iterate()) {
    const run = JSON.parse(row.state);
    if (!validId(row.id) || run.id !== row.id || !Array.isArray(run.items) || run.items.length > 200)
      throw new Error('Invalid workflow run');
    const flow = spec(run.flow);
    checkBackgrounds(flow);
    const outfit = flow.steps.some((s) => s.type === 'outfit');
    if (run.reference) {
      const { name, png } = run.reference;
      if (
        !outfit ||
        typeof name !== 'string' ||
        !validId(png?.id) ||
        !Number.isSafeInteger(png.size) ||
        png.size <= 0
      )
        throw new Error('Invalid outfit reference');
      required(root, 'data/workflows/', row.id + '/' + png.id, png.size);
    } else if (outfit && run.status !== 'draft') throw new Error('Missing outfit reference');
    const width = 1 + (flow.branches?.length || 0);
    if (run.items.length % width || run.items.length > width * 50) throw new Error('Invalid workflow group');
    if (
      ![
        'draft',
        'queued',
        'running',
        'trial',
        'paused',
        'canceled',
        'interrupted',
        'partial',
        'completed',
      ].includes(run.status)
    )
      throw new Error('Invalid workflow status');
    for (const [n, item] of run.items.entries()) {
      if (
        (item.branch ?? 0) !== n % width ||
        ((item.values !== undefined || width > 1) && rowProblem(flow, item.values ?? {}))
      )
        throw new Error('Invalid workflow row');
      const route = pathFor(flow, item.branch);
      const length = route.steps.length + (route.format.startsWith('svg') ? 1 : 2);
      if (
        typeof item.name !== 'string' ||
        !Array.isArray(item.files) ||
        !item.files[0]?.png ||
        item.files.length > length ||
        !['waiting', 'running', 'failed', 'done'].includes(item.status) ||
        (item.status === 'done' && item.files.length !== length)
      )
        throw new Error('Invalid workflow files');
      for (const [i, files] of item.files.entries()) {
        const expected =
          i === length - 1
            ? route.format.startsWith('svg')
              ? ['svg', 'png']
              : [route.format]
            : route.steps[i - 1]?.type === 'ocr'
              ? []
              : ['png'];
        if (expected.length !== Object.keys(files).length || expected.some((ext) => !files[ext]))
          throw new Error('Invalid workflow checkpoint');
        for (const [ext, asset] of Object.entries(files)) {
          if (
            !['png', 'jpeg', 'webp', 'svg'].includes(ext) ||
            !validId(asset?.id) ||
            !Number.isSafeInteger(asset.size)
          )
            throw new Error('Invalid workflow asset');
          required(root, 'data/workflows/', row.id + '/' + asset.id, asset.size);
          if (ext === 'svg') {
            if (asset.size > 5_000_000) throw new Error('Oversize workflow SVG');
            validateVector(readFileSync(path.join(root, row.id, asset.id), 'utf8'));
          }
        }
      }
    }
  }
}
