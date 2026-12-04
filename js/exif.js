// Builds a SAFE, allowlisted EXIF summary. GPS/location IFDs are never read, and
// date/time, serial numbers, owner names and comments are never copied out.
import { TAGS } from "./raw/tiff.js";
import { readSonyMakerNote } from "./raw/sony.js";

const EXPOSURE_PROGRAM = { 0: "Not defined", 1: "Manual", 2: "Program AE", 3: "Aperture priority", 4: "Shutter priority", 5: "Creative program", 6: "Action program", 7: "Portrait mode", 8: "Landscape mode" };
const METERING = { 0: "Unknown", 1: "Average", 2: "Center-weighted", 3: "Spot", 4: "Multi-spot", 5: "Multi-segment", 6: "Partial" };

function guessLensMaker(model) {
  if (!model) return "";
  if (/\b(DG|DC) DN\b|\|\s*(Art|Contemporary|Sports)\b/i.test(model)) return "Sigma";
  if (/\bDi III\b|\bA0\d\d\b|\bB0\d\d\b|\bF0\d\d\b/.test(model)) return "Tamron";
  if (/^AF \d+(-\d+)?mm F[\d.]+ (FE|E)\b/.test(model)) return "Samyang";
  if (/^(FE|E|DT|PZ)\b/.test(model)) return "Sony";
  return "";
}

/** Shutter speed for display, e.g. 0.001 → "1/1000 s". */
export function formatShutter(t) {
  if (!t) return "";
  if (t >= 0.3) return `${+t.toFixed(1)} s`;
  return `1/${Math.round(1 / t)} s`;
}

/**
 * @param {import('./raw/tiff.js').TiffReader} reader
 * @returns {object} allowlisted EXIF + Sony camera settings
 */
export function readSafeExif(reader) {
  const ifd0 = reader.readIFD(reader.firstIFD);
  const make = reader.get(ifd0, TAGS.Make) || "";
  const model = reader.get(ifd0, TAGS.Model) || "";
  const orientation = reader.get(ifd0, TAGS.Orientation) || 1;
  const exifPtr = reader.get(ifd0, TAGS.ExifIFD);
  const exif = exifPtr ? reader.readIFD(exifPtr) : null;
  // NOTE: TAGS.GPSIFD is deliberately never followed.

  const num = (tag) => {
    const v = reader.get(exif, tag);
    return Array.isArray(v) ? v[0] : v;
  };
  let lensModel = (reader.get(exif, TAGS.LensModel) || "").replace(/\s+/g, " ").trim();
  let lensMake = (reader.get(exif, TAGS.LensMake) || "").trim();
  const lensSpec = reader.get(exif, TAGS.LensSpecification);

  const out = {
    make: make.trim(),
    model: model.trim(),
    orientation,
    focalLength: num(TAGS.FocalLength),
    focalLength35: num(TAGS.FocalLengthIn35mm),
    fNumber: num(TAGS.FNumber),
    exposureTime: num(TAGS.ExposureTime),
    iso: num(TAGS.ISO),
    exposureCompensation: num(TAGS.ExposureBiasValue),
    exposureProgram: EXPOSURE_PROGRAM[num(TAGS.ExposureProgram)],
    meteringMode: METERING[num(TAGS.MeteringMode)],
    flashFired: typeof num(TAGS.Flash) === "number" ? (num(TAGS.Flash) & 1) === 1 : undefined,
    whiteBalance: num(TAGS.WhiteBalance) === 1 ? "Manual" : num(TAGS.WhiteBalance) === 0 ? "Auto" : undefined,
  };

  if (/sony/i.test(make) && exif) {
    Object.assign(out, readSonyMakerNote(reader, exif.entries.get(TAGS.MakerNote), out.model));
    if (out.whiteBalanceMode) out.whiteBalance = out.whiteBalanceMode;
    delete out.whiteBalanceMode;
  }

  // Lens: LensModel first (covers Sigma/Tamron/Samyang on E-mount), then spec, then "unknown/manual".
  const noLens = !lensModel || /^-+$/.test(lensModel) || /^0+$/.test(lensModel);
  if (noLens) {
    const fl = out.focalLength;
    out.lens = fl ? `Unknown or manual lens (${fl}mm reported)` : "Unknown or manual lens (no electronic contacts)";
    out.lensKnown = false;
  } else {
    if (!lensMake) lensMake = guessLensMaker(lensModel);
    out.lens = lensMake && !lensModel.toLowerCase().startsWith(lensMake.toLowerCase()) ? `${lensMake} ${lensModel}` : lensModel;
    out.lensKnown = true;
  }
  // Capture time: used only inside the browser (sun position). Never part of exifForApi().
  const dto = reader.get(exif, TAGS.DateTimeOriginal);
  const m = typeof dto === "string" && dto.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/);
  if (m) {
    const off = reader.get(exif, TAGS.OffsetTimeOriginal);
    const om = typeof off === "string" && off.match(/^([+-])(\d{2}):(\d{2})/);
    out.captureTime = {
      year: +m[1], month: +m[2], day: +m[3], hour: +m[4], minute: +m[5],
      offsetMin: om ? (om[1] === "-" ? -1 : 1) * (+om[2] * 60 + +om[3]) : null,
    };
  }
  if (Array.isArray(lensSpec) && lensSpec.length === 4 && lensSpec[0]) out.lensSpecNums = lensSpec.map((x) => +(+x).toFixed(2));
  if (Array.isArray(lensSpec) && lensSpec.length === 4 && lensSpec[0]) {
    const [minF, maxF, minA, maxA] = lensSpec;
    out.lensSpec = `${minF === maxF ? minF : `${minF}-${maxF}`}mm f/${minA === maxA || !maxA ? minA : `${minA}-${maxA}`}`;
  }
  delete out.lensType;
  delete out.pictureProfileCodes;

  for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === "") delete out[k];
  return out;
}

/** The subset that is sent to the API: camera, lens and exposure settings only. */
export function exifForApi(e) {
  const pick = ["make", "model", "lens", "lensSpec", "lensKnown", "focalLength", "focalLength35", "fNumber", "exposureTime",
    "iso", "exposureCompensation", "exposureProgram", "meteringMode", "flashFired", "whiteBalance",
    "colorTemperatureSetting", "creativeStyle", "pictureProfile", "gammaKind", "dynamicRangeOptimizer"];
  const o = {};
  for (const k of pick) if (e[k] !== undefined) o[k] = e[k];
  if (o.exposureTime) o.shutter = formatShutter(o.exposureTime);
  return o;
}
