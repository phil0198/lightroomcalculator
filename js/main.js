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
import { detectFaces, measureFaces, detectSubjects, measureBox } from "./auto/faces.js";
import { applyFeedback, FEEDBACK_EXAMPLES } from "./auto/refine.js";
import { groupSeries, harmonize, sharedOnly } from "./auto/series.js";
import { lightAt } from "./auto/sun.js";
import { saveEntry, listEntries, deleteEntry, clearHistory } from "./db.js";
import { renderLook } from "./preview.js";
import { drawOverlays } from "./overlays.js";
import { icon } from "./icons.js";
import { SECTION_ICON } from "./render.js";

const $ = (id) => document.getElementById(id);
const el = Object.fromEntries([
  "dropzone", "fileInput", "dzEmpty", "previewImg", "gammaBanner", "histWrap", "histCanvas", "histTip", "histStats", "exifList",
  "styleSelect", "intentInput", "analyzeBtn", "progress", "errorBanner", "results", "copyBtn", "xmpBtn", "seriesXmpBtn", "costLabel",
  "xmpNote", "recOutput", "settingsBtn", "settingsDialog", "apiKeyInput", "lrVersionSelect", "defaultStyleSelect", "clearKeyBtn",
  "lrVersionBadge", "modeSelect", "apiKeyRow", "manual", "copyImgBtn", "dlImgBtn", "copyPromptBtn", "replyInput", "parseReplyBtn",
  "secondOpinion", "askClaudeBtn", "faceLayer", "peopleRow", "peopleChk", "peopleStatus", "seriesRow", "seriesChk", "seriesStatus",
  "filmstrip", "refineBox", "refineForm", "refineInput", "refineChips", "refineMsg", "chatRefine", "copyFollowupBtn", "chatRefineReply",
  "chatRefineApplyBtn", "historyBtn", "historyDialog", "historyList", "clearHistoryBtn",
  "intro", "themeSelect", "controls", "styleChips", "plan", "jump", "photoInfo", "toast", "heroOpen", "stage", "afterCanvas", "maskLayer", "divider", "lblBefore", "lblAfter", "compareBtn", "masksBtn", "ambient", "openBtn", "histZone",
].map((id) => [id, $(id)]));
el.img = el.previewImg; el.intent = el.intentInput; el.error = el.errorBanner; el.out = el.recOutput; el.cost = el.costLabel;

// Inline icons for static markup.
for (const n of document.querySelectorAll("[data-icon]")) n.outerHTML = icon(n.dataset.icon, n.closest(".dz-orb") ? 26 : 18);

const STYLE_HINT = { Natural: "True to the scene", Moody: "Darker, richer", "Bright & Airy": "Light and soft", Film: "Matte, graded", Editorial: "Crisp and punchy" };
function renderStyleChips() {
  el.styleChips.innerHTML = STYLES.map((s) => `<button type="button" role="radio" class="schip${s === el.styleSelect.value ? " on" : ""}" aria-checked="${s === el.styleSelect.value}" data-style="${s}" title="${STYLE_HINT[s] || ""}">${s}</button>`).join("");
}
el.styleChips.addEventListener("click", (e) => {
  const b = e.target.closest(".schip");
  if (!b) return;
  el.styleSelect.value = b.dataset.style;
  renderStyleChips();
  el.styleSelect.dispatchEvent(new Event("change"));
});

const state = {
  photos: [],            // every loaded photo (see processFile)
  activeId: null,
  batch: 0,
  busy: false,
  abort: null,
  seriesOf: new Map(),   // photo id → series id
  feedback: new Map(),   // photo id or series id → feedback strings (built-in engine)
  faceQueue: Promise.resolve(),
};
const active = () => state.photos.find((p) => p.id === state.activeId) || null;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

// ---------- setup / settings ----------
function fillStyles(select, value) {
  select.innerHTML = STYLES.map((s) => `<option${s === value ? " selected" : ""}>${s}</option>`).join("");
}
function refreshPrefsUI() {
  const p = getPrefs();
  fillStyles(el.styleSelect, el.styleSelect.value || p.style);
  el.lrVersionBadge.textContent = `for ${LR_VERSIONS[p.lrVersion] || LR_VERSIONS.cloud}`;
  if (!state.busy) setAnalyzeLabel({ auto: "Analyze", chat: "Analyze with Claude.ai", api: "Analyze with Claude" }[p.engine] || "Analyze");
  renderStyleChips();
}
function setAnalyzeLabel(t) { const l = el.analyzeBtn.querySelector(".lbl"); if (l) l.textContent = t; else el.analyzeBtn.textContent = t; }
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
  el.themeSelect.value = p.theme || "pro";
  el.apiKeyRow.hidden = p.engine !== "api";
  fillStyles(el.defaultStyleSelect, p.style);
  el.settingsDialog.showModal();
}
el.modeSelect.addEventListener("change", () => { el.apiKeyRow.hidden = el.modeSelect.value !== "api"; });
// Live preview of the look while the dialog is open.
el.themeSelect.addEventListener("change", () => applyTheme(el.themeSelect.value));
function applyTheme(t = getPrefs().theme || "pro") {
  if (t === "pro") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
}
el.settingsDialog.addEventListener("close", () => {
  if (el.settingsDialog.returnValue !== "save") { applyTheme(); return; }
  setApiKey(el.apiKeyInput.value);
  const before = getPrefs();
  setPrefs({ lrVersion: el.lrVersionSelect.value, style: el.defaultStyleSelect.value, engine: el.modeSelect.value, theme: el.themeSelect.value });
  applyTheme();
  if (before.style !== el.defaultStyleSelect.value) el.styleSelect.value = el.defaultStyleSelect.value;
  refreshPrefsUI();
  if (active()?.result) renderResult();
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

// ---------- loading photos ----------
let appendNext = false;
el.fileInput.addEventListener("change", () => {
  const files = [...(el.fileInput.files || [])];
  if (files.length) handleFiles(files, { append: appendNext });
  appendNext = false;
  el.fileInput.value = "";
});
el.dropzone.addEventListener("click", (e) => { if (!state.photos.length && e.target !== el.fileInput) el.fileInput.click(); });
el.dropzone.addEventListener("keydown", (e) => { if (!state.photos.length && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); el.fileInput.click(); } });
el.openBtn.addEventListener("click", () => { appendNext = false; el.fileInput.click(); });
el.heroOpen.addEventListener("click", () => { appendNext = false; el.fileInput.click(); });
["dragenter", "dragover"].forEach((t) => el.dropzone.addEventListener(t, (e) => { e.preventDefault(); el.dropzone.classList.add("drag"); }));
["dragleave", "drop"].forEach((t) => el.dropzone.addEventListener(t, (e) => { e.preventDefault(); el.dropzone.classList.remove("drag"); }));
el.dropzone.addEventListener("drop", (e) => { const f = [...(e.dataTransfer?.files || [])]; if (f.length) handleFiles(f, { append: e.shiftKey }); });
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  e.preventDefault();
  const f = [...(e.dataTransfer?.files || [])];
  if (f.length && !el.dropzone.contains(e.target)) handleFiles(f, { append: el.filmstrip.contains(e.target) });
});

function readAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error("Couldn't read the file from disk."));
    r.readAsArrayBuffer(file);
  });
}

async function handleFiles(files, { append = false } = {}) {
  state.abort?.abort();
  hideError();
  if (!append) {
    for (const p of state.photos) if (p.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(p.previewUrl);
    state.photos = [];
    state.activeId = null;
    state.feedback.clear();
    el.results.hidden = true;
    el.manual.hidden = true;
  }
  const batch = ++state.batch;
  const failures = [];
  setSteps(files.map((f) => f.name));
  for (let i = 0; i < files.length; i++) {
    step(i, "active", `${(files[i].size / 1e6).toFixed(1)} MB`);
    try {
      const photo = await processFile(files[i], batch);
      state.photos.push(photo);
      step(i, "done", `${photo.previewSize}`);
      if (!state.activeId || i === 0) setActive(photo.id);
      else renderFilmstrip();
      queueFaceDetection(photo);
    } catch (e) {
      console.error(e);
      failures.push(e instanceof ExtractError ? `${files[i].name}: ${e.message}` : `${files[i].name}: ${e.message}`);
      step(i, "done", "failed");
    }
  }
  finishSteps();
  regroupSeries();
  renderControlsForActive();
  if (failures.length) showError(failures.join("  •  "));
  setTimeout(() => { el.progress.hidden = true; }, 900);
}

/** Read a file, pull the preview and measure it. Keeps only small, re-usable pieces in memory. */
async function processFile(file, batch) {
  const buffer = await readAsArrayBuffer(file);
  const ex = extractPreview(buffer, file.name);
  const full = await decodePreview(ex.preview.bytes, ex.preview.mime, ex.orientation);
  const hist = computeHistogram(getImageData(full));
  const sendCanvas = resizeCanvas(full);
  const small = downsampleImageData(full, 512);
  const imageBlob = await new Promise((r) => sendCanvas.toBlob(r, "image/jpeg", 0.9));
  const thumbCanvas = resizeCanvas(sendCanvas, 360);
  const photo = {
    id: uid(), batch, fileName: file.name, format: ex.format, exif: ex.exif, hist,
    imageBase64: canvasToBase64Jpeg(sendCanvas), imageBlob, previewUrl: URL.createObjectURL(imageBlob),
    thumbUrl: thumbCanvas.toDataURL("image/jpeg", 0.75),
    small, features: measure(small),
    faces: null, facesPromise: null, peopleOverride: null,
    gammaWarning: gammaWarningText(ex.exif, hist.stats),
    sentSize: `${sendCanvas.width}×${sendCanvas.height}`, previewSize: `${full.width}×${full.height}`,
    isEmbeddedPreview: ex.isEmbeddedPreview,
    result: null, historyId: null, createdAt: Date.now(),
  };
  photo._detectCanvas = sendCanvas; // released after face detection
  return photo;
}

// ---------- people ----------
function queueFaceDetection(photo) {
  photo.facesPromise = state.faceQueue = state.faceQueue.then(async () => {
    try {
      const boxes = await detectFaces(photo._detectCanvas);
      photo.faces = measureFaces(photo.small, boxes);
    } catch (e) {
      console.warn("Face detection unavailable", e);
      photo.faces = [];
      photo.faceError = true;
    }
    try {
      const subj = await detectSubjects(photo._detectCanvas);
      photo.animals = subj.animals.map((b) => measureBox(photo.small, b));
      photo.persons = subj.persons;
      // A "face" inside an animal (a duck's head, an elk's face) but not inside any person is a false face.
      const inside = (f, b) => f.cx >= b.x && f.cx <= b.x + b.w && f.cy >= b.y && f.cy <= b.y + b.h;
      photo.faces = (photo.faces || []).filter((f) => !photo.animals.some((a) => inside(f, a)) || photo.persons.some((pb) => inside(f, pb)));
    } catch (e) {
      console.warn("Animal detection unavailable", e);
      photo.animals = [];
    }
    photo._detectCanvas = null;
    if (photo.id === state.activeId) {
      renderPeople(photo);
      if (photo.result?.source === "Built-in") runBuiltIn();
    }
  });
}
function peopleInput(p) {
  if (p.peopleOverride === false) return null;
  const faces = p.faces || [];
  if (p.peopleOverride === true || faces.length) return { faces, flagged: p.peopleOverride === true };
  return null;
}
function renderPeople(p) {
  el.peopleRow.hidden = false;
  if (p.faces === null && !p.fromHistory) {
    el.peopleChk.checked = p.peopleOverride === true;
    el.peopleStatus.textContent = "· looking for people and animals…";
  } else {
    const n = (p.faces || []).length;
    const a = (p.animals || []).length;
    el.peopleChk.checked = p.peopleOverride ?? n > 0;
    const animalTxt = a ? ` · ${a} ${a === 1 ? "animal" : "animals"} found (dashed outline)` : "";
    el.peopleStatus.textContent = p.faceError ? "· couldn't run detection here. Tick this if there are people"
      : (n ? `· ${n} ${n === 1 ? "face" : "faces"} found (outlined)` : "· no faces found. Tick this if there are people") + animalTxt;
  }
  drawFaceBoxes(p.faces || [], p.animals || []);
}
function drawFaceBoxes(faces, animals = []) {
  const img = el.img;
  el.faceLayer.innerHTML = "";
  if ((!faces.length && !animals.length) || img.hidden) return;
  for (const f of faces) {
    const d = document.createElement("div");
    d.className = "face-box";
    Object.assign(d.style, { left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` });
    el.faceLayer.append(d);
  }
  for (const f of animals) {
    const d = document.createElement("div");
    d.className = "face-box animal-box";
    Object.assign(d.style, { left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` });
    el.faceLayer.append(d);
  }
}
window.addEventListener("resize", () => { const p = active(); if (p) { drawFaceBoxes(p.faces || [], p.animals || []); drawHistogram(el.histCanvas, p.hist); } });
el.img.addEventListener("load", () => { const p = active(); if (p) drawFaceBoxes(p.faces || [], p.animals || []); });
el.peopleChk.addEventListener("change", () => {
  const p = active();
  if (!p) return;
  p.peopleOverride = el.peopleChk.checked;
  if (p.result?.source === "Built-in") runBuiltIn();
});

// ---------- series ----------
function regroupSeries() {
  state.seriesOf = groupSeries(state.photos.filter((p) => !p.fromHistory));
  for (const p of state.photos) if (p.fromHistory) state.seriesOf.set(p.id, `h-${p.id}`);
}
function seriesMembers(p) {
  const sid = state.seriesOf.get(p.id);
  return sid ? state.photos.filter((x) => state.seriesOf.get(x.id) === sid) : [p];
}
const matching = (p) => el.seriesChk.checked && seriesMembers(p).length > 1 && getPrefs().engine === "auto";
const fbKey = (p) => (matching(p) ? state.seriesOf.get(p.id) : p.id);
function renderSeriesRow(p) {
  const members = seriesMembers(p);
  el.seriesRow.hidden = members.length < 2;
  if (members.length < 2) return;
  const times = members.map((m) => m.exif.captureTime).filter(Boolean).map((t) => t.hour * 60 + t.minute);
  const span = times.length > 1 ? Math.max(...times) - Math.min(...times) : null;
  el.seriesStatus.textContent = `· ${members.length} photos${span !== null ? ` taken within ${Math.max(1, span)} min` : " loaded together"}${getPrefs().engine !== "auto" ? " (built-in engine only)" : ""}`;
}
el.seriesChk.addEventListener("change", () => {
  const p = active();
  if (p?.result?.source === "Built-in") runBuiltIn();
});

// ---------- filmstrip / active photo ----------
function renderFilmstrip() {
  const show = state.photos.length > 1;
  el.filmstrip.hidden = !state.photos.length;
  el.filmstrip.innerHTML = "";
  for (const p of state.photos) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = p.id === state.activeId ? "active" : "";
    b.title = p.fileName;
    b.innerHTML = `<img src="${p.thumbUrl}" alt="">${p.result ? '<span class="dot" title="Analyzed"></span>' : ""}`;
    b.addEventListener("click", () => setActive(p.id));
    el.filmstrip.append(b);
  }
  const add = document.createElement("button");
  add.type = "button";
  add.className = "add";
  add.title = "Add more photos (same series or not)";
  add.textContent = "+";
  add.addEventListener("click", () => { appendNext = true; el.fileInput.click(); });
  el.filmstrip.append(add);
  if (!show && !state.photos.length) el.filmstrip.hidden = true;
}

function setActive(id) {
  state.activeId = id;
  const p = active();
  if (!p) return;
  hideError();
  el.img.src = p.previewUrl;
  el.img.hidden = false;
  el.dzEmpty.hidden = true;
  el.stage.hidden = false;
  el.intro.hidden = true;
  el.controls.hidden = false;
  renderPhotoInfo(p);
  el.dropzone.classList.add("has-image");
  el.ambient.style.backgroundImage = `url("${p.thumbUrl}")`;
  el.ambient.classList.add("photo");
  resetStage();
  renderExif(p);
  renderHistogram(p.hist);
  el.gammaBanner.hidden = true;
  const ex = p.exif;
  if (ex.gammaKind === "log" || ex.gammaKind === "hlg" || ex.gammaKind === "cine") {
    el.gammaBanner.textContent = `⚠ Shot in ${ex.pictureProfile}. The preview looks flat and washed out by design; recommendations account for it, and the RAW itself isn't affected.`;
    el.gammaBanner.hidden = false;
  } else if (p.hist.stats.looksFlat) {
    el.gammaBanner.textContent = "⚠ This preview looks unusually flat (possible log profile or heavy haze), so recommendations avoid over-correcting.";
    el.gammaBanner.hidden = false;
  }
  el.analyzeBtn.disabled = false;
  el.manual.hidden = true;
  el.chatRefine.hidden = true;
  if (p.result) {
    el.styleSelect.value = p.result.style;
    el.intent.value = p.result.intent || "";
    renderResult();
  } else el.results.hidden = true;
  renderFilmstrip();
  renderControlsForActive();
}
function renderControlsForActive() {
  const p = active();
  if (!p) return;
  renderPeople(p);
  renderSeriesRow(p);
}

function renderExif(p) {
  const e = p.exif;
  const t = e.captureTime;
  const sun = t ? lightAt(t) : null;
  const when = t ? `${new Date(t.year, t.month - 1, t.day).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}, ${((t.hour + 11) % 12) + 1}:${String(t.minute).padStart(2, "0")} ${t.hour < 12 ? "AM" : "PM"}` : "";
  const rows = [
    ["Camera", [e.make, e.model].filter(Boolean).join(" ")],
    ["Lens", e.lens + (e.lensSpec && !e.lens?.includes(e.lensSpec) ? ` (${e.lensSpec})` : "")],
    ["Focal length", e.focalLength ? `${e.focalLength} mm` : ""],
    ["Aperture", e.fNumber ? `f/${e.fNumber}` : ""],
    ["Shutter", formatShutter(e.exposureTime)],
    ["ISO", e.iso],
    ["Exp. comp.", e.exposureCompensation !== undefined ? `${e.exposureCompensation > 0 ? "+" : ""}${+e.exposureCompensation.toFixed(2)} EV` : ""],
    ["Mode", [e.exposureProgram, e.meteringMode].filter(Boolean).join(" · ")],
    ["White balance", e.whiteBalance ? e.whiteBalance + (e.colorTemperatureSetting ? ` (${e.colorTemperatureSetting} K)` : "") : ""],
    ["Creative Style", e.creativeStyle],
    ["Picture Profile", e.pictureProfile],
    ["DRO", e.dynamicRangeOptimizer],
    ["Taken", when ? `${when}${sun ? ` · ${sun.label} (≈${sun.elevation}°)` : ""}` : ""],
    ["Preview", p.fromHistory ? "from history (thumbnail)" : `${p.previewSize} ${p.isEmbeddedPreview ? "embedded JPEG" : p.format}`],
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
attachHistogramHover(el.histCanvas, el.histTip, () => active()?.hist);

// ---------- analysis ----------
el.analyzeBtn.addEventListener("click", runAnalysis);

function buildRequestText(p, style, intent) {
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
const needsImage = (p) => {
  if (p.imageBase64) return false;
  showError("This entry came from history, which keeps only a thumbnail. Load the RAW file again to ask Claude about it; the built-in engine still works.");
  return true;
};

async function runAnalysis() {
  const p = active();
  if (!p || state.busy) return;
  const engine = getPrefs().engine;
  if (engine === "auto") { await runBuiltIn(); return; }
  if (needsImage(p)) return;
  if (engine !== "api") { showManual(); return; }
  await runApi(p, []);
}

async function runApi(p, followUps) {
  const apiKey = getApiKey();
  if (!apiKey) { showError("Add your Anthropic API key in Settings first.", { action: "Open settings", onAction: openSettings }); return; }
  hideError();
  state.busy = true;
  el.analyzeBtn.disabled = true;
  setAnalyzeLabel("Analyzing…");
  const prefs = getPrefs();
  const style = followUps.length ? p.result.style : el.styleSelect.value;
  const intent = followUps.length ? p.result.intent : el.intent.value.trim();
  setSteps(["Preparing image & data (GPS removed)", `Sending to Claude (${MODEL})`, "Analyzing", "Validating slider values"]);
  const controller = new AbortController();
  state.abort = controller;
  try {
    step(0, "active");
    const userText = buildRequestText(p, style, intent);
    step(1, "active");
    const res = await analyzePhoto({
      apiKey, system: buildSystemPrompt(prefs.lrVersion), userText, imageBase64: p.imageBase64, signal: controller.signal, followUps,
      onProgress: (msg) => { step(2, "active", msg); },
    });
    step(3, "active");
    p.result = { rec: validateRecommendation(res.raw), raw: res.raw, cost: res.cost, model: res.model, fallbackUsed: res.fallbackUsed, source: "Claude API", style, intent, lrVersion: prefs.lrVersion, followUps };
    finishSteps();
    if (p.id === state.activeId) renderResult();
    saveHistory(p);
    setTimeout(() => { el.progress.hidden = true; }, 600);
  } catch (e) {
    console.error(e);
    el.progress.hidden = true;
    if (e instanceof AnalysisError) {
      if (e.kind === "aborted") return;
      const keyIssue = e.kind === "bad-key" || e.kind === "no-key";
      showError(e.message, keyIssue ? { action: "Open settings", onAction: openSettings } : { action: "Retry", onAction: () => runApi(p, followUps) });
    } else showError(`Unexpected error: ${e.message}`);
  } finally {
    state.busy = false;
    el.analyzeBtn.disabled = !active();
    refreshPrefsUI();
  }
}

// ---------- built-in engine (+ series matching + refinement) ----------
async function runBuiltIn() {
  const p = active();
  if (!p) return;
  hideError();
  const group = matching(p) ? seriesMembers(p) : [p];
  const pending = group.filter((m) => m.faces === null && m.facesPromise);
  if (pending.length) {
    setAnalyzeLabel("Looking for people…");
    await Promise.race([Promise.all(pending.map((m) => m.facesPromise)), new Promise((r) => setTimeout(r, 15000))]);
    refreshPrefsUI();
  }
  const style = el.styleSelect.value, intent = el.intent.value.trim();
  try {
    let raws = group.map((m) => autoEdit(m.features, m.hist.stats, m.exif, style, intent, peopleInput(m), { animals: m.animals || [], isRaw: m.isEmbeddedPreview !== false && !["JPEG", "PNG", "WEBP"].includes(m.format) }));
    if (group.length > 1) raws = harmonize(raws);
    const fb = state.feedback.get(fbKey(p)) || [];
    group.forEach((m, i) => {
      const { raw, applied, unknown } = applyFeedback(raws[i], fb);
      m.result = { rec: validateRecommendation(raw), raw, source: "Built-in", style, intent, lrVersion: getPrefs().lrVersion, applied, unknown, seriesSize: group.length, feedback: fb.slice() };
      saveHistory(m);
    });
    el.manual.hidden = true;
    renderResult();
    renderFilmstrip();
  } catch (e) {
    console.error(e);
    showError(`The built-in analysis failed: ${e.message}`);
  }
}
let intentTimer = null;
el.styleSelect.addEventListener("change", () => { if (active()?.result?.source === "Built-in") runBuiltIn(); });
el.intent.addEventListener("input", () => {
  if (active()?.result?.source !== "Built-in") return;
  clearTimeout(intentTimer);
  intentTimer = setTimeout(runBuiltIn, 400);
});
el.askClaudeBtn.addEventListener("click", () => { const p = active(); if (p && !needsImage(p)) showManual(true); });

// ---------- refinement ----------
el.refineForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const p = active();
  const text = el.refineInput.value.trim();
  if (!p?.result || !text) return;
  hideError();
  if (p.result.source === "Built-in") {
    const key = fbKey(p);
    state.feedback.set(key, [...(state.feedback.get(key) || []), text]);
    el.refineInput.value = "";
    await runBuiltIn();
  } else if (p.result.source === "Claude API") {
    if (needsImage(p)) return;
    el.refineInput.value = "";
    await runApi(p, [...(p.result.followUps || []), { previous: JSON.stringify(p.result.raw), feedback: text }]);
  } else {
    // Claude.ai: copy a follow-up for the same chat, then paste the revised reply.
    p.pendingChatFeedback = text;
    el.chatRefine.hidden = false;
    el.chatRefineReply.value = "";
    el.refineMsg.textContent = "";
  }
});
el.copyFollowupBtn.addEventListener("click", async () => {
  const p = active();
  if (!p?.pendingChatFeedback) return;
  await copyText(`Feedback on your recommendations: "${p.pendingChatFeedback}". Revise them to address it, keeping everything that was already right, and reply with ONLY the complete JSON in the same format as before.`);
  flash(el.copyFollowupBtn, "Copied ✓");
});
el.chatRefineApplyBtn.addEventListener("click", () => {
  const p = active();
  if (!p?.result) return;
  try {
    const raw = parseChatReply(el.chatRefineReply.value);
    const followUps = [...(p.result.followUps || []), { feedback: p.pendingChatFeedback }];
    p.result = { ...p.result, raw, rec: validateRecommendation(raw), followUps };
    p.pendingChatFeedback = null;
    el.chatRefine.hidden = true;
    el.refineInput.value = "";
    renderResult();
    saveHistory(p);
  } catch (e) { showError(e.message); }
});
function renderRefine(p) {
  const r = p.result;
  el.refineChips.innerHTML = "";
  if (r.source === "Built-in") {
    const fb = state.feedback.get(fbKey(p)) || [];
    fb.forEach((text, i) => {
      const labels = r.applied?.find((a) => a.text === text)?.labels || [];
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.innerHTML = `${escapeHtml(text)}${labels.length ? ` <small>→ ${escapeHtml(labels.join(", "))}</small>` : ' <small>→ not understood</small>'}<button type="button" aria-label="Remove">×</button>`;
      chip.querySelector("button").addEventListener("click", () => {
        const key = fbKey(p);
        state.feedback.set(key, fb.filter((_, j) => j !== i));
        runBuiltIn();
      });
      el.refineChips.append(chip);
    });
    el.refineMsg.textContent = r.unknown?.length
      ? `Didn't understand: “${r.unknown.join("”, “")}”. Try things like: ${FEEDBACK_EXAMPLES.slice(0, 6).join(", ")}.`
      : matching(p) && fb.length ? `Applies to all ${seriesMembers(p).length} photos in this series.` : "";
  } else {
    for (const f of r.followUps || []) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.innerHTML = `${escapeHtml(f.feedback)} <small>→ Claude revised</small>`;
      el.refineChips.append(chip);
    }
    el.refineMsg.textContent = r.source === "Claude API" ? "Each refinement is a follow-up to Claude (billed like an analysis)." : "";
  }
}
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- free mode: copy/paste with Claude.ai ----------
function showManual(keepResults = false) {
  hideError();
  if (keepResults !== true) el.results.hidden = true;
  el.manual.hidden = false;
  el.manual.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
el.copyPromptBtn.addEventListener("click", async () => {
  const p = active();
  if (!p || needsImage(p)) return;
  const prefs = getPrefs();
  p.pending = { style: el.styleSelect.value, intent: el.intent.value.trim(), lrVersion: prefs.lrVersion };
  await copyText(buildChatPrompt(prefs.lrVersion, buildRequestText(p, p.pending.style, p.pending.intent)));
  flash(el.copyPromptBtn, "Copied ✓");
});
el.copyImgBtn.addEventListener("click", async () => {
  const p = active();
  if (!p?.imageBlob) return;
  try {
    // The clipboard write must start inside the click, so hand it a promise for the PNG.
    const png = (async () => {
      const bmp = await createImageBitmap(p.imageBlob);
      const c = Object.assign(document.createElement("canvas"), { width: bmp.width, height: bmp.height });
      c.getContext("2d").drawImage(bmp, 0, 0);
      return new Promise((r) => c.toBlob(r, "image/png"));
    })();
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    flash(el.copyImgBtn, "Copied ✓");
  } catch {
    showError("This browser can't copy images. Use \"Download photo\" and attach it in Claude.ai instead.");
  }
});
el.dlImgBtn.addEventListener("click", () => {
  const p = active();
  if (!p?.imageBlob) return;
  const a = Object.assign(document.createElement("a"), { href: p.previewUrl, download: `${p.fileName.replace(/\.[^.]+$/, "")}_preview.jpg` });
  document.body.append(a); a.click(); a.remove();
  flash(el.dlImgBtn, "Downloaded ✓");
});
el.parseReplyBtn.addEventListener("click", () => {
  const p = active();
  if (!p) return;
  hideError();
  try {
    const raw = parseChatReply(el.replyInput.value);
    const rec = validateRecommendation(raw);
    if (!rec.diagnosis && !rec.light.length && !rec.color.length && !rec.masks.length) {
      throw new Error("That reply didn't contain any recommendations. Check you pasted Claude's answer to the instructions.");
    }
    const pend = p.pending || { style: el.styleSelect.value, intent: el.intent.value.trim() };
    p.result = { rec, raw, source: "Claude.ai", style: pend.style, intent: pend.intent, lrVersion: getPrefs().lrVersion, followUps: [] };
    el.replyInput.value = "";
    renderResult();
    renderFilmstrip();
    saveHistory(p);
    el.manual.hidden = true;
    el.results.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    showError(e.message);
  }
});

// ---------- results ----------
function headerFor(p) {
  const e = p.exif, r = p.result;
  const bits = [[e.make, e.model].filter(Boolean).join(" "), e.lens, e.focalLength && `${e.focalLength}mm`, e.fNumber && `f/${e.fNumber}`, formatShutter(e.exposureTime), e.iso && `ISO ${e.iso}`].filter(Boolean);
  return {
    title: `LIGHTROOM EDITS: ${p.fileName}`,
    subtitle: `${bits.join(" · ")}\nStyle: ${r.style}${r.intent ? ` (“${r.intent}”)` : ""} · ${LR_VERSIONS[getPrefs().lrVersion]}`,
  };
}

function renderResult() {
  const p = active();
  const r = p?.result;
  if (!r) { el.results.hidden = true; return; }
  const ver = getPrefs().lrVersion;
  const sections = buildSections(r.rec, ver);
  el.out.innerHTML = sectionsToHtml(r.rec, sections);
  animateSliders();
  renderPlan(p, sections);
  renderJump(sections);
  setupStageForResult(p);
  r.text = sectionsToText(r.rec, sections, headerFor(p));
  el.secondOpinion.hidden = r.source !== "Built-in";
  el.cost.title = "";
  if (r.source === "Built-in") {
    el.cost.textContent = `Free · built-in analysis${r.seriesSize > 1 ? ` · matched across ${r.seriesSize} photos` : ""}`;
    el.cost.title = "Calculated in your browser from the image's measurements. Nothing was sent anywhere.";
  } else if (r.source === "Claude.ai") {
    el.cost.textContent = "Free · via your Claude.ai account";
  } else if (r.cost) {
    el.cost.textContent = `≈ $${r.cost.usd.toFixed(3)} · ${r.cost.inputTokens.toLocaleString()} in / ${r.cost.outputTokens.toLocaleString()} out tokens${r.fallbackUsed ? ` · answered by fallback model ${r.model}` : ""}`;
    el.cost.title = "Estimated from the token counts the API returned, at list prices. Thinking tokens are billed as output.";
  } else {
    el.cost.textContent = r.source || "";
  }
  el.seriesXmpBtn.hidden = !(r.seriesSize > 1);
  const { skipped } = presetSettings(r.rec);
  el.xmpNote.textContent = `The preset includes the global sliders. Not included (set by hand): ${skipped.join("; ")}.${r.seriesSize > 1 ? " The series preset holds only the shared look: apply it to all the photos, then set Exposure, Highlights, Shadows, Whites, Blacks and masks per photo." : ""}`;
  renderRefine(p);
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
  const text = active()?.result?.text;
  if (!text) return;
  await copyText(text);
  flash(el.copyBtn, "Copied ✓");
});
function downloadXmp(rec, name, description) {
  const xml = buildXmp(rec, { name, description });
  const url = URL.createObjectURL(new Blob([xml], { type: "application/rdf+xml" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `${name.replace(/[^\w\- &]+/g, "").replace(/\s+/g, "_")}.xmp` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
el.xmpBtn.addEventListener("click", () => {
  const p = active();
  const r = p?.result;
  if (!r) return;
  const base = p.fileName.replace(/\.[^.]+$/, "");
  downloadXmp(r.rec, `LRCalc ${base} ${r.style}`, `Generated for ${p.fileName}. Start from profile: ${r.rec.profile.name}.`);
  flash(el.xmpBtn, "Downloaded ✓");
});
el.seriesXmpBtn.addEventListener("click", () => {
  const p = active();
  const r = p?.result;
  if (!r) return;
  const members = seriesMembers(p).map((m) => m.fileName.replace(/\.[^.]+$/, "")).sort();
  const name = `LRCalc series ${members[0]}-${members[members.length - 1]} ${r.style}`;
  downloadXmp(sharedOnly(r.rec), name, `Shared look for ${members.length} photos (${members.join(", ")}). Start from profile: ${r.rec.profile.name}. Set exposure sliders and masks per photo.`);
  flash(el.seriesXmpBtn, "Downloaded ✓");
});
function flash(btn, text) {
  showToast(text);
}
let toastTimer = null;
function showToast(text) {
  el.toast.innerHTML = `${icon("circle-check", 18)}<span>${escapeHtml(text.replace(/ ✓$/, ""))}</span>`;
  el.toast.hidden = false;
  el.toast.classList.remove("out");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.toast.classList.add("out"); setTimeout(() => { el.toast.hidden = true; }, 250); }, 1800);
}

// ---------- history ----------
const saveTimers = new Map();
function saveHistory(p) {
  if (!p.result) return;
  clearTimeout(saveTimers.get(p.id));
  saveTimers.set(p.id, setTimeout(async () => {
    p.historyId ||= uid();
    const r = p.result;
    const entry = {
      id: p.historyId, createdAt: p.createdAt, fileName: p.fileName, format: p.format, thumb: p.thumbUrl,
      exif: p.exif, hist: { lum: Array.from(p.hist.lum), r: Array.from(p.hist.r), g: Array.from(p.hist.g), b: Array.from(p.hist.b), stats: p.hist.stats },
      features: p.features, faces: p.faces || [], animals: p.animals || [], peopleOverride: p.peopleOverride, isEmbeddedPreview: p.isEmbeddedPreview,
      result: { raw: r.raw, source: r.source, style: r.style, intent: r.intent, lrVersion: r.lrVersion, cost: r.cost || null, model: r.model || null, followUps: r.followUps || [], seriesSize: r.seriesSize || 1 },
      feedback: r.source === "Built-in" ? (state.feedback.get(fbKey(p)) || []) : [],
    };
    try { await saveEntry(entry); } catch (e) { console.warn("Couldn't save history", e); }
  }, 500));
}

el.historyBtn.addEventListener("click", openHistory);
async function openHistory() {
  let entries = [];
  try { entries = await listEntries(); } catch (e) { console.warn(e); }
  el.historyList.innerHTML = entries.length ? "" : '<li class="history-empty">No saved analyses yet. Every analysis is saved here automatically.</li>';
  for (const e of entries) {
    const li = document.createElement("li");
    const when = new Date(e.updatedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const fbCount = (e.feedback?.length || 0) + (e.result.followUps?.length || 0);
    li.innerHTML = `<img src="${e.thumb}" alt="">
      <div class="meta"><strong>${escapeHtml(e.fileName)}</strong>${escapeHtml(e.result.style)} · ${escapeHtml(e.result.source)}${fbCount ? ` · ${fbCount} refinement${fbCount > 1 ? "s" : ""}` : ""}<br>${when}</div>
      <div class="acts"><button type="button" class="primary">Open</button><button type="button" class="danger" aria-label="Delete">Delete</button></div>`;
    const [openBtn, delBtn] = li.querySelectorAll("button");
    openBtn.addEventListener("click", () => { openFromHistory(e); el.historyDialog.close(); });
    delBtn.addEventListener("click", async () => { await deleteEntry(e.id); li.remove(); });
    el.historyList.append(li);
  }
  el.historyDialog.showModal();
}
el.clearHistoryBtn.addEventListener("click", async () => {
  if (!confirm("Delete all saved analyses from this browser?")) return;
  await clearHistory();
  el.historyList.innerHTML = '<li class="history-empty">History cleared.</li>';
});

function openFromHistory(e) {
  const existing = state.photos.find((p) => p.historyId === e.id);
  if (existing) { setActive(existing.id); return; }
  const hist = { lum: e.hist.lum, r: e.hist.r, g: e.hist.g, b: e.hist.b, stats: e.hist.stats };
  const p = {
    id: uid(), batch: -1, fromHistory: true, historyId: e.id, createdAt: e.createdAt, fileName: e.fileName, format: e.format,
    exif: e.exif, hist, features: e.features, faces: e.faces, animals: e.animals || [], peopleOverride: e.peopleOverride, isEmbeddedPreview: e.isEmbeddedPreview,
    previewUrl: e.thumb, thumbUrl: e.thumb, imageBase64: null, imageBlob: null,
    result: { ...e.result, rec: validateRecommendation(e.result.raw), applied: [] },
  };
  state.photos.push(p);
  regroupSeries();
  if (e.feedback?.length) state.feedback.set(p.id, e.feedback.slice());
  setActive(p.id);
  // Rebuild applied-feedback labels for the chips.
  if (p.result.source === "Built-in" && e.feedback?.length) runBuiltIn();
}


// ---------- stage: before/after, mask overlays, slider animation ----------
const stage = { compare: false, masks: false, split: 50, focus: null, hover: null, pinned: null };
function resetStage() {
  stage.compare = false; stage.masks = false; stage.focus = null; stage.hover = null; stage.pinned = null;
  el.afterCanvas.hidden = true; el.divider.hidden = true; el.lblBefore.hidden = true; el.lblAfter.hidden = true;
  el.compareBtn.hidden = true; el.masksBtn.hidden = true;
  el.compareBtn.setAttribute("aria-pressed", "false"); el.masksBtn.setAttribute("aria-pressed", "false");
  el.stage.classList.remove("comparing", "masks-on");
  el.maskLayer.innerHTML = "";
}
function applyStage() {
  const p = active();
  el.stage.style.setProperty("--split", `${stage.split}%`);
  const on = stage.compare && !el.afterCanvas.dataset.empty;
  el.afterCanvas.hidden = !on; el.divider.hidden = !on; el.lblBefore.hidden = !on; el.lblAfter.hidden = !on;
  el.stage.classList.toggle("comparing", on);
  el.compareBtn.setAttribute("aria-pressed", String(stage.compare));
  el.masksBtn.setAttribute("aria-pressed", String(stage.masks));
  el.stage.classList.toggle("masks-on", stage.masks || stage.focus !== null);
  const masks = p?.result?.rec?.masks || [];
  if (stage.focus !== null) drawOverlays(el.maskLayer, masks, stage.focus);
  else if (stage.masks) drawOverlays(el.maskLayer, masks, null);
  else el.maskLayer.innerHTML = "";
}
let afterToken = 0;
function setupStageForResult(p) {
  const masks = p.result.rec.masks;
  el.masksBtn.hidden = !masks.some((m) => m.overlay);
  el.compareBtn.hidden = false;
  stage.focus = null; stage.hover = null; stage.pinned = null;
  if (!stage.compare) { stage.compare = true; stage.split = 50; }
  el.afterCanvas.dataset.empty = "1";
  applyStage();
  const token = ++afterToken;
  setTimeout(async () => {
    try {
      const blob = p.imageBlob || await (await fetch(p.previewUrl)).blob();
      const bmp = await createImageBitmap(blob);
      const scale = Math.min(1, 1100 / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
      const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
      const ctx = c.getContext("2d");
      ctx.drawImage(bmp, 0, 0, w, h);
      const after = renderLook(ctx.getImageData(0, 0, w, h), p.result.rec);
      if (token !== afterToken || p !== active()) return;
      el.afterCanvas.width = w; el.afterCanvas.height = h;
      el.afterCanvas.getContext("2d").putImageData(after, 0, 0);
      delete el.afterCanvas.dataset.empty;
      renderMeters(p, imageStats(after.data));
      applyStage();
    } catch (e) { console.warn("Preview render failed", e); }
  }, 30);
}
el.compareBtn.addEventListener("click", (e) => { e.stopPropagation(); stage.compare = !stage.compare; applyStage(); });
el.masksBtn.addEventListener("click", (e) => { e.stopPropagation(); stage.masks = !stage.masks; stage.pinned = null; stage.hover = null; syncFocus(); });
// Drag the before/after divider.
let dragging = false;
const setSplit = (clientX) => {
  const r = el.stage.getBoundingClientRect();
  stage.split = Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100));
  el.stage.style.setProperty("--split", `${stage.split}%`);
};
el.stage.addEventListener("pointerdown", (e) => {
  if (!stage.compare || e.target.closest(".stage-tools")) return;
  dragging = true; el.stage.setPointerCapture(e.pointerId); setSplit(e.clientX);
});
el.stage.addEventListener("pointermove", (e) => { if (dragging) setSplit(e.clientX); });
el.stage.addEventListener("pointerup", () => { dragging = false; });
el.stage.addEventListener("pointercancel", () => { dragging = false; });

function animateSliders() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const thumbs = el.out.querySelectorAll(".sl-thumb"), fills = el.out.querySelectorAll(".sl-fill");
  const finals = [...thumbs].map((t) => t.style.left), fillFinals = [...fills].map((f) => [f.style.left, f.style.width]);
  thumbs.forEach((t) => { t.style.transition = "none"; t.style.left = `${t.dataset.def}%`; });
  fills.forEach((f) => { f.style.transition = "none"; f.style.left = `${f.dataset.from}%`; f.style.width = "0%"; });
  requestAnimationFrame(() => requestAnimationFrame(() => {
    thumbs.forEach((t, i) => { t.style.transition = ""; t.style.left = finals[i]; });
    fills.forEach((f, i) => { f.style.transition = ""; f.style.left = fillFinals[i][0]; f.style.width = fillFinals[i][1]; });
  }));
}

// Hover a slider → highlight the tones it affects. Hover/tap a mask → show it on the photo.
const ZONE_NAMES = { blacks: "Blacks", shadows: "Shadows", exposure: "Midtones", highlights: "Highlights", whites: "Whites", contrast: "Whole range" };
el.out.addEventListener("mouseover", (e) => {
  const p = active();
  const sl = e.target.closest(".sl[data-tone]");
  if (p && sl) { drawHistogram(el.histCanvas, p.hist, sl.dataset.tone); el.histZone.textContent = ZONE_NAMES[sl.dataset.tone] || ""; }
  const m = e.target.closest(".row.mask");
  if (m && m.querySelector(".tag.see")) { stage.hover = +m.dataset.mask; syncFocus(); }
});
el.out.addEventListener("mouseout", (e) => {
  const p = active();
  if (e.target.closest(".sl[data-tone]") && !e.relatedTarget?.closest?.(".sl[data-tone]") && p) { drawHistogram(el.histCanvas, p.hist); el.histZone.textContent = ""; }
  if (e.target.closest(".row.mask") && !e.relatedTarget?.closest?.(".row.mask")) { stage.hover = null; syncFocus(); }
});
el.out.addEventListener("focusin", (e) => { const m = e.target.closest(".row.mask"); if (m && m.querySelector(".tag.see")) { stage.hover = +m.dataset.mask; syncFocus(); } });
// Tap/click pins a mask on the photo (tap again to unpin); hover previews it.
el.out.addEventListener("click", (e) => {
  const m = e.target.closest(".row.mask");
  if (!m || !m.querySelector(".tag.see")) return;
  const i = +m.dataset.mask;
  stage.pinned = stage.pinned === i ? null : i;
  syncFocus();
  if (stage.pinned !== null && matchMedia("(max-width: 820px)").matches) el.stage.scrollIntoView({ block: "nearest", behavior: "smooth" });
});
function syncFocus() {
  stage.focus = stage.pinned ?? stage.hover ?? null;
  el.out.querySelectorAll(".row.mask").forEach((x) => x.classList.toggle("focus", +x.dataset.mask === stage.pinned));
  applyStage();
}


// ---------- modern UI pieces: photo info, plan dashboard, jump bar ----------
function renderPhotoInfo(p) {
  const e = p.exif || {};
  const bits = [e.focalLength && `${e.focalLength}mm`, e.fNumber && `f/${e.fNumber}`, e.exposureTime && formatShutter(e.exposureTime).replace(" s", "s"), e.iso && `ISO ${e.iso}`].filter(Boolean);
  el.photoInfo.hidden = !bits.length;
  el.photoInfo.innerHTML = bits.length ? `${icon("camera", 14)}<span>${bits.join(" · ")}</span>` : "";
}

function changeCounts(rec) {
  let sliders = rec.light.length + rec.color.length + rec.presence.length;
  for (const m of rec.colorMixer) sliders += [m.hue, m.saturation, m.luminance].filter(Boolean).length;
  if (rec.toneCurve) sliders += rec.toneCurve.mode === "parametric" ? rec.toneCurve.parametric.length : 1;
  if (rec.colorGrading) sliders += rec.colorGrading.wheels.length;
  if (rec.detail.any) sliders += Object.keys(rec.detail.sharpening.changed).length + Object.keys(rec.detail.noise.changed).length + (rec.detail.useDenoise ? 1 : 0);
  if (rec.effects) sliders += (rec.effects.vignette ? 1 : 0) + (rec.effects.grain ? 1 : 0);
  return { sliders, masks: rec.masks.length };
}

function imageStats(data) {
  let n = 0, sy = 0, sy2 = 0, ss = 0;
  for (let i = 0; i < data.length; i += 16) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b, mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    n++; sy += y; sy2 += y * y; ss += mx ? (mx - mn) / mx : 0;
  }
  const m = sy / n;
  return { brightness: m, contrast: Math.sqrt(Math.max(0, sy2 / n - m * m)), color: ss / n };
}
function meterHtml(key, label, ic, before, after, scale) {
  const pos = (v) => Math.max(2, Math.min(98, (v / scale) * 100));
  const d = after === null ? null : after - before;
  const delta = d === null ? "measuring…" : Math.abs(d / scale) < 0.015 ? "≈ unchanged overall" : `${d > 0 ? "+" : "−"}${Math.round(Math.abs(d / scale) * 100)}%`;
  return `<div class="meter" data-k="${key}"><div class="m-top">${icon(ic, 14)}<span>${label}</span><b>${delta}</b></div>
    <div class="m-bar"><i class="m-before" style="left:${pos(before)}%"></i>${after === null ? "" : `<i class="m-span" style="left:${Math.min(pos(before), pos(after))}%;width:${Math.abs(pos(after) - pos(before))}%"></i><i class="m-after" style="left:${pos(after)}%"></i>`}</div></div>`;
}
function renderMeters(p, after = null) {
  const box = el.plan.querySelector(".meters");
  if (!box) return;
  const b = { brightness: p.hist.stats.meanLuminance / 255, contrast: p.hist.stats.stdDev / 255, color: p.features?.meanSat ?? 0 };
  box.innerHTML = meterHtml("brightness", "Brightness", "sun", b.brightness, after?.brightness ?? null, 1)
    + meterHtml("contrast", "Contrast", "contrast", b.contrast, after?.contrast ?? null, 0.35)
    + meterHtml("color", "Color", "palette", b.color, after?.color ?? null, 0.8);
}

function renderPlan(p, sections) {
  const r = p.result, rec = r.rec, e = p.exif || {};
  const { sliders, masks } = changeCounts(rec);
  const exp = rec.light.find((x) => x.slider === "Exposure")?.value || 0;
  const sun = e.captureTime ? lightAt(e.captureTime) : null;
  const t = e.captureTime;
  const timeTxt = t ? `${((t.hour + 11) % 12) + 1}:${String(t.minute).padStart(2, "0")} ${t.hour < 12 ? "AM" : "PM"}` : "";
  const src = r.source === "Built-in" ? "Built-in · free" : r.source === "Claude.ai" ? "Claude.ai · free" : "Claude API";
  const cam = [[e.make, e.model].filter(Boolean).join(" "), e.lens].filter(Boolean).join(" · ");
  const subject = (p.faces?.length && p.peopleOverride !== false) ? `${p.faces.length} ${p.faces.length === 1 ? "person" : "people"}` : p.animals?.length ? `${p.animals.length} ${p.animals[0].kind === "bird" ? "bird" : "animal"}${p.animals.length > 1 ? "s" : ""}` : "Landscape";
  const tile = (ic, label, value, sub, cls = "") => `<div class="tile ${cls}"><div class="t-ic">${icon(ic, 16)}</div><div class="t-label">${label}</div><div class="t-value">${value}</div><div class="t-sub">${sub || "&nbsp;"}</div></div>`;
  el.plan.innerHTML = `
    <div class="plan-top">
      <img class="plan-thumb" src="${p.thumbUrl}" alt="">
      <div class="plan-title"><span class="eyebrow">${icon("sparkles", 13)} Your edit plan</span><h2>${escapeHtml(p.fileName)}</h2><div class="plan-sub">${escapeHtml(cam || "No camera data")}</div></div>
      <span class="src-chip">${escapeHtml(src)}</span>
    </div>
    <div class="tiles">
      ${tile("sliders-horizontal", "Changes", `${sliders}`, `sliders · ${masks} mask${masks === 1 ? "" : "s"}`, "c1")}
      ${tile("sun", "Exposure", `${exp > 0 ? "+" : exp < 0 ? "−" : "±"}${Math.abs(exp).toFixed(2)}`, "EV, global", "c2")}
      ${tile("clock", "Light", sun ? escapeHtml(sun.label.replace(/^./, (c) => c.toUpperCase())) : "—", timeTxt || "no capture time", "c3")}
      ${tile(p.faces?.length ? "user-round" : p.animals?.length ? "paw-print" : "mountain-snow", "Subject", subject, escapeHtml(r.style), "c4")}
    </div>
    <div class="meters"></div>
    <p class="plan-diag">${escapeHtml(rec.diagnosis)}</p>`;
  renderMeters(p, null);
}

let jumpObserver = null;
function renderJump(sections) {
  el.jump.innerHTML = sections.map((s) => `<a href="#sec-${s.id}" data-sec="${s.id}">${icon(SECTION_ICON[s.id] || "sliders-horizontal", 14)}<span>${escapeHtml(s.title.replace(/ \(.*\)$/, ""))}</span></a>`).join("");
  jumpObserver?.disconnect();
  jumpObserver = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      el.jump.querySelectorAll("a").forEach((a) => a.classList.toggle("on", a.dataset.sec === en.target.dataset.sec));
      el.jump.querySelector("a.on")?.scrollIntoView({ inline: "center", block: "nearest" });
    }
  }, { rootMargin: "-35% 0px -60% 0px" });
  el.out.querySelectorAll(".panel-sec").forEach((d) => jumpObserver.observe(d));
}
el.jump.addEventListener("click", (e) => {
  const a = e.target.closest("a");
  if (!a) return;
  e.preventDefault();
  const d = document.getElementById(`sec-${a.dataset.sec}`);
  if (d) { d.open = true; d.scrollIntoView({ behavior: "smooth", block: "start" }); }
});
