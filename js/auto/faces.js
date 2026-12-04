// Local face detection (MediaPipe BlazeFace full-range), loaded only when needed.
// Finds WHERE faces are so the engine can measure exposure and skin color there.
// It does not recognize who anyone is, and nothing leaves the browser.

let detectorPromise = null;

function loadDetector() {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const { FilesetResolver, FaceDetector } = await import("../../vendor/mediapipe/vision_bundle.mjs");
      const wasmBase = new URL("../../vendor/mediapipe/wasm", import.meta.url).href;
      const fileset = await FilesetResolver.forVisionTasks(wasmBase);
      return FaceDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: new URL("../../vendor/mediapipe/blaze_face_full_range.tflite", import.meta.url).href, delegate: "CPU" },
        runningMode: "IMAGE",
        minDetectionConfidence: 0.55,
        minSuppressionThreshold: 0.3,
      });
    })().catch((e) => { detectorPromise = null; throw e; });
  }
  return detectorPromise;
}

/** Start downloading the detector in the background (e.g. right after a photo loads). */
export function preloadFaceDetector() { loadDetector().catch(() => {}); }

/**
 * @param {HTMLCanvasElement} canvas upright preview
 * @returns {Promise<Array<{x:number,y:number,w:number,h:number,score:number}>>} boxes in 0..1 image coordinates
 */
export async function detectFaces(canvas) {
  const det = await loadDetector();
  const { detections } = det.detect(canvas);
  const W = canvas.width, H = canvas.height;
  return detections
    .map((d) => {
      const b = d.boundingBox;
      return { x: b.originX / W, y: b.originY / H, w: b.width / W, h: b.height / H, score: d.categories?.[0]?.score ?? 0 };
    })
    .filter((f) => f.w > 0.01 && f.h > 0.01);
}

/**
 * Measure brightness and skin color inside each face box (center part, to skip hats, hair and sunglasses).
 * @param {ImageData} img the same downsampled image the other features use
 */
export function measureFaces(img, faces) {
  const { data, width: W, height: H } = img;
  const out = [];
  for (const f of faces) {
    // Lower-middle of the box: cheeks, nose and mouth. Avoids hat brims, hair, sunglasses.
    const x0 = Math.max(0, Math.floor((f.x + f.w * 0.2) * W)), x1 = Math.min(W, Math.ceil((f.x + f.w * 0.8) * W));
    const y0 = Math.max(0, Math.floor((f.y + f.h * 0.45) * H)), y1 = Math.min(H, Math.ceil((f.y + f.h * 0.9) * H));
    let n = 0, sy = 0, sr = 0, sg = 0, sb = 0, clip = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * W + x) * 4;
        const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
        const yy = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (yy < 0.04) continue; // skip deep shadow / dark glasses
        n++; sy += yy; sr += r; sg += g; sb += b;
        if (Math.max(r, g, b) > 0.97) clip++;
      }
    }
    if (n < 4) continue;
    const r = sr / n, g = sg / n, b = sb / n;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let hue = 0;
    if (d > 0) {
      if (max === r) hue = 60 * (((g - b) / d) % 6);
      else if (max === g) hue = 60 * ((b - r) / d + 2);
      else hue = 60 * ((r - g) / d + 4);
      if (hue < 0) hue += 360;
    }
    out.push({ ...f, area: f.w * f.h, y: f.y, cx: f.x + f.w / 2, cy: f.y + f.h / 2, luma: sy / n, hue, sat: max ? d / max : 0, clipFrac: clip / n, rgb: { r, g, b } });
  }
  return out;
}
