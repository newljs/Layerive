import type { Workflow, WorkflowRun, WorkflowListing } from './types';
import type { BasicOptions, LayerBounds } from './basicTools/types';
import { imagePluginForOperation } from './plugins/catalog';
import type { ImagePluginManifest, ModelMove } from './types';
import { tf } from './i18n';
import type { BatchEditProgress, BatchEditResult, CleanupMode, ExtractionMode, FusionMode, GenerateResult, GenerationTask, GalleryEntryItem, LocalEditReference, ModelConfig, ModelExecutionLog, ModelsPayload, Project, ProjectBundle, ProjectImage, TextSegment } from './types';

export class ApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json', ...init.headers } : init?.headers,
  });
  await checkResponse(response);
  return response.json().catch(() => ({})) as Promise<T>;
}

async function checkResponse(response: Response) {
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const status = response.status;
    const serverText: string = payload.error || tf('api.requestFailed', '请求失败', { status });
    // 服务端错误码化后按 err.<code> 取词；字典缺码时回退服务端原文（含旧版纯文本）。
    throw new ApiError(payload.code ? tf(`err.${payload.code}`, serverText, payload.params) : serverText, status, payload.code);
  }
}

function downloadFile(url: string) {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = '';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function runImagePlugin(id: string, pluginId: string, input: Record<string, unknown>) {
  return request<GenerateResult>('/api/projects/' + encodeURIComponent(id) + '/plugins/' + encodeURIComponent(pluginId) + '/run', { method: 'POST', body: JSON.stringify(input) });
}

export type TrashedProject = { id: string; name: string; deletedAt: string; bytes: number };

export type VectorLine = { text: string; rect: NonNullable<TextSegment['rect']>; color: string; bold: boolean };
export type VectorOptions = {
  reuseText?: boolean;
  lines?: VectorLine[];
  mode: 'auto' | 'logo' | 'ink' | 'art' | 'poster';
  quality: 'fast' | 'standard' | 'high';
  detail: number;
  smooth: number;
};
export type VectorResult = {
  bytes: number;
  style: Exclude<VectorOptions['mode'], 'auto'> | 'native';
  svg?: string; signature?: string; preview: string;
  paths: number; colors: number; width: number; height: number;
};

export const api = {
  previewBasic: async (id: string, imageId: string, options: BasicOptions, signal: AbortSignal) => {
    const response = await fetch(`/api/projects/${id}/basic-tools/preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ imageId, options }),
    });
    await checkResponse(response);
    const bounds: LayerBounds = JSON.parse(response.headers.get('X-Layerive-Bounds') || '{}');
    return { blob: await response.blob(), bounds };
  },
  saveBasic: (id: string, imageId: string, options: BasicOptions) =>
    request<{taskId: string}>(`/api/projects/${id}/basic-tools/save`, { method: 'POST', body: JSON.stringify({ imageId, options }) }),
  mergeVersions: (id: string, imageId: string, strokes: import('../server/version-pixels.mjs').Stroke[]) =>
    request<{taskId: string; status: 'generating'}>(`/api/projects/${id}/version-merge`, { method: 'POST', body: JSON.stringify({ imageId, strokes }) }),
  vectorUrl: (id: string, imageId: string) => `/api/projects/${id}/vectors/${imageId}`,
  savedVectorText: (id: string, imageId: string, signal: AbortSignal) =>
    request<{ lines: VectorLine[] }>(`/api/projects/${id}/vectors/${imageId}?text=1`, { signal }),
  recognizeVectorText: (id: string, imageId: string, engine: 'paddle' | 'vision', visionModelId: string | undefined, signal: AbortSignal) =>
    request<{ segments: VectorLine[]; cached: boolean; skipped: number; modelName: string }>(`/api/projects/${id}/recognize-text`, {
      method: 'POST', signal, body: JSON.stringify({ imageId, engine, visionModelId, purpose: 'svg' }),
    }),
  vectorize: (id: string, imageId: string, options: VectorOptions, preview: boolean, signal: AbortSignal) =>
    request<VectorResult>(`/api/projects/${id}/vectorize`, { method: 'POST', body: JSON.stringify({ imageId, ...options, preview }), signal }),
  saveVector: (id: string, imageId: string, { svg, signature }: VectorResult) =>
    request<ProjectBundle>(`/api/projects/${id}/vectorize/save`, { method: 'POST', body: JSON.stringify({ imageId, svg, signature }) }),
  imagePlugins: () => request<{ plugins: ImagePluginManifest[]; errors?: { directory: string; message: string }[] }>('/api/plugins'),
  runImagePlugin,
  listProjects: () => request<{ projects: Project[] }>('/api/projects'),
  listTrashedProjects: () => request<{ projects: TrashedProject[] }>('/api/projects/trash'),
  restoreProject: (id: string) => request<{ ok: boolean }>('/api/projects/trash/' + encodeURIComponent(id), { method: 'POST' }),
  purgeProject: (id: string) => request<{ ok: boolean }>('/api/projects/trash/' + encodeURIComponent(id), { method: 'DELETE' }),
  createProject: (input: { name: string; description?: string; defaultModelId?: string }) =>
    request<ProjectBundle>('/api/projects', { method: 'POST', body: JSON.stringify(input) }),
  getProject: (id: string) => request<ProjectBundle>(`/api/projects/${id}`),
  updateProject: (id: string, input: Record<string, unknown>) =>
    request<ProjectBundle>(`/api/projects/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  deleteProject: (id: string) => request<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),
  duplicateProject: (id: string) => request<ProjectBundle>(`/api/projects/${id}/duplicate`, { method: 'POST' }),
  exportProject: (id: string) => downloadFile(`/api/projects/${id}/export`),
  importProject: (file: File) =>
    request<ProjectBundle>('/api/projects/import', { method: 'POST', body: file, headers: { 'Content-Type': 'application/zip' } }),
  downloadBackup: () => downloadFile('/api/backup'),
  restoreBackup: (file: File) =>
    request<{ ok: boolean; restartRequired: boolean; safetyBackup: string }>('/api/backup/restore', { method: 'POST', body: file, headers: { 'Content-Type': 'application/zip' } }),
  deleteVersion: (projectId: string, versionId: string, force = false) =>
    request<ProjectBundle>(`/api/projects/${projectId}/versions/${versionId}${force ? '?force=1' : ''}`, { method: 'DELETE' }),
  downloadVersionImages: (projectId: string, versionId: string) =>
    downloadFile(`/api/projects/${projectId}/versions/${versionId}/download`),
  generate: (id: string, input: Record<string, unknown>) =>
    request<GenerateResult>(`/api/projects/${id}/generate`, { method: 'POST', body: JSON.stringify(input) }),
  startBatchEdit: (id: string, input: { imageId: string; modelId: string; parentVersionId?: string | null; template?: string; quantity?: number; variables?: Array<{ name: string; values: string[] }>; prompts?: string[]; params?: Record<string, unknown> }) =>
    request<BatchEditResult>(`/api/projects/${id}/batch-edit`, { method: 'POST', body: JSON.stringify(input) }),
  startBatchGenerate: (id: string, input: { modelId: string; parentVersionId?: string | null; template?: string; quantity?: number; variables?: Array<{ name: string; values: string[] }>; prompts?: string[]; stylePrompt?: string; params?: Record<string, unknown> }) =>
    request<BatchEditResult>(`/api/projects/${id}/batch-generate`, { method: 'POST', body: JSON.stringify(input) }),
  getBatchEdit: (id: string, taskId: string) => request<BatchEditProgress>(`/api/projects/${id}/batch-edits/${taskId}`),
  listGeneratingTasks: (id: string) => request<{ tasks: GenerationTask[] }>(`/api/projects/${id}/tasks`),
  modelLogs: (id: string, limit = 100) => request<{ logs: ModelExecutionLog[] }>(`/api/projects/${id}/model-logs?limit=${limit}`),
  getTask: (id: string, taskId: string) => request<GenerationTask>(`/api/projects/${id}/tasks/${taskId}`),
  cancelTask: (id: string, taskId: string) => request<{ ok: boolean; status: string }>(`/api/projects/${id}/tasks/${taskId}/cancel`, { method: 'POST' }),
  recognizeText: (id: string, imageId: string, engine: 'paddle' | 'vision', visionModelId: string | undefined, signal: AbortSignal) =>
    request<{ segments: TextSegment[]; modelName: string; cached: boolean }>(`/api/projects/${id}/recognize-text`, { method: 'POST', signal, body: JSON.stringify({ imageId, engine, visionModelId }) }),
  editText: (id: string, input: { engine: 'paddle' | 'vision' | 'manual'; imageId: string; modelId: string; visionModelId?: string; parentVersionId?: string | null; segments: TextSegment[]; params?: Record<string, unknown> }) =>
    runImagePlugin(id, imagePluginForOperation('edit_text').id, input),
  fusion: (id: string, input: { imageId: string; referenceImageId: string; modelId: string; visionModelId?: string; mode: FusionMode; point: { x: number; y: number }; instruction?: string; params?: Record<string, unknown> }) =>
    runImagePlugin(id, imagePluginForOperation('fusion').id, input),
  localEdit: (id: string, input: { imageId: string; modelId: string; visionModelId?: string; parentVersionId?: string | null; instruction: string; reference?: LocalEditReference; rect: { x: number; y: number; width: number; height: number }; params?: Record<string, unknown> }) =>
    runImagePlugin(id, imagePluginForOperation('local_edit').id, input),
  removeElement: (id: string, input: { imageId: string; modelId: string; visionModelId?: string; parentVersionId?: string | null; mode?: CleanupMode; rect?: { x: number; y: number; width: number; height: number }; instruction?: string; keepPoints?: Array<{ x: number; y: number }>; params?: Record<string, unknown> }) =>
    runImagePlugin(id, imagePluginForOperation('remove_element').id, input),
  localEditBatch: (id: string, input: { imageId: string; modelId: string; visionModelId?: string; parentVersionId?: string | null; rect: { x: number; y: number; width: number; height: number }; instructions: string[]; reference?: LocalEditReference; params?: Record<string, unknown> }) =>
    request<BatchEditResult>(`/api/projects/${id}/local-edit-batch`, { method: 'POST', body: JSON.stringify(input) }),
  outpaint: (id: string, input: { imageId: string; modelId: string; parentVersionId?: string | null; size: string; params?: Record<string, unknown> }) =>
    runImagePlugin(id, imagePluginForOperation('outpaint').id, input),
  enhance: (id: string, input: { imageId: string; modelId: string; parentVersionId?: string | null; params?: Record<string, unknown> }) =>
    runImagePlugin(id, imagePluginForOperation('enhance').id, input),
  removeWatermark: (id: string, input: { imageId: string; modelId: string; visionModelId?: string; parentVersionId?: string | null; params?: Record<string, unknown> }) =>
    runImagePlugin(id, imagePluginForOperation('remove_watermark').id, input),
  removeBackground: (id: string, input: { imageId: string; modelId: string; visionModelId?: string; parentVersionId?: string | null; params?: Record<string, unknown> }) =>
    runImagePlugin(id, imagePluginForOperation('remove_background').id, input),
  extractAsset: (id: string, input: { imageId: string; modelId: string; visionModelId?: string; parentVersionId?: string | null; rect: { x: number; y: number; width: number; height: number }; crop: { data: string; mimeType: string; padded?: boolean }; mode?: ExtractionMode; hint?: string; params?: Record<string, unknown> }) =>
    runImagePlugin(id, imagePluginForOperation('extract_asset').id, input),
  uploadImage: (id: string, input: { data: string; mimeType: string; name: string; referenceOnly?: boolean }) =>
    request<ProjectBundle>(`/api/projects/${id}/images`, { method: 'POST', body: JSON.stringify(input) }),
  gallery: () => request<{ entries: GalleryEntryItem[] }>('/api/gallery'),
  saveGalleryEntry: (input: { id?: string; title: string; category: string; prompt: string; stylePrompt: string; image?: { data: string; mimeType: string } | null }) =>
    request<{ entry: GalleryEntryItem }>(`/api/gallery`, { method: 'POST', body: JSON.stringify(input) }),
  updateGalleryEntry: (id: string, input: { title?: string; category?: string; prompt?: string; stylePrompt?: string; image?: { data: string; mimeType: string } | null }) =>
    request<{ entry: GalleryEntryItem }>(`/api/gallery/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  deleteGalleryEntry: (id: string) => request<{ ok: boolean }>(`/api/gallery/${id}`, { method: 'DELETE' }),
  analyzeGalleryImage: (input: { data: string; mimeType: string; visionModelId?: string }) =>
    request<{ title: string; prompt: string; stylePrompt: string }>('/api/gallery/analyze', { method: 'POST', body: JSON.stringify(input) }),
  addGalleryFromProject: (input: { projectId: string; imageId: string; visionModelId?: string }) =>
    request<{ entry: GalleryEntryItem }>('/api/gallery/from-image', { method: 'POST', body: JSON.stringify(input) }),
  models: () => request<ModelsPayload>('/api/models'),
  reorderModel: (move: ModelMove) => request<{ modelIds: string[] }>('/api/models/reorder', { method: 'POST', body: JSON.stringify(move) }),
  createModel: (input: Partial<ModelConfig>) => request<{ model: ModelConfig }>('/api/models', { method: 'POST', body: JSON.stringify(input) }),
  updateModel: (id: string, input: Partial<ModelConfig>) => request<{ model: ModelConfig }>(`/api/models/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  revealModelApiKey: (id: string) => request<{ apiKey: string }>(`/api/models/${id}/api-key`, { method: 'POST' }),
  deleteModel: (id: string) => request<{ ok: boolean }>(`/api/models/${id}`, { method: 'DELETE' }),
  activateModel: (id: string) => request<{ ok: boolean }>(`/api/models/${id}/activate`, { method: 'POST' }),
  activateVisionModel: (id: string) => request<{ ok: boolean }>(`/api/models/${id}/activate-vision`, { method: 'POST' }),
  testModel: (id: string) => request<{ ok: boolean; latency: number; message: string; code?: string }>(`/api/models/${id}/test`, { method: 'POST' }),
  testModelConfig: (input: Partial<ModelConfig>) => request<{ ok: boolean; latency: number; message: string; code?: string }>('/api/models/test-config', { method: 'POST', body: JSON.stringify(input) }),
};

const workflowPath = '/api/workflows';
const runPath = '/api/workflow-runs';
const workflowPost = <T>(path: string, input: unknown) => request<T>(path, { method: 'POST', body: JSON.stringify(input) });
type WorkflowSource = {id:string; index:number|'reference'; step:number};
const origins = new WeakMap<File,WorkflowSource>();
const workflowInput = async (file: File) => origins.has(file) ? {source: origins.get(file)} : {data: await readFileAsDataUrl(file)};
export const workflowApi = {
  sourceURL:(file:Blob,thumb:boolean)=>{
    const ref=file instanceof File && origins.get(file);
    return ref?runPath+'/'+ref.id+'/files/'+ref.index+'/'+ref.step+'/png'+(thumb?'?thumb':''):undefined;
  },
  // A lightweight handle keeps a 50-image history batch out of browser memory.
  original: (source:WorkflowSource,name:string)=>{
    const file=new File([],name,{type:'image/png'});
    origins.set(file,source);
    return file;
  },
  check: (flow:Workflow) => workflowPost<{image?:string;vision?:string;pair:boolean}>(workflowPath+'/check', flow),
  posterURL: (id: string) => workflowPath + '/poster-backgrounds/' + id,
  uploadPoster: async (file: File) =>
    workflowPost<{ width: number; height: number; background: { id: string; size: number } }>(
      workflowPath + '/poster-backgrounds', { data: await readFileAsDataUrl(file) },
    ),
  sheet: (data:string) => workflowPost<{book:string;rels:string;sheets:Record<string,string>;strings?:string}>(workflowPath+'/sheet',{data}),
  project: (id:string,index:number|'all',projectId:string,name:string) =>
    workflowPost<{projectId:string;count:number}>(runPath+'/'+id+'/project',{index,projectId,name}),
  preview: async (flow: Workflow, file: File, signal: AbortSignal) => {
    const data = await workflowInput(file);
    signal.throwIfAborted();
    const response = await fetch(workflowPath + '/preview', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flow, ...data }),
    });
    await checkResponse(response);
    return response.blob();
  },
  flows: () => request<{ flows: Workflow[] }>(workflowPath),
  history: async (query: string, signal: AbortSignal, tag?: string) => {
    const response = await fetch(runPath + '?' + query, {
      signal, cache: 'no-store', headers: tag ? { 'If-None-Match': tag } : {},
    });
    if (response.status === 304) return null;
    await checkResponse(response);
    return { data: await response.json() as WorkflowListing, tag: response.headers.get('ETag') || undefined };
  },
  save: (flow: Workflow) => workflowPost<Workflow>(flow.id ? workflowPath + '/' + flow.id : workflowPath, flow),
  delete: (id: string, isRun = false) => request((isRun ? runPath : workflowPath) + '/' + id, { method: 'DELETE' }),
  create: (flow: Workflow) => workflowPost<WorkflowRun>(runPath, flow),
  upload: async (id: string, file: File, role?: 'reference',values?:Record<string,string>) => workflowPost<WorkflowRun>(runPath + '/' + id + '/inputs', {
    name: file.name, ...await workflowInput(file), role, values,
  }),
  get: (id: string) => request<WorkflowRun>(runPath + '/' + id),
  act: (id: string, action: string, index?: number) => workflowPost<WorkflowRun>(runPath + '/' + id + '/' + action, { index }),
  resultPath: (id: string) => runPath + '/' + id,
};

export function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(tf('api.readImageFailed', '读取图片失败')));
    reader.readAsDataURL(file);
  });
}

// List/thumbnail contexts load a downscaled copy; the canvas keeps the full
// image. The server keeps smaller originals and skips animated sources.
export function thumbUrl(image: Pick<ProjectImage, 'url'>, width = 480) {
  return `${image.url}?w=${width}`;
}
