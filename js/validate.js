// Clamp, round and prune Claude's output so only real, in-range changes remain.
import { RANGES, PROFILES, ASPECTS, MIXER_COLORS, MASK_TYPES, MASK_SLIDERS } from "./schema.js";

// Chat replies sometimes send numbers as strings ("+0.35", "5400K"); accept those.
const toNum = (v) => (typeof v === "string" && v.trim() !== "" ? parseFloat(v.replace(/[^\d.+\-eE]/g, "")) : v);
const isNum = (v) => typeof toNum(v) === "number" && Number.isFinite(toNum(v));
const needed = (o, hasContent) => (o && typeof o.needed === "boolean" ? o.needed : !!hasContent);
/** Accept [{slider,value,why}] or {"Exposure": 0.3} / {"Exposure": {value, why}}. */
function asSliderList(x) {
  if (Array.isArray(x)) return x;
  if (x && typeof x === "object") {
    return Object.entries(x).map(([k, v]) => (v && typeof v === "object" ? { slider: k, ...v } : { slider: k, value: v }));
  }
  return [];
}
const s = (v) => (typeof v === "string" ? v.trim() : "");

export function clamp(v, r) {
  if (!isNum(v)) return r.def ?? 0;
  v = toNum(v);
  const c = Math.min(r.max, Math.max(r.min, v));
  const stepped = Math.round(c / r.step) * r.step;
  const decimals = r.step < 1 ? String(r.step).split(".")[1].length : 0;
  return +stepped.toFixed(decimals);
}

function sliders(list, ranges) {
  const out = new Map();
  for (const item of asSliderList(list)) {
    const key = Object.keys(ranges).find((k) => k.toLowerCase() === String(item?.slider || "").toLowerCase().replace(/^temperature$/, "temp"));
    let r = ranges[key];
    if (!r) continue;
    // White balance can be given relative to "As Shot" (built-in engine): Temp ±K, Tint ±.
    const relative = !!item.relative && (key === "Temp" || key === "Tint");
    if (relative) r = key === "Temp" ? { min: -3000, max: 3000, step: 50, def: 0 } : { min: -50, max: 50, step: 1, def: 0 };
    const value = clamp(item.value, r);
    if (r.def !== null && r.def !== undefined && value === r.def) continue;
    out.set(key, { slider: key, value, why: s(item.why), ...(relative ? { relative: true } : {}) });
  }
  // Keep Lightroom's panel order.
  return Object.keys(ranges).filter((k) => out.has(k)).map((k) => out.get(k));
}

function group(values, ranges) {
  const full = {}, changed = {};
  for (const [k, r] of Object.entries(ranges)) {
    full[k] = clamp(values?.[k], r);
    if (full[k] !== r.def) changed[k] = full[k];
  }
  return { full, changed, any: Object.keys(changed).length > 0 };
}

/** @returns {object} a cleaned recommendation; never throws on partial input. */
export function validateRecommendation(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const out = { diagnosis: s(r.diagnosis), warnings: [] };

  out.profile = {
    name: PROFILES.includes(r.profile?.name) ? r.profile.name : "Adobe Color",
    alternative: s(r.profile?.alternative),
    why: s(r.profile?.why),
  };

  const lens = !!r.optics?.enableLensProfile, ca = !!r.optics?.removeChromaticAberration;
  const df = r.optics?.defringe;
  const defringe = df && (df.purpleAmount > 0 || df.greenAmount > 0) ? {
    purpleAmount: clamp(df.purpleAmount, { min: 0, max: 20, step: 1, def: 0 }), purpleHueLo: clamp(df.purpleHueLo ?? 30, { min: 0, max: 100, step: 1 }), purpleHueHi: clamp(df.purpleHueHi ?? 70, { min: 0, max: 100, step: 1 }),
    greenAmount: clamp(df.greenAmount, { min: 0, max: 20, step: 1, def: 0 }), greenHueLo: clamp(df.greenHueLo ?? 40, { min: 0, max: 100, step: 1 }), greenHueHi: clamp(df.greenHueHi ?? 60, { min: 0, max: 100, step: 1 }),
  } : null;
  const manualVignette = isNum(r.optics?.manualVignette) ? clamp(r.optics.manualVignette, { min: -100, max: 100, step: 1, def: 0 }) : 0;
  out.optics = lens || ca || defringe || manualVignette
    ? { enableLensProfile: lens, removeChromaticAberration: ca, defringe, manualVignette, why: s(r.optics?.why) } : null;

  const angle = clamp(r.crop?.angle, RANGES.cropAngle);
  const aspect = ASPECTS.includes(r.crop?.aspectRatio) ? r.crop.aspectRatio : "Original (3:2)";
  out.crop = needed(r.crop, s(r.crop?.instructions)) || angle !== 0
    ? { aspectRatio: aspect, angle, instructions: s(r.crop?.instructions), why: s(r.crop?.why) }
    : null;

  out.light = sliders(r.light, RANGES.light);
  out.color = sliders(r.color, RANGES.color);
  out.presence = sliders(r.presence, RANGES.presence);

  // Tone curve
  const tc = r.toneCurve;
  out.toneCurve = null;
  if (needed(tc, tc && (tc.parametric?.length || tc.points?.length))) {
    if (tc.mode === "point") {
      let pts = (Array.isArray(tc.points) ? tc.points : [])
        .filter((p) => isNum(p?.input) && isNum(p?.output))
        .map((p) => ({ input: Math.round(Math.min(255, Math.max(0, toNum(p.input)))), output: Math.round(Math.min(255, Math.max(0, toNum(p.output)))) }))
        .sort((a, b) => a.input - b.input)
        .filter((p, i, a) => i === 0 || p.input !== a[i - 1].input);
      if (!pts.length || pts[0].input !== 0) pts.unshift({ input: 0, output: 0 });
      if (pts[pts.length - 1].input !== 255) pts.push({ input: 255, output: 255 });
      const identity = pts.every((p) => p.input === p.output);
      if (!identity) out.toneCurve = { mode: "point", points: pts, description: s(tc.description), why: s(tc.why) };
    } else {
      const regions = ["Highlights", "Lights", "Darks", "Shadows"];
      const vals = new Map();
      for (const p of Array.isArray(tc.parametric) ? tc.parametric : []) {
        if (!regions.includes(p?.region)) continue;
        const v = clamp(p.value, RANGES.curve);
        if (v !== 0) vals.set(p.region, v);
      }
      if (vals.size) out.toneCurve = { mode: "parametric", parametric: regions.filter((x) => vals.has(x)).map((x) => ({ region: x, value: vals.get(x) })), description: s(tc.description), why: s(tc.why) };
    }
  }

  // Color mixer
  const mix = new Map();
  for (const m of Array.isArray(r.colorMixer) ? r.colorMixer : []) {
    if (!MIXER_COLORS.includes(m?.color)) continue;
    const e = { color: m.color, hue: clamp(m.hue, RANGES.mixer), saturation: clamp(m.saturation, RANGES.mixer), luminance: clamp(m.luminance, RANGES.mixer), why: s(m.why) };
    if (e.hue || e.saturation || e.luminance) mix.set(m.color, e);
  }
  out.colorMixer = MIXER_COLORS.filter((c) => mix.has(c)).map((c) => mix.get(c));

  // Color grading
  out.colorGrading = null;
  const cg = r.colorGrading;
  if (needed(cg, cg?.wheels?.length)) {
    const wheels = [];
    for (const w of Array.isArray(cg.wheels) ? cg.wheels : []) {
      if (!["Shadows", "Midtones", "Highlights", "Global"].includes(w?.range) || wheels.some((x) => x.range === w.range)) continue;
      const e = { range: w.range, hue: clamp(w.hue, RANGES.grading.hue), saturation: clamp(w.saturation, RANGES.grading.saturation), luminance: clamp(w.luminance, RANGES.grading.luminance) };
      if (e.saturation || e.luminance) wheels.push(e);
    }
    const blending = clamp(cg.blending, RANGES.grading.blending), balance = clamp(cg.balance, RANGES.grading.balance);
    if (wheels.length) out.colorGrading = { wheels, blending, balance, why: s(cg.why) };
  }

  // Masks
  out.masks = [];
  for (const m of Array.isArray(r.masks) ? r.masks : []) {
    if (!MASK_TYPES.includes(m?.type)) continue;
    const adj = new Map();
    for (const a of asSliderList(m.adjustments)) {
      if (!MASK_SLIDERS.includes(a?.slider)) continue;
      const v = clamp(a.value, RANGES.mask[a.slider] || RANGES.mask._default);
      if (v !== 0) adj.set(a.slider, v);
    }
    if (!adj.size) continue;
    out.masks.push({
      name: s(m.name) || m.type, type: m.type, invert: !!m.invert, instructions: s(m.instructions),
      overlay: m.overlay && typeof m.overlay === "object" ? m.overlay : null,
      adjustments: MASK_SLIDERS.filter((k) => adj.has(k)).map((k) => ({ slider: k, value: adj.get(k) })),
      why: s(m.why),
    });
  }

  // Detail
  const d = r.detail || {};
  const sharp = group(d.sharpening, RANGES.sharpening);
  const nr = group(d.noiseReduction, RANGES.noise);
  const useDenoise = !!d.useDenoise;
  const denoiseAmount = clamp(d.denoiseAmount, RANGES.denoise.amount);
  out.detail = { sharpening: sharp, noise: nr, useDenoise, denoiseAmount, why: s(d.why) };
  out.detail.any = sharp.any || nr.any || useDenoise;

  // Effects
  const e = r.effects || {};
  const vig = group(e.vignette, RANGES.vignette);
  const grain = group(e.grain, RANGES.grain);
  // Vignette shape sliders mean nothing at amount 0; grain shape nothing at amount 0.
  if (vig.full.amount === 0) vig.any = false;
  if (grain.full.amount === 0) grain.any = false;
  out.effects = vig.any || grain.any ? { vignette: vig.any ? vig : null, grain: grain.any ? grain : null, why: s(e.why) } : null;

  out.extraNotes = s(r.extraNotes);
  return out;
}
