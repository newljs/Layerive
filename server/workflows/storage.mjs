import path from 'node:path';
import { readFileSync } from 'node:fs';
import { validateVector } from '../vector.mjs';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { db, DATA_ROOT, now, uid } from '../db.mjs';
import { httpError } from '../http-request.mjs';
import { issues, problem } from './catalog.mjs';

export const flowRoot = path.join(DATA_ROOT, 'workflows');
export const validId = (value) =>
  typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
export function spec(input) {
  const issue = problem(input);
  if (issue) throw httpError(400, 'workflow.' + issue, issues[issue]);
  const model = (id) => (typeof id === 'string' ? id.slice(0, 200) : '');
  return {
    name: input.name.trim(),
    steps: input.steps.map(({ type, value, headline, subtitle, instruction }) => ({
      type,
      value,
      ...(type === 'poster' && { headline: headline.trim(), subtitle: subtitle?.trim() || '' }),
      ...(type === 'product' && instruction?.trim() && { instruction: instruction.trim() }),
    })),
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
  for (const row of db
    .prepare("SELECT id,state FROM workflow_runs WHERE json_extract(state,'$.status') = 'running'")
    .all()) {
    const run = JSON.parse(row.state);
    run.status = 'interrupted';
    delete run.pausing;
    for (const item of run.items) if (item.status === 'running') item.status = 'waiting';
    persist(run);
  }
}

export function persist(run) {
  run.updatedAt = now();
  db.prepare('INSERT OR REPLACE INTO workflow_runs VALUES (?,?,?)').run(run.id, JSON.stringify(run), run.updatedAt);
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
  await rm(path.join(flowRoot, run.id), { recursive: true, force: true });
}

export function summary(run) {
  const { id, flow, status, updatedAt, items, trial } = run;
  return {
    id,
    flow,
    status,
    updatedAt,
    trial: !!trial,
    pausing: !!run.pausing,
    count: items.length,
    completed: items.filter((i) => i.status === 'done').length,
  };
}

export function publicRun(run) {
  return {
    ...summary(run),
    referenceName: run.reference?.name,
    items: run.items.map(({ name, status, error, files }) => ({
      name,
      status,
      error,
      files: files.map((file) => Object.keys(file)),
    })),
  };
}

export function verifyWorkflowAssets(database, root, required) {
  const exists = (name) => database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  if (exists('workflows')) {
    for (const row of database.prepare('SELECT id,definition FROM workflows').iterate()) {
      if (!validId(row.id)) throw new Error('Invalid workflow ID');
      spec(JSON.parse(row.definition));
    }
  }
  if (!exists('workflow_runs')) return;
  for (const row of database.prepare('SELECT id,state FROM workflow_runs').iterate()) {
    const run = JSON.parse(row.state);
    if (!validId(row.id) || run.id !== row.id || !Array.isArray(run.items) || run.items.length > 50)
      throw new Error('Invalid workflow run');
    const flow = spec(run.flow);
    const outfit = flow.steps.some((s) => s.type === 'outfit');
    if (run.reference) {
      const { name, png } = run.reference;
      if (!outfit || typeof name !== 'string' || !validId(png?.id) || !Number.isSafeInteger(png.size) || png.size <= 0)
        throw new Error('Invalid outfit reference');
      required(root, 'data/workflows/', row.id + '/' + png.id, png.size);
    } else if (outfit && run.status !== 'draft') throw new Error('Missing outfit reference');
    const length = flow.steps.length + (flow.format.startsWith('svg') ? 1 : 2);
    if (
      !['draft', 'running', 'trial', 'paused', 'canceled', 'interrupted', 'partial', 'completed'].includes(run.status)
    )
      throw new Error('Invalid workflow status');
    for (const item of run.items) {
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
            ? flow.format.startsWith('svg')
              ? ['svg', 'png']
              : [flow.format]
            : flow.steps[i - 1]?.type === 'ocr'
              ? []
              : ['png'];
        if (expected.length !== Object.keys(files).length || expected.some((ext) => !files[ext]))
          throw new Error('Invalid workflow checkpoint');
        for (const [ext, asset] of Object.entries(files)) {
          if (!['png', 'jpeg', 'webp', 'svg'].includes(ext) || !validId(asset?.id) || !Number.isSafeInteger(asset.size))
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
