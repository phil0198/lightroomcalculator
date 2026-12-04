// Turns a validated recommendation into ordered sections, then into HTML and plain text.
import { icon } from "./icons.js";

export const SECTION_ICON = {
  profile: "aperture", optics: "focus", crop: "crop", light: "sun", color: "droplet", presence: "contrast", curve: "spline",
  mixer: "palette", grading: "blend", masks: "layers", detail: "scan-eye", effects: "wand-sparkles", other: "message-square-text",
};

const LOC = {
  cloud: {
    profile: "Edit › Profile", optics: "Edit › Optics", crop: "Crop & Rotate (C)", light: "Edit › Light",
    color: "Edit › Color", presence: "Edit › Effects", curve: "Edit › Light › Curve", mixer: "Edit › Color › Color Mixer",
    grading: "Edit › Color › Color Grading", masks: "Masking (M)", detail: "Edit › Detail", effects: "Edit › Effects", other: "",
  },
  classic: {
    profile: "Basic › Profile", optics: "Lens Corrections", crop: "Crop Overlay (R)", light: "Basic › Tone",
    color: "Basic › White Balance & Presence", presence: "Basic › Presence", curve: "Tone Curve", mixer: "HSL / Color",
    grading: "Color Grading", masks: "Masking", detail: "Detail", effects: "Effects", other: "",
  },
};

const sign = (v, d = 0) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d);

function maskTypeName(type, ver) {
  if (ver === "classic" && ["Subject", "Sky", "Background"].includes(type)) return `Select ${type}`;
  return type;
}

// Slider ranges/defaults and track styles, so each value can be drawn like Lightroom's slider.
const TRACK = {
  Exposure: "exposure", Contrast: "neutral", Highlights: "neutral", Shadows: "neutral", Whites: "neutral", Blacks: "neutral",
  Temp: "temp", Tint: "tint", Vibrance: "sat", Saturation: "sat", Texture: "neutral", Clarity: "neutral", Dehaze: "neutral",
};
const TONE = { Exposure: "exposure", Highlights: "highlights", Shadows: "shadows", Whites: "whites", Blacks: "blacks", Contrast: "contrast" };
function sliderMeta(it) {
  if (it.slider === "Exposure") return { min: -5, max: 5, def: 0, decimals: 2 };
  if (it.slider === "Temp" && it.relative) return { min: -2000, max: 2000, def: 0, unit: " K" };
  if (it.slider === "Temp") return { min: 2000, max: 50000, def: null, log: true, unit: " K", absolute: true };
  if (it.slider === "Tint" && it.relative) return { min: -50, max: 50, def: 0 };
  if (it.slider === "Tint") return { min: -150, max: 150, def: null, absolute: true };
  return { min: -100, max: 100, def: 0 };
}
const slider = (name, value, meta, extra = {}) => ({ kind: "slider", name, value, ...meta, track: TRACK[name] || "neutral", tone: TONE[name], ...extra });

function sliderLabel(it) {
  if (it.slider === "Exposure") return `${it.slider}: ${sign(it.value, 2)}`;
  if (it.slider === "Temp" && it.relative) return `Temp: ${sign(it.value)} K vs As Shot (${it.value > 0 ? "warmer" : "cooler"})`;
  if (it.slider === "Tint" && it.relative) return `Tint: ${sign(it.value)} vs As Shot`;
  if (it.slider === "Temp") return `Temp: ${it.value} K`;
  return `${it.slider}: ${sign(it.value)}`;
}

/**
 * @returns {Array<{id:string,title:string,location:string,items:Array<{label:string,why?:string}>,note?:string}>}
 */
export function buildSections(rec, ver = "cloud") {
  const L = LOC[ver] || LOC.cloud;
  const S = [];
  const push = (id, title, items, extra = {}) => { if (items.length || extra.note) S.push({ id, title, location: L[id], items, ...extra }); };

  push("profile", "Profile", [{
    label: rec.profile.name + (rec.profile.alternative ? `  (also try: ${rec.profile.alternative})` : ""),
    why: rec.profile.why, kind: "profile", name: rec.profile.name, alternative: rec.profile.alternative,
  }]);

  if (rec.optics) {
    const items = [];
    if (rec.optics.enableLensProfile) items.push({ label: ver === "classic" ? "Enable Profile Corrections: On" : "Use Lens Profile: On", kind: "toggle", name: ver === "classic" ? "Enable Profile Corrections" : "Use Lens Profile" });
    if (rec.optics.removeChromaticAberration) items.push({ label: "Remove Chromatic Aberration: On", kind: "toggle", name: "Remove Chromatic Aberration" });
    const df = rec.optics.defringe;
    if (df) items.push({ label: `Defringe: Purple Amount ${df.purpleAmount} (Hue ${df.purpleHueLo}–${df.purpleHueHi}), Green Amount ${df.greenAmount} (Hue ${df.greenHueLo}–${df.greenHueHi})` });
    if (rec.optics.manualVignette) items.push({ label: `Manual Vignetting: ${sign(rec.optics.manualVignette)} (Midpoint 50)` });
    if (items.length) items[items.length - 1].why = rec.optics.why;
    push("optics", "Optics (lens corrections)", items);
  }

  if (rec.crop) {
    const items = [{ label: `Aspect: ${rec.crop.aspectRatio}` }];
    if (rec.crop.angle) items.push({ label: `Straighten angle: ${sign(rec.crop.angle, 1)}°` });
    if (rec.crop.instructions) items.push({ label: rec.crop.instructions });
    items[items.length - 1].why = rec.crop.why;
    push("crop", "Crop & straighten", items);
  }

  const asSlider = (it) => ({ label: sliderLabel(it), why: it.why, ...slider(it.slider, it.value, sliderMeta(it), { note: it.relative ? "vs As Shot" : "" }) });
  push("light", "Light", rec.light.map(asSlider));
  push("color", "Color", rec.color.map(asSlider));
  push("presence", "Presence", rec.presence.map(asSlider));

  if (rec.toneCurve) {
    const tc = rec.toneCurve;
    const items = tc.mode === "parametric"
      ? tc.parametric.map((p) => ({ label: `Parametric ${p.region}: ${sign(p.value)}`, ...slider(p.region, p.value, { min: -100, max: 100, def: 0 }) }))
      : [{ label: `Point curve (RGB), input → output: ${tc.points.map((p) => `${p.input}→${p.output}`).join(", ")}`, kind: "curve", points: tc.points }];
    if (tc.description) items.push({ label: tc.description });
    items[items.length - 1].why = tc.why;
    push("curve", "Tone curve", items);
  }

  push("mixer", "Color Mixer", rec.colorMixer.map((m) => {
    const parts = [];
    if (m.hue) parts.push(`Hue ${sign(m.hue)}`);
    if (m.saturation) parts.push(`Saturation ${sign(m.saturation)}`);
    if (m.luminance) parts.push(`Luminance ${sign(m.luminance)}`);
    return { label: `${m.color}: ${parts.join(", ")}`, why: m.why, kind: "mixer", color: m.color, hue: m.hue, saturation: m.saturation, luminance: m.luminance };
  }));

  if (rec.colorGrading) {
    const cg = rec.colorGrading;
    const items = cg.wheels.map((w) => ({
      label: `${w.range}: Hue ${w.hue}°, Saturation ${w.saturation}${w.luminance ? `, Luminance ${sign(w.luminance)}` : ""}`,
      kind: "wheel", range: w.range, hue: w.hue, saturation: w.saturation, luminance: w.luminance,
    }));
    if (cg.blending !== 50) items.push({ label: `Blending: ${cg.blending}`, ...slider("Blending", cg.blending, { min: 0, max: 100, def: 50 }) });
    if (cg.balance !== 0) items.push({ label: `Balance: ${sign(cg.balance)}`, ...slider("Balance", cg.balance, { min: -100, max: 100, def: 0 }, { track: "balance" }) });
    items[items.length - 1].why = cg.why;
    push("grading", "Color Grading", items);
  }

  if (rec.masks.length) {
    push("masks", "Masking", rec.masks.map((m, i) => ({
      label: `${i + 1}. ${maskTypeName(m.type, ver)}${m.name && m.name !== m.type ? ` (“${m.name}”)` : ""}${m.invert ? " — inverted" : ""}: ` +
        m.adjustments.map((a) => (a.slider === "Exposure" ? `Exposure ${sign(a.value, 2)}` : `${a.slider} ${sign(a.value)}`)).join(", ") +
        (m.instructions ? `. ${m.instructions}` : ""),
      why: m.why,
      kind: "mask", index: i, type: maskTypeName(m.type, ver), name: m.name !== m.type ? m.name : "", invert: m.invert,
      adjustments: m.adjustments, instructions: m.instructions, hasOverlay: !!m.overlay,
    })));
  }

  if (rec.detail.any) {
    const d = rec.detail, items = [];
    const sc = d.sharpening.changed;
    if (Object.keys(sc).length) {
      const f = d.sharpening.full;
      items.push({ label: `Sharpening: Amount ${f.amount}, Radius ${f.radius.toFixed(1)}, Detail ${f.detail}, Masking ${f.masking}`, kind: "group", sliders: [
        slider("Amount", f.amount, { min: 0, max: 150, def: 40 }), slider("Radius", f.radius, { min: 0.5, max: 3, def: 1, decimals: 1 }),
        slider("Detail", f.detail, { min: 0, max: 100, def: 25 }), slider("Masking", f.masking, { min: 0, max: 100, def: 0 }),
      ], heading: "Sharpening" });
    }
    if (d.useDenoise) {
      items.push({ label: `${ver === "classic" ? "Denoise" : "Reduce Noise › Denoise"}: Amount ${d.denoiseAmount}` });
    }
    const n = d.noise.full;
    if (!d.useDenoise && n.luminance > 0) items.push({ label: `Noise Reduction: ${n.luminance}, Detail ${n.detail}, Contrast ${n.contrast}`, kind: "group", heading: "Noise Reduction", sliders: [
      slider("Noise Reduction", n.luminance, { min: 0, max: 100, def: 0 }), slider("Detail", n.detail, { min: 0, max: 100, def: 50 }), slider("Contrast", n.contrast, { min: 0, max: 100, def: 0 }),
    ] });
    if (d.noise.changed.color !== undefined) items.push({ label: `Color Noise Reduction: ${n.color}`, ...slider("Color Noise Reduction", n.color, { min: 0, max: 100, def: 25 }) });
    if (items.length) items[items.length - 1].why = d.why;
    push("detail", "Detail", items, { note: "The preview is too small to judge sharpness or noise at 100%, so these values are based on ISO, sensor and lens. Check them at 1:1 in Lightroom." });
  }

  if (rec.effects) {
    const items = [];
    const v = rec.effects.vignette?.full;
    if (v) items.push({ label: `Vignette: Amount ${sign(v.amount)}, Midpoint ${v.midpoint}, Feather ${v.feather}, Roundness ${sign(v.roundness)}${v.highlights ? `, Highlights ${v.highlights}` : ""}`, kind: "group", heading: "Vignette", sliders: [
      slider("Amount", v.amount, { min: -100, max: 100, def: 0 }, { track: "exposure" }), slider("Midpoint", v.midpoint, { min: 0, max: 100, def: 50 }),
      slider("Feather", v.feather, { min: 0, max: 100, def: 50 }), ...(v.roundness ? [slider("Roundness", v.roundness, { min: -100, max: 100, def: 0 })] : []),
    ] });
    const g = rec.effects.grain?.full;
    if (g) items.push({ label: `Grain: Amount ${g.amount}, Size ${g.size}, Roughness ${g.roughness}`, kind: "group", heading: "Grain", sliders: [
      slider("Amount", g.amount, { min: 0, max: 100, def: 0 }), slider("Size", g.size, { min: 0, max: 100, def: 25 }), slider("Roughness", g.roughness, { min: 0, max: 100, def: 50 }),
    ] });
    if (items.length) items[items.length - 1].why = rec.effects.why;
    push("effects", "Effects (vignette & grain)", items);
  }

  if (rec.extraNotes) push("other", "Also consider", [{ label: rec.extraNotes }]);
  return S;
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const MIXER_HUE = { Red: 0, Orange: 30, Yellow: 60, Green: 120, Aqua: 180, Blue: 225, Purple: 270, Magenta: 310 };

function pctOf(v, m) {
  if (m.log) return (Math.log(v / m.min) / Math.log(m.max / m.min)) * 100;
  return ((v - m.min) / (m.max - m.min)) * 100;
}
function fmtVal(v, m) {
  const d = m.decimals || 0;
  if (m.absolute || m.min >= 0) return `${d ? v.toFixed(d) : v}${m.unit || ""}`;
  return `${sign(v, d)}${m.unit || ""}`;
}
function sliderHtml(it, { compact = false } = {}) {
  const pos = Math.max(0, Math.min(100, pctOf(it.value, it)));
  const defPos = it.def === null || it.def === undefined ? null : Math.max(0, Math.min(100, pctOf(it.def, it)));
  const from = defPos === null ? pos : Math.min(pos, defPos), width = defPos === null ? 0 : Math.abs(pos - defPos);
  const dir = it.def === null || it.def === undefined || it.value === it.def ? "abs" : it.value > it.def ? "pos" : "neg";
  return `<div class="sl${compact ? " compact" : ""}"${it.tone ? ` data-tone="${it.tone}"` : ""}>
    <div class="sl-top"><span class="sl-name">${esc(it.name)}${it.note ? ` <small>${esc(it.note)}</small>` : ""}</span><span class="sl-val ${dir}" data-val="${it.value}">${esc(fmtVal(it.value, it))}</span></div>
    <div class="sl-track t-${it.track || "neutral"}"${it.hue !== undefined ? ` style="--h:${it.hue}"` : ""}>${defPos !== null ? `<i class="sl-def" style="left:${defPos}%"></i>` : ""}<i class="sl-fill" data-from="${defPos ?? pos}" style="left:${from}%;width:${width}%"></i><i class="sl-thumb" data-def="${defPos ?? pos}" style="left:${pos}%"></i></div>
  </div>`;
}
const why = (it) => (it.why ? `<p class="why">${esc(it.why)}</p>` : "");

function itemHtml(it) {
  switch (it.kind) {
    case "slider": return `<li class="row">${sliderHtml(it)}${why(it)}</li>`;
    case "group": return `<li class="row group"><div class="group-h">${esc(it.heading)}</div>${it.sliders.map((x) => sliderHtml(x, { compact: true })).join("")}${why(it)}</li>`;
    case "toggle": return `<li class="row toggle"><span>${esc(it.name)}</span><span class="switch on" aria-label="On"></span>${why(it)}</li>`;
    case "profile": return `<li class="row profile"><div class="profile-chip">${esc(it.name)}</div>${it.alternative ? `<span class="alt">also try <b>${esc(it.alternative)}</b></span>` : ""}${why(it)}</li>`;
    case "mixer": {
      const h = MIXER_HUE[it.color];
      const sl = [["Hue", it.hue, "mhue"], ["Saturation", it.saturation, "msat"], ["Luminance", it.luminance, "mlum"]]
        .filter(([, v]) => v).map(([n, v, t]) => sliderHtml({ kind: "slider", name: n, value: v, min: -100, max: 100, def: 0, track: t, hue: h }, { compact: true })).join("");
      return `<li class="row mixer"><div class="group-h"><i class="swatch" style="--h:${h}"></i>${esc(it.color)}</div>${sl}${why(it)}</li>`;
    }
    case "wheel": return `<li class="row wheel"><div class="wheel-dot" style="--h:${it.hue};--s:${it.saturation}"><i style="--a:${it.hue}deg;--r:${(Math.min(1, it.saturation / 50) * 17).toFixed(1)}px"></i></div><div class="wheel-txt"><b>${esc(it.range)}</b><span>Hue ${it.hue}° · Sat ${it.saturation}${it.luminance ? ` · Lum ${sign(it.luminance)}` : ""}</span></div>${why(it)}</li>`;
    case "mask": return `<li class="row mask" data-mask="${it.index}" tabindex="0">
      <div class="mask-h"><span class="mask-n">${it.index + 1}</span><span class="mask-type">${esc(it.type)}</span>${it.name ? `<span class="mask-name">${esc(it.name)}</span>` : ""}${it.invert ? '<span class="tag">inverted</span>' : ""}${it.hasOverlay ? '<span class="tag see">on photo</span>' : ""}</div>
      <div class="mask-adj">${it.adjustments.map((a) => `<span class="adj ${a.value > 0 ? "pos" : "neg"}">${esc(a.slider)} <b>${a.slider === "Exposure" ? sign(a.value, 2) : sign(a.value)}</b></span>`).join("")}</div>
      ${it.instructions ? `<p class="instr">${esc(it.instructions)}</p>` : ""}${why(it)}</li>`;
    case "curve": return `<li class="row curve">${curveSvg(it.points)}<span class="val">${esc(it.label)}</span>${why(it)}</li>`;
    default: return `<li class="row text"><span class="val">${esc(it.label)}</span>${why(it)}</li>`;
  }
}
function curveSvg(points) {
  const P = points.map((p) => `${(p.input / 255) * 100},${100 - (p.output / 255) * 100}`).join(" ");
  return `<svg class="curve-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0 100 L100 0" class="diag"/><polyline points="${P}"/></svg>`;
}

export function sectionsToHtml(rec, sections) {
  let html = "";
  sections.forEach((s, i) => {
    html += `<details class="rec-block panel-sec" open style="--i:${i + 1}" data-sec="${s.id}" id="sec-${s.id}"><summary><span class="sec-ic s-${s.id}">${icon(SECTION_ICON[s.id] || "sliders-horizontal", 16)}</span><span class="title">${esc(s.title)}</span><span class="step">${i + 1}</span>${s.location ? `<span class="loc">${esc(s.location)}</span>` : ""}<i class="chev" aria-hidden="true"></i></summary><ul>`;
    for (const it of s.items) html += itemHtml(it);
    html += `</ul>${s.note ? `<p class="note">${esc(s.note)}</p>` : ""}</details>`;
  });
  if (!sections.some((s) => ["light", "color", "presence", "curve", "mixer", "grading", "masks"].includes(s.id))) {
    html += `<p class="note">No tone or color changes recommended. The photo is already in good shape.</p>`;
  }
  return html;
}

export function sectionsToText(rec, sections, header) {
  const out = [];
  out.push(header.title);
  if (header.subtitle) out.push(header.subtitle);
  out.push("");
  out.push("QUICK DIAGNOSIS");
  out.push(rec.diagnosis);
  sections.forEach((s, i) => {
    out.push("");
    out.push(`${i + 1}. ${s.title.toUpperCase()}${s.location ? `  [${s.location}]` : ""}`);
    for (const it of s.items) {
      out.push(`• ${it.label}`);
      if (it.why) out.push(`   ↳ ${it.why}`);
    }
    if (s.note) out.push(`   Note: ${s.note}`);
  });
  return out.join("\n");
}
