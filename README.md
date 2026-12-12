<div align="center">

<img src="public/icons/icon-192.png" width="88" height="88" alt="Layerive" />

# Layerive

**本地 AI 图片创作工作台**

从提示词或已有图片开始，在画布上改图，从任意版本继续。支持自选图片和视觉模型。

[![Release](https://img.shields.io/github/v/release/newljs/Layerive)](https://github.com/newljs/Layerive/releases/latest)
[![License](https://img.shields.io/badge/license-LGPL--3.0--or--later-6d55f7)](LICENSE)

**[下载](#下载) · [三步上手](#三步上手)** · [它能做什么](#它能做什么) · [支持的模型](#支持的模型) · [还能做什么](#还能做什么) · [常见问题](#常见问题)

**简体中文** · [English](README.en.md)

[![Layerive 演示，包含项目库、图片编辑和版本历史](docs/assets/layerive-overview.gif)](docs/演示视频.mp4)

[观看一分钟演示视频](docs/演示视频.mp4)

</div>

## 它能做什么

<table>
<tr>
<td width="38%">

### 生图与改图

输入提示词生图，或上传图片接着改。生成多张候选后，选一张继续。

</td>
<td width="62%">
<a href="doc/界面操作截图/6生图操作.png"><img src="doc/界面操作截图/6生图操作.png" alt="画布上显示生成结果，左侧是历史版本，右侧是项目对话" /></a>
</td>
</tr>
<tr>
<td width="38%">

### 局部修改与改字

框选区域，用文字或参考图修改。图片里的文字也可以替换、删除或新增。

</td>
<td width="62%">
<a href="doc/界面操作截图/8局部修改.png"><img src="doc/界面操作截图/8局部修改.png" alt="在画布上框选局部区域并填写修改要求" /></a>
</td>
</tr>
<tr>
<td width="38%">

### 版本树与对比

从任意历史版本继续编辑，也可以并排或拖动滑块对比两张图。

</td>
<td width="62%">
<a href="doc/界面操作截图/10版本关系.png"><img src="doc/界面操作截图/10版本关系.png" alt="版本树中显示原图与修改后图片的父子关系" /></a>
</td>
</tr>
<tr>
<td width="38%">

### 提示词画廊

浏览模板、收藏提示词和示例图，也可以给项目里的文生图统一风格。

</td>
<td width="62%">
<a href="doc/界面操作截图/4提示词画廊.png"><img src="doc/界面操作截图/4提示词画廊.png" alt="提示词画廊展示分类和带配图的模板卡片" /></a>
</td>
</tr>
</table>

[浏览完整操作截图](doc/界面操作截图/) · [查看前后对比滑块](doc/界面操作截图/11修改对比.png)

## 下载

桌面版自带运行环境。[下载最新版](https://github.com/newljs/Layerive/releases/latest)

<details>
<summary>各系统下载哪个文件</summary>

| 系统 | 文件 |
| --- | --- |
| Windows x64 | 安装版 `Layerive Setup <版本>.exe` 或便携版 `Layerive <版本>.exe` |
| macOS Apple 芯片 | `Layerive-<版本>-arm64.dmg` |
| macOS Intel | `Layerive-<版本>.dmg` |
| Linux x64 | `Layerive-<版本>.AppImage` 或 `layerive_<版本>_amd64.deb` |

桌面包未签名。macOS 用户可从 DMG 将应用拖入「应用程序」。Linux 用户可赋予 AppImage 执行权限，或用 `sudo apt install ./<文件名>.deb` 安装。

</details>

<details>
<summary>用 Docker 运行</summary>

启动 Docker Desktop，或准备好 Docker Engine 和 Compose v2，然后执行以下命令。

```bash
git clone https://github.com/newljs/Layerive.git
cd Layerive
docker compose up -d --build
```

打开 [http://127.0.0.1:8788](http://127.0.0.1:8788)。用 `docker compose ps` 查看健康状态，`docker compose logs -f layerive` 查看日志。用 `docker compose down` 停止、`docker compose up -d` 再启动。加 `-v` 会删除数据和配置卷。

升级前导出完整备份，在同一仓库目录或使用同一 Compose 项目名运行 `git pull --ff-only` 和 `docker compose up -d --build`。端口冲突时，可把映射改为 `127.0.0.1:8789:8788`，访问 [8789 端口](http://127.0.0.1:8789)。与桌面版之间可用完整备份迁移，恢复后 Docker 会重启服务。

连接宿主机模型时，Docker Desktop 可用 `http://host.docker.internal:8000/v1` 这样的 Base URL。Linux Docker Engine 在 Compose 文件旁创建 `docker-compose.override.yml`，运行 `docker compose up -d` 应用，并确认模型监听地址和防火墙允许容器连接。

```yaml
services:
  layerive:
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

</details>

## 三步上手

1. **配模型。** 在「模型配置 → 添加图片生成模型」选预设或已启动的本地服务，填入地址、模型名和所需的 API Key，测试后保存。
2. **建项目。** 输入提示词生图，或上传、粘贴图片后接着改。
3. **选结果。** 挑一张候选继续编辑，也可以从版本树选一张旧图另起分支。

内置演示模型免 API Key。局部修改、改字和融合还需接入支持图片输入的视觉识别模型。

## 支持的模型

- **图片模型**支持 GPT Image、Nano Banana、日日新、Grok Imagine、Seedream、Qwen-Image、FLUX 及兼容接口。[型号与接入说明](docs/model-providers.md)
- **视觉识别**支持 Anthropic Messages、Chat Completions 和 Responses。
- **本地模型**可连接已运行的 OpenAI 兼容服务。未启用认证时可留空 API Key。

## 还能做什么

| 功能 | 用法 |
| --- | --- |
| 批量生图 / 改图 | 用提示词列表或变量模板处理 2–50 张，取消时保留已完成的图。 |
| 融合 | 把参考图拖到画布，可做换装、动作迁移和合影。 |
| 转 SVG | 选中图片后点击「转 SVG」，本地预览并转换图标、线稿或插画。图文密集时选「海报与小字」保留细笔画，可直接下载或保存为新版本。默认文字转路径。切到「可编辑文字」可手动框选或用所选视觉模型识别，核对文字框后导出。再打开保存版本的「转 SVG」可继续改字。框内背景和字体可能有差异，渐变与半透明区域会简化。海报模式文件较大，放大可见阶梯边缘。 |
| 清理与提取 | 删除元素、清理全图文字、去除背景，或提取服装、饰品、图案和背景。 |
| 图像处理 | 扩图、变清晰、去水印、黑白照片和线稿上色、照片转线稿。 |
| 日志与插件 | 在工作台看模型请求，也可以用 JSON 扩展图片操作。[插件开发说明](docs/image-plugins.md) |

## 批量处理图片

在主导航中打开「工作流」，选择预设模板，或点「新建工作流」组合 1–10 个步骤。以批量压缩为例，设置长边和输出格式，保存后点「使用」，选择或拖入 1–50 张图片。建议先点「试跑一张」，检查效果再继续。开启「选好本批文件后自动运行」后，选择、拖入或粘贴图片即启动整批处理。

「运行记录」里可以查看中间结果、重试失败步骤或打包下载。工作流文件单独保存在本机，包含在完整备份内。删除运行记录会删除这批文件。缩放、转灰度、普通转 SVG 等本地步骤无需模型。带文字识别或 AI 改图的流程会调用所选模型，可能产生费用。

## 数据在哪

项目、图片、对话和模型配置保存在本地。源码运行使用 `data/` 和 `config/`，桌面版使用应用数据目录，Docker 使用命名卷。调用模型时，所需的提示词和图片会发给你配置的服务。

可导出单个项目 ZIP。换电脑时，在项目库导出并恢复完整备份。完整备份可能含有 API Key，恢复会覆盖目标环境的数据。

在「数据管理」中打开项目回收站，可查看已删除项目的素材占用、恢复项目或确认永久删除。完整备份会核对数据库引用的图片，支持在 Windows 与 Linux/macOS 间迁移。导入和恢复在数据目录使用临时磁盘空间。

## 常见问题

<details>
<summary>连得上模型，为什么改不了图？</summary>

确认图片模型启用了「图片编辑」。带参考图的局部修改和融合还要求接口支持多图输入，去除背景需要 PNG 和透明输出。连接测试后可用实际任务验证模型权限和能力。

</details>

<details>
<summary>怎么从源码运行？</summary>

需要 Node.js 22.13+ 和 npm 10+。

```bash
git clone https://github.com/newljs/Layerive.git
cd Layerive
npm ci
npm run dev
```

开发地址为 [http://127.0.0.1:5173](http://127.0.0.1:5173)，API 默认用 `8788`。修改 API 端口时，设置 `PIXELFLOW_API_PORT` 并同步更新 `vite.config.ts` 中的代理地址。日常本地使用可先 `npm run build` 再 `npm start`，桌面开发和打包使用 `npm run desktop:dev` 与 `npm run desktop:dist`。

</details>

## 参与

[反馈问题](https://github.com/newljs/Layerive/issues) · [项目说明](AGENTS.md) · [Star 历史](https://star-history.com/#newljs/Layerive&Date)

## 许可

[LGPL-3.0 或更新版本](LICENSE) · Copyright © 2026 newljs
