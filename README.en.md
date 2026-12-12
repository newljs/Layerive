<div align="center">

<img src="public/icons/icon-192.png" width="88" height="88" alt="Layerive" />

# Layerive

**A local workspace for AI image creation**

Start from a prompt or an image, edit on the canvas, and pick up from any version. Connect the image and vision models you choose.

[![Release](https://img.shields.io/github/v/release/newljs/Layerive)](https://github.com/newljs/Layerive/releases/latest)
[![License](https://img.shields.io/badge/license-LGPL--3.0--or--later-6d55f7)](LICENSE)

**[Download](#download) · [Quick start](#quick-start)** · [What it does](#what-it-does) · [Supported models](#supported-models) · [More tools](#more-tools) · [FAQ](#faq)

**English** · [简体中文](README.md)

[![Layerive tour showing the project library, image editing, and version history](docs/assets/layerive-overview.gif)](docs/演示视频.mp4)

[Watch the one-minute demo](docs/演示视频.mp4)

</div>

## What it does

<table>
<tr>
<td width="38%">

### Generate and edit images

Start with a prompt or upload an image to edit. Generate several candidates and pick one to continue.

</td>
<td width="62%">
<a href="doc/界面操作截图/6生图操作.png"><img src="doc/界面操作截图/6生图操作.png" alt="A generated image on the canvas, with version history on the left and the project conversation on the right" /></a>
</td>
</tr>
<tr>
<td width="38%">

### Edit a region or change the text

Select an area and edit it using a prompt or reference image. You can also replace, remove, or add text in the image.

</td>
<td width="62%">
<a href="doc/界面操作截图/8局部修改.png"><img src="doc/界面操作截图/8局部修改.png" alt="A selected image region with an editing form on the canvas" /></a>
</td>
</tr>
<tr>
<td width="38%">

### Branch and compare versions

Continue from any earlier version, or compare two images side by side or with a slider.

</td>
<td width="62%">
<a href="doc/界面操作截图/10版本关系.png"><img src="doc/界面操作截图/10版本关系.png" alt="A version tree with the source image and its edited result" /></a>
</td>
</tr>
<tr>
<td width="38%">

### Reuse prompts and styles

Browse templates, save your own prompts with example images, or set a style for the project's text-to-image tasks.

</td>
<td width="62%">
<a href="doc/界面操作截图/4提示词画廊.png"><img src="doc/界面操作截图/4提示词画廊.png" alt="The prompt gallery with categories and image previews" /></a>
</td>
</tr>
</table>

[Browse all workflow screenshots](doc/界面操作截图/) · [See the before-and-after slider](doc/界面操作截图/11修改对比.png)

## Download

The desktop app includes its runtime. [Download the latest release](https://github.com/newljs/Layerive/releases/latest)

<details>
<summary>Which file should I download?</summary>

| Platform | File |
| --- | --- |
| Windows x64 | `Layerive Setup <version>.exe` installer or `Layerive <version>.exe` portable app |
| macOS Apple Silicon | `Layerive-<version>-arm64.dmg` |
| macOS Intel | `Layerive-<version>.dmg` |
| Linux x64 | `Layerive-<version>.AppImage` or `layerive_<version>_amd64.deb` |

Desktop builds are unsigned. On macOS, drag the app from the DMG into Applications. On Linux, make the AppImage executable or install the DEB with `sudo apt install ./<filename>.deb`.

</details>

<details>
<summary>Run with Docker</summary>

Start Docker Desktop or set up Docker Engine with Compose v2, then run the following commands.

```bash
git clone https://github.com/newljs/Layerive.git
cd Layerive
docker compose up -d --build
```

Open [http://127.0.0.1:8788](http://127.0.0.1:8788). Use `docker compose ps` for health status and `docker compose logs -f layerive` for logs. Stop with `docker compose down` and restart with `docker compose up -d`. Adding `-v` removes the data and configuration volumes.

To upgrade, export a full backup, then run `git pull --ff-only` and `docker compose up -d --build` from the same checkout or with the same Compose project name. If the port is taken, change the mapping to `127.0.0.1:8789:8788` and open [port 8789](http://127.0.0.1:8789). Use a full backup to move data between Docker and desktop. Docker restarts the service after a restore.

For models running on the host, Docker Desktop can use a Base URL like `http://host.docker.internal:8000/v1`. On Linux Docker Engine, put this configuration in `docker-compose.override.yml` alongside the Compose file and run `docker compose up -d`. Make sure the model's listening address and firewall allow connections from the container.

```yaml
services:
  layerive:
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

</details>

## Quick start

1. **Connect a model.** In **Model settings → Add image model**, choose a preset or a running local service. Enter the URL, model name, and API key if required, then test and save.
2. **Create a project.** Enter a prompt to generate an image, or upload or paste an image to edit.
3. **Choose a result.** Pick a candidate to keep editing, or start a branch from an earlier version.

The demo model works without an API key. Regional editing, text editing, and fusion also require a vision model that accepts images.

## Supported models

- **Image models** include GPT Image, Nano Banana, SenseNova, Grok Imagine, Seedream, Qwen-Image, FLUX, and compatible endpoints. [Model IDs and setup (Chinese)](docs/model-providers.md)
- **Vision models** use Anthropic Messages, Chat Completions, or Responses.
- **Local models** connect through a running OpenAI-compatible service. The API key is optional if authentication is disabled.

## More tools

| Tool | What you can do |
| --- | --- |
| Batch generation or editing | Use a prompt list or variable template for 2–50 images. Cancel and keep completed results. |
| Fusion | Drop a reference image onto the canvas to change an outfit, transfer a pose, or make a group photo. |
| Convert to SVG | Select a picture and choose **Convert to SVG** to trace icons, line art or illustrations locally. Choose **Posters & small text** to preserve fine strokes at the cost of larger files and stepped edges when enlarged. Download the SVG or save a new version. Text defaults to paths. In **Editable text**, draw boxes manually or use your selected vision model. Review the boxes before exporting. Reopen **Convert to SVG** on a saved version to edit its text. Fonts and reconstructed backgrounds may differ. Gradients and translucency are simplified. |
| Cleanup and extraction | Remove objects, text, or backgrounds, or extract clothes, accessories, patterns, or backgrounds. |
| Finishing tools | Outpaint, improve clarity, remove watermarks, colorize photos or drawings, or turn photos into line art. |
| Logs and plugins | Inspect model requests or add an image operation with JSON. [Plugin guide](docs/image-plugins.md) |

## Batch processing

Open **Workflows** from the main navigation. Pick a template or save a sequence of 1–10 steps. For example, choose the longest edge and output format for compression, save, then choose **Use** and add 1–50 pictures. Try the first image before processing the rest. If you enable automatic start, selecting, dropping or pasting files starts the whole batch.

**Run history** lets you inspect intermediate images, retry failed steps and download completed results as a ZIP. Files are stored locally, separate from projects, and included in full backups. Deleting a run removes its files. Resizing, grayscale and plain SVG tracing work locally. Text recognition and AI edits use your selected models and may incur charges.

## Where your data lives

Projects, images, conversations, and model settings stay on your machine. Source installs use `data/` and `config/`. The desktop app uses its user data directory, and Docker uses named volumes. Model requests send the necessary prompts and images to your configured service.

Export a project ZIP to move one project, or use a full backup to migrate to another install. Full backups can contain API keys, and restoring one replaces the destination's data.

Open the project recycle bin under Data Management to see space used by deleted projects, restore a project, or confirm permanent removal. Full backups check referenced image files before restore and support migration between Windows, Linux, and macOS. Import and restore use temporary disk space in the data directory.

## FAQ

<details>
<summary>Why can I connect to the model but still fail to edit an image?</summary>

Enable **Image editing** for the selected model. Reference-based regional editing and fusion need multiple image inputs. Background removal needs PNG and transparency support. Run a real task after the connection test to check model access and capabilities.

</details>

<details>
<summary>How do I run from source?</summary>

Use Node.js 22.13+ and npm 10+.

```bash
git clone https://github.com/newljs/Layerive.git
cd Layerive
npm ci
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). The API uses port `8788` by default. To change it, set `PIXELFLOW_API_PORT` and update the proxy targets in `vite.config.ts`. For everyday local use, run `npm run build` then `npm start`. Use `npm run desktop:dev` to launch Electron and `npm run desktop:dist` to package it.

</details>

## Contributing

[Report an issue](https://github.com/newljs/Layerive/issues) · [Project notes](AGENTS.md) · [Star history](https://star-history.com/#newljs/Layerive&Date)

## License

[LGPL-3.0 or later](LICENSE) · Copyright © 2026 newljs
