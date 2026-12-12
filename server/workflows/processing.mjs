import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { nodes } from './catalog.mjs';
import { imagePlugins } from '../plugins/index.mjs';
import { createPluginHost } from '../plugins/host.mjs';
import { vectorize } from '../vector.mjs';
import { vectorLines, vectorTextPrompt } from '../vector-text.mjs';
import { httpError } from '../http-request.mjs';
import { hasModelCredentials, readModels } from '../models.mjs';

export function resolveModels(flow, services) {
  const config = readModels();
  const need = (key) => flow.steps.some((step) => nodes[step.type][key]);
  const model = need('image')
    ? config.models.find((m) => m.id === (flow.modelId || config.active_model) && m.type !== 'vision')
    : null;
  if (
    need('image') &&
    (!model?.capabilities.includes('edit_prompt') || !hasModelCredentials(model) || model.provider === 'mock')
  ) {
    throw httpError(400, 'workflow.image', '请配置可用的图片编辑模型');
  }
  const vision = need('vision') ? services.visionModelOrThrow(config, flow.visionModelId) : null;
  if (vision && !hasModelCredentials(vision)) throw httpError(400, 'vision.missingApiKey', '请配置视觉模型凭据');
  if (flow.steps.some((step) => step.type === 'remove')) {
    const options = services.imageOptions(model);
    if (!options.transparent || !options.formats.includes('png'))
      throw httpError(400, 'backgroundRemoval.requiresTransparentModel', '去背景需要支持透明 PNG 的模型');
  }
  if (
    flow.steps.some((step) => step.type === 'colorize') &&
    (!imagePlugins.get('layerive.colorize') || !services.imageOptions(model).formats.includes('png'))
  ) {
    throw httpError(400, 'plugin.outputUnsupported', '上色与线稿需要可用插件和 PNG 输出');
  }
  return { config, model, vision };
}

async function edit(source, step, { config, model, vision }, signal, services) {
  // Reuse the trusted plugins without project tasks, messages or version writes.
  const host = createPluginHost(null, config, {
    ...services,
    hasModelCredentials,
    httpError,
    imageOrThrow: () => source,
    updateTaskInput() {},
  }).forTask(null, signal);
  const plugin = imagePlugins.forOperation(
    { remove: 'remove_background', colorize: 'recipe_colorize', enhance: 'enhance' }[step.type],
  );
  let plan;
  if (step.type === 'prompt') {
    const params = services.normalizeGenerationParams(model, { count: 1, outputFormat: 'png', transparent: false });
    const canvas = await services.prepareEditCanvas(
      source,
      source.buffer,
      services.imageOptions(model).sizes,
      services.isSenseNovaImageModel(model),
    );
    plan = { image: canvas.image, params: { ...params, size: canvas.size }, prepared: { prompt: step.value } };
  } else {
    const photo = ['natural', 'vintage'].includes(step.value);
    const { request, state } = await plugin.create(host, {
      imageId: source.id,
      modelId: model.id,
      visionModelId: vision?.id,
      params: { count: 1, outputFormat: 'png' },
      fields: photo ? { mode: 'photo_colorize', style: step.value } : { mode: step.value },
    });
    plan = await services.preparePluginGeneration(
      plugin,
      host,
      source,
      state,
      model,
      services.normalizeGenerationParams(model, request.params),
    );
  }
  signal.throwIfAborted();
  const [output] = await services.callImageWithRetry(model, plan.prepared.prompt, plan.params, plan.image, signal);
  const verified = await services.verifiedImageOutput(output);
  const result = plugin
    ? await services.finishPluginOutput(plugin, host, plan.prepared, plan.editCanvas, verified)
    : verified;
  return sharp(result.bytes).autoOrient().png().toBuffer();
}

export async function processStep(file, step, lines, models, signal, services) {
  const { type, value } = step;
  if (type === 'vector') {
    const result = await vectorize(file, { mode: value, quality: 'standard', detail: 5, smooth: 4, lines }, signal);
    return { svg: Buffer.from(result.svg), png: await sharp(Buffer.from(result.svg)).png().toBuffer() };
  }
  const image = sharp(await readFile(file), { limitInputPixels: 40_000_000, failOn: 'warning' }).autoOrient();
  if (type === 'output') {
    if (value === 'jpeg') image.flatten({ background: '#ffffff' });
    return { [value]: await image.toFormat(value, { quality: 90 }).toBuffer() };
  }
  if (type === 'resize') image.resize(+value, +value, { fit: 'inside', withoutEnlargement: true });
  if (type === 'square') image.resize(+value, +value, { fit: 'contain', background: '#00000000' });
  if (type === 'rotate') image.rotate(+value);
  if (type === 'grayscale') image.grayscale();
  if (type === 'background') image.flatten({ background: { white: '#ffffff', gray: '#eeeeee', black: '#000000' }[value] });
  if (nodes[type].image || type === 'ocr') {
    const { data, info } = await image.png().toBuffer({ resolveWithObject: true });
    const source = { id: 'input', buffer: data, mime_type: 'image/png', width: info.width, height: info.height };
    if (type === 'ocr') {
      const result = await services.callVision(models.vision, source, vectorTextPrompt, signal, null, {
        maxOutputTokens: 8192,
      });
      const parsed = services.parseVisionJson(result);
      const entries = Array.isArray(parsed) ? parsed : parsed?.segments;
      if (!Array.isArray(entries) || !entries.length) throw httpError(422, 'vector.noText', '未识别到可定位的文字');
      return { lines: vectorLines(entries.map((line) => ({ ...line, color: line?.color || '#111111' }))) };
    }
    return { png: await edit(source, step, models, signal, services) };
  }
  return { png: await image.png().toBuffer() };
}
