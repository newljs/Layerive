// Trusted built-in operation; model requests and persistence belong to the host.
import catalog from './catalog.json' with { type: 'json' };
function create(host, input) {
  const { projectId, imageOrThrow } = host;
  const image = imageOrThrow(projectId, input.imageId);
  const prompt = [
    '将输入图片增强为更清晰、更精细的高清版本。改善边缘、纹理细节和对焦感，自然抑制压缩噪点、模糊和锯齿。',
    '保持原图各区域的色相、饱和度、明暗关系和光影，尤其保留大面积背景、品牌色、文字填色和阴影的原有观感。避免整体提亮、压暗、增艳、改变白平衡或为文字和图形添加描边。',
    '严格保持画布四边、画幅比例、主体、文字、排版、构图及所有已有元素的位置与大小。不要扩展画布、填充边缘、增加边框、裁切、拉伸、重新排版或重绘。',
  ].join('\n');
  return host.generation({ prompt, operation: 'enhance', modelId: input.modelId, inputImageId: image.id, parentVersionId: input.parentVersionId || image.version_id || null, params: input.params || {} }, { prompt });
}

export default {
  ...catalog.find(plugin => plugin.operation === 'enhance'),
  create,
  taskInput: () => ({ stage: 'generating' }),
  prepare: async (_host, image, state) => ({ image, prompt: state.prompt }),
};
