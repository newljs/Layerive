import type { Kind as WorkflowKind } from '../server/workflows/catalog.mjs';

export type PosterBox = { x: number; y: number; w: number; h: number; hidden?: boolean; locked?: boolean };
export type PosterText = PosterBox & {
  font?: 'sans' | 'serif' | 'monospace';
  fontSize?: number;
  tracking?: number;
  text: string;
  color: string;
  bold: boolean;
  align: 'left' | 'center' | 'right';
};
export type PosterLayout = {
  order?: number[];
  width: number;
  height: number;
  background?: { id: string; size: number };
  color: string;
  photo: PosterBox;
  fit: 'contain' | 'cover';
  texts: PosterText[];
};
export type WorkflowStep = {
  type: WorkflowKind;
  value: string;
  headline?: string;
  subtitle?: string;
  instruction?: string;
  layout?: PosterLayout;
};
export type WorkflowBranch = { name: string; from: number; steps: WorkflowStep[]; format: string };
export type Workflow = {
  branches?: WorkflowBranch[];
  id?: string;
  name: string;
  steps: WorkflowStep[];
  format: string;
  auto: boolean;
  modelId: string;
  visionModelId: string;
};
export type WorkflowSummary = {
  id: string;
  flow: Workflow;
  preview?: { index: number; step: number; ext: 'png' | 'jpeg' | 'webp' };
  position?: number;
  error?: string;
  status: 'queued' | 'draft' | 'running' | 'paused' | 'trial' | 'interrupted' | 'canceled' | 'partial' | 'completed';
  updatedAt: string;
  trial: boolean;
  pausing: boolean;
  count: number;
  completed: number;
};
export type WorkflowListing = {
  runs: WorkflowSummary[];
  counts: Record<string, number>;
  previews?: WorkflowSummary[];
  page?: number;
  pages?: number;
  total?: number;
};
export type WorkflowRun = WorkflowSummary & {
  referenceName?: string;
  items: { branch?: number; values?: Record<string,string>; name: string; status: 'waiting' | 'running' | 'failed' | 'done'; error?: string; files: string[][] }[];
};

export type ExtractionMode = 'selection' | 'clothing' | 'accessory' | 'pattern' | 'background';
export type ImagePluginSnapshot = { id: string; version: string; apiVersion: number };
export type ImagePluginManifest = ImagePluginSnapshot & {
  operation: string;
  route: string;
  requirements: { image: string[]; vision: boolean; multipleImages: string };
  kind?: 'recipe';
  ui?: { name: PluginText; description: PluginText; icon: 'sparkle' | 'image' | 'edit' | 'background' | 'extract'; fields: PluginField[] };
};
export type PluginText = { zh: string; en: string };
export type PluginField = {
  key: string; type: 'text' | 'select' | 'boolean' | 'number' | 'image'; label: PluginText;
  required?: boolean; default?: string | number | boolean; maxLength?: number; min?: number; max?: number;
  options?: { value: string; label: PluginText }[];
  visibleWhen?: { field: string; equals: string[] };
};
export type CleanupMode = 'selection' | 'people' | 'clutter' | 'text' | 'room';
export type ModelMove = { modelId: string; targetId: string; position: 'before' | 'after' };

export type ModelConfig = {
  id: string;
  name: string;
  type: 'image' | 'vision';
  /** A preset only: it supplies sensible defaults and provider-specific UI copy. */
  provider: 'sensenova' | 'openai' | 'gemini' | 'grok' | 'seedream' | 'qwen' | 'flux' | 'custom' | 'local';
  /** The image request/response protocol, independent from the preset. */
  imageApiFormat?: 'openai_images' | 'gemini_interactions' | 'grok_images' | 'seedream_images' | 'qwen_images' | 'bfl_flux';
  seedreamEndpointVersion?: '5.5' | null;
  apiFormat?: 'anthropic_messages' | 'chat_completions' | 'responses';
  baseUrl: string;
  apiKey: string;
  model: string;
  capabilities: string[];
  defaultParams: { size?: string; count?: number; quality?: string };
  /** Per-model workspace options. Older saved models receive preset defaults. */
  sizeOptions?: string[];
  outputFormats?: Array<'png' | 'jpeg' | 'webp'>;
  transparentBackground?: boolean;
  maxCount?: number;
};

export type Project = {
  id: string;
  name: string;
  description: string;
  coverImageId: string | null;
  coverUrl: string | null;
  coverWidth: number | null;
  coverHeight: number | null;
  defaultModelId: string | null;
  currentVersionId: string | null;
  currentImageId: string | null;
  draft: Record<string, unknown>;
  isFavorite: boolean;
  versionCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ProjectImage = {
  id: string;
  projectId: string;
  versionId: string | null;
  taskId: string | null;
  sourceType: 'vector' | 'upload' | 'generated' | 'edited' | 'mask' | 'extract' | 'local_reference' | 'local_composite' | 'fusion_reference';
  url: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  fileSize: number;
  createdAt: string;
};

export type Message = {
  id: string;
  role: 'user' | 'assistant' | 'system';
  type: string;
  content: {
    text?: string;
    prompt?: string;
    prompts?: string[];
    /** Legacy messages created by the removed manual toggle. */
    splitPrompts?: boolean;
    promptMode?: 'auto' | 'same' | 'different';
    operation?: string;
    inputImageId?: string | null;
    outputImageIds?: string[];
    modelName?: string;
    versionId?: string;
    versionNumber?: number;
    message?: string;
    params?: Record<string, unknown>;
    /** 服务端持久化消息的稳定码（msg.* 字典），历史消息可能缺失；params 复用为插值参数。 */
    code?: string;
    batch?: { variableName?: string; variableNames?: string[]; values?: string[]; variables?: Array<{ name: string; values: string[] }>; prompts?: string[]; local?: boolean; completed?: number; failed?: number; canceled?: boolean };
  };
  createdAt: string;
};

export type Version = {
  id: string;
  number: number;
  operation: string;
  parentVersionId: string | null;
  selectedImageId: string | null;
  status: string;
  outputs: ProjectImage[];
  inputs: ProjectImage[];
  createdAt: string;
};

export type ProjectBundle = {
  project: Project;
  messages: Message[];
  versions: Version[];
  images: ProjectImage[];
};

export type ModelsPayload = { activeModel: string; activeVisionModel: string; models: ModelConfig[] };

export type TextSegment = {
  id: string;
  text: string;
  originalText: string;
  context: string;
  manual?: boolean;
  color?: string;
  bold?: boolean;
  rect?: { x: number; y: number; width: number; height: number };
};

export type GenerationTask = {
  id: string;
  plugin?: ImagePluginSnapshot | null;
  status: 'generating' | 'success' | 'partial' | 'failed' | 'canceled';
  operationType?: string;
  stage?: 'planning' | 'compositing' | 'generating' | 'preserving' | 'validating' | null;
  error: string | null;
  /** 服务端错误码（error_json.code），配合 msg.* 字典本地化。 */
  errorCode?: string | null;
  errorParams?: Record<string, string | number> | null;
  createdAt: string;
  finishedAt: string | null;
};

export type ModelExecutionLog = {
  id: string;
  taskId: string | null;
  modelId: string;
  modelName: string;
  modelType: 'image' | 'vision' | string;
  operationType: string;
  phase: string;
  status: 'running' | 'success' | 'failed' | 'canceled';
  prompt: string;
  generatedPrompt: string;
  request: Record<string, unknown>;
  response: Record<string, unknown> | string | null;
  reasoning: string;
  durationMs: number | null;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  createdAt: string;
};

export type LocalEditReference = { data: string; mimeType: string; name?: string };

export type GenerateResult = { taskId: string; status: string; userMessageId: string };

export type BatchEditItem = {
  index: number;
  values: Record<string, string>;
  status: 'pending' | 'generating' | 'success' | 'failed' | 'canceled';
  image: ProjectImage | null;
  error: string | null;
  durationMs: number | null;
};

export type BatchEditProgress = {
  id: string;
  status: 'generating' | 'success' | 'partial' | 'failed' | 'canceled';
  versionId: string | null;
  versionNumber: number | null;
  localEdit?: boolean;
  /** 批量文生图任务（无参考图）标记，用于区分文案。 */
  textBatch?: boolean;
  template: string;
  variableNames: string[];
  total: number;
  completed: number;
  failed: number;
  remaining: number;
  currentIndex: number | null;
  estimatedRemainingSeconds: number | null;
  items: BatchEditItem[];
  error: string | null;
  errorCode?: string | null;
  errorParams?: Record<string, string | number> | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

export type BatchEditResult = GenerateResult & { versionId: string };

export type GalleryEntryItem = {
  id: string;
  title: string;
  category: string;
  prompt: string;
  stylePrompt: string;
  image: string | null;
  source: 'manual' | 'project' | string;
  createdAt: string;
  updatedAt: string;
};

export type FusionMode = 'basic' | 'outfit' | 'pose' | 'group';
