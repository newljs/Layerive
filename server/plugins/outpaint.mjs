// Trusted built-in operation; model requests and persistence belong to the host.
import catalog from './catalog.json' with { type: 'json' };
function create(host, input) {
  const { projectId, imageOrThrow, httpError } = host;
  const image = imageOrThrow(projectId, input.imageId);
  const size = String(input.size || '').trim();
  if (!/^\d{2,4}x\d{2,4}$/.test(size)) throw httpError(400, 'outpaint.invalidSize', '请选择有效的扩图目标尺寸');
  const [width, height] = size.split('x').map(Number);
  if (width < 256 || height < 256 || width > 4096 || height > 4096) throw httpError(400, 'outpaint.sizeOutOfRange', '扩图目标尺寸不在允许范围内');
  const direction = width / height > (image.width || width) / (image.height || height) ? '向左右扩展画面' : width / height < (image.width || width) / (image.height || height) ? '向上下扩展画面' : '向四周自然补全画面';
  const prompt = [
    `以输入图片为核心，${direction}，将最终画布扩展为 ${size}。`,
    '完整保留原图的人物、主体、文字、物体、构图、细节和风格。原图范围内保留已有的色相、饱和度、明暗关系和光影，避免裁切、重绘和统一调色。',
    '仅在新增画布区域延展背景、场景、纹理和必要元素。以对应原图边缘的颜色、亮度、纹理和光照为基准自然延续，保持透视一致，使接缝处看不出色带、色差或明暗跳变。',
    '不要添加不相关的新主体、文字、水印或边框。',
  ].join('\n');
  return host.generation({ prompt, operation: 'outpaint', modelId: input.modelId, inputImageId: image.id, parentVersionId: input.parentVersionId || image.version_id || null, params: { ...(input.params || {}), size } }, { prompt });
}

export default {
  ...catalog.find(plugin => plugin.operation === 'outpaint'),
  create,
  taskInput: () => ({ stage: 'generating' }),
  prepare: async (_host, image, state) => ({ image, prompt: state.prompt }),
};
