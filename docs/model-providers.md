# 新增图片模型接入

最后核对：2026-12-03。以下兼容性由官方协议核对和本地模拟测试确认，真实账户权限和服务输出仍需实际任务验证。

## 配置

进入「模型配置」→「添加图片生成模型」，选择对应预设及推荐型号，填写名称、API Key 后保存。表中首个型号是新建预设的默认值。已保存的模型与默认项继续使用原配置。生成、提示词改图、融合、局部编辑和批量任务共用同一适配。

| 预设 | 推荐型号 / 模型 ID | 默认 Base URL | 协议 |
| --- | --- | --- | --- |
| OpenAI | `gpt-image-2.6-sunburst`、`gpt-image-2.6-flare` | `https://api.openai.com/v1` | OpenAI Images |
| Gemini | `gemini-nano-banana-2.1`、`gemini-3-pro-image` | `https://generativelanguage.googleapis.com/v1beta` | Gemini Interactions |
| 豆包 Seedream | `doubao-seedream-5-5-261028`、`doubao-seedream-5-0-pro-260628`、`doubao-seedream-5-0-flash-260915` | `https://ark.cn-beijing.volces.com/api/v3` | Seedream Images |
| Qwen-Image | `qwen-image-3.0-pro`、`qwen-image-3.0`、`qwen-image-2.1-pro`、`qwen-image-2.1-turbo` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | Qwen Images |
| FLUX | `flux-3-image`、`flux-3-image-klein`、`flux-2-pro` | `https://api.bfl.ai/v1` | BFL FLUX |

方舟可使用已开通的模型 ID 或接入点 ID。使用 `ep-…` 接入点时，若方舟实际绑定了 Seedream 5.5，可在「接入点模型版本」显式选 5.5，启用对应尺寸上限和透明 PNG。未声明版本的接入点沿用原兼容范围。百炼模型、Key 与域名必须同地域，可将北京旧域名替换为 `https://<WorkspaceId>.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`；旧域名仍被官方支持。选择其他地域时填写该地域官方域名。预设与协议独立，可在「自定义」中使用相同协议连接兼容网关。

## 功能与限制

| 项目 | Seedream 5.5 / 5.0 | Qwen-Image | FLUX 3 / FLUX.2 Pro |
| --- | --- | --- | --- |
| 文生图、提示词改图 | 支持 | 支持 | 支持 |
| 有序参考输入上限 | 10 图 | 3.0 为 3 图；2.1 为 10 图 | FLUX 3 为 10 图，FLUX.2 Pro 为 8 图 |
| 多候选 | 应用逐张调度，最多 4 张，并发 2 | 原生整数 n，应用最多 4 张 | 应用逐张调度，最多 4 张，并发 2 |
| 输出格式 | PNG / JPEG | PNG | PNG / JPEG / WebP |
| 透明生成 / 去背景 | 官方 ID 的 5.5 支持原生 RGBA；去背景需通过 Alpha 校验 | 仅官方名称的 2.1 Pro / Turbo 开放；去背景需通过 Alpha 校验 | 不开放 |
| 取图 | Base64 或 URL | URL；兼容网关也可返回 Base64 | 异步提交、轮询、下载 |

GPT Image 文生图通过 JSON 提交 `/images/generations`，自动返回 Base64，省略旧 `response_format` 字段。改图通过 multipart 提交有序图片至 `/images/edits`。Nano Banana 2.1 / Pro 使用 `/interactions`、`Api-Revision: 2026-05-20` 和图片响应配置中的 `aspect_ratio` / `image_size`。尺寸按模型支持的比例和档位发送，最终像素尺寸由 Google 决定。请求只显式声明官方支持的 JPEG MIME，PNG 选项由应用按需本地转码。改图将文字与有序图片作为输入块发送。

Seedream 5.5 使用 `background` 选择透明或不透明，透明输出为 PNG。5.5 支持 921,600–8,294,400 像素，5.0 的上限仍为 4,624,220，宽高比限制均为 16:1。Qwen 为 512²–2048² 像素、最长短边比不超过 8。

FLUX 3 / Klein 使用 `width`、`height` 和有序 `images`，每次请求一张图。FLUX 3 Image 的宽高比上限为 8:1，带图编辑尺寸上限为 4,194,304 像素。完整款不接收 `output_format`，应用下载后按选择转码；Klein 原生支持 PNG / JPEG。FLUX.2 Pro 继续使用 `input_image` 等独立字段与 16px 对齐尺寸。Seedream、Qwen、FLUX 请求均省略通用 `quality`。

多图始终保留主图、参考图的完整内容与顺序。服务拒绝多图时任务失败，不会静默丢弃参考图。局部替换仍由 Sharp 回填选区并保护框外原像素；融合允许改变整体主体与遮挡，保持原有产品行为。

FLUX 的生成、轮询、下载共用当前任务的取消与超时信号。取消后本地停止请求和发布版本，但供应商任务可能继续并计费。轮询使用平台返回的区域地址，429 仅重试轮询，不重新提交生成。图片下载不转发 Key，模型日志仅保存提示词及元数据。

## 验证

「测试连接」不生成收费图片：Seedream/Qwen 查询模型列表，FLUX 检查账户 credits；服务不提供查询时仅检查端点可达并明确提示未验证权限。真实生成与编辑权限需实际任务确认。

本地回归可运行 `node --test server/image-providers.test.mjs server/native-image-api.test.mjs`。使用回环 HTTP 模拟服务和隔离数据，验证新旧型号、文生图与改图请求、输出解码以及旧适配器的批量、融合和取消等行为。

## 官方协议依据

- [OpenAI Images 生成](https://developers.openai.com/api/reference/resources/images/methods/generate) · [OpenAI Images 编辑](https://developers.openai.com/api/reference/resources/images/methods/edit)
- [Gemini Interactions 生图及编辑](https://ai.google.dev/gemini-api/docs/image-generation)
- [Seedream 5.5 教程](https://docs.volcengine.com/docs/ark/seedream-5-5?lang=zh)
- [FLUX 3 生图](https://docs.bfl.ai/flux_3/flux3_image_generate) · [FLUX 3 编辑](https://docs.bfl.ai/flux_3/flux3_image_layout)
- [Seedream 5.0 Pro / Flash 教程](https://docs.volcengine.com/docs/ark/seedream-5-0-pro?lang=zh)
- [火山方舟图片生成 API](https://docs.volcengine.com/docs/ark/image-generation-api?lang=zh)
- [Qwen 图片生成与编辑 API](https://help.aliyun.com/en/model-studio/qwen-image-generation-and-editing-api-reference)
- [FLUX.2 Pro 请求参数](https://docs.bfl.ai/api-reference/models/generate-or-edit-an-image-with-flux2-%5Bpro%5D)
- [FLUX.2 图片编辑](https://docs.bfl.ai/flux_2/flux2_image_editing)
- [BFL 结果轮询](https://docs.bfl.ai/quick_start/generating_images)
