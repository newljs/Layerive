<div align="center">

<img src="public/icons/icon-192.png" width="88" height="88" alt="Layerive" />

# Layerive

**A local workspace for AI image creation**

Start from a prompt or an image, edit on the canvas, and pick up from any version. Connect the image and vision models you choose.

[![Release](https://img.shields.io/github/v/release/newljs/Layerive)](https://github.com/newljs/Layerive/releases/latest)
[![License](https://img.shields.io/badge/license-LGPL--3.0--or--later-6d55f7)](LICENSE)

**[Download](#download) · [Quick start](#quick-start)** · [What it does](#what-it-does) · [Local tools](#local-tools) · [Version tools](#version-tools) · [Supported models](#supported-models) · [More tools](#more-tools) · [FAQ](#faq)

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

Continue from any earlier version. Compare images side by side or with a slider, then use [Version tools](#version-tools) to spot changes and combine your favorite parts of different versions.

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

The demo model works without an API key. Regional editing, fusion and AI recognition also require a vision model that accepts images.

**Edit text** starts with bundled PaddleOCR (PP-OCRv5 Mobile) on your CPU. Local recognition needs no Python, discrete GPU or API key. Click a box to edit its text or clear the replacement field to delete it. You can draw a box even while recognition is running. For complex lettering, choose a vision model and click **AI recognition** to send it the image. Submitting an edit still sends the image and instructions to the selected image editing model and may incur charges.

When every edit has a text box, Layerive saves a PNG with the current image’s pixels preserved outside the edited boxes. Leave room for the new text when drawing a box. Anything outside it will be clipped. If an older recognition result lacks a position for any edited line, Layerive uses the full model output and colors may change.

## Local tools

Upload or paste an image and select **Local tools** at the left of the canvas toolbar. No model or API key is required. Combine edits across panels, then download the result or save it as a new project version.

[![Crop in Local tools with a tool rail, draggable selection and controls for aspect ratio and pixel coordinates](docs/assets/local-tools-en.png)](docs/assets/local-tools-en.png)

Hold **M** or the comparison button to see the original. Release to return to your edit. Press **Ctrl / ⌘ + Z** to undo, or add **Shift** to redo. Select the format, dimensions and file size summary at the bottom to open export settings. Closing the editor clears undo history.

| Panel | What you can do |
| --- | --- |
| Crop, Resize & rotate | Choose a ratio, drag the edges to resize, or drag inside to move. Use arrow keys for fine adjustments. Resizing the crop resets output dimensions. Moving it preserves them. Resize by dimensions or percentage, rotate or flip. |
| Color & background | Adjust brightness, contrast and saturation. Fill transparent areas or replace a solid background by matching edge-connected pixels to the top-left color. |
| Redact | Move or resize each selection, switch between mosaic and solid black, or press Delete to remove it. Use solid black for sensitive details and check the exported image before sharing. The project retains the original. |
| Text & watermark | Add text and an image watermark together. Adjust size and opacity. Drag a non-tiled layer’s outline to position it and release to update the preview. Uploaded watermarks stay in the project. |
| Compress & convert | Choose PNG, JPEG or WebP, set a file size limit and check the actual output size. JPEG fills transparency with white. A size limit may reduce the PNG color palette. |

Input and output images support up to 24 megapixels and 16,384 pixels per side. If the file cannot fit the limit, reduce the dimensions or raise the limit.

## Version tools

To try these tools without setting up a model, upload two images to the same project. Select the image you want to build on, then open **Version tools** below **History** on the left or choose **Compare → Differences** on the canvas. All four tools run locally without an API key.

Pick a reference from the filmstrip. The swap button reverses the pair. Restoration takes pixels from the reference and saves a new version of the current image. Use **Heatmap** to spot edits, then switch to **Split** and drag the divider to inspect them. Double-click to center it. Switching views keeps the selection and zoom position.

Hold **M** to see the reference, or the original base while merging. Drag the selection handles to resize, use arrow keys to nudge, or press **Delete** to clear. While merging, use **[** and **]** to resize the brush. Press **Ctrl / ⌘ + Z** to undo, or add **Shift** to redo.

**Suppose you updated a poster headline and the price changed too.** Here's how to keep the new headline and restore the original price.

1. Keep the new poster on the canvas and choose the earlier one as the **Reference**. The heatmap shows smaller changes in yellow and larger changes in red. If the images don't line up, open **Align reference** to adjust the scale and position.
2. Drag a box around the price and check the two close-ups. Choose **Restore inside**. To keep only the edits inside the box, choose **Restore outside** instead.
3. Review the result in **Restore & merge**, then choose **Save new version**. Layerive saves a PNG at the current image's dimensions and keeps earlier versions available for editing.

[![A selection around the poster price, with reference and current close-ups and separate change percentages for the whole image, inside and outside the selection](docs/assets/version-tools-en.png)](docs/assets/version-tools-en.png)

| Panel | What else you can do |
| --- | --- |
| Differences | Raise the threshold to ignore slight color changes. Select a region to see the percentage of pixels that changed overall, inside the box and outside it. |
| Restore & merge | Brush along an outline to restore details. Switch references to combine several versions. Adjust radius, hardness and opacity, preview the reference overlay, and undo or redo strokes. |
| Export sheets | Download a before-and-after pair, a timeline of the current branch, or a grid of all candidates in the current version. Each layout needs at least two images and exports a PNG on white. |
| Find duplicates | Scan the project, compare other images with the current one, or compare candidates within a version. SHA-256 identifies identical files. Thumbnail comparisons estimate visual similarity. Select a pair to inspect differences. Nothing is deleted automatically. |

Difference analysis and merging support up to 24 megapixels per image. Analysis also limits each side to 16,384 pixels. Restoration affects only the overlapping area. Save before refreshing the page to avoid losing brush strokes.

## Supported models

- **Image models** include GPT Image, Nano Banana, SenseNova, Grok Imagine, Seedream, Qwen-Image, FLUX, and compatible endpoints. [Model IDs and setup (Chinese)](docs/model-providers.md)
- **Vision models** use Anthropic Messages, Chat Completions, or Responses.
- **Local models** connect through a running OpenAI-compatible service. The API key is optional if authentication is disabled.

## More tools

| Tool | What you can do |
| --- | --- |
| Batch generation or editing | Use a prompt list or variable template for 2–50 images. Cancel and keep completed results. |
| Fusion | Drop a reference image onto the canvas to change an outfit, transfer a pose, or make a group photo. |
| Convert to SVG | Select a picture and choose **Convert to SVG** to trace icons, line art or illustrations locally. Choose **Posters & small text** to preserve fine strokes at the cost of larger files and stepped edges when enlarged. Download the SVG or save a new version. Text defaults to paths. Opening **Editable text** uses local PaddleOCR and shares the image’s recognition cache with **Edit text** in both directions. You can draw boxes manually or choose AI recognition. Reusing vision results for SVG requires matching model settings and text positions. Check boxes, colors and weights before exporting. Reopen **Convert to SVG** on a saved version to edit its text. Fonts and reconstructed backgrounds may differ. Gradients and translucency are simplified. |
| Cleanup and extraction | Remove objects, text, or backgrounds, or extract clothes, accessories, patterns, or backgrounds. |
| Finishing tools | Outpaint, improve clarity, remove watermarks, colorize photos or drawings, or turn photos into line art. |
| Logs and plugins | Inspect model requests or add an image operation with JSON. [Plugin guide](docs/image-plugins.md) |

## Batch processing

Open **Workflows** from the main navigation. Pick a template or save a sequence of 1–10 steps. For example, choose the longest edge and output format for compression, save, then choose **Use** and add 1–50 pictures. Try the first image before processing the rest. If you enable automatic start, selecting, dropping or pasting files starts the whole batch.

Filter the library by category or select **Local only** for workflows that need no model. Changes to options, models and output formats on the run page apply to that batch only. In manual mode, click a thumbnail to preview it and use the up arrow to put your trial image first.

Search **Run history** by name, status or format. Open a run to filter failed images, inspect intermediate images, retry failed steps and download completed results as a ZIP. Files are stored locally, separate from projects, and included in full backups. Deleting a run removes its files. Resizing, grayscale and plain SVG tracing work locally. Text recognition and AI edits use your selected models and may incur charges.

### E-commerce images

Open **Workflows → E-commerce**. Choose **Use** to adjust just this batch or **Edit** to save a reusable workflow.

- **Product posters** run locally. Open **Poster layout → Free layout → Upload poster backdrop**, or start with a solid color. Drag the product and text boxes, resize from the lower right, then choose **Apply layout**. Uploaded artwork stays intact as a single background, so leave room for the product and use a transparent product image.
  - Layers are listed from front to back. Reorder, lock or hide them, or duplicate text layers. Hidden text needs no variable values. Choose a font family, letter spacing and maximum size. Longer lines shrink to fit.
  - Hold Alt to bypass snapping or Shift to resize proportionally. Use the arrow keys to nudge, Ctrl/Cmd+Z to undo and Ctrl/Cmd+Shift+Z to redo. **Render preview** uses local fonts and renders this step on the original or sample image. Apply the layout to see the workflow preview on the run page.
  - Add up to eight optional text boxes of 100 characters each. Use `{{Product}}` or `{{Price}}` for values entered per image or imported from Excel or CSV. The three 1200 × 1600 presets still accept a 24-character headline and an optional 48-character subtitle.
- **Batch virtual try-on** takes one shared model photo and 1–50 garments, or one garment and 1–50 model photos. Use centered single-person photos, a vision model and an editor that accepts two images. Automatic start waits for both inputs. Try one pair before continuing.
- **Batch cutouts** preserve the original size in transparent PNGs. **White-background photos** produce 1024 × 1024 JPEGs. Both require vision and transparent PNG editing.
- **Studio product photos** and **Lifestyle product photos** use an image editor to produce 1600 × 1600 images with optional scene instructions. Check designs, colors, branding and packaging text before publishing.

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
