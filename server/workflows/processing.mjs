import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { posterPath } from './storage.mjs';
import { poster, productPrompt } from './commerce.mjs';
import { nodes, allSteps } from './catalog.mjs';
import { imagePlugins } from '../plugins/index.mjs';
import { createPluginHost } from '../plugins/host.mjs';
import { vectorize } from '../vector.mjs';
import { vectorLines, vectorTextPrompt } from '../vector-text.mjs';
import { httpError } from '../http-request.mjs';
import { hasModelCredentials, readModels, imageApiFormat, visionApiFormat } from '../models.mjs';

export function resolveModels(flow, services) {
  const config = readModels();
  const steps = allSteps(flow);
  const need = (key) => steps.some((step) => nodes[step.type][key]);
  const model = need('image')
    ? config.models.find((m) => m.id === (flow.modelId || config.active_model) && m.type !== 'vision')
    : null;
  if (
    need('image') &&
    (!model?.capabilities.includes('edit_prompt') ||
      !hasModelCredentials(model) ||
      model.provider === 'mock' ||
      !model.model?.trim() ||
      !model.baseUrl?.trim())
  ) {
    throw httpError(400, 'workflow.image', '请配置可用的图片编辑模型');
  }
  const vision = need('vision') ? services.visionModelOrThrow(config, flow.visionModelId) : null;
  if (vision && !hasModelCredentials(vision))
    throw httpError(400, 'vision.missingApiKey', '请配置视觉模型凭据');
  if (vision && (!vision.model?.trim() || !vision.baseUrl?.trim()))
    throw httpError(400, 'vision.noneConfigured', '请配置视觉模型');
  if (steps.some((s) => s.type === 'outfit')) {
    // These adapters preserve order and pass both inputs. A remote service may impose tighter limits.
    const imagePair = [
      'openai_images',
      'gemini_interactions',
      'grok_images',
      'seedream_images',
      'qwen_images',
      'bfl_flux',
    ].includes(imageApiFormat(model));
    const visionPair = ['anthropic_messages', 'chat_completions', 'responses'].includes(
      visionApiFormat(vision),
    );
    if (!imagePair || !visionPair || !imagePlugins.forOperation('fusion'))
      throw httpError(400, 'workflow.pair', '当前模型接入方式不支持双图换衣');
  }
  if (steps.some((step) => step.type === 'remove')) {
    const options = services.imageOptions(model);
    if (!options.transparent || !options.formats.includes('png'))
      throw httpError(400, 'backgroundRemoval.requiresTransparentModel', '去背景需要支持透明 PNG 的模型');
  }
  if (
    steps.some((step) => step.type === 'colorize') &&
    (!imagePlugins.get('layerive.colorize') || !services.imageOptions(model).formats.includes('png'))
  ) {
    throw httpError(400, 'plugin.outputUnsupported', '上色与线稿需要可用插件和 PNG 输出');
  }
  return { config, model, vision };
}

async function edit(source, step, { config, model, vision }, signal, services, reference) {
  // Reuse the trusted plugins without project tasks, messages or version writes.
  const host = createPluginHost(null, config, {
    ...services,
    hasModelCredentials,
    httpError,
    imageOrThrow: (_, id) => {
      if (id === source.id) return source;
      if (reference && id === reference.id) return reference;
      throw httpError(400, 'workflow.reference', '缺少参考图');
    },
    updateTaskInput() {},
  }).forTask(null, signal);
  const plugin = imagePlugins.forOperation(
    { outfit: 'fusion', remove: 'remove_background', colorize: 'recipe_colorize', enhance: 'enhance' }[
      step.type
    ],
  );
  let plan;
  if (step.type === 'prompt' || step.type === 'product') {
    const params = services.normalizeGenerationParams(model, {
      count: 1,
      outputFormat: 'png',
      transparent: false,
    });
    const canvas = await services.prepareEditCanvas(
      source,
      source.buffer,
      services.imageOptions(model).sizes,
      services.isSenseNovaImageModel(model),
    );
    plan = {
      image: canvas.image,
      params: { ...params, size: canvas.size },
      prepared: { prompt: step.type === 'product' ? productPrompt(step) : step.value },
    };
  } else {
    const photo = ['natural', 'vintage'].includes(step.value);
    const { request, state } = await plugin.create(host, {
      imageId: source.id,
      ...(reference && {
        referenceImageId: reference.id,
        mode: 'outfit',
        point: { x: 50, y: 50 },
        instruction: '以图1中唯一的模特为目标，保留模特身份、体态、姿势和背景，只替换图2展示的服装。',
      }),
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
  const [output] = await services.callImageWithRetry(
    model,
    plan.prepared.prompt,
    plan.params,
    plan.image,
    signal,
  );
  const verified = await services.verifiedImageOutput(output);
  const result = plugin
    ? await services.finishPluginOutput(plugin, host, plan.prepared, plan.editCanvas, verified)
    : verified;
  return sharp(result.bytes).autoOrient().png().toBuffer();
}

// Preview inputs stay in memory. Never pass a model, a host service, or a path to a preview step.
export async function previewSteps(png, flow, signal) {
  for (const step of flow.steps) {
    signal.throwIfAborted();
    if (nodes[step.type].image || nodes[step.type].vision)
      throw httpError(400, 'workflow.invalid', '预览仅支持本地处理');
    if (step.type === 'vector') {
      const result = await vectorize(
        png,
        {
          mode: step.value,
          quality: 'standard',
          preview: true,
          detail: 5,
          smooth: 4,
        },
        signal,
      );
      return Buffer.from(result.preview, 'base64');
    }
    png = (await processStep(png, step, undefined, undefined, signal)).png;
  }
  signal.throwIfAborted();
  if (flow.format === 'png') return png;
  const encoded = await processStep(png, { type: 'output', value: flow.format }, undefined, undefined, signal);
  return encoded[flow.format];
}

export async function processStep(file, step, lines, models, signal, services, shared) {
  const { type, value } = step;
  if (type === 'vector') {
    const result = await vectorize(
      file,
      { mode: value, quality: 'standard', detail: 5, smooth: 4, lines },
      signal,
    );
    return { svg: Buffer.from(result.svg), png: await sharp(Buffer.from(result.svg)).png().toBuffer() };
  }
  const image = sharp(Buffer.isBuffer(file) ? file : await readFile(file), {
    limitInputPixels: 40_000_000,
    failOn: 'warning',
  }).autoOrient();
  if (type === 'output') {
    if (value === 'jpeg') image.flatten({ background: '#ffffff' });
    return { [value]: await image.toFormat(value, { quality: 90 }).toBuffer() };
  }
  if (type === 'poster') {
    const bg = step.layout?.background;
    return { png: await poster(image, step, bg && (await readFile(posterPath(bg.id)))) };
  }
  if (type === 'product')
    image.resize(1600, 1600, { fit: 'contain', background: '#ffffff' }).flatten({ background: '#ffffff' });
  if (type === 'resize') image.resize(+value, +value, { fit: 'inside', withoutEnlargement: true });
  if (type === 'fit') {
    const [width, height] = value.split('x').map(Number);
    image.resize(width, height, { fit: 'contain', background: '#fff' }).flatten({ background: '#fff' });
  }
  if (type === 'square') image.resize(+value, +value, { fit: 'contain', background: '#00000000' });
  if (type === 'rotate') image.rotate(+value);
  if (type === 'grayscale') image.grayscale();
  if (type === 'background')
    image.flatten({ background: { white: '#ffffff', gray: '#eeeeee', black: '#000000' }[value] });
  if (nodes[type].image || type === 'ocr') {
    const { data, info } = await image.png().toBuffer({ resolveWithObject: true });
    const source = {
      id: 'input',
      buffer: data,
      mime_type: 'image/png',
      width: info.width,
      height: info.height,
    };
    if (type === 'ocr') {
      const result = await services.callVision(models.vision, source, vectorTextPrompt, signal, null, {
        maxOutputTokens: 8192,
      });
      const parsed = services.parseVisionJson(result);
      const entries = Array.isArray(parsed) ? parsed : parsed?.segments;
      if (!Array.isArray(entries) || !entries.length)
        throw httpError(422, 'vector.noText', '未识别到可定位的文字');
      return { lines: vectorLines(entries.map((line) => ({ ...line, color: line?.color || '#111111' }))) };
    }
    if (type === 'outfit') {
      const common = { id: 'shared', buffer: await readFile(shared), mime_type: 'image/png' };
      // Both planning and editing always receive the person first, garment second.
      const [person, garment] = value === 'model' ? [common, source] : [source, common];
      return { png: await edit(person, step, models, signal, services, garment) };
    }
    const result = await edit(source, step, models, signal, services);
    if (type === 'product') {
      const png = await sharp(result)
        .resize(1600, 1600, { fit: 'contain', background: '#ffffff' })
        .png()
        .toBuffer();
      return { png };
    }
    return { png: result };
  }
  return { png: await image.png().toBuffer() };
}
