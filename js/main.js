import { STYLES, LR_VERSIONS, MODEL } from "./config.js";
import { getApiKey, setApiKey, getPrefs, setPrefs } from "./settings.js";
import { extractPreview, ExtractError } from "./raw/index.js";
import { exifForApi, formatShutter } from "./exif.js";
import { decodePreview, resizeCanvas, canvasToBase64Jpeg, getImageData } from "./image.js";
import { computeHistogram, compactHistogram, drawHistogram, attachHistogramHover } from "./histogram.js";
import { buildSystemPrompt, buildUserText, gammaWarningText } from "./prompt.js";
import { analyzePhoto, AnalysisError } from "./api.js";
import { validateRecommendation } from "./validate.js";
import { buildSections, sectionsToHtml, sectionsToText } from "./render.js";
import { buildXmp, presetSettings } from "./xmp.js";
import { buildChatPrompt, parseChatReply } from "./chat.js";
import { measure, downsampleImageData } from "./auto/features.js";
import { autoEdit } from "./auto/engine.js";
import { detectFaces, measureFaces } from "./auto/faces.js";

const $ = (id) => document.getElementById(id);
const el = {
  dropzone: $("dropzone"), fileInput: $("fileInput"), dzEmpty: $("dzEmpty"), img: $("previewImg"),
  gammaBanner: $("gammaBanner"), histWrap: $("histWrap"), histCanvas: $("histCanvas"), histTip: $("histTip"),
  histStats: $("histStats"), exifList: $("exifList"), styleSelect: $("styleSelect"), intent: $("intentInput"),
  analyzeBtn: $("analyzeBtn"), progress: $("progress"), error: $("errorBanner"), results: $("results"),
  copyBtn: $("copyBtn"), xmpBtn: $("xmpBtn"), cost: $("costLabel"), xmpNote: $("xmpNote"), out: $("recOutput"),
  settingsBtn: $("settingsBtn"), dialog: $("settingsDialog"), apiKeyInput: $("apiKeyInput"),
  lrVersionSelect: $("lrVersionSelect"), defaultStyleSelect: $("defaultStyleSelect"), clearKeyBtn: $("clearKeyBtn"),
  badge: $("lrVersionBadge"), modeSelect: $("modeSelect"), apiKeyRow: $("apiKeyRow"),
  manual: $("manual"), copyImgBtn: $("copyImgBtn"), dlImgBtn: $("dlImgBtn"), copyPromptBtn: $("copyPromptBtn"),
  replyInput: $("replyInput"), parseReplyBtn: $("parseReplyBtn"), secondOpinion: $("secondOpinion"), askClaudeBtn: $("askClaudeBtn"),
  faceLayer: $("faceLayer"), peopleRow: $("peopleRow"), peopleChk: $("peopleChk"), peopleStatus: $("peopleStatus"),
};

/** Current photo + last analysis. */
const state = { photo: null, result: null, busy: false, abort: null, previewUrl: null };

// ---------- setup ----------
function fillStyles(select, value) {
  select.innerHTML = STYLES.map((s) => `<option${s === value ? " selected" : ""}>${s}</option>`).join("");
}
function refreshPrefsUI() {
  const p = getPrefs();
  fillStyles(el.styleSelect, el.styleSelect.value || p.style);
  el.badge.textContent = `for ${LR_VERSIONS[p.lrVersion] || LR_VERSIONS.cloud}`;
  el.analyzeBtn.textContent = { auto: "Analyze", chat: "Analyze with Claude.ai", api: "Analyze with Claude" }[p.engine] || "Analyze";
}
fillStyles(el.styleSelect, getPrefs().style);
refreshPrefsUI();
const buildEl = document.querySelector(".build");
if (buildEl?.textContent.startsWith("__")) buildEl.textContent = "dev";

el.settingsBtn.addEventListener("click", openSettings);
function openSettings() {
  const p = getPrefs();
  el.apiKeyInput.value = getApiKey();
  el.lrVersionSelect.value = p.lrVersion;
  el.modeSelect.value = p.engine;
  el.apiKeyRow.hidden = p.engine !== "api";
  fillStyles(el.defaultStyleSelect, p.style);
  el.dialog.showModal();
}
el.modeSelect.addEventListener("change", () => { el.apiKeyRow.hidden = el.modeSelect.value !== "api"; });
el.dialog.addEventListener("close", () => {
  if (el.dialog.returnValue !== "save") return;
  setApiKey(el.apiKeyInput.value);
  const before = getPrefs();
  setPrefs({ lrVersion: el.lrVersionSelect.value, style: el.defaultStyleSelect.value, engine: el.modeSelect.value });
  if (before.style !== el.defaultStyleSelect.value) el.styleSelect.value = el.defaultStyleSelect.value;
  refreshPrefsUI();
  // Re-render existing results with the other version's panel names.
  if (state.result) renderResult();
  hideError();
});
el.clearKeyBtn.addEventListener("click", () => { el.apiKeyInput.value = ""; setApiKey(""); });

// ---------- progress / errors ----------
function setSteps(labels) {
  el.progress.innerHTML = labels.map((l) => `<li><span>${l}</span><span class="detail"></span></li>`).join("");
  el.progress.hidden = false;
}
function step(i, status, detail) {
  const li = el.progress.children[i];
  if (!li) return;
  [...el.progress.children].forEach((x, j) => { if (j < i) { x.classList.remove("active"); x.classList.add("done"); } });
  li.classList.toggle("active", status === "active");
  li.classList.toggle("done", status === "done");
  if (detail !== undefined) li.querySelector(".detail").textContent = detail;
}
function finishSteps() { [...el.progress.children].forEach((x) => { x.classList.remove("active"); x.classList.add("done"); }); }
function showError(msg, { action, onAction } = {}) {
  el.error.textContent = msg;
  if (action) {
    const b = document.createElement("button");
    b.textContent = action;
    b.style.marginLeft = "10px";
    b.addEventListener("click", onAction);
    el.error.append(b);
  }
  el.error.hidden = false;
}
function hideError() { el.error.hidden = true; }

// ---------- file input ----------
el.fileInput.addEventListener("change", () => { const f = el.fileInput.files?.[0]; if (f) handleFile(f); el.fileInput.value = ""; });
el.dropzone.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); el.fileInput.click(); } });
["dragenter", "dragover"].forEach((t) => el.dropzone.addEventListener(t, (e) => { e.preventDefault(); el.dropzone.classList.add("drag"); }));
["dragleave", "drop"].forEach((t) => el.dropzone.addEventListener(t, (e) => { e.preventDefault(); el.dropzone.classList.remove("drag"); }));
el.dropzone.addEventListener("drop", (e) => { const f = e.dataTransfer?.files?.[0]; if (f) handleFile(f); });
// Allow dropping anywhere on the page.
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f && !el.dropzone.contains(e.target)) handleFile(f); });

function readAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error("Couldn't read the file from disk."));
    r.readAsArrayBuffer(file);
  });
}

async function handleFile(file) {
  state.abort?.abort();
  hideError();
  el.results.hidden = true;
  el.manual.hidden = true;
  el.replyInput.value = "";
  el.peopleRow.hidden = true;
  el.faceLayer.innerHTML = "";
  el.gammaBanner.hidden = true;
  state.result = null;
  state.photo = null;
  el.analyzeBtn.disabled = true;
  setSteps(["Reading file", "Extracting embedded preview", "Reading camera data", "Computing histogram"]);
  try {
    step(0, "active", `${(file.size / 1e6).toFixed(1)} MB`);
    const buffer = await readAsArrayBuffer(file);
    step(1, "active");
    const ex = extractPreview(buffer, file.name);
    step(1, "done", `${ex.preview.width}×${ex.preview.height} ${ex.isEmbeddedPreview ? "embedded JPEG" : ex.format}`);
    step(2, "active");
    const exif = ex.exif;
    step(3, "active");
    const full = await decodePreview(ex.preview.bytes, ex.preview.mime, ex.orientation);
    const hist = computeHistogram(getImageData(full));
    const sendCanvas = resizeCanvas(full);
    const imageBase64 = canvasToBase64Jpeg(sendCanvas);

    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    const blob = await new Promise((r) => sendCanvas.toBlob(r, "image/jpeg", 0.9));
    state.previewUrl = URL.createObjectURL(blob);
    el.img.src = state.previewUrl;
    el.img.hidden = false;
    el.dzEmpty.hidden = true;
    el.dropzone.classList.add("has-image");

    const gammaWarning = gammaWarningText(exif, hist.stats);
    state.photo = {
      fileName: file.name, format: ex.format, exif, hist, imageBase64, gammaWarning, sendCanvas,
      features: measure(downsampleImageData(full, 512)),
      small: downsampleImageData(full, 512),
      faces: null, facesPromise: null,
      sentSize: `${sendCanvas.width}×${sendCanvas.height}`, previewSize: `${full.width}×${full.height}`,
      isEmbeddedPreview: ex.isEmbeddedPreview,
    };
    finishSteps();
    renderExif(exif, ex);
    renderHistogram(hist);
    if (exif.gammaKind === "log" || exif.gammaKind === "hlg" || exif.gammaKind === "cine") {
      el.gammaBanner.textContent = `⚠ Shot in ${exif.pictureProfile}. The preview looks flat and washed out by design. Claude has been told not to over-correct contrast and saturation; the RAW itself isn't affected.`;
      el.gammaBanner.hidden = false;
    } else if (hist.stats.looksFlat) {
      el.gammaBanner.textContent = "⚠ This preview looks unusually flat (possible log profile or heavy haze). Claude has been told not to over-correct.";
      el.gammaBanner.hidden = false;
    }
    el.analyzeBtn.disabled = false;
    setTimeout(() => { el.progress.hidden = true; }, 900);
    startFaceDetection(state.photo, full);
  } catch (e) {
    console.error(e);
    el.progress.hidden = true;
    if (e instanceof ExtractError) showError(e.message);
    else showError(`Couldn't process ${file.name}: ${e.message}`);
  }
}

// ---------- people ----------
function startFaceDetection(photo, canvas) {
  el.peopleRow.hidden = false;
  el.peopleChk.checked = false;
  el.peopleStatus.textContent = "· looking for people…";
  drawFaceBoxes([]);
  photo.facesPromise = detectFaces(canvas)
    .then((boxes) => {
      if (state.photo !== photo) return;
      photo.faces = measureFaces(photo.small, boxes);
      const n = photo.faces.length;
      el.peopleChk.checked = n > 0;
      el.peopleStatus.textContent = n ? `· ${n} ${n === 1 ? "face" : "faces"} found (outlined)` : "· none found. Tick this if there are people";
      drawFaceBoxes(photo.faces);
      if (state.result?.source === "Built-in") runBuiltIn();
    })
    .catch((e) => {
      console.warn("Face detection unavailable", e);
      if (state.photo !== photo) return;
      photo.faces = [];
      el.peopleStatus.textContent = "· couldn't run face detection here. Tick this if there are people";
    });
}
function drawFaceBoxes(faces) {
  const img = el.img;
  el.faceLayer.innerHTML = "";
  if (!faces.length || img.hidden) return;
  Object.assign(el.faceLayer.style, { left: `${img.offsetLeft}px`, top: `${img.offsetTop}px`, width: `${img.clientWidth}px`, height: `${img.clientHeight}px` });
  for (const f of faces) {
    const d = document.createElement("div");
    d.className = "face-box";
    Object.assign(d.style, { left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` });
    el.faceLayer.append(d);
  }
}
window.addEventListener("resize", () => { if (state.photo?.faces) drawFaceBoxes(state.photo.faces); });
el.img.addEventListener("load", () => { if (state.photo?.faces) drawFaceBoxes(state.photo.faces); });
el.peopleChk.addEventListener("change", () => { if (state.result?.source === "Built-in") runBuiltIn(); });
function peopleInput() {
  if (!el.peopleChk.checked) return null;
  return { faces: state.photo?.faces || [], flagged: true };
}

function renderExif(e, ex) {
  const rows = [
    ["Camera", [e.make, e.model].filter(Boolean).join(" ")],
    ["Lens", e.lens + (e.lensSpec && !e.lens?.includes(e.lensSpec) ? ` (${e.lensSpec})` : "")],
    ["Focal length", e.focalLength ? `${e.focalLength} mm` : ""],
    ["Aperture", e.fNumber ? `f/${e.fNumber}` : ""],
    ["Shutter", formatShutter(e.exposureTime)],
    ["ISO", e.iso],
    ["Exp. comp.", e.exposureCompensation !== undefined ? `${e.exposureCompensation > 0 ? "+" : ""}${+e.exposureCompensation.toFixed(2)} EV` : ""],
    ["Mode", [e.exposureProgram, e.meteringMode].filter(Boolean).join(" · ")],
    ["White balance", e.whiteBalance + (e.colorTemperatureSetting ? ` (${e.colorTemperatureSetting} K)` : "")],
    ["Creative Style", e.creativeStyle],
    ["Picture Profile", e.pictureProfile],
    ["DRO", e.dynamicRangeOptimizer],
    ["Preview", `${ex.preview.width}×${ex.preview.height} ${ex.isEmbeddedPreview ? "embedded JPEG" : ex.format}`],
  ].filter(([, v]) => v !== undefined && v !== "" && v !== null && !String(v).startsWith("undefined"));
  el.exifList.innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${String(v).replace(/</g, "&lt;")}</dd>`).join("");
  el.exifList.hidden = false;
}

function renderHistogram(hist) {
  el.histWrap.hidden = false;
  drawHistogram(el.histCanvas, hist);
  const s = hist.stats;
  el.histStats.innerHTML = [
    ["Avg brightness", `${s.meanLuminancePct}% (${s.meanLuminance}/255)`],
    ["Highlights clipped", `${s.highlightClipPct}% (any channel ${s.anyChannelClipPct}%)`],
    ["Shadows clipped", `${s.shadowClipPct}%`],
    ["Range (1st–99th pct)", `${s.percentiles.p1} – ${s.percentiles.p99}`],
  ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
}
attachHistogramHover(el.histCanvas, el.histTip, () => state.photo?.hist);
window.addEventListener("resize", () => { if (state.photo) drawHistogram(el.histCanvas, state.photo.hist); });

// ---------- analysis ----------
el.analyzeBtn.addEventListener("click", runAnalysis);

function buildRequestText(style, intent) {
  const p = state.photo;
  return buildUserText({
    exif: exifForApi(p.exif),
    stats: { ...p.hist.stats, pixels: undefined },
    histogram32: compactHistogram(p.hist.lum),
    style, intent,
    gammaWarning: p.gammaWarning,
    previewInfo: p.isEmbeddedPreview
      ? `the camera's embedded JPEG preview from a ${p.format} RAW file, ${p.previewSize}, sent at ${p.sentSize}`
      : `a ${p.format} file (not a RAW), sent at ${p.sentSize}. Treat RAW-specific headroom advice accordingly`,
  });
}

async function runAnalysis() {
  if (!state.photo || state.busy) return;
  const engine = getPrefs().engine;
  if (engine === "auto") {
    // Give face detection a moment to finish (first run downloads the detector).
    if (state.photo.faces === null && state.photo.facesPromise) {
      el.analyzeBtn.textContent = "Looking for people…";
      await Promise.race([state.photo.facesPromise, new Promise((r) => setTimeout(r, 15000))]);
      refreshPrefsUI();
    }
    runBuiltIn();
    return;
  }
  if (engine !== "api") { showManual(); return; }
  const apiKey = getApiKey();
  if (!apiKey) { showError("Add your Anthropic API key in Settings first.", { action: "Open settings", onAction: openSettings }); return; }
  hideError();
  state.busy = true;
  el.analyzeBtn.disabled = true;
  el.analyzeBtn.textContent = "Analyzing…";
  const p = state.photo;
  const prefs = getPrefs();
  const style = el.styleSelect.value;
  const intent = el.intent.value.trim();
  setSteps(["Preparing image & data (GPS removed)", `Sending to Claude (${MODEL})`, "Analyzing", "Validating slider values"]);
  const controller = new AbortController();
  state.abort = controller;
  try {
    step(0, "active");
    const userText = buildRequestText(style, intent);
    step(1, "active");
    const res = await analyzePhoto({
      apiKey, system: buildSystemPrompt(prefs.lrVersion), userText, imageBase64: p.imageBase64, signal: controller.signal,
      onProgress: (msg) => { step(2, "active", msg); },
    });
    step(3, "active");
    const rec = validateRecommendation(res.raw);
    state.result = { rec, raw: res.raw, cost: res.cost, model: res.model, fallbackUsed: res.fallbackUsed, style, intent, lrVersion: prefs.lrVersion };
    finishSteps();
    renderResult();
    setTimeout(() => { el.progress.hidden = true; }, 600);
  } catch (e) {
    console.error(e);
    el.progress.hidden = true;
    if (e instanceof AnalysisError) {
      if (e.kind === "aborted") return;
      const keyIssue = e.kind === "bad-key" || e.kind === "no-key";
      showError(e.message, keyIssue ? { action: "Open settings", onAction: openSettings } : { action: "Retry", onAction: runAnalysis });
    } else showError(`Unexpected error: ${e.message}`);
  } finally {
    state.busy = false;
    el.analyzeBtn.disabled = !state.photo;
    refreshPrefsUI();
  }
}

// ---------- built-in engine ----------
function runBuiltIn() {
  if (!state.photo) return;
  hideError();
  const p = state.photo;
  const style = el.styleSelect.value, intent = el.intent.value.trim();
  try {
    const raw = autoEdit(p.features, p.hist.stats, p.exif, style, intent, peopleInput());
    const rec = validateRecommendation(raw);
    state.result = { rec, raw, cost: null, source: "Built-in", style, intent, lrVersion: getPrefs().lrVersion };
    el.manual.hidden = true;
    renderResult();
  } catch (e) {
    console.error(e);
    showError(`The built-in analysis failed: ${e.message}`);
  }
}
// Re-run instantly when the style or request changes after a built-in analysis.
let intentTimer = null;
el.styleSelect.addEventListener("change", () => { if (state.result?.source === "Built-in") runBuiltIn(); });
el.intent.addEventListener("input", () => {
  if (state.result?.source !== "Built-in") return;
  clearTimeout(intentTimer);
  intentTimer = setTimeout(runBuiltIn, 400);
});
el.askClaudeBtn.addEventListener("click", () => showManual(true));

// ---------- free mode: copy/paste with Claude.ai ----------
function showManual(keepResults = false) {
  hideError();
  if (keepResults !== true) el.results.hidden = true;
  el.manual.hidden = false;
  el.manual.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

el.copyPromptBtn.addEventListener("click", async () => {
  if (!state.photo) return;
  const prefs = getPrefs();
  state.pending = { style: el.styleSelect.value, intent: el.intent.value.trim(), lrVersion: prefs.lrVersion };
  const prompt = buildChatPrompt(prefs.lrVersion, buildRequestText(state.pending.style, state.pending.intent));
  await copyText(prompt);
  flash(el.copyPromptBtn, "Copied ✓");
});

el.copyImgBtn.addEventListener("click", async () => {
  if (!state.photo) return;
  try {
    // Pass a promise so the write starts inside the click (required by Safari and Chrome).
    const blob = new Promise((r) => state.photo.sendCanvas.toBlob(r, "image/png"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    flash(el.copyImgBtn, "Copied ✓");
  } catch {
    showError("This browser can't copy images. Use \"Download photo\" and attach it in Claude.ai instead.");
  }
});

el.dlImgBtn.addEventListener("click", () => {
  if (!state.photo) return;
  const a = Object.assign(document.createElement("a"), { href: state.previewUrl, download: `${state.photo.fileName.replace(/\.[^.]+$/, "")}_preview.jpg` });
  document.body.append(a); a.click(); a.remove();
  flash(el.dlImgBtn, "Downloaded ✓");
});

el.parseReplyBtn.addEventListener("click", () => {
  if (!state.photo) return;
  hideError();
  try {
    const raw = parseChatReply(el.replyInput.value);
    const rec = validateRecommendation(raw);
    if (!rec.diagnosis && !rec.light.length && !rec.color.length && !rec.masks.length) {
      throw new Error("That reply didn't contain any recommendations. Check you pasted Claude's answer to the instructions.");
    }
    const pend = state.pending || { style: el.styleSelect.value, intent: el.intent.value.trim() };
    state.result = { rec, raw, cost: null, source: "Claude.ai", style: pend.style, intent: pend.intent, lrVersion: getPrefs().lrVersion };
    renderResult();
    el.manual.hidden = true;
    el.results.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    showError(e.message);
  }
});

function headerFor() {
  const p = state.photo, e = p.exif, r = state.result;
  const bits = [[e.make, e.model].filter(Boolean).join(" "), e.lens, e.focalLength && `${e.focalLength}mm`, e.fNumber && `f/${e.fNumber}`, formatShutter(e.exposureTime), e.iso && `ISO ${e.iso}`].filter(Boolean);
  return {
    title: `LIGHTROOM EDITS: ${p.fileName}`,
    subtitle: `${bits.join(" · ")}\nStyle: ${r.style}${r.intent ? ` (“${r.intent}”)` : ""} · ${LR_VERSIONS[getPrefs().lrVersion]}`,
  };
}

function renderResult() {
  const r = state.result;
  const ver = getPrefs().lrVersion;
  const sections = buildSections(r.rec, ver);
  el.out.innerHTML = sectionsToHtml(r.rec, sections);
  r.text = sectionsToText(r.rec, sections, headerFor());
  el.secondOpinion.hidden = r.source !== "Built-in";
  if (r.source === "Built-in") {
    el.cost.textContent = "Free · built-in analysis";
    el.cost.title = "Calculated in your browser from the image's measurements. Nothing was sent anywhere.";
  } else if (r.source === "Claude.ai") {
    el.cost.textContent = "Free · via your Claude.ai account";
    el.cost.title = "";
  } else if (r.cost) {
    el.cost.textContent = `≈ $${r.cost.usd.toFixed(3)} · ${r.cost.inputTokens.toLocaleString()} in / ${r.cost.outputTokens.toLocaleString()} out tokens${r.fallbackUsed ? ` · answered by fallback model ${r.model}` : ""}`;
    el.cost.title = "Estimated from the token counts the API returned, at list prices. Thinking tokens are billed as output.";
  }
  const { skipped } = presetSettings(r.rec);
  el.xmpNote.textContent = `The preset includes the global sliders. Not included (set by hand): ${skipped.join("; ")}.`;
  el.results.hidden = false;
}

// ---------- copy / download ----------
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove();
  }
}
el.copyBtn.addEventListener("click", async () => {
  const text = state.result?.text;
  if (!text) return;
  await copyText(text);
  flash(el.copyBtn, "Copied ✓");
});

el.xmpBtn.addEventListener("click", () => {
  const r = state.result;
  if (!r) return;
  const base = state.photo.fileName.replace(/\.[^.]+$/, "");
  const name = `LRCalc ${base} ${r.style}`;
  const xml = buildXmp(r.rec, {
    name,
    description: `Generated for ${state.photo.fileName}. Start from profile: ${r.rec.profile.name}.`,
  });
  const url = URL.createObjectURL(new Blob([xml], { type: "application/rdf+xml" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `${name.replace(/[^\w\- &]+/g, "").replace(/\s+/g, "_")}.xmp` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  flash(el.xmpBtn, "Downloaded ✓");
});

function flash(btn, text) {
  const old = btn.textContent;
  btn.textContent = text;
  setTimeout(() => { btn.textContent = old; }, 1500);
}
