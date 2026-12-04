// Sony MakerNote reader: Creative Style, Picture Profile (incl. S-Log/HLG), white balance, DRO.
// Offsets verified against real ILCE-7M3 (a7 III) ARW files and ExifTool's Sony tables.

// Sony's 0x94xx / 0x2010 blocks use a byte substitution: cipher = (plain^3) mod 249.
// Bytes 249..255 are left as-is.
const DECIPHER = (() => {
  const t = new Uint8Array(256);
  for (let i = 0; i < 256; i++) t[i] = i;
  for (let b = 0; b < 249; b++) t[(b * b * b) % 249] = b;
  return t;
})();

export function decipher(bytes) {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = DECIPHER[bytes[i]];
  return out;
}

// Picture Profile gamma codes (ExifTool %pictureProfile2010).
export const PICTURE_PROFILE = {
  0: "Gamma Still - Standard/Neutral",
  1: "Gamma Still - Portrait",
  3: "Gamma Still - Night View/Portrait",
  4: "Gamma Still - B&W/Sepia",
  5: "Gamma Still - Clear",
  6: "Gamma Still - Deep",
  7: "Gamma Still - Light",
  8: "Gamma Still - Vivid",
  9: "Gamma Still - Real",
  10: "Movie gamma (PP1)",
  22: "ITU709 (PP3/PP4)",
  24: "Cine1 (PP5)",
  25: "Cine2 (PP6)",
  26: "Cine3",
  27: "Cine4",
  28: "S-Log2 (PP7)",
  29: "ITU709 800%",
  31: "S-Log3 (PP8/PP9)",
  33: "HLG2 (PP10)",
  34: "HLG3",
  36: "Off",
  37: "FL", 38: "VV2", 39: "IN", 40: "SH",
};
const LOG_CODES = new Set([28, 31]);
const HLG_CODES = new Set([33, 34]);
const CINE_CODES = new Set([24, 25, 26, 27, 29]);

const WB_MODES = {
  0x00: "Auto", 0x01: "Color Temperature/Color Filter", 0x10: "Daylight", 0x20: "Cloudy",
  0x30: "Shade", 0x40: "Tungsten", 0x50: "Flash", 0x60: "Fluorescent", 0x70: "Custom", 0x80: "Underwater",
};

const DRO = { 0: "Off", 1: "Standard", 2: "Advanced Auto", 3: "Auto", 8: "Advanced Lv1", 9: "Advanced Lv2", 10: "Advanced Lv3", 11: "Advanced Lv4", 12: "Advanced Lv5", 16: "Lv1", 17: "Lv2", 18: "Lv3", 19: "Lv4", 20: "Lv5" };

// Bodies that use the "Tag2010i" layout (PictureProfile at 0x237/0x238).
const TAG2010I_MODELS = /^(ILCE-(6100|6400|6600|7C|7M3|7RM3A?|7RM4A?|9|9M2)|DSC-(RX0M2|RX10M4|RX100M6|RX100M5A|RX100M7|HX99))$/;
// Bodies that use "Tag9416" (PictureProfile at 0x70).
const TAG9416_MODELS = /^(ILCE-(1|6700|7CM2|7CR|7M4|7RM5|7SM3|9M3)|ILME-FX3|ILME-FX30|ZV-E1)$/;

/**
 * @param {import('./tiff.js').TiffReader} reader
 * @param {{dataOffset:number,size:number}} makerNoteEntry
 * @param {string} model
 */
export function readSonyMakerNote(reader, makerNoteEntry, model) {
  const result = {};
  if (!makerNoteEntry) return result;
  let start = makerNoteEntry.dataOffset;
  // Older bodies prefix the IFD with "SONY DSC \0\0\0" (12 bytes); the a7 III does not.
  const head = new Uint8Array(reader.buffer, start, Math.min(12, reader.view.byteLength - start));
  if (String.fromCharCode(...head.slice(0, 4)) === "SONY") start += 12;
  // Sony MakerNote offsets are relative to the TIFF header, so read with the normal base.
  const ifd = reader.readIFD(start - reader.base);
  if (!ifd) return result;

  const cs = reader.get(ifd, 0xb020);
  if (typeof cs === "string" && cs) result.creativeStyle = cs;

  const wb = reader.get(ifd, 0x0115);
  if (typeof wb === "number" && wb in WB_MODES) result.whiteBalanceMode = WB_MODES[wb];
  const ct = reader.get(ifd, 0xb021);
  if (typeof ct === "number" && ct > 0) result.colorTemperatureSetting = ct;

  const dro = reader.get(ifd, 0xb025);
  if (typeof dro === "number" && dro in DRO) result.dynamicRangeOptimizer = DRO[dro];

  const lensType = reader.get(ifd, 0xb027);
  if (typeof lensType === "number") result.lensType = lensType;

  // Picture Profile from the enciphered camera-settings block.
  let ppCodes = [];
  const t2010 = ifd.entries.get(0x2010);
  const t9416 = ifd.entries.get(0x9416);
  if (t2010 && TAG2010I_MODELS.test(model)) {
    const d = decipher(new Uint8Array(reader.buffer, t2010.dataOffset, Math.min(t2010.size, 0x300)));
    if (d.length > 0x238) ppCodes = [d[0x237], d[0x238]];
  } else if (t9416 && TAG9416_MODELS.test(model)) {
    const d = decipher(new Uint8Array(reader.buffer, t9416.dataOffset, Math.min(t9416.size, 0x80)));
    if (d.length > 0x70) ppCodes = [d[0x70]];
  }
  if (ppCodes.length) {
    result.pictureProfileCodes = ppCodes;
    // A real Picture Profile (video gamma) shows up as a code >= 10 in either slot.
    const pp = ppCodes.find((c) => c >= 10 && c !== 36);
    if (pp !== undefined) {
      result.pictureProfile = PICTURE_PROFILE[pp] || `Unknown profile (${pp})`;
      result.gammaKind = LOG_CODES.has(pp) ? "log" : HLG_CODES.has(pp) ? "hlg" : CINE_CODES.has(pp) ? "cine" : "other";
    } else {
      result.pictureProfile = "Off";
      result.gammaKind = "still";
    }
  }
  return result;
}
