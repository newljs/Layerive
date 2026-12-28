import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { createZip } from './zip.mjs';
import { makeDemoPng } from './png.mjs';
import { paddleModel } from './paddle-ocr.mjs';
import sharp from 'sharp';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('project import validates archive paths and remaps self-contained data', { timeout: 30000 }, async (t) => {
  const root = path.resolve(import.meta.dirname, '..');
  const fixture = await mkdtemp(path.join(root, 'work', 'project-data-test-'));
  const dataRoot = path.join(fixture, 'data');
  const configRoot = path.join(fixture, 'config');
  await mkdir(configRoot);
  await writeFile(path.join(configRoot, 'models.json'), JSON.stringify({
    active_model: 'image', active_vision_model: 'vision', models: [
      { id: 'vision', type: 'vision', name: 'Vision', provider: 'openai', model: 'vision', baseUrl: 'https://example.invalid/v1', apiKey: 'fixture' },
      { id: 'image', type: 'image', name: 'Image', provider: 'openai', model: 'image', baseUrl: 'https://example.invalid/v1', apiKey: 'fixture', capabilities: ['text_to_image'], defaultParams: {} },
    ],
  }));
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    windowsHide: true,
    env: { ...process.env, PIXELFLOW_API_PORT: '0', LAYERIVE_DATA_ROOT: dataRoot, LAYERIVE_CONFIG_ROOT: configRoot },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (chunk) => { logs += chunk; });
  child.stderr.on('data', (chunk) => { logs += chunk; });
  t.after(async () => {
    if (child.exitCode == null) { const exited = once(child, 'exit'); child.kill(); await exited; }
  });
  const startupDeadline = Date.now() + 10000;
  while (child.exitCode == null && Date.now() < startupDeadline && !/127\.0\.0\.1:\d+/.test(logs)) await pause(30);
  const base = logs.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(base, logs);
  const post = async (endpoint, input, expected) => {
    const response = await fetch(`${base}/api${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    const payload = await response.json();
    assert.equal(response.status, expected, JSON.stringify(payload));
    return payload;
  };

  const traversal = createZip([
    { name: 'project.json', data: Buffer.from(JSON.stringify({ project: { name: 'bad' }, images: [{ id: 'bad-image', file_path: '../../escaped.txt' }] })) },
    { name: 'files/../../escaped.txt', data: Buffer.from('must not write') },
  ]);
  await post('/projects/import', { data: traversal.toString('base64') }, 400);
  assert.equal(existsSync(path.join(dataRoot, 'escaped.txt')), false);

  const bytes = makeDemoPng('import fixture', 24, 16);
  const exportedId = 'source-image';
  const lines = [{ text: '中&<A>', rect: { x: 5, y: 10, width: 90, height: 30 }, color: '#228844', bold: true }];
  const imported = await post('/projects/import', {
    data: createZip([
      { name: 'project.json', data: Buffer.from(JSON.stringify({
        project: { name: 'fixture', current_image_id: exportedId, draft_json: JSON.stringify({ inputImageId: exportedId }) },
        textRecognitions: [{ image_id: exportedId, vision_model_id: paddleModel.id, vision_model_fingerprint: paddleModel.fingerprint,
          model_name: paddleModel.name, segments_json: JSON.stringify(lines), created_at: new Date().toISOString() }],
        images: [{ id: exportedId, project_id: 'old', source_type: 'upload', file_path: 'uploads/fixture.png', mime_type: 'image/png', width: 24, height: 16, file_size: bytes.length, created_at: new Date().toISOString() }],
      })) },
      { name: 'files/uploads/fixture.png', data: bytes },
    ]).toString('base64'),
  }, 201);
  assert.equal(imported.images.length, 1);
  assert.equal(imported.project.draft.inputImageId, imported.images[0].id);
  assert.notEqual(imported.project.draft.inputImageId, exportedId);

  await t.test('thumbnails handle alpha, EXIF, parallel requests and smaller originals', async () => {
    const project = await post('/projects', { name: 'Thumbs' }, 201);
    const id = project.project.id;
    for (const format of ['png', 'jpeg', 'webp']) {
      const image = sharp({ create: { width: 320, height: 160, channels: 4, background: '#4488ff80' } });
      if (format === 'jpeg') image.withMetadata({ orientation: 6 });
      const bytes = await image.toFormat(format).toBuffer();
      const data = await post('/projects/' + id + '/images', {
        data: bytes.toString('base64'), mimeType: 'image/' + format,
      }, 201);
      const url = base + data.images.find((i) => i.id === data.project.currentImageId).url;
      const get = async (suffix) => {
        const res = await fetch(url + suffix);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('content-type'), 'image/' + format);
        return Buffer.from(await res.arrayBuffer());
      };
      const results = await Promise.all(Array.from({ length: 6 }, () => get('?w=80')));
      const meta = await sharp(results[0]).metadata();
      assert.equal(meta.format, format);
      assert.equal(meta.width, 80);
      assert.equal(meta.height, format === 'jpeg' ? 160 : 40);
      if (format !== 'jpeg') assert.equal(meta.hasAlpha, true);
      for (const thumb of results) assert.deepEqual(thumb, results[0]);
      assert.deepEqual(await get('?w=80'), results[0]);
      assert.deepEqual(await get('?w=640'), bytes);
      assert.deepEqual(await get(''), bytes);
    }
  });

  await t.test('SVG versions survive copy, archive round-trip and backup without a model', async () => {
    const project = '/projects/' + imported.project.id;
    const options = { imageId: imported.images[0].id, mode: 'art', quality: 'standard', detail: 7, smooth: 4 };
    await post(project + '/vectorize', { ...options, quality: 'unbounded' }, 422);
    const cached = await post(project + '/recognize-text', { imageId: options.imageId, engine: 'paddle', purpose: 'svg' }, 200);
    assert.equal(cached.cached, true);
    assert.deepEqual(cached.segments, lines);
    const result = await post(project + '/vectorize', { ...options, lines: cached.segments }, 200);
    assert.match(result.svg, /<text .*中&amp;&lt;A&gt;<\/text>/);
    assert.match(result.svg, /viewBox="0 0 24 16"/);
    assert.match(result.svg, /<path /);
    const save = { imageId: options.imageId, svg: result.svg, signature: result.signature };
    await post(project + '/vectorize/save', { ...save, signature: 'bad' }, 422);
    const version = await post(project + '/vectorize/save', save, 201);
    assert.equal(version.versions[0].operation, 'vectorize');
    assert.equal(version.versions[0].inputs[0].id, options.imageId);
    assert.equal(version.versions[0].parentVersionId, version.versions[1].id);
    const copy = await post(project + '/duplicate', {}, 201);
    const zip = await (await fetch(base + '/api' + project + '/export')).arrayBuffer();
    const restored = await post('/projects/import', { data: Buffer.from(zip).toString('base64') }, 201);
    for (const item of [version, copy, restored]) {
      const download = await fetch(base + '/api/projects/' + item.project.id + '/vectors/' + item.project.currentImageId);
      assert.match(download.headers.get('Content-Disposition'), /attachment/);
      assert.equal(await download.text(), result.svg);
      const url = '/projects/' + item.project.id;
      const editor = await post(url + '/recognize-text', { imageId: item.versions[0].inputs[0].id, engine: 'paddle' }, 200);
      assert.equal(editor.cached, true);
      assert.equal(editor.segments[0].originalText, lines[0].text);
      assert.equal(editor.segments[0].bold, true);
      const imageId = item.project.currentImageId;
      const saved = await (await fetch(base + '/api' + url + '/vectors/' + imageId + '?text=1')).json();
      assert.equal(saved.lines[0].text, lines[0].text);
      saved.lines[0].text = '新标题';
      const changed = await post(url + '/vectorize', { ...options, imageId, lines: saved.lines, reuseText: true }, 200);
      assert.equal(changed.svg, result.svg.replace('中&amp;&lt;A&gt;', '新标题'));
    }
    const backup = await fetch(base + '/api/backup');
    assert.equal(backup.status, 200);
    assert.ok(Buffer.from(await backup.arrayBuffer()).includes(Buffer.from('.png.svg')));
  });

  await t.test('local merges preserve exact pixels, input links and archives without using models', async () => {
    const created = await post('/projects', { name: 'Merge' }, 201);
    const project = '/projects/' + created.project.id;
    const upload = async background => {
      const png = await sharp({ create: { width: 20, height: 10, channels: 4, background } }).png().toBuffer();
      return (await post(project + '/images', { data: png.toString('base64'), mimeType: 'image/png' }, 201)).project.currentImageId;
    };
    const imageId = await upload('#010203'), red = await upload('#ff0000'), green = await upload('#00ff00');
    const stroke = { id: red, scale: 1, dx: 0, dy: 0, opacity: 1, hardness: 1, radius: .2, rect: [0, 0, .25, 1], outside: false };
    const input = { imageId, strokes: [stroke, { ...stroke, id: green, rect: undefined, points: [.5,.5] }] };
    const merge = project + '/version-merge';
    await post(merge, { imageId, strokes: [{ ...stroke, id: imported.images[0].id }] }, 404);
    await post(merge, { imageId, strokes: [] }, 422);
    async function finish(task) {
      for(let i=0;i<150;i++) {
        const state = await (await fetch(base + '/api' + project + '/tasks/' + task.taskId)).json();
        if(state.status !== 'generating') return state.status;
        await pause(30);
      }
      assert.fail('merge timed out');
    }
    const cancel = await post(merge,input,202);
    await post(project + '/tasks/' + cancel.taskId + '/cancel',{},200);
    assert.equal(await finish(cancel),'canceled');
    assert.equal(await finish(await post(merge,{imageId,strokes:[{...stroke,dx:1}]},202)),'failed');
    assert.equal((await (await fetch(base + '/api' + project)).json()).versions.length,0);
    assert.equal(await finish(await post(merge,input,202)),'success');
    const saved = await (await fetch(base + '/api' + project)).json();
    assert.equal(saved.versions.length,2);
    const raw = await sharp(Buffer.from(await (await fetch(base + saved.versions[0].outputs[0].url)).arrayBuffer())).raw().toBuffer();
    const pixel = (x,y) => [...raw.subarray((20*y+x)*4,(20*y+x+1)*4)];
    assert.deepEqual(pixel(0,0),[255,0,0,255]);
    assert.deepEqual(pixel(10,5),[0,255,0,255]);
    assert.deepEqual(pixel(19,9),[1,2,3,255]);
    const copy = await post(project + '/duplicate',{},201);
    const zip = await (await fetch(base + '/api' + project + '/export')).arrayBuffer();
    const restored = await post('/projects/import',{data:Buffer.from(zip).toString('base64')},201);
    for(const item of [saved,copy,restored]) {
      const [version,parent] = item.versions;
      assert.equal(version.operation,'version_merge');
      assert.equal(version.parentVersionId,parent.id);
      assert.equal(version.inputs.length,3);
      assert.equal(version.inputs[0].id,parent.selectedImageId);
      assert.equal(item.messages.find(m=>m.type==='result').content.outputImageIds[0],version.selectedImageId);
      assert.equal((await (await fetch(base+'/api/projects/'+item.project.id+'/model-logs')).json()).logs.length,0);
    }
  });

  await t.test('basic tools preview and save share encoding, project bounds and cancellation', async () => {
    const created = await post('/projects', { name: 'Local tools' }, 201);
    const project = '/projects/' + created.project.id;
    const url = base + '/api' + project;
    const upload = async background => {
      const png = await sharp({ create: { width: 240, height: 120, channels: 4, background } }).png().toBuffer();
      return (await post(project + '/images', { data: png.toString('base64'), mimeType: 'image/png' }, 201)).project.currentImageId;
    };
    const logoId = await upload('#ff0000'), imageId = await upload('#0000ff');
    const options = {
      crop: { left: 10, top: 10, width: 100, height: 90 }, angle: 0, flipX: false, flipY: false, masks: [],
      width: 100, height: 90, brightness: 100, contrast: 100, saturation: 100, bg: 'none', tolerance: 0,
      color: '#ffffff', format: 'webp', quality: 90, kb: 5, text: null,
      logo: { id: logoId, size: 20, x: 0, y: 0, opacity: 100, tile: false },
    };
    const input = { imageId, options };
    const save = project + '/basic-tools/save';
    await post(save, { imageId, options: { ...options, logo: { ...options.logo, id: imported.images[0].id } } }, 404);
    await post(save, { imageId, options: { ...options, width: -1 } }, 422);
    const preview = await fetch(url + '/basic-tools/preview', { method: 'POST', body: JSON.stringify(input) });
    assert.equal(preview.headers.get('content-type'), 'image/webp');
    assert.deepEqual(JSON.parse(preview.headers.get('x-layerive-bounds')), { logo: { left: 0, top: 0, width: 20, height: 10 } });
    const expected = Buffer.from(await preview.arrayBuffer());
    assert.ok(expected.length <= 5*1024);
    const wait = async id => {
      for (let i = 0; i < 150; i++) {
        const state = await (await fetch(url + '/tasks/' + id)).json();
        if (state.status !== 'generating') return state.status;
        await pause(30);
      }
      assert.fail('basic tools timed out');
    };
    const canceled = await post(save, input, 202);
    await post(project + '/tasks/' + canceled.taskId + '/cancel', {}, 200);
    assert.equal(await wait(canceled.taskId), 'canceled');
    assert.equal((await (await fetch(url)).json()).versions.length, 0);
    const task = await post(save, input, 202);
    assert.equal(await wait(task.taskId), 'success');
    const saved = await (await fetch(url)).json();
    const copy = await post(project + '/duplicate', {}, 201);
    const zip = await (await fetch(url + '/export')).arrayBuffer();
    const restored = await post('/projects/import', { data: Buffer.from(zip).toString('base64') }, 201);
    for (const item of [saved, copy, restored]) {
      const [version, parent] = item.versions;
      assert.equal(version.operation, 'basic_tools');
      assert.equal(version.parentVersionId, parent.id);
      assert.equal(version.inputs.length, 2);
      const [out] = version.outputs;
      assert.equal(out.mimeType, 'image/webp');
      assert.equal(item.project.currentImageId, out.id);
      assert.deepEqual(Buffer.from(await (await fetch(base + out.url)).arrayBuffer()), expected);
    }
    assert.equal((await (await fetch(url + '/model-logs')).json()).logs.length, 0);
  });

  const missing = await post('/projects/import', {
    data: createZip([{ name: 'project.json', data: Buffer.from(JSON.stringify({
      project: { name: 'missing fixture' },
      images: [{ id: exportedId, project_id: 'old', source_type: 'upload', file_path: 'uploads/missing.png', mime_type: 'image/png', width: 24, height: 16, file_size: 1, created_at: new Date().toISOString() }],
      textRecognitions: [{ image_id: exportedId, vision_model_id: 'vision', vision_model_fingerprint: 'fixture', model_name: 'fixture', segments_json: '[]', created_at: new Date().toISOString() }],
    })) }]).toString('base64'),
  }, 201);
  assert.equal(missing.images.length, 1, 'missing files retain their image relationship for recovery');

  const deleted = await fetch(`${base}/api/models/image`, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  const models = await (await fetch(`${base}/api/models`)).json();
  assert.equal(models.activeModel, '', 'a vision model must never become the image default');
});
