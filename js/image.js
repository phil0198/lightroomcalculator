// Browser-only image helpers: decode the preview, apply EXIF orientation, resize, encode.
import { MAX_EDGE, JPEG_QUALITY } from "./config.js";

/** Decode preview bytes into an upright canvas (applies TIFF orientation for RAW previews). */
export async function decodePreview(bytes, mime, orientation = 1) {
  const blob = new Blob([bytes], { type: mime });
  let bmp;
  try {
    bmp = await createImageBitmap(blob);
  } catch {
    throw new Error("The embedded preview could not be decoded. The file may be corrupt.");
  }
  const rotate = orientation === 6 || orientation === 8 || orientation === 5 || orientation === 7;
  const canvas = document.createElement("canvas");
  canvas.width = rotate ? bmp.height : bmp.width;
  canvas.height = rotate ? bmp.width : bmp.height;
  const ctx = canvas.getContext("2d");
  switch (orientation) {
    case 2: ctx.transform(-1, 0, 0, 1, bmp.width, 0); break;
    case 3: ctx.transform(-1, 0, 0, -1, bmp.width, bmp.height); break;
    case 4: ctx.transform(1, 0, 0, -1, 0, bmp.height); break;
    case 5: ctx.transform(0, 1, 1, 0, 0, 0); break;
    case 6: ctx.transform(0, 1, -1, 0, bmp.height, 0); break;
    case 7: ctx.transform(0, -1, -1, 0, bmp.height, bmp.width); break;
    case 8: ctx.transform(0, -1, 1, 0, 0, bmp.width); break;
    default: break;
  }
  ctx.drawImage(bmp, 0, 0);
  bmp.close?.();
  return canvas;
}

/** Downscale only (never upscale) so the long edge is ≤ maxEdge. */
export function resizeCanvas(src, maxEdge = MAX_EDGE) {
  const long = Math.max(src.width, src.height);
  if (long <= maxEdge) return src;
  const scale = maxEdge / long;
  const c = document.createElement("canvas");
  c.width = Math.round(src.width * scale);
  c.height = Math.round(src.height * scale);
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

export function canvasToBase64Jpeg(canvas, quality = JPEG_QUALITY) {
  return canvas.toDataURL("image/jpeg", quality).split(",")[1];
}

export function getImageData(canvas) {
  return canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
}
