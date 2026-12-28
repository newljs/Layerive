import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { readZip } from '../zip.mjs';
import {
  allSteps,
  blockedByMain,
  posterSize,
  pathFor,
  variables,
  substitute,
  rowProblem,
  issues,
} from './catalog.mjs';
import { saveResults } from './project.mjs';
import sharp from 'sharp';
import { workflowThumbnail } from '../thumbnails.mjs';
import { db, uid, now } from '../db.mjs';
import { body, httpError } from '../http-request.mjs';
import { withArchiveTransfer, streamZipResponse } from '../archives.mjs';
import { processStep, resolveModels, previewSteps } from './processing.mjs';
import {
  initWorkflows,
  checkedSpec,
  posterPath,
  storePoster,
  spec,
  persist,
  loadRun,
  assetPath,
  sourcePath,
  storeFile,
  removeRun,
  runSummaries,
  historyRevision,
  invalidateHistory,
  summary,
  publicRun,
} from './storage.mjs';

const conflict = () => httpError(409, 'workflow.busy', '任务状态已改变或正在处理，请刷新后重试');
const invalid = () => httpError(400, 'workflow.invalid', '步骤或参数无效');
const extensions = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };

const width = (flow) => (flow.branches?.length || 0) + 1;
function filename(item, index, ext) {
  const name = Array.from(item.name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]/gu, '_'))
    .slice(0, 80)
    .join('');
  return String(index + 1).padStart(2, '0') + '-' + name + '-layerive.' + ext;
}

function outputs(flow) {
  return flow.format === 'svg+png' ? ['svg', 'png'] : [flow.format];
}

async function inputBytes(input) {
  if (!input.source) return normalizeInput(input.data);
  const { id, index, step } = input.source;
  if (
    typeof id !== 'string' ||
    !Number.isInteger(step) ||
    step < 0 ||
    !((index === 'reference' && step === 0) || (Number.isInteger(index) && index >= 0))
  )
    throw invalid();
  const source = loadRun(id);
  const asset = index === 'reference' ? source.reference?.png : source.items[index]?.files[step]?.png;
  return readFile(assetPath(source, asset));
}
async function append(run, input) {
  const shared = input.role === 'reference';
  if (input.role !== undefined && !shared) throw invalid();
  if (shared && !run.flow.steps.some((s) => s.type === 'outfit')) throw invalid();
  if (run.status !== 'draft' || (shared ? run.reference : run.items.length >= width(run.flow) * 50))
    throw conflict();
  const keys = variables(run.flow);
  const row = input.values ?? {};
  const issue = !shared && rowProblem(run.flow, row);
  if (issue) throw httpError(400, 'workflow.' + issue, issues[issue]);
  const png = await inputBytes(input);
  const name = String(input.name || 'image').slice(0, 160);
  const file = { png: await storeFile(run, png) };
  if (shared) run.reference = { name, ...file };
  else {
    const values = keys.length ? Object.fromEntries(keys.map((k) => [k, row[k]])) : undefined;
    for (let branch = 0; branch < width(run.flow); branch++)
      run.items.push({ name, status: 'waiting', files: [file], values, ...(branch && { branch }) });
  }
  persist(run);
}

async function normalizeInput(data) {
  const bytes = Buffer.from(
    String(data || '')
      .split(',')
      .at(-1),
    'base64',
  );
  if (!bytes.length || bytes.length > 10 * 1024 * 1024)
    throw httpError(400, 'image.tooLarge', '单张图片不能超过 10 MB');
  return (async () => {
    const image = sharp(bytes, { limitInputPixels: 40_000_000, failOn: 'warning' });
    const meta = await image.metadata();
    if (!['png', 'jpeg', 'webp'].includes(meta.format) || meta.pages > 1) throw invalid();
    return image.autoOrient().png().toBuffer();
  })().catch(() => {
    throw httpError(400, 'image.unreadable', '请选择有效的静态 PNG、JPEG 或 WebP');
  });
}

function runSteps(flow) {
  return flow.format.startsWith('svg') ? flow.steps : [...flow.steps, { type: 'output', value: flow.format }];
}

function errorCode(error) {
  // Only expose stable codes. Model responses and file paths stay out of history.
  if (error.status && /^[a-zA-Z]+\.[a-zA-Z]+$/.test(error.code)) return error.code;
  return error.name === 'TimeoutError' ? 'workflow.timeout' : 'workflow.failed';
}

async function execute(run, models, controller, services) {
  const size = width(run.flow);
  try {
    for (const [i, item] of (run.trial ? run.items.slice(0, size) : run.items).entries()) {
      if (controller.signal.aborted || run.pausing) break;
      if (item.status !== 'waiting') continue;
      item.status = 'running';
      persist(run);
      try {
        const route = pathFor(run.flow, item.branch);
        const steps = runSteps(item.values ? { ...route, steps: substitute(route.steps, item.values) } : route);
        if (item.branch) {
          const from = run.flow.branches[item.branch - 1].from;
          const main = run.items[i - item.branch];
          if (main.files.length <= from) throw httpError(422, 'workflow.prefix', '请先重试主线失败的共用步骤');
          if (item.files.length <= from) item.files = main.files.slice(0, from + 1);
        }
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
          const result = await processStep(
            sourcePath(run, item),
            step,
            item.lines,
            models,
            signal,
            services,
            shared,
          );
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
        if (item.status === 'failed') item.error = errorCode(error);
        persist(run);
      }
    }
  } finally {
    run.status = controller.signal.aborted
      ? 'canceled'
      : run.pausing
        ? 'paused'
        : run.trial && run.items.length > size
          ? 'trial'
          : run.items.some((i) => i.status === 'failed')
            ? 'partial'
            : 'completed';
    delete run.pausing;
    persist(run);
  }
}

function savedFlows() {
  return db.prepare('SELECT * FROM workflows ORDER BY updated_at DESC').all()
    .map((row) => ({ ...spec(JSON.parse(row.definition)), id: row.id }));
}

// Run snapshots have no template ID. A preview must match the full definition,
// independently of the selected model and automatic start setting.
const signature = (flow) => JSON.stringify([flow.name, flow.steps, flow.format, flow.branches]);

function historyPage(params, queue) {
  const positions = new Map(queue.map((id, i) => [id, i + 1]));
  const rows = runSummaries().map((r) =>
    r.status === 'queued' ? { ...r, position: positions.get(r.id) } : r,
  );
  const library = params.get('view') === 'library';
  if (!library && !params.has('page')) return { runs: rows };

  const counts = { all: rows.length };
  for (const r of rows) counts[r.status] = (counts[r.status] || 0) + 1;
  if (library) {
    const wanted = new Set(savedFlows().map(signature));
    const previews = [];
    for (const r of rows) {
      if (!wanted.size) break;
      if (r.preview && wanted.delete(signature(r.flow))) previews.push(r);
    }
    return { runs: rows.slice(0, 3), previews, counts };
  }

  const status = params.get('status') || 'all';
  const query = (params.get('q') || '').trim().toLowerCase();
  // The client supplies localized status labels so search follows the current UI language.
  const matching = rows.filter((r) => {
    if (status !== 'all' && r.status !== status) return false;
    if (!query) return true;
    const label = params.get('label.' + r.status) || r.status;
    return [r.flow.name, r.flow.format, label].join(' ').toLowerCase().includes(query);
  });
  const rank = (r) => r.status === 'running' ? 0 : (r.position ?? Number.MAX_SAFE_INTEGER);
  matching.sort((a, b) => rank(a) - rank(b));
  const size = 30;
  const pages = Math.max(1, Math.ceil(matching.length / size));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(params.get('page'))) || 1));
  return { runs: matching.slice((page - 1) * size, page * size), counts, page, pages, total: matching.length };
}

export function createWorkflows(services) {
  initWorkflows();
  let active;
  const queue = [];
  const describe = (run) =>
    run.status === 'queued' ? { ...summary(run), position: queue.indexOf(run.id) + 1 } : summary(run);
  const detail = (run) => ({ ...publicRun(run), ...describe(run) });
  let preview;
  async function renderPreview(req, res) {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
    res.once('close', () => controller.abort());
    const input = await body(req);
    const flow = checkedSpec(input?.flow);
    if (flow.branches) throw invalid();
    const vector = flow.format.startsWith('svg');
    // Bound concurrent decodes. Let an aborted preview unwind before replacing it.
    if (preview?.signal.aborted) await preview.job.catch(() => {});
    if (preview || (vector && active)) throw conflict();
    const job = (async () => {
      signal.throwIfAborted();
      const png = await inputBytes(input);
      const bytes = await previewSteps(png, flow, signal);
      signal.throwIfAborted();
      const format = vector ? 'png' : flow.format;
      res.writeHead(200, {
        'Content-Type': extensions[format],
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(bytes);
    })();
    preview = { controller, signal, job, vector };
    try {
      await job;
    } catch (error) {
      if (res.destroyed) return;
      if (error.status) throw error;
      throw httpError(422, 'workflow.preview', '预览失败，请检查图片或参数');
    } finally {
      preview = undefined;
    }
  }
  const locks = new Set();
  function start(run, action, index) {
    if (!run.items.length || services.restoring()) throw conflict();
    if (['start', 'trial'].includes(action)) {
      if (run.status !== 'draft') throw conflict();
      run.trial = action === 'trial' && run.items.length > width(run.flow);
    } else if (action === 'resume') {
      if (!['trial', 'interrupted', 'paused', 'canceled'].includes(run.status)) throw conflict();
      if (run.status === 'trial') run.trial = false;
    } else if (action === 'retry') {
      if (!['trial', 'partial'].includes(run.status)) throw conflict();
      const failed = run.items.filter(
        (item, i) => item.status === 'failed' && (index === undefined || index === i),
      );
      if (!failed.length) throw conflict();
      if (index !== undefined && blockedByMain(run, index)) throw conflict();
      for (const item of failed) {
        item.status = 'waiting';
        delete item.error;
      }
    } else throw invalid();
    run.flow = checkedSpec(run.flow);
    if (run.flow.steps.some((s) => s.type === 'outfit') && !run.reference)
      throw httpError(400, 'workflow.reference', '请上传共用参考图');
    const models = resolveModels(run.flow, services);
    delete run.error;
    run.flow.modelId = models.model?.id || '';
    run.flow.visionModelId = models.vision?.id || '';
    if (active || queue.length) {
      run.status = 'queued';
      persist(run);
      queue.push(run.id);
      return;
    }
    launch(run, models);
  }
  function next() {
    while (!active && queue.length && !services.restoring()) {
      const id = queue.shift();
      const run = loadRun(id);
      if (run.status !== 'queued') continue;
      try {
        launch(run, resolveModels(run.flow, services));
      } catch (error) {
        run.error = errorCode(error);
        run.status = 'interrupted';
        persist(run);
      }
    }
  }
  function launch(run, models) {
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
        next();
      }
    });
  }

  return async function route(req, res, pathname, url) {
    const reply = (payload, status = 200) => services.json(res, status, payload);
    const [, , group, id, action, index, step, ext, ...extra] = pathname.split('/');
    const method = req.method;
    if (group === 'workflows' && id === 'poster-backgrounds') {
      if (method === 'POST' && !action) {
        const png = await normalizeInput((await body(req))?.data);
        const { width, height } = await sharp(png).metadata();
        if (!posterSize(width, height)) throw httpError(400, 'workflow.layout', issues.layout);
        return reply({ background: await storePoster(png), width, height }, 201);
      }
      if (method === 'GET' && action && !index) {
        const bytes = await readFile(posterPath(action)).catch(() => {
          throw httpError(404, 'workflow.background', '海报底图不存在');
        });
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        });
        return res.end(bytes);
      }
      throw invalid();
    }
    if (pathname === '/api/workflows/preview' && method === 'POST') return renderPreview(req, res);
    if (pathname === '/api/workflows/check' && method === 'POST') {
      const flow = checkedSpec(await body(req, 128 * 1024));
      const { model, vision } = resolveModels(flow, services);
      return reply({
        image: model?.name,
        vision: vision?.name,
        pair: allSteps(flow).some((s) => s.type === 'outfit'),
      });
    }
    if (pathname === '/api/workflows/sheet' && method === 'POST') {
      const input = await body(req, 3 * 1024 * 1024);
      try {
        const zip = readZip(Buffer.from(input.data, 'base64'), {
          maxEntries: 160,
          maxEntryBytes: 2_000_000,
          maxTotalBytes: 6_000_000,
        });
        const xml = (file) => zip.get('xl/' + file)?.toString('utf8');
        const sheets = Object.fromEntries(
          [...zip.keys()]
            .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
            .map((k) => [k, zip.get(k).toString('utf8')]),
        );
        return reply({
          sheets,
          book: xml('workbook.xml'),
          rels: xml('_rels/workbook.xml.rels'),
          strings: xml('sharedStrings.xml'),
        });
      } catch {
        throw httpError(400, 'workflow.sheet', '请检查 Excel 文件');
      }
    }
    if (group === 'workflows') {
      if (action || (id && !/^[a-f0-9-]+$/.test(id))) throw invalid();
      if (!id && method === 'GET') {
        return reply({ flows: savedFlows() });
      }
      if (id && method === 'DELETE') {
        db.prepare('DELETE FROM workflows WHERE id=?').run(id);
        invalidateHistory();
        return reply({ ok: true });
      }
      if (method === 'POST' && !action) {
        const flow = checkedSpec(await body(req, 128 * 1024));
        if (id && !db.prepare('SELECT 1 FROM workflows WHERE id=?').get(id)) throw conflict();
        const key = id || uid();
        db.prepare('INSERT OR REPLACE INTO workflows VALUES (?,?,?)').run(key, JSON.stringify(flow), now());
        invalidateHistory();
        return reply({ ...flow, id: key }, id ? 200 : 201);
      }
      throw invalid();
    }
    if (!id && method === 'GET') {
      // Skip summary scans and JSON serialization while a long step is still running.
      const tag = '"' + createHash('sha256').update(historyRevision + url.search).digest('hex') + '"';
      res.setHeader('ETag', tag);
      res.setHeader('Cache-Control', 'private, no-cache');
      if (req.headers['if-none-match'] === tag) {
        res.writeHead(304);
        return res.end();
      }
      return reply(historyPage(url.searchParams, queue));
    }
    if (!id && method === 'POST') {
      const flow = checkedSpec(await body(req, 128 * 1024));
      resolveModels(flow, services);
      const run = { id: uid(), flow, status: 'draft', items: [] };
      persist(run);
      return reply(detail(run), 201);
    }
    const run = loadRun(id);
    if (method === 'GET' && !action) return reply(detail(run));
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
        const thumb = await workflowThumbnail(absolute);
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
                "attachment; filename*=UTF-8''" +
                encodeURIComponent(filename(item, sharedFile ? 0 : +index, ext)),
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
            ? outputs(pathFor(run.flow, item.branch)).map((format) => ({
                name:
                  (run.flow.branches ? (item.branch ? 'branch-' + item.branch : 'main') + '/' : '') +
                  filename(item, i, format),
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
        if (active?.run.id === id || run.status === 'queued') throw conflict();
        await removeRun(run);
        return reply({ ok: true });
      }
      if (method !== 'POST') throw invalid();
      if (action === 'project') {
        if (run.status === 'running' || run.status === 'queued') throw conflict();
        return reply(await saveResults(run, await body(req, 4096), services));
      }
      if (action === 'inputs') await append(run, await body(req));
      else if (action === 'pause' || action === 'cancel') {
        const pending = queue.indexOf(id);
        if (pending >= 0 && action === 'cancel') {
          queue.splice(pending, 1);
          run.status = 'canceled';
          persist(run);
          return reply(detail(run));
        }
        if (active?.run.id !== id) throw conflict();
        if (action === 'pause') {
          active.run.pausing = true;
          persist(active.run);
        } else active.controller.abort();
        return reply(publicRun(active.run));
      } else {
        const input = await body(req, 1024);
        if (preview?.vector) {
          preview.controller.abort();
          await preview.job.catch(() => {});
        }
        const fresh = loadRun(id);
        start(fresh, action, input.index);
        return reply(detail(fresh));
      }
      return reply(publicRun(run));
    } finally {
      locks.delete(id);
    }
  };
}
