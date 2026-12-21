import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import sharp from 'sharp';
import { createZip, readZip } from './zip.mjs';
import { templates, nodes, problem } from './workflows/catalog.mjs';

const step = (type, value = '') => ({ type, value });
const local = {
  name: '旋转缩放',
  auto: true,
  steps: [step('rotate', '90'), step('resize', '1024')],
  format: 'webp',
};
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
    const queued = await draft(local);
    const removed = await draft(local);
    assert.equal((await send(queued + '/start', {})).position, 1);
    assert.equal((await send(removed + '/start', {})).position, 2);
    await send(queued, {}, 409, 'DELETE');
    assert.equal((await send(removed + '/cancel', {})).status, 'canceled');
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
    const placed = await send(group + '/project', { index: 'all', name: '套图' });
    assert.equal(placed.count, 6);
    await send(group + '/project', { index: 9, projectId: placed.projectId }, 400);
    await send(group + '/project', { index: 1, projectId: placed.projectId });
    assert.equal((await send('/projects')).projects[0].versionCount, 7);
    const sheet = createZip([{ name: 'xl/worksheets/sheet1.xml', data: Buffer.from('<worksheet/>') }]);
    assert.equal(
      (await send('/workflows/sheet', { data: sheet.toString('base64') })).sheets['xl/worksheets/sheet1.xml'],
      '<worksheet/>',
    );
    const backup = await binary('/backup');
    const entries = readZip(backup);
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
    assert.deepEqual(await binary(vector + '/files/0/2/svg'), svg);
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
    await finish(pendingRestart, 'completed', 'resume');
    const state = await send(interrupted);
    assert.equal(state.status, 'interrupted');
    assert.equal(state.items[0].files.length, 2);
    await finish(interrupted, 'completed', 'resume');
  },
);
