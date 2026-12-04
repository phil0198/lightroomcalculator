#!/usr/bin/env node
// Command-line preview-extraction check. Runs the exact same parser the web app uses.
//
//   node tools/extract-test.mjs path/to/DSC01234.ARW [more files...] [--save out-dir]
//
// For each file it lists every embedded JPEG found, which one was picked, and the
// camera/lens/exposure fields that would be sent to the API (never GPS).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { extractPreview } from "../js/raw/index.js";
import { exifForApi } from "../js/exif.js";

const args = process.argv.slice(2);
const saveIdx = args.indexOf("--save");
const saveDir = saveIdx >= 0 ? args.splice(saveIdx, 2)[1] : null;
if (!args.length) {
  console.error("usage: node tools/extract-test.mjs FILE... [--save DIR]");
  process.exit(2);
}
if (saveDir) mkdirSync(saveDir, { recursive: true });

let failures = 0;
for (const path of args) {
  const name = basename(path);
  const data = readFileSync(path);
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  console.log(`\n=== ${name} (${(buffer.byteLength / 1e6).toFixed(1)} MB)`);
  try {
    const r = extractPreview(buffer, name);
    console.log(`format: ${r.format}`);
    for (const c of r.candidates) console.log(`  candidate ${c.width}x${c.height}  ${(c.length / 1024).toFixed(0)} KB  @${c.offset}  (${c.source})`);
    console.log(`picked: ${r.preview.width}x${r.preview.height} from ${r.preview.source}; orientation ${r.orientation}`);
    console.log("sent to API:", JSON.stringify(exifForApi(r.exif)));
    if (saveDir) {
      const out = join(saveDir, name.replace(/\.[^.]+$/, "") + "_preview.jpg");
      writeFileSync(out, r.preview.bytes);
      console.log(`saved ${out}`);
    }
  } catch (e) {
    failures++;
    console.log(`FAILED (${e.format || "?"} / ${e.code || "error"}): ${e.message}`);
  }
}
process.exit(failures ? 1 : 0);
