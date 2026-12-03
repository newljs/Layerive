import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { CONFIG_ROOT, uid } from './db.mjs';
import imagePluginCatalog from './plugins/catalog.json' with { type: 'json' };
import senseNovaImagePreset from './sensenova-image-preset.json' with { type: 'json' };
import imageModelVariants from './image-model-variants.json' with { type: 'json' };
import { isSeedream55, seedreamEndpointVersion } from './seedream-model.mjs';

const configPath = path.join(CONFIG_ROOT, 'models.json');
mkdirSync(path.dirname(configPath), { recursive: true });

export function normalizeBaseUrl(value) {
  return String(value || '').trim().replace(/\/(?:images\/generations|images\/edits)\/?$/i, '').replace(/\/+$/, '');
}

const VISION_API_FORMATS = new Set(['anthropic_messages', 'chat_completions', 'responses']);
const IMAGE_API_FORMATS = new Set(['openai_images', 'gemini_interactions', 'grok_images', 'seedream_images', 'qwen_images', 'bfl_flux']);
const IMAGE_PROVIDERS = new Set(['sensenova', 'openai', 'gemini', 'grok', 'seedream', 'qwen', 'flux', 'custom', 'local', 'mock']);
const IMAGE_EDIT_CAPABILITIES = new Set([
  'edit_prompt', 'image_to_image', ...imagePluginCatalog.map(({ operation }) => operation),
]);

// Local OpenAI-compatible services may run without authentication. Never send
// an empty Bearer token; retain normal authentication when a key is configured.
export function hasModelCredentials(model) {
  return Boolean(model && model.apiKey !== '••••••••' && (model.provider === 'local' || model.apiKey?.trim()));
}

export function bearerHeaders(model) {
  return model.apiKey?.trim() ? { Authorization: `Bearer ${model.apiKey}` } : {};
}

export const SENSENOVA_IMAGE_SIZES = senseNovaImagePreset.sizes.map(({ value }) => value);

const IMAGE_PRESETS = {
  local: { baseUrl: 'http://127.0.0.1:8000/v1', model: '', imageApiFormat: 'openai_images', sizeOptions: ['1024x1024'], outputFormats: ['png'], transparentBackground: false, maxCount: 1 },
  sensenova: { baseUrl: 'https://token.sensenova.cn/v1', model: senseNovaImagePreset.model, imageApiFormat: 'openai_images', sizeOptions: SENSENOVA_IMAGE_SIZES, outputFormats: ['png'], transparentBackground: false, maxCount: 4 },
  openai: { baseUrl: 'https://api.openai.com/v1', model: imageModelVariants.openai[0].id, imageApiFormat: 'openai_images', sizeOptions: ['1024x1024', '1536x1024', '1024x1536'], outputFormats: ['png', 'jpeg', 'webp'], transparentBackground: true, maxCount: 4 },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: imageModelVariants.gemini[0].id, imageApiFormat: 'gemini_interactions', sizeOptions: ['1024x1024', '1536x1024', '1024x1536'], outputFormats: ['png', 'jpeg'], transparentBackground: false, maxCount: 1 },
  grok: { baseUrl: 'https://api.x.ai/v1', model: 'grok-imagine-image-2.0', imageApiFormat: 'grok_images', sizeOptions: ['1024x1024', '1536x1024', '1024x1536'], outputFormats: ['jpeg'], transparentBackground: false, maxCount: 4 },
  seedream: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: imageModelVariants.seedream[0].id, imageApiFormat: 'seedream_images', sizeOptions: ['2048x2048', '2304x1536', '1536x2304', '2560x1440', '1440x2560', '1024x1024'], outputFormats: ['png', 'jpeg'], transparentBackground: false, maxCount: 4 },
  qwen: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-image-3.0-pro', imageApiFormat: 'qwen_images', sizeOptions: ['1024x1024', '1536x1024', '1024x1536', '2048x2048', '1664x928', '928x1664'], outputFormats: ['png'], transparentBackground: false, maxCount: 4 },
  flux: { baseUrl: 'https://api.bfl.ai/v1', model: imageModelVariants.flux[0].id, imageApiFormat: 'bfl_flux', sizeOptions: ['1024x1024', '1536x1024', '1024x1536', '2048x2048', '1920x1088', '1088x1920'], outputFormats: ['png', 'jpeg', 'webp'], transparentBackground: false, maxCount: 4 },
  custom: { baseUrl: '', model: '', imageApiFormat: 'openai_images', sizeOptions: ['1024x1024', '1536x1024', '1024x1536'], outputFormats: ['png'], transparentBackground: false, maxCount: 1 },
  mock: { baseUrl: 'mock://local', model: 'mock-image', imageApiFormat: 'openai_images', sizeOptions: ['1024x1024', '1536x1024', '1024x1536'], outputFormats: ['png'], transparentBackground: false, maxCount: 4 },
};

function validSizeOptions(value, fallback) {
  const sizes = Array.isArray(value) ? value.map((item) => String(item).trim()).filter((item) => /^\d{2,4}x\d{2,4}$/.test(item)) : [];
  return [...new Set(sizes)].slice(0, 20).length ? [...new Set(sizes)].slice(0, 20) : fallback;
}

function imagePreset(provider, modelName = '', endpointVersion) {
  const preset = IMAGE_PRESETS[IMAGE_PROVIDERS.has(provider) ? provider : 'openai'];
  const model = modelName || preset.model;
  return (provider === 'qwen' && /^qwen-image-2\.1-(pro|turbo)$/.test(model)) ||
    (provider === 'seedream' && isSeedream55(model, endpointVersion))
    ? { ...preset, transparentBackground: true } : preset;
}

export function imageApiFormat(model) {
  if (IMAGE_API_FORMATS.has(model?.imageApiFormat)) return model.imageApiFormat;
  if (model?.provider === 'gemini') return 'gemini_interactions';
  if (model?.provider === 'grok') return 'grok_images';
  if (model?.provider === 'seedream') return 'seedream_images';
  if (model?.provider === 'qwen') return 'qwen_images';
  if (model?.provider === 'flux') return 'bfl_flux';
  return 'openai_images';
}

function normalizeImageModel(model) {
  const provider = IMAGE_PROVIDERS.has(model.provider) ? model.provider : 'openai';
  const protocol = imageApiFormat(model);
  const endpointVersion = protocol === 'seedream_images' ? seedreamEndpointVersion(model.model, model.seedreamEndpointVersion) : undefined;
  const preset = imagePreset(provider, model.model, endpointVersion);
  const capabilities = Array.isArray(model.capabilities) ? model.capabilities : ['text_to_image'];
  const supportedCapabilities = [];
  if (capabilities.includes('text_to_image')) supportedCapabilities.push('text_to_image');
  if (capabilities.some(value => IMAGE_EDIT_CAPABILITIES.has(value))) supportedCapabilities.push('edit_prompt');
  const allowedFormats = protocol === 'qwen_images' ? ['png'] : ['gemini_interactions', 'seedream_images'].includes(protocol) ? ['png', 'jpeg'] : protocol === 'grok_images' ? ['jpeg'] : ['png', 'jpeg', 'webp'];
  const outputFormats = Array.isArray(model.outputFormats)
    ? [...new Set(model.outputFormats.map((item) => String(item).toLowerCase()).filter((item) => allowedFormats.includes(item)))].slice(0, 3)
    : preset.outputFormats.filter(item => allowedFormats.includes(item));
  return {
    ...model,
    provider,
    imageApiFormat: protocol,
    seedreamEndpointVersion: endpointVersion,
    capabilities: supportedCapabilities,
    sizeOptions: validSizeOptions(model.sizeOptions, preset.sizeOptions),
    outputFormats: outputFormats.length ? outputFormats : [allowedFormats[0]],
    transparentBackground: (protocol === 'openai_images' ||
      (protocol === 'qwen_images' && /^qwen-image-2\.1-(pro|turbo)$/.test(model.model)) ||
      (protocol === 'seedream_images' && isSeedream55(model.model, endpointVersion))) &&
      Boolean(model.transparentBackground ?? preset.transparentBackground),
    maxCount: Math.max(1, Math.min(4, Number(model.maxCount) || preset.maxCount)),
  };
}

function hostnameOf(value) {
  try { return new URL(value).hostname; }
  catch { return ''; }
}

// The legacy multimodal API is hosted at api.sensenova.cn and uses the
// /llm/chat-completions route. Token Plan's newer multimodal models (such as
// sensenova-6.8-flash-lite) are OpenAI Chat Completions-compatible and use
// token.sensenova.cn/v1/chat/completions instead.
export function isSenseNovaLegacyVisionEndpoint(value) {
  return /^api\.sensenova\.cn$/i.test(hostnameOf(value));
}

export function isSenseNovaTokenChatEndpoint(value) {
  return /^token\.sensenova\.(?:cn|ai)$/i.test(hostnameOf(value));
}

export function visionApiFormat(model) {
  if (VISION_API_FORMATS.has(model?.apiFormat)) return model.apiFormat;
  // Before apiFormat existed, Dots/askdiandian was the sole Messages-style
  // adapter. Preserve that route while defaulting every other legacy vision
  // configuration to its previous Chat Completions behavior.
  return /(?:^|\.)askdiandian\.com$/i.test(hostnameOf(normalizeBaseUrl(model?.baseUrl)))
    ? 'anthropic_messages'
    : 'chat_completions';
}

export function visionEndpoint(model) {
  const baseUrl = normalizeBaseUrl(model?.baseUrl);
  const format = visionApiFormat(model);
  const pathSuffix = format === 'anthropic_messages' ? '/messages' : format === 'responses' ? '/responses' : '/chat/completions';
  if (baseUrl.toLowerCase().endsWith(pathSuffix)) return baseUrl;
  if (format === 'anthropic_messages' && /(?:^|\.)askdiandian\.com$/i.test(hostnameOf(baseUrl))) return `${baseUrl}/messages`;
  if (format === 'anthropic_messages' && /\/v1$/i.test(baseUrl)) return `${baseUrl}/messages`;
  if (format === 'anthropic_messages') return `${baseUrl}/v1/messages`;
  if (format === 'chat_completions' && isSenseNovaLegacyVisionEndpoint(baseUrl)) return `${baseUrl}/llm/chat-completions`;
  return `${baseUrl}${pathSuffix}`;
}

function readStoredModels() {
  try {
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    return { ...config, models: Array.isArray(config?.models) ? config.models : [] };
  } catch { return { active_model: '', models: [] }; }
}

export function readModels() {
  try {
    const config = readStoredModels();
    config.models = config.models.map((model) => {
      const baseUrl = normalizeBaseUrl(model.baseUrl);
      const normalized = {
        ...model,
        type: model.type === 'vision' ? 'vision' : 'image',
        baseUrl,
        ...(model.type === 'vision' ? { apiFormat: visionApiFormat({ ...model, baseUrl }) } : {}),
      };
      return normalized.type === 'image' ? normalizeImageModel(normalized) : normalized;
    });
    if (!config.active_vision_model || !config.models.some((model) => model.id === config.active_vision_model && model.type === 'vision')) {
      config.active_vision_model = config.models.find((model) => model.type === 'vision')?.id || '';
    }
    return config;
  }
  catch { return { active_model: '', models: [] }; }
}

export function writeModels(config) {
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}

export function publicModel(model) {
  return { ...model, apiKey: model.apiKey ? '••••••••' : '' };
}

export function upsertModel(input, modelId) {
  const config = readModels();
  const index = modelId ? config.models.findIndex((item) => item.id === modelId) : -1;
  const existing = index >= 0 ? config.models[index] : null;
  const requestedId = String(input.id || '').trim();
  const type = input.type === 'vision' ? 'vision' : 'image';
  const requestedProvider = IMAGE_PROVIDERS.has(input.provider) ? input.provider : 'openai';
  if (type === 'vision' && ['gemini', 'grok', 'seedream', 'qwen', 'flux'].includes(requestedProvider)) throw Object.assign(new Error('该预设当前仅支持配置为图片生成模型'), { status: 400 });
  const provider = requestedProvider;
  const endpointVersion = input.seedreamEndpointVersion === undefined && input.model === existing?.model
    ? existing?.seedreamEndpointVersion : input.seedreamEndpointVersion;
  const preset = imagePreset(provider, input.model, endpointVersion);
  const defaultBaseUrl = type === 'vision' ? (provider === 'local' ? 'http://127.0.0.1:1234/v1' : provider === 'sensenova' ? 'https://api.sensenova.cn/v1' : 'https://api.openai.com/v1') : preset.baseUrl;
  const defaultModel = type === 'vision' ? (provider === 'local' ? '' : provider === 'sensenova' ? 'SenseChat-V6.5' : 'gpt-4.1-mini') : preset.model;
  if (existing && config.active_model === existing.id && type === 'vision') {
    throw Object.assign(new Error('当前默认图片生成模型不能改为视觉识别模型，请先设定另一个图片生成默认模型'), { status: 400 });
  }
  const model = {
    // Empty IDs make the workbench fall back to the active model. Always assign
    // a stable ID for newly created models, even when the form submits id: ''.
    id: existing?.id || requestedId || uid(),
    name: String(input.name || '未命名模型'),
    type,
    provider,
    ...(type === 'vision' ? { apiFormat: VISION_API_FORMATS.has(input.apiFormat) ? input.apiFormat : visionApiFormat(existing || input) } : {}),
    baseUrl: normalizeBaseUrl(input.baseUrl || defaultBaseUrl),
    apiKey: input.apiKey === '••••••••' ? existing?.apiKey ?? '' : String(input.apiKey || ''),
    model: String(input.model || defaultModel),
    capabilities: Array.isArray(input.capabilities) ? input.capabilities
      : existing?.type === type ? existing.capabilities
      : type === 'vision' ? ['image_understanding'] : ['text_to_image'],
    defaultParams: input.defaultParams && typeof input.defaultParams === 'object' ? input.defaultParams : (type === 'vision' ? {} : { size: preset.sizeOptions[0], count: 1, quality: 'auto' }),
    ...(type === 'image' ? {
      imageApiFormat: IMAGE_API_FORMATS.has(input.imageApiFormat) ? input.imageApiFormat : imageApiFormat(existing || { provider }),
      seedreamEndpointVersion: endpointVersion,
      sizeOptions: validSizeOptions(input.sizeOptions, existing?.sizeOptions || preset.sizeOptions),
      outputFormats: Array.isArray(input.outputFormats) ? input.outputFormats : (existing?.outputFormats || preset.outputFormats),
      transparentBackground: typeof input.transparentBackground === 'boolean' ? input.transparentBackground : (existing?.transparentBackground ?? preset.transparentBackground),
      maxCount: Math.max(1, Math.min(4, Number(input.maxCount) || existing?.maxCount || preset.maxCount)),
    } : {}),
  };
  if (model.type === 'image') Object.assign(model, normalizeImageModel(model));
  if (index >= 0) config.models[index] = model; else config.models.push(model);
  if (model.type === 'vision') {
    if (!config.active_vision_model) config.active_vision_model = model.id;
  } else if (!config.active_model) config.active_model = model.id;
  writeModels(config);
  return publicModel(model);
}

export function removeModel(modelId) {
  const config = readModels();
  config.models = config.models.filter((item) => item.id !== modelId);
  if (config.active_model === modelId) config.active_model = config.models.find((item) => item.type === 'image')?.id ?? '';
  if (config.active_vision_model === modelId) config.active_vision_model = config.models.find((item) => item.type === 'vision')?.id ?? '';
  writeModels(config);
}

export function reorderModel(input) {
  const { modelId, targetId, position } = input ?? {};
  if (typeof modelId !== 'string' || typeof targetId !== 'string' || modelId === targetId ||
      !['before', 'after'].includes(position)) {
    throw Object.assign(new Error('模型排序参数无效'), { status: 400, code: 'model.invalidOrder' });
  }
  const config = readStoredModels();
  const model = config.models.find(item => item.id === modelId);
  const target = config.models.find(item => item.id === targetId);
  if (!model || !target) {
    throw Object.assign(new Error('排序的模型已不存在'), { status: 404, code: 'model.notFound' });
  }
  const sameGroup = item => (item.type === 'vision') === (model.type === 'vision');
  if (!sameGroup(target)) {
    throw Object.assign(new Error('只能在同一类型的模型之间排序'), { status: 400, code: 'model.invalidOrder' });
  }

  const group = config.models.filter(item => sameGroup(item) && item.id !== modelId);
  const targetIndex = group.indexOf(target);
  group.splice(targetIndex + (position === 'after' ? 1 : 0), 0, model);
  let index = 0;
  const ordered = config.models.map(item => sameGroup(item) ? group[index++] : item);
  if (ordered.some((item, i) => item !== config.models[i])) writeModels({ ...config, models: ordered });
  return { modelIds: ordered.map(item => item.id) };
}
