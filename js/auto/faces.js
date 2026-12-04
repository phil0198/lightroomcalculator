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

// General object detector (EfficientDet-Lite0, COCO classes): finds animals and people.
// Its labels are generic (a moose reads as "horse", an elk as "cow"), so only "animal" vs "person" is used.
const ANIMALS = new Set(["bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra", "giraffe"]);
let objectPromise = null;
function loadObjectDetector() {
  if (!objectPromise) {
    objectPromise = (async () => {
      const { FilesetResolver, ObjectDetector } = await import("../../vendor/mediapipe/vision_bundle.mjs");
      const fileset = await FilesetResolver.forVisionTasks(new URL("../../vendor/mediapipe/wasm", import.meta.url).href);
      return ObjectDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: new URL("../../vendor/mediapipe/efficientdet_lite0.tflite", import.meta.url).href, delegate: "CPU" },
        runningMode: "IMAGE", scoreThreshold: 0.5, maxResults: 8,
      });
    })().catch((e) => { objectPromise = null; throw e; });
  }
  return objectPromise;
}

/** @returns {Promise<{animals:Array, persons:Array}>} boxes in 0..1 image coordinates */
export async function detectSubjects(canvas) {
  const det = await loadObjectDetector();
  const { detections } = det.detect(canvas);
  const W = canvas.width, H = canvas.height;
  const box = (d) => ({ x: d.boundingBox.originX / W, y: d.boundingBox.originY / H, w: d.boundingBox.width / W, h: d.boundingBox.height / H, score: d.categories[0].score });
  return {
    animals: detections.filter((d) => ANIMALS.has(d.categories[0].categoryName)).map((d) => ({ ...box(d), kind: d.categories[0].categoryName === "bird" ? "bird" : "animal" })),
    persons: detections.filter((d) => d.categories[0].categoryName === "person").map(box),
  };
}

/** Brightness/color of a subject box vs. everything around it. */
export function measureBox(img, b) {
  const { data, width: W, height: H } = img;
  let n = 0, sy = 0, ss = 0, on = 0, oy = 0;
  // Inner 60% of the box (boxes include some background at the edges).
  const ix0 = b.x + b.w * 0.2, ix1 = b.x + b.w * 0.8, iy0 = b.y + b.h * 0.2, iy1 = b.y + b.h * 0.8;
  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x += 2) {
      const fx = x / W, fy = y / H, i = (y * W + x) * 4;
      const r = data[i] / 255, g = data[i + 1] / 255, bl = data[i + 2] / 255;
      const yy = 0.2126 * r + 0.7152 * g + 0.0722 * bl;
      if (fx >= ix0 && fx <= ix1 && fy >= iy0 && fy <= iy1) {
        const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
        n++; sy += yy; ss += mx ? (mx - mn) / mx : 0;
      } else if (fx < b.x || fx > b.x + b.w || fy < b.y || fy > b.y + b.h) { on++; oy += yy; }
    }
  }
  return { ...b, area: b.w * b.h, cx: b.x + b.w / 2, cy: b.y + b.h / 2, luma: n ? sy / n : 0, sat: n ? ss / n : 0, surroundLuma: on ? oy / on : 0 };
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
