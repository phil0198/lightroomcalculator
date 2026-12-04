// Detects the file format from its bytes and extracts the largest embedded JPEG preview.
// Pure ArrayBuffer code: runs in the browser and in Node (tools/extract-test.mjs).
import { TiffReader, findTiffJpegs, isJpegAt, jpegDimensions } from "./tiff.js";
import { readSafeExif } from "../exif.js";

export class ExtractError extends Error {
  constructor(message, { format, code } = {}) {
    super(message);
    this.format = format;
    this.code = code;
  }
}

const PHASE2 = {
  CR3: "Canon CR3", CR2: "Canon CR2", NEF: "Nikon NEF", RAF: "Fujifilm RAF", ORF: "Olympus/OM ORF",
  RW2: "Panasonic RW2", DNG: "DNG", HEIC: "HEIC", TIFF: "TIFF",
};

/** Identify the format from magic bytes (extension is only a tie-breaker). */
export function detectFormat(buffer, name = "") {
  const v = new DataView(buffer);
  const b = new Uint8Array(buffer, 0, Math.min(32, buffer.byteLength));
  const ascii = (s, e) => String.fromCharCode(...b.slice(s, e));
  const ext = (name.split(".").pop() || "").toUpperCase();
  if (b.length < 12) return "UNKNOWN";
  if (b[0] === 0xff && b[1] === 0xd8) return "JPEG";
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") return "PNG";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "WEBP";
  if (ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (brand === "crx ") return "CR3";
    if (/^(heic|heix|mif1|msf1|heim|heis|hevc|avif)/.test(brand)) return "HEIC";
  }
  if (ascii(0, 15) === "FUJIFILMCCD-RAW") return "RAF";
  if (ascii(0, 4) === "IIRO" || ascii(0, 4) === "IIRS" || ascii(0, 4) === "MMOR") return "ORF";
  if (b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x55 && b[3] === 0x00) return "RW2";
  const le = b[0] === 0x49 && b[1] === 0x49, be = b[0] === 0x4d && b[1] === 0x4d;
  if ((le || be) && v.getUint16(2, le) === 42) {
    if (ascii(8, 10) === "CR") return "CR2";
    try {
      const r = new TiffReader(buffer);
      const ifd0 = r.readIFD(r.firstIFD);
      const make = (r.get(ifd0, 0x010f) || "").toUpperCase();
      if (ifd0?.entries.has(0xc612)) return "DNG"; // DNGVersion
      if (make.startsWith("SONY")) return "ARW";
      if (make.startsWith("NIKON")) return "NEF";
      if (make.startsWith("CANON")) return "CR2";
    } catch { /* fall through */ }
    if (["ARW", "SR2", "SRF", "NEF", "DNG", "CR2"].includes(ext)) return ext === "SR2" || ext === "SRF" ? "ARW" : ext;
    return "TIFF";
  }
  return "UNKNOWN";
}

function pickLargest(candidates) {
  return candidates.slice().sort((a, b) => b.width * b.height - a.width * a.height || b.length - a.length)[0];
}

/**
 * @param {ArrayBuffer} buffer
 * @param {string} name
 * @returns {{format:string, preview:{bytes:Uint8Array,width:number,height:number,source:string,mime:string},
 *            candidates:Array, exif:object, orientation:number, isEmbeddedPreview:boolean}}
 */
export function extractPreview(buffer, name = "") {
  const format = detectFormat(buffer, name);

  if (format === "ARW") {
    let reader;
    try { reader = new TiffReader(buffer); } catch (e) {
      throw new ExtractError(`This .ARW file looks corrupt: ${e.message}`, { format, code: "corrupt" });
    }
    const candidates = findTiffJpegs(reader);
    if (!candidates.length) {
      throw new ExtractError("No embedded JPEG preview was found in this ARW. The file may be truncated or corrupt.", { format, code: "no-preview" });
    }
    const best = pickLargest(candidates);
    const exif = readSafeExif(reader);
    return {
      format,
      preview: { bytes: new Uint8Array(buffer, best.offset, best.length), width: best.width, height: best.height, source: best.source, mime: "image/jpeg" },
      candidates,
      exif,
      orientation: exif.orientation || 1,
      isEmbeddedPreview: true,
    };
  }

  if (format === "JPEG") {
    const view = new DataView(buffer);
    const dims = jpegDimensions(view, 0, buffer.byteLength);
    let exif = {};
    const app1 = findJpegExif(view);
    if (app1 !== null) {
      try { exif = readSafeExif(new TiffReader(buffer, app1)); } catch { exif = {}; }
    }
    return {
      format,
      preview: { bytes: new Uint8Array(buffer), width: dims?.width, height: dims?.height, source: "JPEG file", mime: "image/jpeg" },
      candidates: [],
      exif,
      // Browsers apply the JPEG's own EXIF orientation when decoding, so don't rotate again.
      orientation: 1,
      isEmbeddedPreview: false,
    };
  }

  if (format === "PNG") {
    const v = new DataView(buffer);
    return {
      format,
      preview: { bytes: new Uint8Array(buffer), width: v.getUint32(16), height: v.getUint32(20), source: "PNG file", mime: "image/png" },
      candidates: [], exif: {}, orientation: 1, isEmbeddedPreview: false,
    };
  }

  if (format === "WEBP") {
    // The browser decodes WebP itself; dimensions come from the decoded image.
    return {
      format,
      preview: { bytes: new Uint8Array(buffer), width: null, height: null, source: "WebP file", mime: "image/webp" },
      candidates: [], exif: {}, orientation: 1, isEmbeddedPreview: false,
    };
  }

  if (PHASE2[format]) {
    throw new ExtractError(`${PHASE2[format]} files aren't supported yet. Phase 1 handles Sony .ARW (plus JPEG/PNG). ${PHASE2[format]} support is planned for Phase 2.`, { format, code: "unsupported" });
  }
  throw new ExtractError(`Unrecognized file type${name ? ` (${name})` : ""}. Expected a Sony .ARW, JPEG, PNG or WebP.`, { format, code: "unknown" });
}

/** Offset of the TIFF header inside a JPEG's APP1 "Exif" segment, or null. */
function findJpegExif(view) {
  let p = 2;
  while (p + 4 < view.byteLength) {
    if (view.getUint8(p) !== 0xff) return null;
    const marker = view.getUint8(p + 1);
    const len = view.getUint16(p + 2, false);
    if (marker === 0xe1 && view.getUint32(p + 4, false) === 0x45786966) return p + 10; // "Exif\0\0"
    if (marker === 0xda) return null;
    p += 2 + len;
  }
  return null;
}

export { isJpegAt };
