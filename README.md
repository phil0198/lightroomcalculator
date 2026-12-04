# Lightroom Calculator

Upload a RAW photo and get a clear, ordered list of the exact Lightroom edits to make: profile, crop, light, color, curve, color mixer, grading, masks, detail and effects, each with a one-line reason. The site **never edits your photo**. It analyzes a small preview with Claude and tells you what to change; you make the edits yourself in Lightroom.

It was built and tuned for the **Sony a7 III** (ILCE-7M3) shooting Colorado alpine wildlife and mountain landscapes. The default style is natural and true to the scene.

**Live site:** https://phil0198.github.io/lightroomcalculator/

## How it works

1. Drop or pick a file. On a phone, "choose file" lets you pick from Files or the photo library.
2. In your browser, the app pulls the camera's **embedded JPEG preview** out of the RAW (1616×1080 on the a7 III), reads camera, lens and exposure settings, and computes the histogram, clipping and average brightness.
3. It works out the edits. Choose how in Settings:
   - **Built-in engine (default):** instant, free, works offline, and nothing leaves your browser. It measures each Lightroom Color Mixer band, casts in snow and clouds, the sky, haze, foreground brightness and local contrast, then applies editing rules tuned for natural alpine landscapes and wildlife on the a7 III. Style and your "what are you going for" keywords (warmer, moodier, make the elk pop, sky, softer…) re-run it instantly.
   - **Claude.ai copy & paste (free):** you paste the photo and instructions into a [Claude.ai](https://claude.ai) chat and paste the reply back. Claude actually *sees* the photo (subject, composition, crop), so use it as a second opinion. There's a button for it under the built-in results.
   - **Claude API (paid):** one click with an Anthropic API key.
4. You get the edits in the order to work through them in Lightroom, plus **Copy as text** and **Download .xmp preset**.

The original RAW is read in memory only. It is never uploaded or stored. **GPS and all location data are never read or sent**; only camera, lens and exposure settings go to Claude.

## Supported formats

| Format | Status |
|---|---|
| Sony **.ARW** (compressed and uncompressed) | ✅ Phase 1, tested on real a7 III files |
| JPEG / PNG / WebP | ✅ fallback (no RAW headroom; finished photos get gentler changes) |
| .CR3, .CR2, .NEF, .RAF, .ORF, .RW2, .DNG, HEIC | Phase 2 (clear "not yet supported" message for now) |

a7 III specifics:
- **Creative Style** and **Picture Profile** are read from Sony's MakerNotes (including the scrambled settings block).
- If you shot **S-Log2/S-Log3, HLG or Cine**, the UI flags it and Claude is told the preview is flat by design, so it won't over-correct contrast and saturation.
- **Lens** comes from the LensModel tag, so Sigma, Tamron and Samyang E-mount lenses show correctly. Manual lenses show as "Unknown or manual lens".

## The interface

- **Lightroom-style panels and sliders:** every recommended value is drawn as a slider with the default marked and the change highlighted; panels collapse like Lightroom's Edit panel.
- **Before / After:** drag the divider on the photo to compare. The "after" is an approximate simulation of the recommended look in your browser (exposure, tone, white balance, color, Color Mixer, grading, masks with shapes, vignette). It shows direction and balance, not Lightroom's exact rendering.
- **Masks on the photo:** hover (or tap) a mask card to see where it goes; the **Masks** button shows them all.
- **Histogram hints:** hover a Light slider to see which tones it moves.
- The background takes on the colors of the photo you're working on.

## What the built-in engine covers

Profile, lens corrections, Exposure/Contrast/Highlights/Shadows/Whites/Blacks, white balance (as a shift from As Shot), Vibrance/Saturation, Texture/Clarity/Dehaze, tone curve, **Color Mixer per color** (sky hue/saturation/brightness, natural greens and yellows, fur and rock tones, stray purple/magenta), **Color Grading** (style-based splits adapted to the scene's light), masks placed from where light and detail sit in the frame (Sky with a skyline-height gradient fallback; Linear Gradients for dark foregrounds, a bright top or a bright side; Radial Gradients for warm sun glow, a soft spotlight around people, shaped edge darkening and a point of interest; Subject + Background for telephoto wildlife; Luminance Range for blue snow), Detail by ISO, and vignette/grain.

**People:** a small face detector (Google MediaPipe BlazeFace, Apache-2.0) runs inside your browser and outlines the faces it finds. It only finds *where* faces are; it doesn't recognize anyone, and nothing is uploaded. With people in the photo, the engine:
- judges exposure on faces and scene together, then lifts each face with its own **People** mask (Face Skin + Body Skin) relative to the sunlit scene
- softens skin texture in the mask, and corrects reddish skin there, so red rock isn't affected
- keeps global Clarity and red/orange changes small, raises sharpening Masking, and picks Adobe Portrait for close-ups
- adds Eyes (Iris and Pupil) and Background masks for close portraits, and a soft brush for hat-shaded eyes

The "People in this photo" checkbox lets you override it if a face was missed (very small, turned away) or should be ignored.

**Animals:** a small object detector (MediaPipe EfficientDet-Lite0, Apache-2.0) runs in your browser and outlines animals with a dashed box. It can't name the species (a moose reads as "horse", an elk as "cow"), but it knows where the animal is. The Subject mask is described at that spot, dark fur gets a gentle local lift, and a smaller animal in its habitat gets a soft inverted-radial spotlight instead of a Background mask. It also stops the face detector from mistaking an animal's head for a person.

**Calibration:** the Natural style is tuned toward the photographer's own finished wildlife edits: midtones around 37%, dark forests kept dark, rich meadow greens kept. Finished JPEGs (no RAW headroom) get smaller changes, and files without camera data skip lens and ISO advice.

What it can't do: it measures the image but doesn't recognize what's in it, so it won't suggest a crop or know an elk from a rock. Detected animals, or telephoto focal lengths (135mm+), switch on the wildlife rules. Use the Claude second opinion for that.

## Refine, history and series

- **Refine:** under the results, type what you'd change: *too warm*, *sky moodier*, *make the elk pop*, *brighter faces*, *greens look neon*, *less processed*, *a little darker*. Each request becomes a chip you can remove; "a little" and "way too" scale it. Everything (list, copied text, .xmp) updates. In Claude modes the feedback goes to Claude as a follow-up.
- **History:** the clock icon lists every analysis saved in this browser (IndexedDB): thumbnail, settings, style, refinements. Reopen to copy again, re-download the preset, change the style or keep refining. Nothing is uploaded; delete entries or clear all anytime.
- **Series:** drop several photos at once (or add more with **+** under the filmstrip). Photos from the same camera within 30 minutes of each other form a series. With *Match the look across this series* on, profile, white balance, color, Color Mixer, grading, presence and sharpening are shared, and exposure sliders and masks stay per photo. **Download series preset** gives just the shared look to apply to all of them in Lightroom, like Sync.
- **Capture time:** the engine estimates how high the sun was when you shot (from the photo's time and time zone, assuming Colorado-area latitude; GPS is never read). Golden hour, low sun and blue hour keep their natural warmth or coolness instead of being "corrected", and it's shown under Taken. The time never leaves your browser.
- **Lens knowledge:** typical vignetting, distortion, color fringing and wide-open softness for common Sony, Sigma, Tamron and Samyang E-mount lenses. You get Defringe when a fast lens was shot wide open, manual vignetting for lenses without an Adobe profile, and extra sharpening for soft corners.

## Claude.ai mode (free, optional)

1. Click **Ask Claude for a second opinion** under the results, or set Settings → How to analyze → *Claude.ai*.
2. **Copy photo** and paste it into a new chat on Claude.ai. On a phone, use **Download photo** and attach it with **+**.
3. **Copy instructions**, paste them into the same message, and send. Picking the most capable model in Claude.ai gives the best results.
4. Copy Claude's whole reply (the copy icon under the answer), paste it into the box and click **Show my edits**.

You get the same kind of formatted list, Copy as text and .xmp preset as in automatic mode.

## Optional: automatic mode with an API key

API use is billed per use and is separate from a Claude.ai subscription.

1. Create an API key at [console.anthropic.com](https://console.anthropic.com/) → API Keys (it starts with `sk-ant-`).
2. Open the site, click the **gear icon**, set **How to analyze** to *Claude API*, paste the key and click **Save**.
3. In the same dialog, choose **Lightroom** (cloud) or **Lightroom Classic** so the panel names match your app.

> **The key lives in your browser's localStorage** and is sent directly from your browser to `api.anthropic.com`. That's fine for a personal tool, but anyone using the same browser profile could read it. Don't use the site on a shared computer, and "Remove key" in Settings clears it. The key is never committed to this repo.

In automatic mode each analysis shows its approximate cost (usually a few US cents with Claude Opus 5.5). The model is set in one place: `MODEL` in [`js/config.js`](js/config.js).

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

Plain static files with no build step: `index.html`, `css/`, `js/`, the official Anthropic JS SDK and MediaPipe in `vendor/` (Apache-2.0), Lucide icons (ISC, `vendor/lucide-LICENSE.txt`) and the Inter font in `fonts/` (SIL OFL). To run locally:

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
js/preview.js    approximate before/after rendering
js/overlays.js   mask shapes drawn over the photo
js/auto/features.js  per-band color, neutrals, sky/snow/haze/foreground measurements
js/auto/engine.js    built-in rules → Lightroom settings with reasons
js/auto/faces.js     local face detection + per-face brightness/skin color
js/auto/refine.js    plain-language feedback → slider changes
js/auto/series.js    series grouping and shared look
js/auto/sun.js       sun height from capture time
js/auto/lenses.js    typical behavior of common E-mount lenses
js/db.js             history in IndexedDB
vendor/mediapipe/    MediaPipe Tasks Vision + BlazeFace full-range model (Apache-2.0)
js/api.js        Claude call (streaming, structured output)
```
