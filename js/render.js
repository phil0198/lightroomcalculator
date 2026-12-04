// Turns a validated recommendation into ordered sections, then into HTML and plain text.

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
    why: rec.profile.why,
  }]);

  if (rec.optics) {
    const items = [];
    if (rec.optics.enableLensProfile) items.push({ label: ver === "classic" ? "Enable Profile Corrections: On" : "Use Lens Profile: On" });
    if (rec.optics.removeChromaticAberration) items.push({ label: "Remove Chromatic Aberration: On" });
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

  push("light", "Light", rec.light.map((it) => ({ label: sliderLabel(it), why: it.why })));
  push("color", "Color", rec.color.map((it) => ({ label: sliderLabel(it), why: it.why })));
  push("presence", "Presence", rec.presence.map((it) => ({ label: sliderLabel(it), why: it.why })));

  if (rec.toneCurve) {
    const tc = rec.toneCurve;
    const items = tc.mode === "parametric"
      ? tc.parametric.map((p) => ({ label: `Parametric ${p.region}: ${sign(p.value)}` }))
      : [{ label: `Point curve (RGB), input → output: ${tc.points.map((p) => `${p.input}→${p.output}`).join(", ")}` }];
    if (tc.description) items.push({ label: tc.description });
    items[items.length - 1].why = tc.why;
    push("curve", "Tone curve", items);
  }

  push("mixer", "Color Mixer", rec.colorMixer.map((m) => {
    const parts = [];
    if (m.hue) parts.push(`Hue ${sign(m.hue)}`);
    if (m.saturation) parts.push(`Saturation ${sign(m.saturation)}`);
    if (m.luminance) parts.push(`Luminance ${sign(m.luminance)}`);
    return { label: `${m.color}: ${parts.join(", ")}`, why: m.why };
  }));

  if (rec.colorGrading) {
    const cg = rec.colorGrading;
    const items = cg.wheels.map((w) => ({
      label: `${w.range}: Hue ${w.hue}°, Saturation ${w.saturation}${w.luminance ? `, Luminance ${sign(w.luminance)}` : ""}`,
    }));
    if (cg.blending !== 50) items.push({ label: `Blending: ${cg.blending}` });
    if (cg.balance !== 0) items.push({ label: `Balance: ${sign(cg.balance)}` });
    items[items.length - 1].why = cg.why;
    push("grading", "Color Grading", items);
  }

  if (rec.masks.length) {
    push("masks", "Masking", rec.masks.map((m, i) => ({
      label: `${i + 1}. ${maskTypeName(m.type, ver)}${m.name && m.name !== m.type ? ` (“${m.name}”)` : ""}${m.invert ? " — inverted" : ""}: ` +
        m.adjustments.map((a) => (a.slider === "Exposure" ? `Exposure ${sign(a.value, 2)}` : `${a.slider} ${sign(a.value)}`)).join(", ") +
        (m.instructions ? `. ${m.instructions}` : ""),
      why: m.why,
    })));
  }

  if (rec.detail.any) {
    const d = rec.detail, items = [];
    const sc = d.sharpening.changed;
    if (Object.keys(sc).length) {
      items.push({ label: `Sharpening: Amount ${d.sharpening.full.amount}, Radius ${d.sharpening.full.radius.toFixed(1)}, Detail ${d.sharpening.full.detail}, Masking ${d.sharpening.full.masking}` });
    }
    if (d.useDenoise) {
      items.push({ label: `${ver === "classic" ? "Denoise" : "Reduce Noise › Denoise"}: Amount ${d.denoiseAmount}` });
    }
    const n = d.noise.full;
    if (!d.useDenoise && n.luminance > 0) items.push({ label: `Noise Reduction: ${n.luminance}, Detail ${n.detail}, Contrast ${n.contrast}` });
    if (d.noise.changed.color !== undefined) items.push({ label: `Color Noise Reduction: ${n.color}` });
    if (items.length) items[items.length - 1].why = d.why;
    push("detail", "Detail", items, { note: "The preview is too small to judge sharpness or noise at 100%, so these values are based on ISO, sensor and lens. Check them at 1:1 in Lightroom." });
  }

  if (rec.effects) {
    const items = [];
    const v = rec.effects.vignette?.full;
    if (v) items.push({ label: `Vignette: Amount ${sign(v.amount)}, Midpoint ${v.midpoint}, Feather ${v.feather}, Roundness ${sign(v.roundness)}${v.highlights ? `, Highlights ${v.highlights}` : ""}` });
    const g = rec.effects.grain?.full;
    if (g) items.push({ label: `Grain: Amount ${g.amount}, Size ${g.size}, Roughness ${g.roughness}` });
    if (items.length) items[items.length - 1].why = rec.effects.why;
    push("effects", "Effects (vignette & grain)", items);
  }

  if (rec.extraNotes) push("other", "Also consider", [{ label: rec.extraNotes }]);
  return S;
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function sectionsToHtml(rec, sections) {
  let html = `<section class="rec-block diagnosis"><h3>Quick diagnosis</h3><p>${esc(rec.diagnosis)}</p></section>`;
  sections.forEach((s, i) => {
    html += `<section class="rec-block"><h3><span class="step">${i + 1}</span>${esc(s.title)}${s.location ? `<span class="loc">${esc(s.location)}</span>` : ""}</h3><ul>`;
    for (const it of s.items) {
      html += `<li><span class="val">${esc(it.label)}</span>${it.why ? `<span class="why">${esc(it.why)}</span>` : ""}</li>`;
    }
    html += `</ul>${s.note ? `<p class="note">${esc(s.note)}</p>` : ""}</section>`;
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
