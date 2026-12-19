import assert from 'node:assert/strict';
import { test } from 'node:test';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { readZip } from './zip.mjs';

test('generic plugin API matches legacy operations and preserves plugin provenance across project copies', { timeout: 30000 }, async t => {
  const root = path.resolve(import.meta.dirname, '..');
  await mkdir(path.join(root, 'work'), { recursive: true });
  const temporary = await mkdtemp(path.join(root, 'work', 'plugin-api-test-'));
  const configRoot = path.join(temporary, 'config');
  await mkdir(configRoot);
  const source = await sharp({ create: { width: 120, height: 90, channels: 4, background: '#123456' } }).png().toBuffer();
  const generated = await sharp({ create: { width: 128, height: 96, channels: 4, background: '#00000000' } })
    .composite([{ input: await sharp({ create: { width: 80, height: 60, channels: 4, background: '#ff3344' } }).png().toBuffer() }]).png().toBuffer();
  const calls = [];
  let visionOverride;
  let visionGate;
  let failImage = false;
  let senseNovaEdit;
  const stub = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const requestText = Buffer.concat(chunks).toString();
    calls.push(req.url);
    res.setHeader('Content-Type', 'application/json');
    if (req.url.endsWith('/images/edits')) {
      if (failImage) { res.statusCode = 500; return res.end(JSON.stringify({ error: { message: 'fixture image failure' } })); }
      if (req.headers['content-type']?.startsWith('application/json')) {
        const input = JSON.parse(requestText);
        const image = Buffer.from(input.images[0].image_url.split(',')[1], 'base64');
        try {
          const output = await senseNovaEdit(input, image);
          return res.end(JSON.stringify({ data: [{ b64_json: output.toString('base64') }] }));
        } catch (error) {
          res.statusCode = 500;
          return res.end(JSON.stringify({ error: { message: error.message } }));
        }
      }
      return res.end(JSON.stringify({ data: [{ b64_json: (requestText.includes('\r\n\r\ntransparent\r\n') ? generated : source).toString('base64') }] }));
    }
    if (visionGate) await visionGate;
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(visionOverride || {
      applicable: true, subject: '商品', intent: '替换选区内的商品',
      keep_subjects: ['商品'], discard_as_background: ['背景'],
      has_watermark: true, watermarks: [{ location: '右下角' }],
      target: '选区内的商品', confidence: 0.95, background: '自然背景',
      target_rect: { x: 30, y: 30, width: 30, height: 30 },
      reference_rect: { x: 10, y: 10, width: 80, height: 80 },
      edit_prompt: '按指令编辑图1，保留其他内容。',
    }) } }] }));
  });
  await new Promise(resolve => stub.listen(0, '127.0.0.1', resolve));
  t.after(async () => { stub.closeAllConnections(); await new Promise(resolve => stub.close(resolve)); });
  const baseUrl = 'http://127.0.0.1:' + stub.address().port;
  await writeFile(path.join(configRoot, 'models.json'), JSON.stringify({
    active_model: 'image', active_vision_model: 'vision', models: [
      { id: 'image', type: 'image', provider: 'custom', name: 'Fixture image', model: 'fixture', baseUrl, apiKey: 'plugin-test-secret', capabilities: ['edit_prompt'], transparentBackground: true, outputFormats: ['png'], defaultParams: { size: '1024x1024' } },
      { id: 'vision', type: 'vision', provider: 'custom', name: 'Fixture vision', model: 'fixture', baseUrl, apiKey: 'plugin-test-secret', apiFormat: 'chat_completions' },
      { id: 'no-edit', type: 'image', provider: 'custom', name: 'No edit', model: 'fixture', baseUrl, apiKey: 'plugin-test-secret', capabilities: ['text_to_image'] },
      { id: 'sensenova', type: 'image', provider: 'sensenova', name: 'Fixture SenseNova', model: 'sensenova-u1.6-lite',
        baseUrl, apiKey: 'plugin-test-secret', capabilities: ['edit_prompt'] },
    ],
  }));
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root, windowsHide: true,
    env: { ...process.env, PIXELFLOW_API_PORT: '0', LAYERIVE_DATA_ROOT: path.join(temporary, 'data'), LAYERIVE_CONFIG_ROOT: configRoot },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; }); child.stderr.on('data', chunk => { logs += chunk; });
  t.after(async () => { if (child.exitCode == null) { const exited = once(child, 'exit'); child.kill(); await exited; } });
  async function until(fn) {
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      if (await fn()) return;
      if (child.exitCode != null) throw new Error('Fixture server exited: ' + logs);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error('Plugin fixture timed out: ' + logs);
  }
  await until(() => /http:\/\/127\.0\.0\.1:\d+/.test(logs));
  const base = logs.match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  async function request(url, body, status = 200) {
    const response = await fetch(base + '/api' + url, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    return payload;
  }
  const { plugins } = await request('/plugins');
  assert.equal(plugins.filter(plugin => plugin.kind !== 'recipe').length, 9);
  assert.ok(plugins.some(plugin => plugin.id === 'layerive.colorize'));
  assert.ok(!JSON.stringify(plugins).includes('workflow'), 'the public catalog must not expose workflow prompts');
  assert.ok(!JSON.stringify(plugins).includes('plugin-test-secret'));
  const denied = await fetch(base + '/api/plugins', { headers: { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://outside.example' } });
  assert.equal(denied.status, 403);
  const { project } = await request('/projects', { name: 'Plugin compatibility' }, 201);
  const prefix = '/projects/' + project.id;
  const uploaded = await request(prefix + '/images', { data: source.toString('base64'), mimeType: 'image/png' }, 201);
  const imageId = uploaded.project.currentImageId;
  const withReference = await request(prefix + '/images', { data: generated.toString('base64'), mimeType: 'image/png', referenceOnly: true }, 201);
  const referenceImageId = withReference.images.find(image => image.sourceType === 'fusion_reference').id;
  for (const plugin of plugins) {
    const input = {
      imageId, referenceImageId, modelId: 'image', visionModelId: 'vision',
      size: '1024x1024', segments: [{ id: 'text-1', originalText: '原文', text: '新文字' }],
      ...(plugin.kind === 'recipe' ? { fields: { reference: referenceImageId } } : {}),
      rect: { x: 20, y: 20, width: 60, height: 60 }, instruction: '替换为参考商品',
      reference: { data: generated.toString('base64'), mimeType: 'image/png' },
      point: { x: 50, y: 50 }, crop: { data: source.toString('base64'), mimeType: 'image/png' },
      params: { count: 1, size: '1024x1024' },
    };
    const signatures = [];
    const visionBefore = calls.filter(url => url.endsWith('/chat/completions')).length;
    for (const route of ['/' + plugin.route, '/plugins/' + plugin.id + '/run']) {
      const started = await request(prefix + route, input, 202);
      let task;
      await until(async () => { task = await request(prefix + '/tasks/' + started.taskId); return task.status !== 'generating'; });
      assert.equal(task.status, 'success', task.error);
      assert.deepEqual(task.plugin, { id: plugin.id, version: plugin.version, apiVersion: plugin.apiVersion });
      const bundle = await request(prefix);
      const version = bundle.versions[0];
      assert.equal(version.operation, plugin.operation);
      assert.equal(version.parentVersionId, bundle.versions.find(item => item.operation === 'upload').id);
      const bytes = Buffer.from(await (await fetch(base + version.outputs[0].url)).arrayBuffer());
      signatures.push({ bytes: bytes.toString('base64'), inputs: version.inputs.length, width: version.outputs[0].width, height: version.outputs[0].height });
    }
    assert.deepEqual(signatures[0], signatures[1], plugin.id + ': generic and legacy outputs must agree');
    assert.equal(calls.filter(url => url.endsWith('/chat/completions')).length - visionBefore, plugin.requirements.vision ? 2 : 0);
    const count = calls.length;
    await request(prefix + '/plugins/' + plugin.id + '/run', { ...input, modelId: 'no-edit' }, 400);
    assert.equal(calls.length, count, 'incompatible model must not be called');
  }
  for (const id of ['missing', 'constructor', '__proto__']) {
    const error = await request(prefix + '/plugins/' + id + '/run', {}, 404);
    assert.equal(error.code, 'plugin.notFound');
  }
  async function exported(id) {
    const zip = Buffer.from(await (await fetch(base + '/api/projects/' + id + '/export')).arrayBuffer());
    return { zip, data: JSON.parse(readZip(zip).get('project.json').toString()) };
  }
  const original = await exported(project.id);
  const copied = await request(prefix + '/duplicate', {}, 201);
  const imported = await request('/projects/import', { data: original.zip.toString('base64') }, 201);
  for (const copy of [copied, imported]) {
    const { data } = await exported(copy.project.id);
    assert.equal(data.tasks.length, plugins.length * 2);
    assert.equal(data.textRecognitions.length, 2);
    for (const recognition of data.textRecognitions) {
      assert.ok(data.images.some(image => image.id === recognition.image_id));
      assert.equal(JSON.parse(recognition.segments_json)[0].text, '新文字');
    }
    assert.ok(!JSON.stringify(data).includes('plugin-test-secret'));
    for (const task of data.tasks) {
      const input = JSON.parse(task.input_json);
      assert.ok(plugins.some(plugin => plugin.id === input.plugin.id));
      assert.ok(data.images.some(image => image.id === input.inputImageId));
      if (input.fusion) assert.ok(data.images.some(image => image.id === input.fusion.referenceImageId));
      if (input.recipe) assert.ok(data.images.some(image => image.id === input.recipe.referenceImageIds.reference));
    }
    assert.equal(copy.versions.filter(version => version.operation !== 'upload').length, plugins.length * 2);
  }

  const input = { imageId, modelId: 'image', visionModelId: 'vision', segments: [{ id: 'text-1', originalText: 'old', text: 'new' }] };
  const imageCallCount = () => calls.filter(url => url.endsWith('/images/edits')).length;
  async function finished(started) {
    let task;
    await until(async () => { task = await request(prefix + '/tasks/' + started.taskId); return task.status !== 'generating'; });
    return task;
  }
  await t.test('PaddleOCR runs offline, keeps its own cache and bypasses vision planning for direct edits', async () => {
    const before = calls.length;
    // Vector strokes keep the fixture independent of the system font collection.
    const label = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480">
      <rect width="640" height="480" fill="white"/>
      <g transform="translate(155 166)" fill="none" stroke="#123456" stroke-width="10">
        <path id="two" d="M0 28 Q0 0 28 0 C58 0 64 26 46 46 L0 98 V100 H59"/>
        <ellipse cx="110" cy="50" rx="29" ry="50"/>
        <path d="M160 28 Q160 0 188 0 C218 0 224 26 206 46 L160 98 V100 H219"/>
        <path d="M298 22 C294 -12 241 -12 241 55 C241 115 299 112 299 68 C299 29 244 31 242 67"/>
      </g></svg>`)).png().toBuffer();
    const upload = await request(prefix + '/images', { data: label.toString('base64'), mimeType: 'image/png' }, 201);
    const local = { imageId: upload.project.currentImageId, engine: 'paddle', visionModelId: 'missing' };
    const recognize = args => request(prefix + '/recognize-text', args);
    const first = await recognize(local);
    assert.equal(first.cached, false);
    assert.equal(first.segments[0]?.text, '2026');
    const { rect } = first.segments[0];
    assert.ok(rect.x > 15 && rect.x < 30 && rect.width > 40 && rect.width < 60);
    assert.deepEqual(await recognize(local), { ...first, cached: true });
    const svg = await recognize({ ...local, purpose: 'svg' });
    assert.equal(svg.cached, true);
    assert.deepEqual(svg.segments, [{ text: '2026', rect, color: '#123456', bold: false }]);
    const second = await request(prefix + '/images', { data: label.toString('base64'), mimeType: 'image/png' }, 201);
    const svgFirst = { ...local, imageId: second.project.currentImageId };
    assert.equal((await recognize({ ...svgFirst, purpose: 'svg' })).cached, false);
    assert.deepEqual(await recognize(svgFirst), { ...first, cached: true });
    assert.equal(calls.length, before);
    assert.equal((await request(prefix + '/recognize-text', { ...local, engine: 'invalid' }, 400)).code, 'ocr.engine');
    const edited = await finished(await request(prefix + '/plugins/layerive.edit-text/run', {
      ...local, modelId: 'image', segments: [{ ...first.segments[0], text: '2027' }],
    }, 202));
    assert.equal(edited.status, 'success', edited.error);
    const output = (await request(prefix)).project.currentImageId;
    const inherited = await recognize({ ...local, imageId: output });
    assert.equal(inherited.cached, true);
    assert.equal(inherited.segments[0].originalText, '2027');
    assert.deepEqual(inherited.segments[0].rect, rect);
    const editedSvg = await recognize({ ...local, imageId: output, purpose: 'svg' });
    assert.equal(editedSvg.cached, true);
    assert.deepEqual(editedSvg.segments, [{ ...svg.segments[0], text: '2027' }]);
    const manual = await finished(await request(prefix + '/edit-text', {
      ...local, engine: 'manual', modelId: 'image', segments: [{ manual: true, rect, text: '2028' }],
    }, 202));
    assert.equal(manual.status, 'success', manual.error);
    const manualOutput = (await request(prefix)).project.currentImageId;
    assert.equal((await recognize({ ...local, imageId: manualOutput })).cached, false);
    assert.deepEqual(calls.slice(before), ['/images/edits', '/images/edits']);
    visionOverride = { segments: [{ text: 'AI', rect, color: '#772255', bold: true }] };
    try {
      const vision = { ...local, engine: 'vision', visionModelId: 'vision' };
      const ai = await recognize(vision);
      assert.equal(ai.cached, false);
      assert.equal(ai.segments[0].text, 'AI');
      const aiSvg = await recognize({ ...vision, purpose: 'svg' });
      assert.equal(aiSvg.cached, true);
      // The SVG projection uses the ink in the image even when the model
      // supplied a different colour. The editor snapshot remains intact.
      assert.deepEqual(aiSvg.segments, [{ ...visionOverride.segments[0], color: '#123456' }]);
      assert.deepEqual((await recognize(vision)).segments, ai.segments);
      const reverse = { ...vision, imageId: svgFirst.imageId };
      const freshSvg = await recognize({ ...reverse, purpose: 'svg' });
      assert.equal(freshSvg.cached, false);
      assert.deepEqual(freshSvg.segments, aiSvg.segments);
      const editor = await recognize(reverse);
      assert.equal(editor.cached, true);
      assert.equal(editor.segments[0].originalText, 'AI');
      assert.equal(editor.segments[0].color, '#772255');
      assert.equal(calls.length, before + 4);
      assert.deepEqual((await recognize(local)).segments, first.segments);
    } finally { visionOverride = undefined; }
  });
  await t.test('canvas-preserving edits use the source frame and reject reframed output', async () => {
    const solid = (width, height, background) =>
      sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
    async function upload(bytes) {
      const result = await request(prefix + '/images', { data: bytes.toString('base64'), mimeType: 'image/png' }, 201);
      return result.project.currentImageId;
    }
    async function enhance(imageId) {
      return finished(await request(prefix + '/enhance', {
        imageId, modelId: 'sensenova', params: { size: '1664x2496', count: 1 },
      }, 202));
    }
    async function dimensionsOfCurrent(width, height, operation = 'enhance') {
      const project = await request(prefix);
      const version = project.versions[0];
      assert.equal(version.operation, operation);
      const { url, width: savedWidth, height: savedHeight } = version.outputs[0];
      assert.deepEqual([savedWidth, savedHeight], [width, height]);
      const bytes = Buffer.from(await (await fetch(base + url)).arrayBuffer());
      const meta = await sharp(bytes).metadata();
      assert.deepEqual([meta.width, meta.height], [width, height]);
      return bytes;
    }

    const landscape = await upload(await solid(1164, 655, '#bb0066'));
    senseNovaEdit = async (input, inputImage) => {
      assert.equal(input.size, 'auto');
      assert.equal(input.prompt_extend, false);
      assert.match(input.prompt, /#bb0066/);
      assert.match(input.prompt, /RGB.*白平衡.*Gamma/);
      assert.match(input.prompt, /将“old”替换为“new”/);
      assert.equal(input.prompt.match(/x=11.0%/g)?.length, 1);
      assert.doesNotMatch(input.prompt, /新增文字|删除文字/);
      const meta = await sharp(inputImage).metadata();
      assert.deepEqual([meta.width, meta.height], [1184, 672]);
      return sharp(await solid(2720, 1504, '#44bb55'))
        .composite([{ input: await solid(16, 1504, '#ff0000'), left: 0, top: 0 }]).png().toBuffer();
    };
    const textEdit = await finished(await request(prefix + '/edit-text', {
      ...input, imageId: landscape, engine: 'paddle',
      segments: [{ ...input.segments[0], rect: { x: 11, y: 8, width: 32, height: 9 } }],
      modelId: 'sensenova', params: { size: '2720x1536', count: 1 },
    }, 202));
    assert.equal(textEdit.status, 'success', textEdit.error);
    const textLog = (await request(prefix + '/model-logs')).logs.find(log => log.taskId === textEdit.id && log.modelType === 'image');
    assert.equal(textLog.request.prompt_extend, false);
    const edited = await dimensionsOfCurrent(1164, 655, 'edit_text');
    const pixels = await sharp(edited).removeAlpha().raw().toBuffer();
    assert.ok(pixels[0] > 240, 'keep the generated left edge without cropping');
    assert.deepEqual([...pixels.subarray(-3)], [68, 187, 85]);

    const poster = await upload(await solid(1792, 2400, '#bb0066'));
    senseNovaEdit = async (input, inputImage) => {
      assert.equal(input.size, 'auto');
      assert.equal(input.prompt_extend, false);
      assert.match(input.prompt, /只改善细节/);
      const meta = await sharp(inputImage).metadata();
      assert.deepEqual([meta.width, meta.height], [1792, 2400]);
      return solid(896, 1200, '#bb0066');
    };
    const enhanced = await enhance(poster);
    assert.equal(enhanced.status, 'success', enhanced.error);
    await dimensionsOfCurrent(1792, 2400);

    // The edges of an odd-sized frame must still describe the whole original
    // image after alignment. Mirrored padding would duplicate the edge stripe.
    const oddImage = await sharp(await solid(513, 601, '#bb0066'))
      .composite([{ input: await solid(4, 601, '#00ff00'), top: 0, left: 0 }]).png().toBuffer();
    const odd = await upload(oddImage);
    senseNovaEdit = async (_input, inputImage) => {
      const meta = await sharp(inputImage).metadata();
      assert.deepEqual([meta.width, meta.height], [544, 608]);
      const { data, info } = await sharp(inputImage).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      assert.equal(info.width, 544);
      assert.ok(data[1] > 240, 'the original edge stripe is at the frame boundary');
      assert.ok(data[12 * info.channels + 1] < 20, 'no provider-only padding was added');
      return inputImage;
    };
    const aligned = await enhance(odd);
    assert.equal(aligned.status, 'success', aligned.error);
    const image = await dimensionsOfCurrent(513, 601);
    const { data, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true });
    assert.ok(data[1] > 230);
    assert.deepEqual([...data.subarray(data.length - info.channels, data.length - info.channels + 3)], [187, 0, 102]);

    const before = await request(prefix);
    senseNovaEdit = () => solid(1696, 2528, '#44bb55');
    const reframed = await enhance(poster);
    assert.equal(reframed.status, 'failed');
    assert.equal(reframed.errorCode, 'image.changedEditCanvas');
    const { logs } = await request(prefix + '/model-logs');
    const [returned] = logs.find(log => log.taskId === reframed.id && log.modelType === 'image').response.outputs;
    assert.deepEqual([returned.width, returned.height], [1696, 2528]);
    const after = await request(prefix);
    assert.equal(after.project.currentImageId, before.project.currentImageId);
    assert.equal(after.versions.length, before.versions.length);

    const routes = [
      ['/remove-watermark', 'remove_watermark', {}],
      ['/edit-text', 'edit_text', { segments: [{ id: 'title', originalText: '原文', text: '新文字' }] }],
      ['/fusion', 'fusion', { referenceImageId, point: { x: 25, y: 60 } }],
      ['/plugins/layerive.colorize/run', 'recipe_colorize', { fields: { reference: referenceImageId } }],
    ];
    for (const [route, operation, extra] of routes) {
      const requestBody = {
        imageId: poster, modelId: 'sensenova', visionModelId: 'vision',
        params: { size: '1664x2496', count: 1 }, ...extra,
      };
      senseNovaEdit = async (input, inputImage) => {
        assert.equal(input.prompt_extend, operation === 'recipe_colorize');
        assert.equal(input.prompt.includes('禁止全图调色'), operation !== 'recipe_colorize');
        if (operation === 'edit_text') {
          assert.match(input.prompt, /将“原文”替换为“新文字”/);
          assert.match(input.prompt, /局部样式参考.*按指令编辑图1/);
        }
        const metadata = await sharp(inputImage).metadata();
        assert.deepEqual([metadata.width, metadata.height], [1792, 2400]);
        assert.equal(input.images.length, extra.referenceImageId || extra.fields ? 2 : 1);
        return solid(896, 1200, '#bb0066');
      };
      const valid = await finished(await request(prefix + route, requestBody, 202));
      assert.equal(valid.status, 'success', operation + ': ' + valid.error);
      await dimensionsOfCurrent(1792, 2400, operation);
      const saved = await request(prefix);
      senseNovaEdit = () => solid(1696, 2528, '#44bb55');
      const invalid = await finished(await request(prefix + route, requestBody, 202));
      assert.equal(invalid.status, 'failed');
      assert.equal(invalid.errorCode, 'image.changedEditCanvas');
      const unchanged = await request(prefix);
      assert.equal(unchanged.project.currentImageId, saved.project.currentImageId);
      assert.equal(unchanged.versions.length, saved.versions.length);
    }
    senseNovaEdit = async (input, inputImage) => {
      assert.equal(input.prompt_extend, false);
      assert.match(input.prompt, /原图范围内不重绘/);
      assert.doesNotMatch(input.prompt, /不扩图/);
      const meta = await sharp(inputImage).metadata();
      assert.deepEqual([meta.width, meta.height], [2048, 2048]);
      return solid(256, 256, '#bb0066');
    };
    const outpaint = await finished(await request(prefix + '/outpaint', {
      imageId: poster, modelId: 'sensenova', size: '2048x2048',
    }, 202));
    assert.equal(outpaint.status, 'success', outpaint.error);
    await dimensionsOfCurrent(256, 256, 'outpaint');
  });

  for (const route of ['edit-text', 'remove-watermark', 'remove-background', 'colorize']) {
    await t.test(route + ' planning returns a task immediately and can be canceled before generation', async () => {
      let release;
      visionGate = new Promise(resolve => { release = resolve; });
      const beforeCalls = calls.length;
      const beforeImages = imageCallCount();
      const beforeVersions = (await request(prefix)).versions.length;
      try {
        const started = await request(prefix + '/plugins/layerive.' + route + '/run', input, 202);
        await until(() => calls.length > beforeCalls);
        assert.equal((await request(prefix + '/tasks/' + started.taskId)).stage, 'planning');
        await request(prefix + '/tasks/' + started.taskId + '/cancel', {});
        assert.equal((await finished(started)).status, 'canceled');
        assert.equal(imageCallCount(), beforeImages);
        assert.equal((await request(prefix)).versions.length, beforeVersions);
      } finally { release(); visionGate = null; }
    });
  }
  await t.test('watermark and background refusals never invoke the image model or create a version', async () => {
    const before = imageCallCount();
    const versionCount = (await request(prefix)).versions.length;
    visionOverride = { has_watermark: false, watermarks: [], error: 'no subject', applicable: false };
    try {
      for (const [route, code] of [['remove-watermark', 'watermark.notFound'], ['remove-background', 'backgroundRemoval.noSubject'], ['colorize', 'plugin.notApplicable']]) {
        const task = await finished(await request(prefix + '/plugins/layerive.' + route + '/run', input, 202));
        assert.equal(task.status, 'failed');
        assert.equal(task.errorCode, code);
      }
    } finally { visionOverride = undefined; }
    assert.equal(imageCallCount(), before);
    assert.equal((await request(prefix)).versions.length, versionCount);
  });
  await t.test('editing failure creates no output or inherited text snapshot; input validation stays synchronous', async () => {
    const before = (await request(prefix)).versions.length;
    const beforeCache = (await exported(project.id)).data.textRecognitions;
    failImage = true;
    try {
      const task = await finished(await request(prefix + '/plugins/layerive.edit-text/run', input, 202));
      assert.equal(task.status, 'failed');
      assert.equal((await request(prefix)).versions.length, before);
      assert.deepEqual((await exported(project.id)).data.textRecognitions, beforeCache);
    } finally { failImage = false; }
    assert.equal((await request(prefix + '/plugins/layerive.edit-text/run', { ...input, segments: [] }, 400)).code, 'text.noChanges');
    assert.equal((await request(prefix + '/plugins/layerive.outpaint/run', { ...input, size: 'bad' }, 400)).code, 'outpaint.invalidSize');
    const count = calls.length;
    const invalid = await request(prefix + '/generate', { inputImageId: imageId, modelId: 'no-edit', operation: 'remove_background' }, 400);
    assert.equal(invalid.code, 'model.noEditPrompt');
    assert.equal(calls.length, count);
  });
  await t.test('declarative parameters reject unknown fields and cross-project references before any model call', async () => {
    const { project: other } = await request('/projects', { name: 'Other project' }, 201);
    const otherUpload = await request('/projects/' + other.id + '/images', { data: source.toString('base64'), mimeType: 'image/png' }, 201);
    const before = calls.length;
    for (const fields of [{ unknown: 'bad' }, { style: 'missing' }, { preserveGrain: 'true' }, { instruction: 'x'.repeat(1001) }, { reference: imageId }]) {
      const error = await request(prefix + '/plugins/layerive.colorize/run', { ...input, fields }, 400);
      assert.equal(error.code, 'plugin.invalidInput');
    }
    await request(prefix + '/plugins/layerive.colorize/run', { ...input, fields: { reference: otherUpload.project.currentImageId } }, 404);
    assert.equal(calls.length, before);
  });
  await t.test('all generation entry points reject foreign or missing parent versions before creating a task', async () => {
    const before = calls.length;
    const originalData = (await exported(project.id)).data;
    for (const parentVersionId of [copied.versions[0].id, 'missing-version']) {
      for (const [route, extra] of [
        ['/plugins/layerive.colorize/run', {}],
        ['/plugins/layerive.local-edit/run', { instruction: '修改', rect: { x: 20, y: 20, width: 30, height: 30 } }],
        ['/generate', { operation: 'edit_prompt', inputImageId: imageId, prompt: 'test' }],
        ['/batch-edit', { prompts: ['one', 'two'] }],
        ['/batch-generate', { modelId: 'no-edit', prompts: ['one', 'two'] }],
        ['/local-edit-batch', { instructions: ['one', 'two'], rect: { x: 20, y: 20, width: 30, height: 30 } }],
      ]) {
        assert.equal((await request(prefix + route, { ...input, ...extra, parentVersionId }, 404)).code, 'version.notFound');
      }
    }
    const after = (await exported(project.id)).data;
    assert.equal(calls.length, before);
    assert.equal(after.tasks.length, originalData.tasks.length);
    assert.equal(after.versions.length, originalData.versions.length);
  });
});
