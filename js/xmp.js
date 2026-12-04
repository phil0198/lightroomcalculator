// Builds a Lightroom / Camera Raw XMP preset (crs: namespace) from the global settings.
// Crop and masks are image-specific, so they're left out. The profile is left out too,
// so the preset applies on top of whichever profile you picked (set the profile first).

const sgn = (v, d = 0) => (v > 0 ? "+" : v < 0 ? "-" : "") + Math.abs(v).toFixed(d);
const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function uuid() {
  const u = globalThis.crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}${Math.random()}`.replace(/\D/g, "").padEnd(32, "0");
  return u.replace(/-/g, "").toUpperCase().slice(0, 32);
}

/** @returns {{attrs:Object<string,string>, curve:string[]|null, skipped:string[]}} */
export function presetSettings(rec) {
  const a = {};
  const skipped = [];
  const L = Object.fromEntries(rec.light.map((x) => [x.slider, x.value]));
  if ("Exposure" in L) a.Exposure2012 = sgn(L.Exposure, 2);
  for (const k of ["Contrast", "Highlights", "Shadows", "Whites", "Blacks"]) if (k in L) a[`${k}2012`] = sgn(L[k]);

  const rel = rec.color.filter((x) => x.relative);
  if (rel.length) skipped.push(`White balance (${rel.map((x) => `${x.slider} ${x.value > 0 ? "+" : ""}${x.value}${x.slider === "Temp" ? " K" : ""}`).join(", ")} from As Shot)`);
  const C = Object.fromEntries(rec.color.filter((x) => !x.relative).map((x) => [x.slider, x.value]));
  if ("Temp" in C) {
    a.WhiteBalance = "Custom";
    a.Temperature = String(C.Temp);
    a.Tint = sgn(C.Tint ?? 0);
  } else if ("Tint" in C) {
    skipped.push("Tint (a preset can't change Tint without also fixing Temp; set Tint by hand)");
  }
  if ("Vibrance" in C) a.Vibrance = sgn(C.Vibrance);
  if ("Saturation" in C) a.Saturation = sgn(C.Saturation);

  const P = Object.fromEntries(rec.presence.map((x) => [x.slider, x.value]));
  if ("Texture" in P) a.Texture = sgn(P.Texture);
  if ("Clarity" in P) a.Clarity2012 = sgn(P.Clarity);
  if ("Dehaze" in P) a.Dehaze = sgn(P.Dehaze);

  let curve = null;
  if (rec.toneCurve?.mode === "parametric") {
    for (const p of rec.toneCurve.parametric) a[`Parametric${p.region}`] = sgn(p.value);
  } else if (rec.toneCurve?.mode === "point") {
    a.ToneCurveName2012 = "Custom";
    curve = rec.toneCurve.points.map((p) => `${p.input}, ${p.output}`);
  }

  for (const m of rec.colorMixer) {
    if (m.hue) a[`HueAdjustment${m.color}`] = sgn(m.hue);
    if (m.saturation) a[`SaturationAdjustment${m.color}`] = sgn(m.saturation);
    if (m.luminance) a[`LuminanceAdjustment${m.color}`] = sgn(m.luminance);
  }

  if (rec.colorGrading) {
    for (const w of rec.colorGrading.wheels) {
      if (w.range === "Shadows") { a.SplitToningShadowHue = String(w.hue); a.SplitToningShadowSaturation = String(w.saturation); a.ColorGradeShadowLum = sgn(w.luminance); }
      if (w.range === "Highlights") { a.SplitToningHighlightHue = String(w.hue); a.SplitToningHighlightSaturation = String(w.saturation); a.ColorGradeHighlightLum = sgn(w.luminance); }
      if (w.range === "Midtones") { a.ColorGradeMidtoneHue = String(w.hue); a.ColorGradeMidtoneSat = String(w.saturation); a.ColorGradeMidtoneLum = sgn(w.luminance); }
      if (w.range === "Global") { a.ColorGradeGlobalHue = String(w.hue); a.ColorGradeGlobalSat = String(w.saturation); a.ColorGradeGlobalLum = sgn(w.luminance); }
    }
    a.ColorGradeBlending = String(rec.colorGrading.blending);
    a.SplitToningBalance = sgn(rec.colorGrading.balance);
  }

  const d = rec.detail;
  if (Object.keys(d.sharpening.changed).length) {
    const s = d.sharpening.full;
    a.Sharpness = String(s.amount); a.SharpenRadius = sgn(s.radius, 1); a.SharpenDetail = String(s.detail); a.SharpenEdgeMasking = String(s.masking);
  }
  if (!d.useDenoise && d.noise.full.luminance > 0) {
    a.LuminanceSmoothing = String(d.noise.full.luminance);
    a.LuminanceNoiseReductionDetail = String(d.noise.full.detail);
    a.LuminanceNoiseReductionContrast = String(d.noise.full.contrast);
  }
  if (d.noise.changed.color !== undefined) a.ColorNoiseReduction = String(d.noise.full.color);
  if (d.useDenoise) skipped.push(`AI Denoise (Amount ${d.denoiseAmount}). Run it from the Detail panel`);

  if (rec.optics?.enableLensProfile) { a.LensProfileEnable = "1"; a.LensProfileSetup = "LensDefaults"; }
  if (rec.optics?.removeChromaticAberration) a.AutoLateralCA = "1";
  const df = rec.optics?.defringe;
  if (df) {
    a.DefringePurpleAmount = String(df.purpleAmount); a.DefringePurpleHueLo = String(df.purpleHueLo); a.DefringePurpleHueHi = String(df.purpleHueHi);
    a.DefringeGreenAmount = String(df.greenAmount); a.DefringeGreenHueLo = String(df.greenHueLo); a.DefringeGreenHueHi = String(df.greenHueHi);
  }
  if (rec.optics?.manualVignette) { a.VignetteAmount = sgn(rec.optics.manualVignette); a.VignetteMidpoint = "50"; }

  const v = rec.effects?.vignette?.full;
  if (v) {
    a.PostCropVignetteAmount = sgn(v.amount); a.PostCropVignetteMidpoint = String(v.midpoint);
    a.PostCropVignetteFeather = String(v.feather); a.PostCropVignetteRoundness = sgn(v.roundness);
    a.PostCropVignetteStyle = "1"; a.PostCropVignetteHighlightContrast = String(v.highlights);
  }
  const g = rec.effects?.grain?.full;
  if (g) { a.GrainAmount = String(g.amount); a.GrainSize = String(g.size); a.GrainFrequency = String(g.roughness); }

  skipped.push(`Profile (${rec.profile.name}). Choose it before applying the preset`);
  if (rec.crop) skipped.push("Crop & straighten");
  if (rec.masks.length) skipped.push(`${rec.masks.length} mask${rec.masks.length > 1 ? "s" : ""}`);
  return { attrs: a, curve, skipped };
}

export function buildXmp(rec, { name, group = "Lightroom Calculator", description = "" }) {
  const { attrs, curve } = presetSettings(rec);
  const head = {
    PresetType: "Normal", Cluster: "", UUID: uuid(), SupportsAmount: "False", SupportsColor: "True",
    SupportsMonochrome: "True", SupportsHighDynamicRange: "True", SupportsNormalDynamicRange: "True",
    SupportsSceneReferred: "True", SupportsOutputReferred: "True", RequiresRGBTables: "False",
    CameraModelRestriction: "", Copyright: "", ContactInfo: "", Version: "16.0",
  };
  const all = { ...head, ...attrs, HasSettings: "True" };
  const attrXml = Object.entries(all).map(([k, v]) => `   crs:${k}="${xmlEsc(v)}"`).join("\n");
  const alt = (tag, text) => `   <crs:${tag}>\n    <rdf:Alt>\n     <rdf:li xml:lang="x-default">${xmlEsc(text)}</rdf:li>\n    </rdf:Alt>\n   </crs:${tag}>`;
  const curveXml = curve
    ? `\n   <crs:ToneCurvePV2012>\n    <rdf:Seq>\n${curve.map((c) => `     <rdf:li>${c}</rdf:li>`).join("\n")}\n    </rdf:Seq>\n   </crs:ToneCurvePV2012>`
    : "";
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 7.0-c000 1.000000, 0000/00/00-00:00:00        ">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
${attrXml}>
${alt("Name", name)}
${alt("ShortName", "")}
${alt("SortName", "")}
${alt("Group", group)}
${alt("Description", description)}${curveXml}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
`;
}
