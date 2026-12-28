import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import sharp from 'sharp';
import { csv, sharedString } from '../src/workflows/sheet.mjs';
import { createZip, readZip } from './zip.mjs';
import { templates, nodes, problem, rebaseBranches, trialSpec } from './workflows/catalog.mjs';

const step = (type, value = '') => ({ type, value });
const local = {
  name: '旋转缩放',
  auto: true,
  steps: [step('rotate', '90'), step('resize', '1024')],
  format: 'webp',
};
test('workflow variable imports preserve quoted rows and never treat a blank XLSX index as zero', () => {
  const pool = ['商品名', '芒果'];
  assert.equal(sharedString(pool, '0'), '商品名');
  assert.equal(sharedString(pool, '1'), '芒果');
  assert.equal(sharedString(pool, '  '), '');
  assert.equal(sharedString(pool, ''), '');
  assert.throws(() => sharedString(pool, '2'));
  assert.throws(() => sharedString(pool, '1e0'));
  assert.deepEqual(csv('商品名,说明\r\n"芒果,青","首行\n""新品"""\r\n桃子,""'), [
    ['商品名', '说明'],
    ['芒果,青', '首行\n"新品"'],
    ['桃子', ''],
  ]);
  assert.throws(() => csv('a"b"'));
  assert.throws(() => csv('"a"b'));
  assert.throws(() => csv('"a'));
  assert.throws(() => csv('a\n'.repeat(51) + 'b'));
});

test('workflow branches follow surviving anchors and trial skips leave the saved workflow intact', () => {
  const [rotate, resize] = local.steps;
  const ai = step('enhance');
  const vector = step('vector', 'logo');
  const flow = {
    ...local,
    steps: [rotate, resize, ai],
    branches: [
      { from: 1, name: 'A', steps: [step('grayscale'), vector], format: 'svg' },
      { from: 2, name: 'B', steps: [step('enhance')], format: 'png' },
    ],
  };
  const original = structuredClone(flow);
  const anchors = (steps) => rebaseBranches(flow, steps).map((b) => b.from);
  assert.deepEqual(anchors([resize, ai]), [0, 1]);
  assert.deepEqual(anchors([rotate, ai]), [1, 1]);
  assert.deepEqual(anchors([resize, rotate, ai]), [2, 1]);
  const skip = new Set([rotate, ai, vector, ...flow.branches[1].steps]);
  const trial = trialSpec(flow, skip);
  assert.equal(problem(trial), null);
  assert.deepEqual(trial.steps, [resize]);
  assert.deepEqual(trial.branches, [{ from: 0, name: 'A', steps: [step('grayscale')], format: 'png' }]);
  skip.add(flow.branches[0].steps[0]);
  assert.equal(trialSpec(flow, skip).branches, undefined);
  assert.deepEqual(flow, original);
});

test('workflow catalog validates combinations and every shipped template', () => {
  for (const spec of templates) {
    const steps = spec.steps.map((type, i) =>
      type === 'poster'
        ? { ...step(type, 'coral'), headline: '新品' }
        : step(type, spec.values?.[i] || (type === 'prompt' ? 'test' : Object.keys(nodes[type].choices)[0])),
    );
    assert.equal(problem({ ...local, format: spec.format, steps }), null);
  }
  assert.equal(problem({ ...local, steps: [step('poster', 'forest')] }), 'poster');
  assert.equal(problem({ ...local, steps: [step('outfit', 'model'), step('outfit', 'garment')] }), 'outfit');
  assert.equal(problem({ ...local, steps: [{ ...step('product', 'scene'), instruction: 12 }] }), 'invalid');
  assert.equal(problem({ ...local, steps: [step('ocr')] }), 'ocr');
  assert.equal(problem({ ...local, steps: [step('vector', 'auto')] }), 'vector');
  assert.equal(problem({ ...local, steps: [step('constructor')] }), 'invalid');
  assert.equal(problem({ ...local, steps: [step('resize', '20')] }), 'invalid');
});

test(
  'isolated workflows: CRUD, trial, AI checkpoints, cancellation, SVG, ZIP and restore',
  { timeout: 60000 },
  async (t) => {
    const root = path.resolve(import.meta.dirname, '..');
    await mkdir(path.join(root, 'work'), { recursive: true });
    const fixture = await mkdtemp(path.join(root, 'work', 'workflow-test-'));
    const config = path.join(fixture, 'config');
    await mkdir(config);
    await writeFile(
      path.join(config, 'models.json'),
      JSON.stringify({ models: [], active_model: '', active_vision_model: '' }),
    );
    const png = await sharp({ create: { width: 96, height: 96, channels: 3, background: '#335577' } })
      .png()
      .toBuffer();
    const square = await sharp(png)
      .extend({ top: 16, bottom: 16, left: 16, right: 16, background: '#00000000' })
      .png()
      .toBuffer();
    let calls = 0,
      failAt = 0,
      block,
      transparent = false;
    let lastEdit,
      lastVision,
      applicable = true;
    const provider = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/v1/images/edits') {
        lastEdit = body;
        calls++;
        if (calls === failAt) {
          res.statusCode = 400;
          return res.end('{"error":{"message":"private test error"}}');
        }
        await block;
        return res.end(
          JSON.stringify({ data: [{ b64_json: (transparent ? square : png).toString('base64') }] }),
        );
      }
      lastVision = body.toString();
      const content = JSON.stringify({
        applicable,
        intent: 'try on',
        edit_prompt: 'colorize',
        keep_subjects: ['product'],
        segments: [{ text: '工作流', color: '#ffffff', rect: { x: 10, y: 10, width: 70, height: 20 } }],
      });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    provider.listen(0, '127.0.0.1');
    await once(provider, 'listening');
    t.after(() => {
      provider.closeAllConnections();
      provider.close();
    });
    let base,
      child,
      logs = '';
    async function boot() {
      logs = '';
      child = spawn(process.execPath, ['server/index.mjs'], {
        cwd: root,
        windowsHide: true,
        env: {
          ...process.env,
          LAYERIVE_ELECTRON: '1',
          LAYERIVE_DATA_ROOT: path.join(fixture, 'data'),
          LAYERIVE_CONFIG_ROOT: config,
          PIXELFLOW_API_PORT: '0',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      for (const stream of [child.stdout, child.stderr])
        stream.on('data', (chunk) => {
          logs += chunk;
        });
      const deadline = Date.now() + 15000;
      while (!/127\.0\.0\.1:\d+/.test(logs) && Date.now() < deadline && child.exitCode === null)
        await sleep(30);
      base = logs.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      assert.ok(base, logs);
      base += '/api';
    }
    t.after(async () => {
      if (child?.exitCode === null) {
        const exit = once(child, 'exit');
        child.kill();
        await exit;
      }
    });
    await boot();
    async function send(route, data, status = 200, method = 'POST') {
      const res = await fetch(
        base + route,
        data === undefined
          ? {}
          : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) },
      );
      const json = await res.json();
      assert.equal(res.status, status, JSON.stringify(json) + ' ' + logs.slice(-600));
      return json;
    }
    async function binary(route) {
      const res = await fetch(base + route);
      assert.equal(res.status, 200, logs);
      return Buffer.from(await res.arrayBuffer());
    }
    const input = { name: '测试.png', data: png.toString('base64') };
    async function draft(flow, count = 1) {
      const { id } = await send('/workflow-runs', flow, 201);
      const route = '/workflow-runs/' + id;
      for (let n = 0; n < count; n++) await send(route + '/inputs', input);
      return route;
    }
    async function finish(route, status = 'completed', action = 'start', data = {}) {
      await send(route + '/' + action, data);
      const deadline = Date.now() + 14000;
      let run;
      do {
        await sleep(40);
        run = await send(route);
      } while (run.status === 'running' && Date.now() < deadline);
      assert.equal(run.status, status, JSON.stringify(run) + ' ' + logs.slice(-600));
      return run;
    }
    await send('/workflows', { ...local, steps: [] }, 400);
    // Previews use the same orientation, step order and output encoder, without creating a run.
    const preview = async (flow, file = input) => {
      const res = await fetch(base + '/workflows/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flow, data: file.data }),
      });
      assert.equal(res.status, 200, res.ok ? '' : await res.text());
      assert.equal(res.headers.get('cache-control'), 'no-store');
      return Buffer.from(await res.arrayBuffer());
    };
    const rectangle = await sharp(png).resize(60, 90).png().toBuffer();
    const rotated = await sharp(await preview(local, { data: rectangle.toString('base64') })).metadata();
    assert.deepEqual([rotated.width, rotated.height, rotated.format], [90, 60, 'webp']);
    const posterFlow = {
      ...local,
      steps: [{ ...step('poster', 'night'), headline: '夏季新品 <A&B>', subtitle: '新品上市' }],
      format: 'jpeg',
    };
    const salePreview = await preview(posterFlow);
    const vectorPreview = await preview({ ...local, steps: [step('vector', 'poster')], format: 'svg' });
    assert.equal((await sharp(vectorPreview).metadata()).format, 'png');
    const background = await preview(
      { ...local, steps: [step('background', 'white'), step('grayscale')], format: 'png' },
      { data: square.toString('base64') },
    );
    const pixels = await sharp(background).removeAlpha().raw().toBuffer();
    assert.deepEqual([...pixels.subarray(0, 3)], [255, 255, 255]);
    const mid = (64 * 128 + 64) * 3;
    assert.equal(pixels[mid], pixels[mid + 2]);
    await send('/workflows/preview', { flow: local, data: 'corrupt' }, 400);
    await send('/workflows/preview', { flow: { ...local, steps: [step('enhance')] }, ...input }, 400);
    await send(
      '/workflows/preview',
      { flow: { ...local, steps: [step('ocr'), step('vector', 'auto')], format: 'svg' }, ...input },
      400,
    );
    assert.equal(calls, 0);
    assert.equal(lastVision, undefined);
    assert.deepEqual((await send('/workflow-runs')).runs, []);
    const saved = await send('/workflows', { ...local, apiKey: 'never store' }, 201);
    assert.equal(saved.apiKey, undefined);
    await send('/workflows/' + saved.id, { ...saved, name: 'copy' });
    assert.equal((await send('/workflows')).flows[0].name, 'copy');
    const batch = await draft(saved, 2);
    assert.equal((await send(batch)).preview, undefined);
    await send(batch + '/inputs', { data: 'corrupt' }, 400);
    await send('/workflows/' + saved.id, {}, 200, 'DELETE');
    const trial = await finish(batch, 'trial', 'trial');
    assert.equal(trial.completed, 1);
    assert.deepEqual(trial.preview, { index: 0, step: 3, ext: 'webp' });
    assert.deepEqual((await send('/workflow-runs')).runs[0].preview, trial.preview);
    await t.test('history pages search all summaries and retain older template previews', async () => {
      const template = await send('/workflows', local, 201);
      const drafts = [];
      for (let n = 0; n < 31; n++) {
        drafts.push(await send('/workflow-runs', { ...local, name: 'Listing ' + n }, 201));
      }
      const library = await send('/workflow-runs?view=library');
      assert.equal(library.runs.length, 3);
      assert.deepEqual(library.previews.map((r) => r.id), [trial.id]);
      const first = await send('/workflow-runs?page=1');
      const last = await send('/workflow-runs?page=2');
      const pageUrl = base + '/workflow-runs?page=1';
      const response = await fetch(pageUrl);
      const tag = response.headers.get('etag');
      assert.ok(tag);
      await response.json();
      const conditional = async (url) => {
        const result = await fetch(url, { headers: { 'If-None-Match': tag } });
        await result.arrayBuffer();
        return result.status;
      };
      assert.equal(await conditional(pageUrl), 304);
      assert.equal(await conditional(pageUrl + '&status=trial'), 200);
      assert.equal(first.counts.all, 32);
      assert.equal(first.counts.draft, 31);
      assert.equal(first.runs.length, 30);
      assert.equal(last.runs.length, 2);
      assert.equal(new Set([...first.runs, ...last.runs].map((r) => r.id)).size, 32);
      assert.equal(last.runs.at(-1).items, undefined);
      const search = await send('/workflow-runs?page=99&q=listing&status=draft');
      assert.equal(search.page, 2);
      assert.equal(search.total, 31);
      assert.equal(search.runs.length, 1);
      const localized = await send('/workflow-runs?page=1&q=试跑&label.trial=试跑');
      assert.deepEqual(localized.runs.map((r) => r.id), [trial.id]);
      for (const row of drafts) await send('/workflow-runs/' + row.id, {}, 200, 'DELETE');
      assert.equal(await conditional(pageUrl), 200);
      assert.equal((await send('/workflow-runs?page=2')).page, 1);
      await send('/workflows/' + template.id, {}, 200, 'DELETE');
      assert.deepEqual((await send('/workflow-runs?view=library')).previews, []);
    });
    assert.equal((await sharp(await binary(batch + '/files/0/3/webp?thumb')).metadata()).format, 'webp');
    assert.equal(trial.items[1].status, 'waiting');
    assert.equal(trial.flow.name, local.name);
    await finish(batch, 'completed', 'resume');
    const files = readZip(await binary(batch + '/zip'));
    assert.equal(files.size, 2);
    assert.equal((await sharp([...files.values()][0]).metadata()).format, 'webp');
    await send(batch + '/start', {}, 409);
    await send(batch + '/files/9/0/png', undefined, 404);
    const sale = await draft(posterFlow, 2);
    await finish(sale);
    const saleBytes = await binary(sale + '/files/1/2/jpeg');
    assert.ok(saleBytes.equals(salePreview));
    const poster = await sharp(saleBytes).metadata();
    assert.deepEqual([poster.width, poster.height, poster.format], [1200, 1600, 'jpeg']);
    await send(sale + '/inputs', { ...input, role: 'reference' }, 400);
    // Custom posters preserve the uploaded orientation, box geometry, alpha and per-row text.
    const backdrop = await sharp({ create: { width: 300, height: 180, channels: 3, background: '#ffcc00' } })
      .png()
      .toBuffer();
    const upload = await send('/workflows/poster-backgrounds', { data: backdrop.toString('base64') }, 201);
    const bgUrl = '/workflows/poster-backgrounds/' + upload.background.id;
    assert.deepEqual([upload.width, upload.height], [300, 180]);
    const bgBytes = await binary(bgUrl);
    assert.equal(bgBytes.length, upload.background.size);
    await send('/workflows/poster-backgrounds', { data: 'bad' }, 400);
    const layout = {
      ...upload,
      color: '#ffffff',
      fit: 'contain',
      photo: { x: 170, y: 30, w: 120, h: 120 },
      texts: [],
    };
    const custom = (layout) => ({
      ...local,
      format: 'png',
      steps: [{ type: 'poster', value: 'custom', layout }],
    });
    const plain = await preview(custom(layout), { data: square.toString('base64') });
    const pixel = async (bytes, left, top) => [
      ...(await sharp(bytes).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()),
    ];
    assert.deepEqual(await pixel(plain, 175, 35), [255, 204, 0]);
    assert.deepEqual(await pixel(plain, 220, 90), [51, 85, 119]);
    const solid = await preview(custom({ ...layout, background: undefined, fit: 'cover' }));
    assert.deepEqual(await pixel(solid, 5, 5), [255, 255, 255]);
    const caption = {
      text: '{{价格}}',
      x: 6,
      y: 70,
      w: 150,
      h: 44,
      align: 'left',
      color: '#001122',
      bold: true,
    };
    const captionFlow = (text) => custom({ ...layout, texts: [{ ...caption, text }] });
    for (const patch of [
      { width: 8193 },
      { height: 0 },
      { background: { ...upload.background, id: '../bad' } },
      { background: { ...upload.background, size: 1 } },
      { photo: { ...layout.photo, x: 200 } },
      { fit: 'fill' },
      { texts: [{ ...caption, color: 'var(--bad)' }] },
      { order: [] },
      { order: [0, 0], texts: [caption] },
      { order: [0, 2], texts: [caption] },
      { photo: { ...layout.photo, locked: 1 } },
      { texts: [{ ...caption, hidden: 'false' }] },
      { texts: [{ ...caption, font: 'file:///font' }] },
      { texts: [{ ...caption, fontSize: 513 }] },
      { texts: [{ ...caption, tracking: -1 }] },
      { texts: Array(9).fill(caption) },
    ]) {
      await send('/workflows', custom({ ...layout, ...patch }), 400);
    }
    await t.test('poster stacking, fonts, hidden variables and locks survive save and local rendering', async () => {
      const label = {
        ...caption, ...layout.photo, text: 'ABC', font: 'serif', tracking: 12,
        fontSize: 18, locked: true, align: 'center',
      };
      const layered = { ...layout, texts: [label, { ...caption, hidden: true }], order: [0, 2, 1] };
      const front = await preview(custom(layered));
      const back = await preview(custom({ ...layered, order: [1, 0, 2] }));
      assert.deepEqual(back, await preview(custom(layout)));
      assert.notDeepEqual(front, back);
      for (const style of [{ tracking: 0 }, { fontSize: 30 }, { font: 'monospace' }]) {
        const changed = custom({ ...layout, texts: [{ ...label, ...style }] });
        assert.notDeepEqual(await preview(changed), front);
      }
      const hidden = await preview(custom({
        ...layout, photo: { ...layout.photo, hidden: true }, texts: [{ ...caption, hidden: true }],
      }));
      assert.deepEqual(await pixel(hidden, 220, 90), [255, 204, 0]);
      const template = await send('/workflows', custom(layered), 201);
      assert.deepEqual(template.steps[0].layout, layered);
      const record = await draft(template);
      await finish(record);
      assert.deepEqual(await binary(record + '/files/0/2/png'), front);
      await send('/workflows/' + template.id, {}, 200, 'DELETE');
    });
    const design = await send('/workflows', captionFlow('{{价格}}'), 201);
    const posters = await draft(design, 0);
    await send('/workflows/' + design.id, {}, 200, 'DELETE');
    await send(posters + '/inputs', input, 400);
    await send(posters + '/inputs', { ...input, values: { 价格: 'x'.repeat(101) } }, 400);
    for (const price of ['<9&8>', '123'])
      await send(posters + '/inputs', { ...input, values: { 价格: price } });
    assert.equal((await finish(posters)).completed, 2);
    const composed = await binary(posters + '/files/0/2/png');
    assert.deepEqual(composed, await preview(captionFlow('<9&8>')));
    assert.notDeepEqual(composed, await binary(posters + '/files/1/2/png'));
    assert.deepEqual(await pixel(composed, 220, 90), [51, 85, 119]);
    const ai = { ...local, steps: [step('prompt', 'fix'), step('enhance')] };
    await send('/workflow-runs', ai, 400);
    const baseUrl = 'http://127.0.0.1:' + provider.address().port + '/v1';
    await send(
      '/models',
      {
        name: 'image',
        model: 'test',
        provider: 'local',
        type: 'image',
        baseUrl,
        capabilities: ['edit_prompt'],
        transparentBackground: true,
      },
      201,
    );
    await send(
      '/models',
      {
        name: 'vision',
        model: 'vision',
        provider: 'local',
        type: 'vision',
        baseUrl,
        apiFormat: 'chat_completions',
      },
      201,
    );
    failAt = 2;
    const retry = await draft(ai, 2);
    const partial = await finish(retry, 'partial');
    assert.deepEqual(partial.preview, { index: 1, step: 3, ext: 'webp' });
    assert.equal(partial.completed, 1, JSON.stringify(partial));
    assert.equal(partial.items[0].files.length, 2);
    assert.ok(!JSON.stringify(partial).includes('private test error'));
    assert.equal(calls, 4);
    await finish(retry, 'completed', 'retry', { index: 0 });
    assert.equal(calls, 5);
    let release;
    block = new Promise((resolve) => {
      release = resolve;
    });
    const paused = await draft(ai);
    await send(paused + '/start', {});
    await send(paused + '/start', {}, 409);
    await send(paused, {}, 409, 'DELETE');
    const temporaryModel = (
      await send(
        '/models',
        {
          name: 'Queue test',
          type: 'image',
          provider: 'local',
          baseUrl,
          model: 'test',
          capabilities: ['edit_prompt'],
        },
        201,
      )
    ).model;
    const changed = await draft({ ...ai, modelId: temporaryModel.id });
    const queued = await draft(local);
    const removed = await draft(local);
    assert.equal((await send(queued + '/start', {})).position, 1);
    assert.equal((await send(removed + '/start', {})).position, 2);
    await send(queued, {}, 409, 'DELETE');
    await send(queued + '/project', { index: 'all', name: '排队中' }, 409);
    assert.equal((await send(removed + '/cancel', {})).status, 'canceled');
    assert.equal((await send(changed + '/start', {})).position, 2);
    const afterChanged = await draft(local);
    assert.equal((await send(afterChanged + '/start', {})).position, 3);
    const listing = await send('/workflow-runs?page=1');
    assert.equal(listing.runs[0].status, 'running');
    assert.deepEqual(listing.runs.slice(1, 4).map((r) => r.position), [1, 2, 3]);
    assert.equal(listing.counts.queued, 3);
    await send('/models/' + temporaryModel.id, {}, 200, 'DELETE');
    await send(paused + '/pause', {});
    release();
    const waitState = async (status) => {
      for (let i = 0; i < 150; i++) {
        const state = await send(paused);
        if (state.status === status) return state;
        await sleep(20);
      }
      assert.fail(logs);
    };
    assert.equal((await waitState('paused')).items[0].files.length, 2);
    for (let n = 0; n < 100 && (await send(queued)).status !== 'completed'; n++) await sleep(25);
    assert.equal((await send(queued)).status, 'completed');
    for (let n = 0; n < 100 && (await send(afterChanged)).status !== 'completed'; n++) await sleep(25);
    assert.equal((await send(afterChanged)).status, 'completed');
    const blocked = await send(changed);
    assert.equal(blocked.status, 'interrupted');
    assert.equal(blocked.error, 'workflow.image');
    assert.equal((await send('/workflow-runs')).runs.find((r) => r.id === blocked.id).error, 'workflow.image');
    assert.equal(blocked.items[0].files.length, 1);
    block = new Promise((resolve) => {
      release = resolve;
    });
    await send(paused + '/resume', {});
    await send(paused + '/cancel', {});
    release();
    await waitState('canceled');
    await finish(paused, 'completed', 'resume');
    await finish(await draft({ ...ai, steps: [step('colorize', 'natural'), step('enhance')] }));
    const red = await sharp({ create: { width: 96, height: 96, channels: 3, background: '#ee5555' } })
      .png()
      .toBuffer();
    const shared = { role: 'reference', name: 'shared.png', data: red.toString('base64') };
    let outfit;
    for (const mode of ['model', 'garment']) {
      outfit = await draft({ ...local, steps: [step('outfit', mode)], format: 'png' }, 2);
      assert.equal((await send(outfit + '/start', {}, 400)).code, 'workflow.reference');
      const uploaded = await send(outfit + '/inputs', shared);
      assert.equal(uploaded.count, 2);
      assert.equal(uploaded.referenceName, shared.name);
      assert.deepEqual(await binary(outfit + '/files/reference/0/png'), red);
      await send(outfit + '/inputs', shared, 409);
      await finish(outfit, 'trial', 'trial');
      const ordered = mode === 'model' ? [red, png] : [png, red];
      const positions = ordered.map((buf) => lastEdit.indexOf(buf));
      assert.ok(positions[0] >= 0 && positions[1] > positions[0], JSON.stringify(positions));
      const vision = ordered.map((buf) => lastVision.indexOf(buf.toString('base64')));
      assert.ok(vision[0] >= 0 && vision[1] > vision[0], JSON.stringify(vision));
      const beforeReject = calls;
      applicable = false;
      const denied = await finish(outfit, 'partial', 'resume');
      assert.equal(denied.items[1].error, 'fusion.notApplicable');
      assert.equal(calls, beforeReject);
      applicable = true;
      await finish(outfit, 'completed', 'retry');
      assert.equal(readZip(await binary(outfit + '/zip')).size, 2);
    }
    for (const value of ['scene', 'studio']) {
      const product = await draft({
        ...local,
        steps: [{ ...step('product', value), instruction: '蓝色台面' }],
        format: 'jpeg',
      });
      await finish(product);
      assert.match(lastEdit.toString(), /蓝色台面/);
      assert.match(lastEdit.toString(), value === 'studio' ? /棚拍主图/ : /生活场景图/);
      const meta = await sharp(await binary(product + '/files/0/2/jpeg')).metadata();
      assert.deepEqual([meta.width, meta.height], [1600, 1600]);
    }
    transparent = true;
    const cutout = await draft({ ...local, steps: [step('remove')], format: 'png' });
    await finish(cutout);
    assert.ok((await sharp(await binary(cutout + '/files/0/2/png')).metadata()).hasAlpha);
    await finish(
      await draft({
        ...local,
        steps: [step('remove'), step('square', '1024'), step('background', 'white')],
        format: 'jpeg',
      }),
    );
    const vector = await draft({ ...local, steps: [step('ocr'), step('vector', 'poster')], format: 'svg+png' });
    assert.deepEqual((await finish(vector)).preview, { index: 0, step: 2, ext: 'png' });
    const svg = await binary(vector + '/files/0/2/svg');
    assert.match(svg.toString(), /<text .*工作流<\/text>/);
    assert.equal(readZip(await binary(vector + '/zip')).size, 2);
    assert.equal((await send('/projects')).projects.length, 0);
    const multi = {
      ...local,
      steps: [step('enhance'), step('grayscale')],
      branches: [
        {
          name: '广告',
          from: 1,
          steps: [{ type: 'poster', value: 'forest', headline: '{{商品}}' }],
          format: 'jpeg',
        },
        { name: '标志', from: 0, steps: [step('vector', 'logo')], format: 'svg+png' },
      ],
    };
    assert.ok((await send('/workflows/check', multi)).image);
    assert.equal((await send('/workflows/check', { ...local, steps: [step('outfit', 'model')] })).pair, true);
    await send('/workflows/check', { ...multi, modelId: 'gone' }, 400);
    await send('/workflows', { ...multi, branches: [{ ...multi.branches[0], from: 5 }] }, 400);
    const group = await draft(multi, 0);
    const fromHistory = { source: { id: cutout.split('/').at(-1), index: 0, step: 0 }, name: 'reuse.png' };
    await send(group + '/inputs', fromHistory, 400);
    await send(group + '/inputs', { ...fromHistory, values: { 商品: 'a'.repeat(25) } }, 400);
    for (const name of ['桃子', '芒果'])
      await send(group + '/inputs', { ...fromHistory, values: { 商品: name } });
    const was = calls;
    const trialPack = await finish(group, 'trial', 'trial');
    assert.equal(trialPack.completed, 3);
    const pack = await finish(group, 'completed', 'resume');
    assert.equal(calls - was, 2);
    assert.equal(pack.items[4].values.商品, '芒果');
    assert.equal(readZip(await binary(group + '/zip')).size, 8);
    assert.notDeepEqual(await binary(group + '/files/1/3/jpeg'), await binary(group + '/files/4/3/jpeg'));
    const branchFailure = await draft(multi, 0);
    await send(branchFailure + '/inputs', { ...fromHistory, values: { 商品: '樱桃' } });
    failAt = calls + 1;
    const failed = await finish(branchFailure, 'partial');
    assert.equal(failed.items[1].error, 'workflow.prefix');
    assert.equal(failed.items[2].status, 'done');
    await send(branchFailure + '/retry', { index: 1 }, 409);
    const recovered = await finish(branchFailure, 'completed', 'retry');
    assert.equal(calls, failAt + 1);
    assert.equal(recovered.completed, 3);
    const placed = await send(group + '/project', { index: 'all', name: '套图' });
    assert.equal(placed.count, 6);
    await send(group + '/project', { index: 9, projectId: placed.projectId }, 400);
    await send(group + '/project', { index: 1, projectId: placed.projectId });
    assert.equal((await send('/projects')).projects[0].versionCount, 7);
    const projectRoute = '/projects/' + placed.projectId;
    const project = await send(projectRoute);
    const vectorVersion = project.versions.find((v) => v.operation === 'vectorize');
    const projectSvg = projectRoute + '/vectors/' + vectorVersion.selectedImageId;
    const originalSvg = await binary(group + '/files/2/1/svg');
    const originalCover = project.project.currentImageId;
    await send(group, {}, 200, 'DELETE');
    assert.deepEqual(await binary(projectSvg), originalSvg);
    assert.equal((await send(projectRoute)).project.currentImageId, originalCover);
    const sheet = createZip([{ name: 'xl/worksheets/sheet1.xml', data: Buffer.from('<worksheet/>') }]);
    assert.equal(
      (await send('/workflows/sheet', { data: sheet.toString('base64') })).sheets['xl/worksheets/sheet1.xml'],
      '<worksheet/>',
    );
    const backup = await binary('/backup');
    const entries = readZip(backup);
    assert.deepEqual(entries.get('data/workflows/posters/' + upload.background.id), bgBytes);
    const reference = [...entries].find(
      ([name, bytes]) => name.startsWith('data/workflows/') && bytes.equals(red),
    );
    assert.ok(reference);
    const asset = [...entries].find(([name, bytes]) => name.startsWith('data/workflows/') && bytes.equals(svg));
    assert.ok(asset);
    const restore = (bytes) =>
      fetch(base + '/backup/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: bytes,
      });
    const invalid = Buffer.alloc(svg.length, 32);
    entries.set(asset[0], invalid);
    const tampered = createZip([...entries].map(([name, data]) => ({ name, data })));
    const rejected = await restore(tampered);
    assert.equal(rejected.status, 422);
    assert.equal((await rejected.json()).code, 'vector.invalid');
    entries.delete(asset[0]);
    const incomplete = createZip([...entries].map(([name, data]) => ({ name, data })));
    assert.equal((await restore(incomplete)).status, 400);
    await send(vector, {}, 200, 'DELETE');
    const restored = await restore(backup);
    assert.equal(restored.status, 200, (await restored.text()) + logs.slice(-1500));
    if (child.exitCode === null) await once(child, 'exit');
    assert.equal(child.exitCode, 75);
    await boot();
    assert.deepEqual(await binary(bgUrl), bgBytes);
    assert.deepEqual(await preview(captionFlow('<9&8>')), composed);
    assert.deepEqual(await binary(vector + '/files/0/2/svg'), svg);
    assert.deepEqual(await binary(projectSvg), originalSvg);
    assert.equal((await send(outfit)).referenceName, shared.name);
    assert.deepEqual(await binary(outfit + '/files/reference/0/png'), red);
    transparent = false;
    block = new Promise((resolve) => {
      release = resolve;
    });
    const interrupted = await draft({ ...ai, steps: [step('grayscale'), step('enhance')] });
    const before = calls;
    await send(interrupted + '/start', {});
    for (let n = 0; n < 150 && calls === before; n++) await sleep(20);
    assert.equal(calls, before + 1);
    const pendingRestart = await draft(local);
    assert.equal((await send(pendingRestart + '/start', {})).status, 'queued');
    const stopped = once(child, 'exit');
    child.kill();
    await stopped;
    release();
    await boot();
    assert.equal((await send(pendingRestart)).status, 'interrupted');
    assert.ok((await send('/workflow-runs?page=1&status=interrupted')).runs.some(
      (r) => pendingRestart === '/workflow-runs/' + r.id,
    ));
    await finish(pendingRestart, 'completed', 'resume');
    const state = await send(interrupted);
    assert.equal(state.status, 'interrupted');
    assert.equal(state.items[0].files.length, 2);
    await finish(interrupted, 'completed', 'resume');
  },
);
