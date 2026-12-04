# Lightroom Calculator

Upload a RAW photo and get a clear, ordered list of the exact Lightroom edits to make: profile, crop, light, color, curve, color mixer, grading, masks, detail and effects, each with a one-line reason. The site **never edits your photo**. It analyzes a small preview with Claude and tells you what to change; you make the edits yourself in Lightroom.

It was built and tuned for the **Sony a7 III** (ILCE-7M3) shooting Colorado alpine wildlife and mountain landscapes. The default style is natural and true to the scene.

**Live site:** https://phil0198.github.io/lightroomcalculator/

## How it works

1. Drop or pick a file. On a phone, "choose file" lets you pick from Files or the photo library.
2. In your browser, the app pulls the camera's **embedded JPEG preview** out of the RAW (1616×1080 on the a7 III), reads camera, lens and exposure settings, and computes the histogram, clipping and average brightness.
3. It sends the preview (resized to 1568px long edge), those settings and the histogram numbers to the Claude API.
4. You get the edits in the order to work through them in Lightroom, plus **Copy as text** and **Download .xmp preset**.

The original RAW is read in memory only. It is never uploaded or stored. **GPS and all location data are never read or sent**; only camera, lens and exposure settings go to the API.

## Supported formats

| Format | Status |
|---|---|
| Sony **.ARW** (compressed and uncompressed) | ✅ Phase 1, tested on real a7 III files |
| JPEG / PNG | ✅ fallback (no RAW headroom) |
| .CR3, .CR2, .NEF, .RAF, .ORF, .RW2, .DNG, HEIC | Phase 2 (clear "not yet supported" message for now) |

a7 III specifics:
- **Creative Style** and **Picture Profile** are read from Sony's MakerNotes (including the scrambled settings block).
- If you shot **S-Log2/S-Log3, HLG or Cine**, the UI flags it and Claude is told the preview is flat by design, so it won't over-correct contrast and saturation.
- **Lens** comes from the LensModel tag, so Sigma, Tamron and Samyang E-mount lenses show correctly. Manual lenses show as "Unknown or manual lens".

## Add your API key

1. Create an API key at [console.anthropic.com](https://console.anthropic.com/) → API Keys (it starts with `sk-ant-`).
2. Open the site, click the **gear icon** → paste the key → **Save**.
3. In the same dialog, choose **Lightroom** (cloud) or **Lightroom Classic** so the panel names match your app.

> **The key lives in your browser's localStorage** and is sent directly from your browser to `api.anthropic.com`. That's fine for a personal tool, but anyone using the same browser profile could read it. Don't use the site on a shared computer, and "Remove key" in Settings clears it. The key is never committed to this repo.

Each analysis shows its approximate cost (usually a few US cents with Claude Opus 5.5). The model is set in one place: `MODEL` in [`js/config.js`](js/config.js).

## Import the .xmp preset

The preset contains the **global** sliders: Light, Color/WB, Presence, Tone Curve, Color Mixer, Color Grading, Detail, lens corrections, vignette and grain. Crop, masks, profile and AI Denoise are image-specific, so set those by hand. The app lists exactly what was left out.

**Lightroom (cloud app):** Edit panel → **Presets** → **⋯** → **Import Presets…** → pick the `.xmp`. It appears in the "Lightroom Calculator" group.
**Lightroom Classic:** Develop module → **Presets** panel → **+** → **Import Presets…**.

Choose the recommended **profile first**, then apply the preset, then do crop, masks and Denoise.

## Export test samples / check extraction

- **In the browser:** open `/tools/extract-test.html` on the live site and drop RAW files. It shows every embedded JPEG found, which one is picked, and the exact settings that would be sent to the API. Nothing is uploaded.
- **On the command line** (Node 18+):
  ```bash
  node tools/extract-test.mjs ~/Pictures/DSC01234.ARW --save /tmp/previews
  ```
- To send me samples for new formats, copy a few RAWs from the camera card unchanged (don't re-export them from Lightroom). Keep them out of this public repo; `samples/` and RAW extensions are git-ignored.

## Development

Plain static files with no build step: `index.html`, `css/`, `js/`, and the official Anthropic JS SDK copied into `vendor/` (Apache-2.0). To run locally:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. Deployment to GitHub Pages runs automatically via `.github/workflows/pages.yml`.

```
js/raw/tiff.js   TIFF/IFD walker, finds every embedded JPEG
js/raw/sony.js   Sony MakerNote: Creative Style, Picture Profile (S-Log/HLG), WB, DRO
js/raw/index.js  format detection by file signature → preview + safe EXIF
js/exif.js       allowlisted EXIF (GPS never read)
js/histogram.js  RGB/luminance histogram, clipping, percentiles
js/prompt.js     system prompt and request text
js/schema.js     JSON schema + Lightroom slider ranges
js/validate.js   clamp/round/drop no-op values
js/render.js     ordered sections → HTML and copy text
js/xmp.js        crs: preset writer
js/api.js        Claude call (streaming, structured output)
```
