// Minimal TIFF/IFD reader that works on an ArrayBuffer in the browser or in Node.
// Used for ARW (and, in Phase 2, CR2/NEF/DNG/ORF/RW2) and for the EXIF block inside JPEGs.

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

export const TAGS = {
  NewSubfileType: 0x00fe,
  ImageWidth: 0x0100,
  ImageLength: 0x0101,
  Compression: 0x0103,
  Make: 0x010f,
  Model: 0x0110,
  StripOffsets: 0x0111,
  Orientation: 0x0112,
  StripByteCounts: 0x0117,
  Software: 0x0131,
  SubIFDs: 0x014a,
  JPEGInterchangeFormat: 0x0201,
  JPEGInterchangeFormatLength: 0x0202,
  ExifIFD: 0x8769,
  GPSIFD: 0x8825,
  ExposureTime: 0x829a,
  FNumber: 0x829d,
  ExposureProgram: 0x8822,
  ISO: 0x8827,
  ExposureBiasValue: 0x9204,
  MeteringMode: 0x9207,
  Flash: 0x9209,
  FocalLength: 0x920a,
  MakerNote: 0x927c,
  WhiteBalance: 0xa403,
  FocalLengthIn35mm: 0xa405,
  LensSpecification: 0xa432,
  LensMake: 0xa433,
  LensModel: 0xa434,
  DateTimeOriginal: 0x9003,
  OffsetTimeOriginal: 0x9011,
};

export class TiffReader {
  /**
   * @param {ArrayBuffer} buffer whole file
   * @param {number} base offset of the TIFF header ("II*\0" / "MM\0*") within the buffer
   */
  constructor(buffer, base = 0) {
    this.buffer = buffer;
    this.view = new DataView(buffer);
    this.base = base;
    const bo = this.view.getUint16(base, false);
    if (bo === 0x4949) this.le = true;
    else if (bo === 0x4d4d) this.le = false;
    else throw new Error("Not a TIFF structure (bad byte-order mark)");
    // 42 for TIFF; ORF/RW2 use other magic numbers, so don't insist on 42.
    this.magic = this.u16(base + 2);
    this.firstIFD = this.u32(base + 4);
  }

  u8(o) { return this.view.getUint8(o); }
  u16(o) { return this.view.getUint16(o, this.le); }
  u32(o) { return this.view.getUint32(o, this.le); }
  i32(o) { return this.view.getInt32(o, this.le); }
  inBounds(o, n = 1) { return o >= 0 && o + n <= this.view.byteLength; }

  /**
   * Read one IFD. Offsets inside are relative to `base` unless absBase overrides it
   * (some MakerNotes use a different base).
   * @returns {{offset:number, entries:Map<number,object>, next:number}|null}
   */
  readIFD(relOffset, absBase = this.base) {
    const off = absBase + relOffset;
    if (!this.inBounds(off, 2)) return null;
    const n = this.u16(off);
    if (n === 0 || n > 1000 || !this.inBounds(off + 2, n * 12 + 4)) return null;
    const entries = new Map();
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      const tag = this.u16(e);
      const type = this.u16(e + 2);
      const count = this.u32(e + 4);
      const size = (TYPE_SIZE[type] || 1) * count;
      const dataOffset = size <= 4 ? e + 8 : absBase + this.u32(e + 8);
      entries.set(tag, { tag, type, count, size, dataOffset });
    }
    const next = this.u32(off + 2 + n * 12);
    return { offset: relOffset, entries, next };
  }

  /** Decode an entry's value: number, array of numbers, string or Uint8Array. */
  value(entry, { maxCount = 64 } = {}) {
    if (!entry) return undefined;
    const { type, count, dataOffset } = entry;
    if (!this.inBounds(dataOffset, Math.min(entry.size, 1))) return undefined;
    const n = Math.min(count, maxCount);
    const out = [];
    switch (type) {
      case 2: { // ASCII
        const bytes = new Uint8Array(this.buffer, dataOffset, Math.min(count, this.view.byteLength - dataOffset));
        let s = "";
        for (const b of bytes) { if (b === 0) break; s += String.fromCharCode(b); }
        return s.trim();
      }
      case 1: case 6: case 7:
        return new Uint8Array(this.buffer, dataOffset, Math.min(count, this.view.byteLength - dataOffset));
      case 3: case 8:
        for (let i = 0; i < n; i++) out.push(type === 3 ? this.u16(dataOffset + 2 * i) : this.view.getInt16(dataOffset + 2 * i, this.le));
        break;
      case 4: case 13:
        for (let i = 0; i < n; i++) out.push(this.u32(dataOffset + 4 * i));
        break;
      case 9:
        for (let i = 0; i < n; i++) out.push(this.i32(dataOffset + 4 * i));
        break;
      case 5: case 10:
        for (let i = 0; i < n; i++) {
          const num = type === 5 ? this.u32(dataOffset + 8 * i) : this.i32(dataOffset + 8 * i);
          const den = type === 5 ? this.u32(dataOffset + 8 * i + 4) : this.i32(dataOffset + 8 * i + 4);
          out.push(den === 0 ? 0 : num / den);
        }
        break;
      default:
        return new Uint8Array(this.buffer, dataOffset, Math.min(entry.size, this.view.byteLength - dataOffset));
    }
    return count === 1 ? out[0] : out;
  }

  get(ifd, tag, opts) {
    return ifd ? this.value(ifd.entries.get(tag), opts) : undefined;
  }

  /**
   * Walk IFD0 → IFD1 → … plus SubIFDs. Returns a flat list of IFDs with a label.
   * ExifIFD/GPS are not included here (they hold no image data).
   */
  walkImageIFDs() {
    const out = [];
    const seen = new Set();
    const visit = (rel, label, depth) => {
      let idx = 0;
      while (rel && !seen.has(rel) && depth < 4 && idx < 10) {
        seen.add(rel);
        const ifd = this.readIFD(rel);
        if (!ifd) break;
        ifd.label = idx === 0 ? label : `${label}+${idx}`;
        out.push(ifd);
        const subs = this.get(ifd, TAGS.SubIFDs);
        if (subs !== undefined) {
          [].concat(subs).forEach((s, i) => visit(s, `${ifd.label}/SubIFD${i}`, depth + 1));
        }
        rel = ifd.next;
        idx++;
      }
    };
    visit(this.firstIFD, "IFD0", 0);
    return out;
  }
}

/** True if the bytes at `offset` start a JPEG (FFD8FF). */
export function isJpegAt(view, offset) {
  return offset + 3 <= view.byteLength &&
    view.getUint8(offset) === 0xff && view.getUint8(offset + 1) === 0xd8 && view.getUint8(offset + 2) === 0xff;
}

/**
 * Read a JPEG's pixel dimensions from its SOF marker without decoding it.
 * @returns {{width:number,height:number}|null}
 */
export function jpegDimensions(view, offset, length) {
  const end = Math.min(view.byteLength, offset + (length || view.byteLength));
  let p = offset + 2;
  while (p + 4 <= end) {
    if (view.getUint8(p) !== 0xff) { p++; continue; }
    const marker = view.getUint8(p + 1);
    if (marker === 0xff) { p++; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { p += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) return null; // end / start of scan before SOF
    const segLen = view.getUint16(p + 2, false);
    const isSOF = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSOF && p + 9 <= end) {
      return { height: view.getUint16(p + 5, false), width: view.getUint16(p + 7, false), sof: marker };
    }
    p += 2 + segLen;
  }
  return null;
}

/**
 * Collect every embedded JPEG that the TIFF structure points at.
 * @returns {Array<{offset:number,length:number,width:number,height:number,source:string}>}
 */
export function findTiffJpegs(reader) {
  const found = [];
  const add = (offset, length, source) => {
    const abs = reader.base + offset;
    if (!length || !isJpegAt(reader.view, abs)) return;
    if (found.some((f) => f.offset === abs)) return;
    const dims = jpegDimensions(reader.view, abs, length);
    // SOF3 = lossless JPEG (raw sensor data in DNG/CR2), which browsers cannot decode.
    if (!dims || dims.sof === 0xc3 || !dims.width || !dims.height) return;
    found.push({ offset: abs, length: Math.min(length, reader.view.byteLength - abs), ...dims, source });
  };
  for (const ifd of reader.walkImageIFDs()) {
    const jOff = reader.get(ifd, TAGS.JPEGInterchangeFormat);
    const jLen = reader.get(ifd, TAGS.JPEGInterchangeFormatLength);
    if (jOff && jLen) add(jOff, jLen, `${ifd.label} JPEGInterchangeFormat`);
    const comp = reader.get(ifd, TAGS.Compression);
    if (comp === 6 || comp === 7) {
      const so = [].concat(reader.get(ifd, TAGS.StripOffsets) ?? []);
      const sc = [].concat(reader.get(ifd, TAGS.StripByteCounts) ?? []);
      if (so.length === 1 && sc.length === 1) add(so[0], sc[0], `${ifd.label} strip (compression ${comp})`);
    }
  }
  return found;
}
