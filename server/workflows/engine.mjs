import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { db, uid, now } from '../db.mjs';
import { body, httpError } from '../http-request.mjs';
import { withArchiveTransfer, streamZipResponse } from '../archives.mjs';
import { processStep, resolveModels } from './processing.mjs';
import {
  initWorkflows,
  spec,
  persist,
  loadRun,
  assetPath,
  sourcePath,
  storeFile,
  removeRun,
  summary,
  publicRun,
} from './storage.mjs';

const conflict = () => httpError(409, 'workflow.busy', '任务状态已改变或正在处理，请刷新后重试');
const invalid = () => httpError(400, 'workflow.invalid', '步骤或参数无效');
const extensions = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };

function filename(item, index, ext) {
  const name = Array.from(item.name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]/gu, '_'))
    .slice(0, 80)
    .join('');
  return String(index + 1).padStart(2, '0') + '-' + name + '-layerive.' + ext;
}

function outputs(flow) {
  return flow.format === 'svg+png' ? ['svg', 'png'] : [flow.format];
}

async function append(run, input) {
  const shared = input.role === 'reference';
  if (input.role !== undefined && !shared) throw invalid();
  if (shared && !run.flow.steps.some((s) => s.type === 'outfit')) throw invalid();
  if (run.status !== 'draft' || (shared ? run.reference : run.items.length >= 50)) throw conflict();
  const bytes = Buffer.from(
    String(input.data || '')
      .split(',')
      .at(-1),
    'base64',
  );
  if (!bytes.length || bytes.length > 10 * 1024 * 1024)
    throw httpError(400, 'image.tooLarge', '单张图片不能超过 10 MB');
  const png = await (async () => {
    const image = sharp(bytes, { limitInputPixels: 40_000_000, failOn: 'warning' });
    const meta = await image.metadata();
    if (!['png', 'jpeg', 'webp'].includes(meta.format) || meta.pages > 1) throw invalid();
    return image.autoOrient().png().toBuffer();
  })().catch(() => {
    throw httpError(400, 'image.unreadable', '请选择有效的静态 PNG、JPEG 或 WebP');
  });
  const name = String(input.name || 'image').slice(0, 160);
  const file = { png: await storeFile(run, png) };
  if (shared) run.reference = { name, ...file };
  else run.items.push({ name, status: 'waiting', files: [file] });
  persist(run);
}

function runSteps(flow) {
  return flow.format.startsWith('svg') ? flow.steps : [...flow.steps, { type: 'output', value: flow.format }];
}

async function execute(run, models, controller, services) {
  const steps = runSteps(run.flow);
  try {
    for (const item of run.trial ? run.items.slice(0, 1) : run.items) {
      if (controller.signal.aborted || run.pausing) break;
      if (item.status !== 'waiting') continue;
      item.status = 'running';
      persist(run);
      try {
        while (item.files.length <= steps.length) {
          const step = steps[item.files.length - 1];
          // PNG checkpoints already contain the exact final output.
          if (step.type === 'output' && step.value === 'png') {
            item.files.push(item.files.at(-1));
            item.status = 'done';
            persist(run);
            break;
          }
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300000)]);
          const shared = step.type === 'outfit' ? assetPath(run, run.reference.png) : undefined;
          const result = await processStep(sourcePath(run, item), step, item.lines, models, signal, services, shared);
          signal.throwIfAborted();
          const files = {};
          for (const [ext, bytes] of Object.entries(result)) {
            if (ext !== 'lines') files[ext] = await storeFile(run, bytes);
          }
          signal.throwIfAborted();
          if (result.lines) item.lines = result.lines;
          item.files.push(files);
          if (item.files.length > steps.length) item.status = 'done';
          persist(run);
          if (run.pausing) {
            if (item.status !== 'done') item.status = 'waiting';
            break;
          }
        }
      } catch (error) {
        item.status = controller.signal.aborted ? 'waiting' : 'failed';
        if (item.status === 'failed') {
          // Never persist provider responses, prompts containing secrets, or file paths as errors.
          item.error =
            error.status && /^[a-zA-Z]+\.[a-zA-Z]+$/.test(error.code)
              ? error.code
              : error.name === 'TimeoutError'
                ? 'workflow.timeout'
                : 'workflow.failed';
        }
        persist(run);
      }
    }
  } finally {
    run.status = controller.signal.aborted
      ? 'canceled'
      : run.pausing
        ? 'paused'
        : run.trial && run.items.length > 1
          ? 'trial'
          : run.items.some((i) => i.status === 'failed')
            ? 'partial'
            : 'completed';
    delete run.pausing;
    persist(run);
  }
}

export function createWorkflows(services) {
  initWorkflows();
  let active;
  const locks = new Set();
  function start(run, action, index) {
    if (active || !run.items.length || services.restoring()) throw conflict();
    if (['start', 'trial'].includes(action)) {
      if (run.status !== 'draft') throw conflict();
      run.trial = action === 'trial' && run.items.length > 1;
    } else if (action === 'resume') {
      if (!['trial', 'interrupted', 'paused', 'canceled'].includes(run.status)) throw conflict();
      if (run.status === 'trial') run.trial = false;
    } else if (action === 'retry') {
      if (!['trial', 'partial'].includes(run.status)) throw conflict();
      const failed = run.items.filter((item, i) => item.status === 'failed' && (index === undefined || index === i));
      if (!failed.length) throw conflict();
      for (const item of failed) {
        item.status = 'waiting';
        delete item.error;
      }
    } else throw invalid();
    run.flow = spec(run.flow);
    if (run.flow.steps.some((s) => s.type === 'outfit') && !run.reference)
      throw httpError(400, 'workflow.reference', '请上传共用参考图');
    const models = resolveModels(run.flow, services);
    run.flow.modelId = models.model?.id || '';
    run.flow.visionModelId = models.vision?.id || '';
    run.status = 'running';
    delete run.pausing;
    persist(run);
    const controller = new AbortController();
    active = { run, controller };
    services.trackTask('workflow:' + run.id, controller, null, async () => {
      try {
        await execute(run, models, controller, services);
      } finally {
        active = undefined;
      }
    });
  }

  return async function route(req, res, pathname, url) {
    const reply = (payload, status = 200) => services.json(res, status, payload);
    const [, , group, id, action, index, step, ext, ...extra] = pathname.split('/');
    const method = req.method;
    if (group === 'workflows') {
      if (action || (id && !/^[a-f0-9-]+$/.test(id))) throw invalid();
      if (!id && method === 'GET') {
        const flows = db
          .prepare('SELECT * FROM workflows ORDER BY updated_at DESC')
          .all()
          .map((row) => ({ ...spec(JSON.parse(row.definition)), id: row.id }));
        return reply({ flows });
      }
      if (id && method === 'DELETE') {
        db.prepare('DELETE FROM workflows WHERE id=?').run(id);
        return reply({ ok: true });
      }
      if (method === 'POST' && !action) {
        const flow = spec(await body(req, 128 * 1024));
        if (id && !db.prepare('SELECT 1 FROM workflows WHERE id=?').get(id)) throw conflict();
        const key = id || uid();
        db.prepare('INSERT OR REPLACE INTO workflows VALUES (?,?,?)').run(key, JSON.stringify(flow), now());
        return reply({ ...flow, id: key }, id ? 200 : 201);
      }
      throw invalid();
    }
    if (!id && method === 'GET') {
      const runs = [];
      for (const row of db.prepare('SELECT state FROM workflow_runs ORDER BY updated_at DESC').iterate())
        runs.push(summary(JSON.parse(row.state)));
      return reply({ runs });
    }
    if (!id && method === 'POST') {
      const flow = spec(await body(req, 128 * 1024));
      resolveModels(flow, services);
      const run = { id: uid(), flow, status: 'draft', items: [] };
      persist(run);
      return reply(publicRun(run), 201);
    }
    const run = loadRun(id);
    if (method === 'GET' && !action) return reply(publicRun(run));
    const sharedFile = index === 'reference' && step === '0' && ext === 'png';
    if (
      method === 'GET' &&
      action === 'files' &&
      !extra.length &&
      (sharedFile || /^\d+$/.test(index)) &&
      /^\d+$/.test(step) &&
      Object.hasOwn(extensions, ext)
    ) {
      const item = sharedFile ? run.reference : run.items[+index];
      const asset = sharedFile ? item?.png : item?.files[+step]?.[ext];
      const absolute = assetPath(run, asset);
      if (ext !== 'svg' && url.searchParams.has('thumb')) {
        const thumb = await sharp(absolute)
          .resize(280, 280, { fit: 'inside', withoutEnlargement: true })
          .webp()
          .toBuffer();
        res.writeHead(200, {
          'Content-Type': 'image/webp',
          'Cache-Control': 'private, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(thumb);
      }
      const bytes = await readFile(absolute);
      const download = ext === 'svg' || url.searchParams.has('download');
      res.writeHead(200, {
        'Content-Type': extensions[ext],
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        ...(download
          ? {
              'Content-Disposition':
                "attachment; filename*=UTF-8''" + encodeURIComponent(filename(item, sharedFile ? 0 : +index, ext)),
            }
          : {}),
      });
      return res.end(bytes);
    }
    if (locks.has(id)) throw conflict();
    locks.add(id);
    try {
      if (method === 'GET' && action === 'zip') {
        const entries = run.items.flatMap((item, i) =>
          item.status === 'done'
            ? outputs(run.flow).map((format) => ({
                name: filename(item, i, format),
                absolute: assetPath(run, item.files.at(-1)[format]),
              }))
            : [],
        );
        if (!entries.length) throw conflict();
        return await withArchiveTransfer((dir) =>
          streamZipResponse(res, entries, path.join(dir, 'results.zip'), 'layerive-' + id.slice(0, 8) + '.zip'),
        );
      }
      if (method === 'DELETE' && !action) {
        if (active?.run.id === id) throw conflict();
        await removeRun(run);
        return reply({ ok: true });
      }
      if (method !== 'POST') throw invalid();
      if (action === 'inputs') await append(run, await body(req));
      else if (action === 'pause' || action === 'cancel') {
        if (active?.run.id !== id) throw conflict();
        if (action === 'pause') {
          active.run.pausing = true;
          persist(active.run);
        } else active.controller.abort();
        return reply(publicRun(active.run));
      } else {
        const input = await body(req, 1024);
        start(run, action, input.index);
      }
      return reply(publicRun(run));
    } finally {
      locks.delete(id);
    }
  };
}
