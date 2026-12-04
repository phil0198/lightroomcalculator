// Built-in "auto editor": turns measured features into Lightroom settings with reasons.
// Output has the same shape as Claude's structured output, so it goes through validate.js / render.js / xmp.js.
//
// Tuned for Sony a7 III embedded previews (Creative Style "Standard" baked in) and for natural,
// true-to-scene alpine landscapes and wildlife. Every rule writes its own "why".

import { lightAt } from "./sun.js";
import { lensInfo } from "./lenses.js";

const r5 = (v) => Math.round(v / 5) * 5;
const r50 = (v) => Math.round(v / 50) * 50;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

const INTENT_RULES = [
  { key: "warmer", re: /\b(warm|warmer|golden|sunset|sunrise|cozy|glow)\b/i },
  { key: "cooler", re: /\b(cool|cooler|cold|icy|blue hour|crisp|wintry)\b/i },
  { key: "moodier", re: /\b(mood|moody|moodier|dark|darker|dramatic|drama|stormy)\b/i },
  { key: "brighter", re: /\b(bright|brighter|airy|light|lighter|lift)\b/i },
  { key: "contrast", re: /\b(contrast|punch|punchy|bold)\b/i },
  { key: "people", re: /\b(people|person|face|faces|portrait|family|couple|kids?|children|wife|husband|friends?|mom|dad|me|us|them|skin)\b/i },
  { key: "pop", re: /\b(pop|stand out|separate|subject|elk|deer|moose|bighorn|sheep|goat|pika|marmot|bird|eagle|hawk|owl|ptarmigan|fox|bear|coyote|wolf|animal|wildlife)\b/i },
  { key: "sky", re: /\bsky|skies|clouds?\b/i },
  { key: "softer", re: /\b(soft|softer|subtle|muted|matte|gentle|dreamy)\b/i },
  { key: "vibrant", re: /\b(vibrant|colorful|colourful|saturated|rich colou?rs?|more colou?r)\b/i },
  { key: "snow", re: /\b(snow|white|whites)\b/i },
  { key: "detail", re: /\b(detail|sharp|sharper|texture|crisp)\b/i },
  { key: "clear", re: /\b(haze|hazy|clear|clarity)\b/i },
];

export function parseIntent(text = "") {
  const t = text.toLowerCase();
  const hits = new Set(INTENT_RULES.filter((r) => r.re.test(t)).map((r) => r.key));
  if (/\bmoodier sky|darker sky|dramatic sky|moody sky\b/.test(t)) hits.add("skyMoody");
  return hits;
}

class Builder {
  constructor() { this.s = { light: new Map(), color: new Map(), presence: new Map() }; }
  add(section, slider, delta, why) {
    if (!delta) return;
    const m = this.s[section];
    const cur = m.get(slider) || { value: 0, whys: [] };
    cur.value += delta;
    if (why) cur.whys.push(why);
    m.set(slider, cur);
  }
  list(section, extra = {}) {
    return [...this.s[section].entries()].map(([slider, v]) => ({ slider, value: v.value, why: v.whys.join(" "), ...(extra[slider] || {}) }));
  }
}

/**
 * @param {object} f features from measure()
 * @param {object} st histogram stats from computeHistogram()
 * @param {object} exif safe EXIF
 * @param {string} style Natural | Moody | Bright & Airy | Film | Editorial
 * @param {string} intentText free text
 * @param {{faces:Array, flagged:boolean}|null} people faces from measureFaces(), or flagged=true when the user ticks "people" with no detections
 * @param {{animals?:Array, persons?:Array, isRaw?:boolean}} extra detected animals/people (measureBox) and whether the file is a RAW
 */
export function autoEdit(f, st, exif, style = "Natural", intentText = "", people = null, extra = {}) {
  const intent = parseIntent(intentText);
  const B = new Builder();
  const iso = exif.iso || 100;
  const hasCameraData = !!(exif.make || exif.model || exif.iso);
  const isRaw = extra.isRaw !== false;
  const animals = (extra.animals || []).slice().sort((a, b) => b.area - a.area);
  const animal = animals[0] || null;
  const focal35 = exif.focalLength35 || exif.focalLength || 50;
  const isTele = focal35 >= 135;
  const isWide = focal35 <= 35;
  const isLog = ["log", "hlg", "cine"].includes(exif.gammaKind);
  const P = st.percentiles;
  const band = Object.fromEntries(f.bands.map((b) => [b.name, b]));
  const skyPresent = f.sky.fracOfTop > 0.35 && f.sky.frac > 0.12;
  const overcastSky = skyPresent && f.sky.sat < 0.15;
  const snowy = f.snow.frac > 0.15;
  // Light from the capture time (estimated sun height; computed locally).
  const sun = lightAt(exif.captureTime);
  const timeTxt = exif.captureTime ? `${((exif.captureTime.hour + 11) % 12) + 1}:${String(exif.captureTime.minute).padStart(2, "0")} ${exif.captureTime.hour < 12 ? "AM" : "PM"}` : "";
  const golden = (f.neutral.blueMinusRed < -0.03 && f.warmth.highlights > 0.12)
    || (sun?.light === "golden" && f.warmth.highlights > 0.02)
    || (sun?.light === "low" && f.warmth.highlights > 0.1);
  const blueHour = sun?.light === "blue";
  const lowSun = sun && (sun.light === "golden" || sun.light === "low");
  const lens = lensInfo(exif);
  const greenish = (band.Green?.share || 0) + (band.Yellow?.share || 0) > 0.15;
  const ns = f.nonSky;
  // Looking up at a tree/tower: sky surrounds the subject. (Landscapes with a big sky stay below this.)
  const skyDominant = (f.skyAnyFrac || 0) > 0.6;
  // Backlit subject / silhouette: lots of near-black in the non-sky area against a bright background.
  const silhouette = !!ns && ns.darkFrac > 0.16 && ((f.skyAnyFrac || 0) > 0.25 || ns.p90 > 0.6) && st.stdDev > 45;
  const subjSat = ns && (f.skyAnyFrac || 0) > 0.3 ? ns.meanSat : f.meanSat;
  const subjLc = ns ? ns.localContrast : f.localContrast * 1.6;
  const darkForeground = !skyDominant && f.rows.bot < 0.3 && f.rows.bot < 0.65 * Math.max(f.rows.mid, 0.01);
  const faces = people?.faces || [];
  const hasPeople = faces.length > 0 || !!people?.flagged;
  const largestFace = faces.reduce((m, x) => Math.max(m, x.w), 0);
  const closePortrait = largestFace > 0.18;
  const faceMean = faces.length ? faces.reduce((a, x) => a + x.luma * x.area, 0) / faces.reduce((a, x) => a + x.area, 0) : null;
  const faceHue = faces.length ? faces.reduce((a, x) => a + x.hue * x.area, 0) / faces.reduce((a, x) => a + x.area, 0) : null;
  const faceSat = faces.length ? faces.reduce((a, x) => a + x.sat * x.area, 0) / faces.reduce((a, x) => a + x.area, 0) : null;
  const ruddySkin = faceHue !== null && (faceHue < 10 || faceHue > 345) && faceSat > 0.3;
  const wildlife = !hasPeople && (isTele || intent.has("pop") || !!animal);
  const issues = [], good = [];

  // ---------- Profile ----------
  const profile = { name: "Adobe Color", alternative: "", why: "" };
  if (isLog) {
    profile.why = `The RAW isn't affected by ${exif.pictureProfile}, so start from a normal-contrast profile instead of fighting the flat preview.`;
    profile.alternative = "Camera Standard";
  } else if (hasPeople && closePortrait && style !== "Film") {
    profile.name = "Adobe Portrait"; profile.alternative = "Adobe Color";
    profile.why = "Adobe Portrait renders skin smoother and more naturally, with gentler contrast on faces.";
  } else if (style === "Film") {
    profile.name = "Adobe Neutral"; profile.alternative = "Camera Neutral";
    profile.why = "A flatter base leaves room for the film-style curve and color grading without clipping color.";
  } else if (style === "Editorial") {
    profile.name = skyPresent && greenish ? "Adobe Landscape" : "Camera Standard";
    profile.alternative = "Camera Vivid";
    profile.why = "Starts with more color and contrast for a punchy, polished look.";
  } else if (style === "Bright & Airy") {
    profile.alternative = "Adobe Portrait";
    profile.why = "Adobe Color keeps whites clean; Adobe Portrait is a softer alternative for pastel tones.";
  } else if (hasPeople) {
    profile.alternative = "Adobe Portrait";
    profile.why = "Adobe Color handles both the people and the landscape well; Adobe Portrait is gentler on skin if the people matter most.";
  } else {
    profile.alternative = exif.creativeStyle && exif.creativeStyle !== "Standard" ? `Camera ${exif.creativeStyle}` : skyPresent && greenish ? "Adobe Landscape" : "Camera Standard";
    profile.why = `Neutral, true-to-scene starting point. ${profile.alternative === "Camera Standard" ? (hasCameraData ? "Camera Standard matches the in-camera look you saw on the back of the camera." : "Camera Standard is closer to a typical in-camera look.") : `${profile.alternative} adds a little more punch to sky and foliage.`}`;
  }

  // ---------- Exposure (judged on the foreground when there's a big sky) ----------
  // Calibrated against the photographer's own finished wildlife edits (midtones ≈ 31–46%, median ≈ 37%).
  const targets = { Natural: 0.38, Moody: 0.31, "Bright & Airy": 0.48, Film: 0.38, Editorial: 0.39 };
  let target = targets[style] ?? 0.46;
  if (snowy) target += 0.08;
  if (intent.has("brighter")) target += 0.05;
  if (intent.has("moodier")) target -= 0.06;
  // Sky-dominated frames (looking up at a tree or tower): the sky is the main tone, so judge the whole frame
  // and open the shaded subject with Shadows instead. Otherwise judge the land (non-sky) areas.
  const sceneY = silhouette && ns ? ns.litMean : skyDominant ? P.p50 / 255 : ns && skyPresent ? (ns.median + ns.litMean) / 2 : skyPresent ? (f.rows.mid + f.rows.bot) / 2 : P.p50 / 255;
  // With people, judge on the faces and the scene together; the People mask does the rest.
  const subjectY = faceMean !== null ? (sceneY + faceMean) / 2 : sceneY;
  let ev = Math.log2(lin(target) / Math.max(1e-4, lin(subjectY))) * 0.5;
  // Don't push highlights past what the RAW can recover.
  const headroom = Math.log2(lin(0.98) / Math.max(1e-4, lin(P.p99 / 255))) + 0.5;
  if (ev > 0) ev = Math.min(ev, Math.max(0, headroom));
  if (hasPeople && skyPresent && ev > 0.4) ev = 0.4; // keep the sky; faces get a local lift instead
  // When the sky is the main tone it's usually already exposed right; only fix clear misses.
  if (skyDominant && P.p50 > 75 && P.p50 < 180) ev = 0;
  if (silhouette) ev = Math.min(ev, 0.3);
  // Darkening is gentler: the RAW is usually exposed to protect highlights, and the style/masks add mood.
  ev = ev < 0 ? Math.max(ev * 0.6, -0.6) : Math.min(ev, 1.5);
  if (isLog) ev *= 0.5;
  if (!isRaw) ev *= 0.6; // a finished JPEG has no RAW headroom; nudge, don't rebuild
  ev = Math.round(ev * 20) / 20;
  if (Math.abs(ev) >= 0.1) {
    B.add("light", "Exposure", ev, ev > 0
      ? `The ${faceMean !== null ? "faces and land sit" : skyDominant ? "frame, mostly sky, sits" : skyPresent ? "land (everything but the sky) sits" : "midtones sit"} at ${Math.round(subjectY * 100)}% brightness, under the ~${Math.round(target * 100)}% a ${snowy ? "snow scene" : style.toLowerCase() + " edit"} wants.`
      : `The ${skyDominant ? "frame, mostly sky, sits" : skyPresent ? "land sits" : "midtones sit"} at ${Math.round(subjectY * 100)}% brightness, brighter than a ${style.toLowerCase()} edit wants.`);
    issues.push(ev > 0 ? "the main tones are a little dark" : "the image runs a little bright");
  } else good.push("exposure is well placed");

  // ---------- Highlights / Whites ----------
  const clip = st.anyChannelClipPct;
  let hl = 0;
  if (clip > 0.2 || P.p99 > 245) {
    hl = -Math.min(70, 20 + clip * 12 + Math.max(0, P.p99 - 240) * 2);
    issues.push(`${clip.toFixed(1)}% of pixels are clipping`);
  }
  if (skyPresent && f.sky.y > 0.75) hl = Math.min(hl, -25);
  if (snowy) hl = Math.min(hl, -30);
  if (ev > 0.15) hl -= ev * 25;
  if (style === "Moody") hl -= 10;
  if (!isRaw) hl = Math.max(hl, -25); // a JPEG can't recover much; small speculars are fine
  hl = r5(hl);
  if (hl) B.add("light", "Highlights", hl, clip > 0.2 ? `Recovers the ${clip}% clipped pixels; the RAW has more highlight data than the preview shows.`
    : snowy ? "Brings back texture in the snow." : skyPresent && f.sky.y > 0.7 ? "Holds detail and color in the bright sky and clouds." : "Keeps the brightest areas (clouds, highlights) from brightening too much with the exposure lift.");
  if (clip < 0.05) good.push("highlights are clean with nothing clipped");

  let wh = 0;
  if (clip > 0.5) wh = -Math.min(30, 10 + clip * 8);
  else if (P.p99 < 228 && clip < 0.05 && !isLog) wh = Math.max(0, Math.min(isRaw ? 25 : 15, (235 - P.p99) * 0.5) - Math.max(0, ev) * 40);
  if (skyDominant) wh = Math.min(wh, 10); // lifting Whites mostly brightens a deep blue sky
  if (snowy && clip < 0.3) wh += 8;
  if (style === "Bright & Airy") wh += 8;
  if (intent.has("snow")) wh += 6;
  wh = r5(wh);
  if (wh) B.add("light", "Whites", wh, wh > 0
    ? (snowy ? "Snow should read as clean white, not gray." : `The brightest tones stop at ${P.p99}/255; this sets a true white point.`)
    : "Pulls the white point back under clipping.");

  // ---------- Shadows / Blacks ----------
  const shZone = st.tonalZonesPct.shadows;
  let sh = 0;
  // Gentle: dark forests and dark fur are often meant to stay dark.
  if (shZone > 25 && P.p5 < 30) sh = Math.min(35, (shZone - 25) * 0.8 + 8);
  if (skyDominant && ns && ns.median < 0.25) sh = Math.max(sh, 20); // shaded subject against the sky
  if (darkForeground) sh *= 0.6; // the foreground gradient mask does part of the work
  if (silhouette) sh = Math.min(sh, 15);
  if (style === "Moody") sh *= 0.4;
  if (style === "Bright & Airy") sh += 15;
  if (intent.has("brighter")) sh += 8;
  if (isLog) sh *= 0.5;
  sh = r5(sh);
  if (sh) B.add("light", "Shadows", sh, silhouette
    ? `Strong backlight: ${Math.round(ns.darkFrac * 100)}% of the subject is near-black. This opens it slightly but keeps the silhouette; raise Shadows toward +40 if you'd rather see detail in the dark shapes.`
    : skyDominant && ns && ns.median < 0.25
      ? `The subject is in shade against a bright sky (median ${Math.round(ns.median * 100)}%); Shadows opens it up without brightening the sky.`
      : `${Math.round(shZone)}% of the image is in the shadows; lifting them opens up detail.${hasCameraData ? ` The sensor handles this cleanly${iso > 1600 ? ", though watch noise at this ISO" : ""}.` : ""}`);
  else if (silhouette) good.push("the dark silhouettes give strong graphic shapes");

  let bl = 0;
  if (P.p1 > 12 && !isLog) bl = -Math.min(18, (P.p1 - 6) * 0.8);
  if (st.shadowClipPct > 0.5) bl = Math.min(15, st.shadowClipPct * 5);
  if (style === "Moody" || intent.has("moodier")) bl -= 8;
  if (style === "Editorial") bl -= 5;
  bl = r5(Math.max(bl, -25));
  if (bl) B.add("light", "Blacks", bl, bl < 0 ? `Nothing in the photo reaches true black (darkest 1% at ${P.p1}/255); setting a black point adds depth.` : `${st.shadowClipPct}% of pixels are crushed to black; this brings a little detail back.`);

  // ---------- Contrast ----------
  let ct = 0;
  if (!isLog) {
    // Natural style also adds a gentle S-curve below 48, so keep the slider modest there.
    if (st.stdDev < 40) ct = style === "Natural" ? 10 : 15; else if (st.stdDev < 46) ct = 10; else if (st.stdDev < 50) ct = 5; else if (st.stdDev > 72) ct = -10;
  } else ct = 10;
  const styleContrast = { Moody: 5, "Bright & Airy": -10, Film: -5, Editorial: 10, Natural: 0 };
  ct += styleContrast[style] || 0;
  if (intent.has("contrast")) ct += 12;
  if (intent.has("softer")) ct -= 8;
  ct = r5(ct);
  if (ct) B.add("light", "Contrast", ct, st.stdDev < 55 && ct > 0 ? `Tonal spread is narrow (σ ${st.stdDev}); Lightroom's default rendering is also flatter than the in-camera preview.`
    : st.stdDev > 72 && ct < 0 ? `Tones are already very contrasty (σ ${st.stdDev}).` : `${style} look.`);
  if (st.stdDev < 42 && !isLog) issues.push("contrast is flat");

  // ---------- White balance (relative to As Shot) ----------
  let tempShift = 0, tintShift = 0, wbWhy = "";
  const neutralBR = snowy && f.snow.frac > f.neutral.frac * 0.5 ? (f.snow.blueMinusRed * 0.6 + f.neutral.blueMinusRed * 0.4) : f.neutral.blueMinusRed;
  if (f.neutral.frac > 0.01) {
    if (golden) {
      if (neutralBR < -0.12) { tempShift = r50((neutralBR + 0.08) * 4000); wbWhy = "Golden light is real, but the neutrals have gone orange; this cools it just enough to keep the glow believable."; }
      else good.push("the warm light is natural");
    } else if (neutralBR > 0.035 && blueHour) {
      good.push("the blue-hour color is natural, so it's kept");
    } else if (neutralBR > 0.035) {
      tempShift = r50((neutralBR - 0.015) * 5000);
      wbWhy = `${snowy ? "Snow and" : "Neutral areas like"} clouds lean blue (b−r ${neutralBR.toFixed(3)}); warming slightly makes whites clean without going yellow.`;
      issues.push("a slight cool cast in the whites");
    } else if (neutralBR < -0.04) {
      tempShift = r50((neutralBR + 0.02) * 5000 * (lowSun ? 0.4 : 1));
      wbWhy = lowSun
        ? `Neutral areas lean warm (b−r ${neutralBR.toFixed(3)}). Shot in ${sun.label}, so most of that warmth is real; this only takes the edge off.`
        : `Neutral areas lean warm/yellow (b−r ${neutralBR.toFixed(3)}); this cools them back toward white.`;
      issues.push("a warm cast in the neutrals");
    }
    const gm = f.neutral.greenMinusMagenta;
    if (Math.abs(gm) > 0.03 && f.neutral.frac > 0.03) {
      tintShift = r5(clamp(gm * 400, -10, 10));
      if (Math.abs(tintShift) >= 3) wbWhy += ` Tint ${tintShift > 0 ? "toward magenta to remove a green" : "toward green to remove a magenta"} cast.`;
      else tintShift = 0;
    }
  }
  if (intent.has("warmer")) { tempShift += 250; wbWhy += " Warmer, as you asked."; }
  if (intent.has("cooler")) { tempShift -= 250; wbWhy += " Cooler, as you asked."; }
  const styleTemp = { Moody: -150, "Bright & Airy": 100, Film: 100, Editorial: 0, Natural: 0 };
  if (styleTemp[style]) { tempShift += styleTemp[style]; wbWhy += ` ${style} leans ${styleTemp[style] > 0 ? "warm" : "cool"}.`; }
  if (Math.abs(tempShift) < 150) tempShift = 0;
  const relExtra = {};
  if (tempShift) { B.add("color", "Temp", tempShift, wbWhy.trim()); relExtra.Temp = { relative: true }; }
  if (tintShift) { B.add("color", "Tint", tintShift, tempShift ? "" : wbWhy.trim()); relExtra.Tint = { relative: true }; }

  // ---------- Vibrance / Saturation ----------
  let vib = 0, sat = 0;
  if (isLog) vib = 10;
  else if (subjSat < 0.2) vib = 20; else if (subjSat < 0.3) vib = 12; else if (subjSat < 0.45) vib = 8; else if (subjSat > 0.58) sat = -5;
  const styleVS = { Moody: [-5, -10], "Bright & Airy": [5, -5], Film: [5, -10], Editorial: [12, 0], Natural: [0, 0] };
  vib += styleVS[style][0]; sat += styleVS[style][1];
  if (intent.has("vibrant")) vib += 12;
  if (intent.has("softer")) vib -= 6;
  vib = r5(vib); sat = r5(sat);
  if (vib) B.add("color", "Vibrance", vib, vib > 0 ? `Average saturation${ns && (f.skyAnyFrac || 0) > 0.3 ? " outside the sky" : ""} is ${Math.round(subjSat * 100)}%; Vibrance boosts the muted colors first and protects ones that are already strong.` : `${style} look: slightly quieter color.`);
  if (sat) B.add("color", "Saturation", sat, subjSat > 0.58 && style === "Natural" ? `Colors are already strong (${Math.round(subjSat * 100)}% average saturation); a touch less keeps them believable.` : `${style} look.`);

  // ---------- Presence ----------
  let tex = wildlife ? 10 : subjLc < 0.012 ? 8 : 5;
  if (style === "Bright & Airy") tex -= 8;
  if (style === "Film") tex -= 5;
  if (intent.has("detail")) tex += 8;
  if (intent.has("softer")) tex -= 5;
  if (hasPeople && closePortrait) tex = Math.min(tex, 0);
  tex = r5(tex);
  if (tex) B.add("presence", "Texture", tex, tex > 0 ? (wildlife ? "Brings out fur and feather detail without the halos Clarity can cause." : "Adds fine rock, bark and foliage detail.") : "Softer, smoother look.");

  let cl = 0;
  if (!wildlife && !silhouette) cl = subjLc < 0.012 ? 8 : subjLc < 0.016 ? 5 : 0;
  const styleCl = { Moody: 10, "Bright & Airy": -8, Film: -5, Editorial: 8, Natural: 0 };
  cl += styleCl[style] || 0;
  if (intent.has("contrast")) cl += 4;
  if (intent.has("softer")) cl -= 5;
  cl = r5(clamp(cl, -20, hasPeople ? (closePortrait ? 0 : 5) : style === "Natural" ? 10 : 20));
  if (cl) B.add("presence", "Clarity", cl, cl > 0 ? "A little midtone punch for the terrain, kept low to avoid an HDR look." : "Softens midtone contrast for a gentler feel.");

  let dh = 0;
  if (f.hazeBlocks > 20 && f.haze > 0.32) { dh = Math.min(25, (f.haze - 0.28) * 120); issues.push("some atmospheric haze"); }
  if (skyPresent && !overcastSky && f.sky.sat < 0.3) dh += 5;
  if (style === "Moody") dh += 5;
  if (style === "Bright & Airy") dh -= 5;
  if (intent.has("clear")) dh += 8;
  dh = r5(dh);
  if (dh) B.add("presence", "Dehaze", dh, dh > 0 ? (f.haze > 0.32 ? `Haze measured in the scene (dark-channel ${f.haze.toFixed(2)}); restores depth to distant ridges.` : "A light touch to deepen a pale sky.") : "Adds a soft, airy haze.");

  // ---------- Tone curve ----------
  let toneCurve = { needed: false, mode: "parametric", parametric: [], points: [], description: "", why: "" };
  const curves = {
    Natural: st.stdDev < 48 && !isLog ? { p: { Lights: 6, Darks: -6 }, d: "A gentle S-curve.", w: "Adds midtone contrast more smoothly than the Contrast slider." } : null,
    Moody: { p: { Highlights: -10, Lights: -5, Darks: -10, Shadows: 5 }, d: "Pulls the top end down and deepens the darks, with a slightly lifted toe.", w: "Low-key, moody tonality without crushing the shadows." },
    "Bright & Airy": { p: { Highlights: 5, Lights: 10, Darks: 10, Shadows: 5 }, d: "Raises lights and darks for an open, luminous feel.", w: "Bright & Airy tonality." },
    Editorial: { p: { Highlights: 5, Lights: 10, Darks: -10 }, d: "A confident S-curve.", w: "Crisp editorial contrast." },
  };
  if (style === "Film") {
    toneCurve = { needed: true, mode: "point", parametric: [], points: [{ input: 0, output: 22 }, { input: 64, output: 60 }, { input: 128, output: 130 }, { input: 192, output: 198 }, { input: 255, output: 242 }],
      description: "Lifted, matte blacks and a soft highlight roll-off with a mild S in between.", why: "Classic film-print tonality." };
  } else if (curves[style]) {
    const c = curves[style];
    toneCurve = { needed: true, mode: "parametric", parametric: Object.entries(c.p).map(([region, value]) => ({ region, value })), points: [], description: c.d, why: c.w };
  }

  // ---------- Color Mixer (HSL) ----------
  const mix = new Map();
  const mx = (color, k, v, why) => {
    if (!v) return;
    const cur = mix.get(color) || { color, hue: 0, saturation: 0, luminance: 0, whys: [] };
    cur[k] += v;
    if (why && !cur.whys.includes(why)) cur.whys.push(why);
    mix.set(color, cur);
  };
  const S = style;
  // Blue: sky
  if (band.Blue && band.Blue.share > 0.02) {
    if (skyPresent && !overcastSky) {
      if (f.sky.hue < 205) mx("Blue", "hue", 6, "The sky leans cyan; this nudges it toward a true alpine blue.");
      else if (f.sky.hue > 232) mx("Blue", "hue", -5, "The sky leans purple; this brings it back to blue.");
      if (f.sky.sat > 0.6) mx("Blue", "saturation", -r5((f.sky.sat - 0.5) * 60), `The sky is very saturated (${Math.round(f.sky.sat * 100)}%); easing it keeps it believable.`);
      else if (f.sky.sat < 0.3 && !snowy) mx("Blue", "saturation", 8, "A pale sky gets a little more color.");
      if (f.sky.y > 0.7) mx("Blue", "luminance", -r5((f.sky.y - 0.6) * 60), "Darkening the blue deepens a bright sky and makes clouds stand out.");
      else if (f.sky.y < 0.45 && f.sky.sat > 0.6) mx("Blue", "luminance", 5, "The sky is already deep; a touch lighter avoids a navy, polarized look.");
    } else if (snowy && band.Blue.lowSatFrac > 0.5) {
      mx("Blue", "saturation", -12, "Blue here is mostly in snow shadows; desaturating it keeps snow neutral.");
    }
    if (S === "Moody") mx("Blue", "luminance", -12, "Moody: darker, heavier sky.");
    if (S === "Bright & Airy") { mx("Blue", "luminance", 10, "Airy: lighter, softer blues."); mx("Blue", "saturation", -10, "Airy: pastel blues."); }
    if (S === "Film") { mx("Blue", "hue", -6, "Film: blues shift slightly teal."); mx("Blue", "saturation", -10, "Film: restrained blues."); }
    if (S === "Editorial") mx("Blue", "luminance", -8, "Editorial: richer sky.");
    if (intent.has("skyMoody")) mx("Blue", "luminance", -10, "Moodier sky, as you asked.");
  }
  // Aqua: horizon gradient / water
  if (band.Aqua && band.Aqua.share > 0.02) {
    mx("Aqua", "saturation", S === "Film" ? 5 : -8, S === "Film" ? "Film: keeps a teal note." : "Curbs the teal tint cameras give the sky near the horizon and in water.");
  }
  // Green: conifers, meadows
  if (band.Green && band.Green.share > 0.02) {
    const g = band.Green;
    // Natural: only correct greens that lean yellow-neon; rich meadow greens are kept.
    const gs = { Natural: [g.hueOffset < -8 ? 6 : 0, g.sat > 0.55 ? -8 : 0, g.light > 0.55 ? -5 : 0], Moody: [15, -20, -15], "Bright & Airy": [10, -15, 10], Film: [-10, -15, -5], Editorial: [5, -5, -5] }[S];
    mx("Green", "hue", gs[0], S === "Natural" ? "Greens lean yellow-neon; a small shift toward aqua looks more natural." : `${S} greens.`);
    mx("Green", "saturation", gs[1], g.sat > 0.55 ? `Greens are very strong (${Math.round(g.sat * 100)}%); a little less avoids a neon look.` : `${S} greens.`);
    mx("Green", "luminance", gs[2], gs[2] < 0 ? "Slightly darker greens add depth to forests." : "Lighter, fresher foliage.");
  }
  // Yellow: grass, aspens, lichen
  if (band.Yellow && band.Yellow.share > 0.02) {
    const y = band.Yellow;
    if (S === "Natural") {
      if (y.sat > 0.62) mx("Yellow", "saturation", -8, `Yellows are punchy (${Math.round(y.sat * 100)}%); a little less keeps grass and lichen natural.`);
      if (y.light < 0.3) mx("Yellow", "luminance", 5, "Lifts dark olive tones in grass and scrub.");
    } else {
      const ys = { Moody: [0, -15, -10], "Bright & Airy": [0, -10, 10], Film: [-8, -10, 0], Editorial: [0, 5, 5] }[S];
      mx("Yellow", "hue", ys[0], `${S} yellows.`); mx("Yellow", "saturation", ys[1], `${S} yellows.`); mx("Yellow", "luminance", ys[2], `${S} yellows.`);
    }
    if (intent.has("warmer")) mx("Yellow", "saturation", 5, "Warmer, as you asked.");
  }
  // Orange: fur, rock, warm light
  if (band.Orange && band.Orange.share > 0.02) {
    const o = band.Orange;
    if (wildlife) {
      mx("Orange", "luminance", 6, "Brightens warm fur tones so the animal separates from the background.");
      if (o.sat < 0.4) mx("Orange", "saturation", 5, "Adds a little richness to muted fur.");
    } else if (o.share > 0.1 && o.sat > 0.55 && S === "Natural") {
      mx("Orange", "saturation", -5, "Warm rock and earth tones are already strong.");
    }
    const os = { Moody: [0, -5, -5], "Bright & Airy": [0, -5, 10], Film: [-5, 5, 0], Editorial: [0, 5, 5], Natural: [0, 0, 0] }[S];
    mx("Orange", "hue", os[0], `${S} warm tones.`); mx("Orange", "saturation", os[1], `${S} warm tones.`); mx("Orange", "luminance", os[2], `${S} warm tones.`);
  }
  // Red: rock, sunset
  if (band.Red && band.Red.share > 0.03) {
    if (band.Red.sat > 0.5 && S === "Natural") mx("Red", "saturation", -6, "Reds are intense; easing them keeps rock and sunset color believable.");
    if (S === "Moody") { mx("Red", "saturation", -10, "Moody: deeper, quieter reds."); mx("Red", "luminance", -8, "Moody: deeper, quieter reds."); }
  }
  // Purple / Magenta: rarely natural outdoors (snow shadows, fringing)
  for (const name of ["Purple", "Magenta"]) {
    const b = band[name];
    if (b && b.share > 0.005) {
      const why = snowy
        ? `${name} shows up in snow shadows (${(b.share * 100).toFixed(1)}% of the image); pulling it out keeps the snow neutral.`
        : b.lowSatFrac > 0.4
          ? `Faint ${name.toLowerCase()} tints in shadows or color fringing (${(b.share * 100).toFixed(1)}% of the image); muting them keeps shadows neutral.`
          : `A little stray ${name.toLowerCase()} (${(b.share * 100).toFixed(1)}%); muting it keeps colors natural.`;
      mx(name, "saturation", snowy ? -15 : -10, why);
    }
  }
  if (hasPeople) {
    // Skin lives in the Red/Orange bands: keep global changes there small; skin is handled in the People mask.
    for (const c of ["Red", "Orange"]) {
      const m = mix.get(c);
      if (m) { m.hue = clamp(m.hue, -3, 3); m.saturation = clamp(m.saturation, -5, 5); m.luminance = clamp(m.luminance, -5, 5); m.whys.push("Kept small to protect skin tones."); }
    }
  }
  for (const m of mix.values()) { m.hue = clamp(m.hue, -20, 20); m.saturation = clamp(m.saturation, -30, 25); m.luminance = clamp(m.luminance, -25, 20); }
  const colorMixer = [...mix.values()].map((m) => ({ color: m.color, hue: r5(m.hue) || 0, saturation: r5(m.saturation) || 0, luminance: r5(m.luminance) || 0, why: m.whys.join(" ") }));
  // Round-to-5 can zero out small hue nudges; keep the raw value if it was ≥3.
  for (const m of colorMixer) {
    const src = mix.get(m.color);
    for (const k of ["hue", "saturation", "luminance"]) if (!m[k] && Math.abs(src[k]) >= 3) m[k] = Math.round(src[k]);
  }

  // ---------- Color grading ----------
  const grades = {
    Natural: golden ? { w: { Highlights: [42, 8, 0], Shadows: [215, 5, 0] }, bl: 50, ba: 10, why: `Reinforces the ${sun && lowSun ? `${sun.label} (shot at ${timeTxt}, sun about ${sun.elevation}° up)` : "golden light"}: warm highlights with a hint of cool in the shadows for separation.` } : null,
    Moody: { w: { Shadows: [215, 14, -5], Midtones: [205, 4, 0], Highlights: [38, 8, 0] }, bl: 60, ba: -15, why: "Cool, deep shadows against slightly warm highlights: the classic moody split." },
    "Bright & Airy": { w: { Shadows: [205, 6, 5], Midtones: [30, 3, 0], Highlights: [45, 6, 0] }, bl: 70, ba: 20, why: "Soft warm highlights and gently cool, lifted shadows." },
    Film: { w: { Shadows: [195, 12, 5], Midtones: [35, 5, 0], Highlights: [48, 12, 0] }, bl: 75, ba: 5, why: "Teal-leaning shadows and creamy warm highlights, like color negative film." },
    Editorial: { w: { Shadows: [220, 8, 0], Highlights: [40, 7, 0] }, bl: 50, ba: 0, why: "A clean complementary split that adds polish without a visible tint." },
  };
  let g = grades[style];
  if (!g && (intent.has("warmer") || intent.has("cooler"))) g = { w: {}, bl: 50, ba: 0, why: "" };
  let colorGrading = { needed: false, wheels: [], blending: 50, balance: 0, why: "" };
  if (g) {
    const w = JSON.parse(JSON.stringify(g.w));
    if ((golden || f.warmth.highlights > 0.2) && w.Highlights) w.Highlights[1] = Math.round(w.Highlights[1] * 0.6);
    if ((band.Blue?.share || 0) > 0.5 && w.Shadows) w.Shadows[1] = Math.round(w.Shadows[1] * 0.7);
    if (intent.has("warmer")) w.Highlights = [40, (w.Highlights?.[1] || 0) + 6, w.Highlights?.[2] || 0];
    if (intent.has("cooler")) w.Shadows = [220, (w.Shadows?.[1] || 0) + 6, w.Shadows?.[2] || 0];
    const wheels = Object.entries(w).map(([range, [hue, saturation, luminance]]) => ({ range, hue, saturation, luminance })).filter((x) => x.saturation || x.luminance);
    if (wheels.length) {
      let why = g.why;
      if (intent.has("warmer")) why += " Warmer highlights, as you asked.";
      if (intent.has("cooler")) why += " Cooler shadows, as you asked.";
      colorGrading = { needed: true, wheels, blending: g.bl, balance: g.ba, why: why.trim() };
    }
  }

  // ---------- Masks ----------
  const masks = [];
  // Geometric masks use where light and detail actually sit in the frame.
  const rowsP = f.rowsProfile || [];
  const skyline = f.skyline || 0;
  if (skyPresent && (f.sky.y > 0.72 || f.sky.clip > 0.01 || overcastSky || intent.has("sky") || style === "Moody")) {
    const adj = [];
    let e = f.sky.y > 0.72 ? -(0.2 + (f.sky.y - 0.72) * 1.5) : -0.15;
    if (style === "Moody" || intent.has("skyMoody")) e -= 0.15;
    if (ev < 0) e -= ev * 0.5; // global exposure already darkened the sky
    if (style === "Bright & Airy") e += 0.1;
    adj.push({ slider: "Exposure", value: Math.round(clamp(e, -0.8, 0) * 20) / 20 });
    adj.push({ slider: "Highlights", value: f.sky.y > 0.72 ? -20 : -10 });
    adj.push({ slider: "Dehaze", value: overcastSky ? 12 : style === "Bright & Airy" ? 0 : 6 });
    if (overcastSky) adj.push({ slider: "Contrast", value: 10 });
    else if (f.sky.sat < 0.3 && style !== "Bright & Airy") adj.push({ slider: "Saturation", value: 8 });
    masks.push({ name: "Sky", type: "Sky", invert: false, overlay: { kind: "region", y1: skyline || 0.45 }, instructions: `Check the edge along the ridgeline and subtract any snow or rock it grabbed.${skyline ? ` If the AI mask struggles, use a Linear Gradient from the top edge down to the skyline, about ${pct(skyline)} down, instead.` : ""}`,
      adjustments: adj, why: overcastSky ? "A bright, overcast sky pulls the eye; bringing it down adds weight and cloud texture." : `The sky is the brightest area (${Math.round(f.sky.y * 100)}%); darkening it slightly balances the frame and shows cloud detail.` });
  }
  if (darkForeground) {
    const lift = clamp((0.32 - f.rows.bot) * 1.5, 0.15, 0.45);
    // Where does the dark foreground end? Scan down from the skyline for the first clearly darker band.
    let endFromTop = 2 / 3;
    if (rowsP.length) {
      const start = Math.max(Math.round((skyline || 0.4) * rowsP.length), Math.round(rowsP.length * 0.4));
      for (let i = start; i < rowsP.length; i++) if (rowsP[i].y < f.rows.mid * 0.8) { endFromTop = i / rowsP.length; break; }
    }
    const upFromBottom = clamp(1 - endFromTop, 0.2, 0.5);
    masks.push({ name: "Foreground", type: "Linear Gradient", invert: false, overlay: { kind: "linear", x0: 0.5, y0: 1, x1: 0.5, y1: 1 - upFromBottom }, instructions: `Drag from the bottom edge up to about ${pct(upFromBottom)} of the frame height (where the foreground gets dark)${hasPeople ? "; the People masks already handle the faces" : ""}.`,
      adjustments: [{ slider: "Exposure", value: Math.round(lift * 20) / 20 }, { slider: "Shadows", value: 20 }, { slider: "Texture", value: 5 }],
      why: `The bottom third is much darker (${Math.round(f.rows.bot * 100)}% vs ${Math.round(f.rows.mid * 100)}% in the middle); lifting it locally keeps the sky untouched.` });
    issues.push("the foreground falls into shadow");
  }
  if (hasPeople) {
    const wantMore = intent.has("people") || intent.has("pop");
    const ref = Math.max(f.rows.mid, sceneY); // sunlit scene the faces are compared against
    const skinAdj = [{ slider: "Texture", value: closePortrait ? -15 : -10 }];
    if (ruddySkin) { skinAdj.push({ slider: "Saturation", value: -8 }, { slider: "Hue", value: 4 }); }
    const skinWhy = `${ruddySkin ? `Skin reads red (hue ${Math.round(faceHue)}°, usually 15–25°), common in open shade and with Sony's Standard color; a small Hue shift and less saturation make it more natural. ` : ""}Negative Texture smooths skin without blurring the landscape.`;
    const liftFor = (y) => {
      const after = Math.min(0.95, y * 2 ** (Math.max(0, ev) * 0.8));
      let e = Math.log2(lin(ref * 0.98) / Math.max(1e-4, lin(after))) * 0.7;
      if (wantMore) e += 0.1;
      return Math.round(clamp(e, 0, 0.6) * 20) / 20;
    };
    const instr = "Masking › People › pick the person › tick Face Skin and Body Skin (Lightroom finds each person).";
    if (faces.length >= 2 && Math.max(...faces.map((x) => x.luma)) - Math.min(...faces.map((x) => x.luma)) > 0.07) {
      const sorted = [...faces].sort((a, b) => a.cx - b.cx);
      sorted.forEach((fc, i) => {
        const pos = sorted.length === 2 ? (i === 0 ? "left" : "right") : i === 0 ? "left" : i === sorted.length - 1 ? "right" : "center";
        const e = liftFor(fc.luma);
        const adj = [...(e >= 0.1 ? [{ slider: "Exposure", value: e }, { slider: "Shadows", value: 10 }] : []), ...skinAdj];
        masks.push({ name: `Person on the ${pos}`, type: "People", invert: false, overlay: personBox(fc), instructions: instr,
          adjustments: adj, why: `This face measures ${Math.round(fc.luma * 100)}% brightness vs ${Math.round(ref * 100)}% for the sunlit scene${e >= 0.1 ? "; a separate mask lets you match it to the others" : ""}. ${skinWhy}` });
      });
    } else {
      const e = faceMean !== null ? liftFor(faceMean) : wantMore ? 0.15 : 0.1;
      const adj = [...(e >= 0.1 ? [{ slider: "Exposure", value: e }, { slider: "Shadows", value: 10 }] : []), ...skinAdj];
      masks.push({ name: faces.length > 1 ? "All people" : "Person", type: "People", invert: false, overlay: faces.length ? { kind: "boxes", boxes: faces.map(personBox) } : null, instructions: faces.length > 1 ? `${instr} Select everyone in the same mask.` : instr,
        adjustments: adj, why: `${faceMean !== null ? `Faces measure ${Math.round(faceMean * 100)}% brightness vs ${Math.round(ref * 100)}% for the sunlit scene. ` : ""}${skinWhy}` });
    }
    if (faceMean !== null && faceMean < ref * 0.9) issues.push(`the faces are darker than the scene (${Math.round(faceMean * 100)}% vs ${Math.round(ref * 100)}%)`);
    if (ruddySkin) issues.push("skin tones lean red");
    if (closePortrait) {
      masks.push({ name: "Eyes", type: "People", invert: false, overlay: { kind: "boxes", boxes: faces.map((f) => box01(f.x + f.w * 0.1, f.y + f.h * 0.25, f.w * 0.8, f.h * 0.25)) }, instructions: "Same People mask, but tick Iris and Pupil only. Skip it if they're wearing sunglasses.",
        adjustments: [{ slider: "Exposure", value: 0.15 }, { slider: "Clarity", value: 10 }, { slider: "Saturation", value: 10 }],
        why: "A little light and crispness in the eyes is what makes a portrait feel sharp." });
      masks.push({ name: "Background", type: "Background", invert: false, overlay: { kind: "boxes", invert: true, boxes: faces.map(personBox) }, instructions: "",
        adjustments: [{ slider: "Exposure", value: -0.1 }, { slider: "Texture", value: -10 }],
        why: "Quieting the background keeps attention on the faces." });
    } else if (faceMean !== null && faceMean < ref * 0.8) {
      masks.push({ name: "Shaded eyes", type: "Brush", invert: false, overlay: { kind: "boxes", boxes: faces.map((f) => box01(f.x, f.y + f.h * 0.15, f.w, f.h * 0.4)) }, instructions: "Brush lightly over eyes shaded by hat brims (skip sunglasses), Feather 100, Flow 50.",
        adjustments: [{ slider: "Exposure", value: 0.2 }, { slider: "Shadows", value: 15 }],
        why: "Hats put the eyes in deep shade; a soft local lift opens them up without flattening the face." });
    }
  }
  if (wildlife) {
    const strong = intent.has("pop");
    let e = strong ? 0.2 : 0.1, liftWhy = "";
    const adj = [];
    if (animal && animal.luma < animal.surroundLuma * 0.75) {
      // Dark fur against a brighter scene (moose, bull elk): show detail without making it gray.
      e = Math.max(e, Math.round(clamp(Math.log2(lin(animal.surroundLuma * 0.75) / Math.max(1e-4, lin(animal.luma))) * 0.3, 0.1, 0.25) * 20) / 20);
      adj.push({ slider: "Shadows", value: 15 });
      liftWhy = ` The ${animal.kind} is much darker than its surroundings (${Math.round(animal.luma * 100)}% vs ${Math.round(animal.surroundLuma * 100)}%); this opens up the fur while keeping it naturally dark.`;
    }
    adj.unshift({ slider: "Exposure", value: e });
    adj.push({ slider: "Texture", value: strong ? 15 : 10 }, { slider: "Clarity", value: 5 });
    if (strong) adj.push({ slider: "Saturation", value: 5 });
    const pos = animal ? ` at the ${where(animal.cx, animal.cy)}` : "";
    masks.push({ name: animal?.kind === "bird" ? "Bird" : "Subject", type: "Subject", invert: false, overlay: animal ? box01(animal.x, animal.y, animal.w, animal.h) : null,
      instructions: `Lightroom's Subject mask should pick out the ${animal?.kind || "animal"}${pos}; add with Brush if it misses antlers, horns or ears.`,
      adjustments: adj,
      why: `${animal ? `${cap(animal.kind === "bird" ? "a bird" : "an animal")} was detected${pos}. ` : isTele ? `Shot at ${focal35}mm, likely wildlife. ` : ""}A little light and detail on the subject draws the eye${strong ? ", as you asked" : ""}.${liftWhy}` });
    if (!animal || animal.area > 0.22) {
      masks.push({ name: "Background", type: "Background", invert: false, overlay: animal ? { kind: "boxes", invert: true, boxes: [box01(animal.x, animal.y, animal.w, animal.h)] } : null, instructions: "",
        adjustments: [{ slider: "Exposure", value: strong ? -0.15 : -0.1 }, { slider: "Texture", value: -8 }, { slider: "Saturation", value: -5 }],
        why: "Quieting the background slightly increases subject separation without an obvious vignette." });
    } else {
      // Smaller animal in its habitat: a soft spotlight keeps the setting intact.
      masks.push({ name: `Around the ${animal.kind}`, type: "Radial Gradient", invert: true, overlay: { kind: "radial", cx: animal.cx, cy: animal.cy, rx: clamp(animal.w, 0.1, 0.4), ry: clamp(animal.h * 0.8, 0.12, 0.45), invert: true },
        instructions: `Draw an oval around the ${animal.kind} (centered ${where(animal.cx, animal.cy)}, about ${Math.round(clamp(animal.w * 2, 0.2, 0.8) * 100)}% of the frame wide), Feather 100, then tick Invert.`,
        adjustments: [{ slider: "Exposure", value: strong ? -0.25 : -0.15 }, { slider: "Saturation", value: -5 }],
        why: "A soft, invisible spotlight: the habitat stays, but the eye goes to the animal first." });
    }
  }
  if (snowy && skyPresent && f.snow.blueMinusRed > 0.06) {
    masks.push({ name: "Snow", type: "Luminance Range", invert: false, instructions: "Select the brightest tones (the snow), then subtract the sky mask if it overlaps.",
      adjustments: [{ slider: "Temp", value: 6 }, { slider: "Saturation", value: -12 }, { slider: "Whites", value: 5 }],
      why: "The snow still reads blue; neutralizing it locally keeps the sky's color intact." });
  }

  const geo = [];
  const grid = f.grid || [];
  // Bright top band without a blue sky (white overcast, backlit haze): top-down gradient.
  if (!skyPresent && f.rows.top - f.rows.mid > 0.2) {
    let end = 0.33;
    for (let i = 0; i < rowsP.length; i++) if (rowsP[i].y < f.rows.mid + 0.1) { end = i / rowsP.length; break; }
    geo.push({ pri: 2, m: { name: "Bright top", type: "Linear Gradient", invert: false, overlay: { kind: "linear", x0: 0.5, y0: 0, x1: 0.5, y1: clamp(end, 0.15, 0.5) }, instructions: `Drag from the top edge down to about ${pct(clamp(end, 0.15, 0.5))} of the frame.`,
      adjustments: [{ slider: "Exposure", value: -0.3 }, { slider: "Highlights", value: -20 }, { slider: "Dehaze", value: 8 }],
      why: `The top of the frame is much brighter than the middle (${pct(f.rows.top)} vs ${pct(f.rows.mid)}) and pulls the eye out of the picture.` } });
  }
  // Uneven light left vs right.
  const cols = ns?.cols || [];
  if (cols.length) {
    const avg = (a, b) => { const v = cols.slice(a, b).filter((x) => x !== null); return v.length >= 3 ? v.reduce((x, y) => x + y, 0) / v.length : null; };
    const L = avg(0, 6), R = avg(cols.length - 6, cols.length);
    if (L !== null && R !== null && Math.abs(L - R) > 0.12 && !silhouette) {
      const side = L > R ? "left" : "right";
      geo.push({ pri: 2, m: { name: `Bright ${side} side`, type: "Linear Gradient", invert: false, overlay: side === "left" ? { kind: "linear", x0: 0, y0: 0.5, x1: 0.33, y1: 0.5 } : { kind: "linear", x0: 1, y0: 0.5, x1: 0.67, y1: 0.5 }, instructions: `Drag from the ${side} edge toward the center, ending about a third of the way across.`,
        adjustments: [{ slider: "Exposure", value: -Math.round(clamp(Math.abs(L - R) * 1.5, 0.15, 0.5) * 20) / 20 }, { slider: "Highlights", value: -15 }],
        why: `The ${side} side is noticeably brighter (${pct(Math.max(L, R))} vs ${pct(Math.min(L, R))}); evening it out keeps the eye in the frame.` } });
    }
  }
  // Warm glow: brightest warm area in the upper half (low sun, golden light on peaks).
  if (grid.length && (golden || style === "Film" || style === "Bright & Airy" || intent.has("warmer"))) {
    const sun = grid.filter((c) => c.cy < 0.6 && c.warm > 0.08 && c.y > 0.6).sort((a, b) => b.y - a.y)[0];
    if (sun) {
      geo.push({ pri: 3, m: { name: "Warm glow", type: "Radial Gradient", invert: false, overlay: { kind: "radial", cx: sun.cx, cy: sun.cy, rx: 0.28, ry: 0.22 }, instructions: `Draw a large oval centered on the ${where(sun.cx, sun.cy)} (the brightest warm area), Feather 100, covering about a quarter of the frame.`,
        adjustments: [{ slider: "Temp", value: 12 }, { slider: "Exposure", value: 0.1 }, { slider: "Highlights", value: -10 }],
        why: "Echoes the direction of the light so the warmth feels like it comes from the sun, not a filter." } });
    }
  }
  // Spotlight on people: darken softly around the group (environmental portraits).
  if (faces.length && !closePortrait && style !== "Bright & Airy") {
    const x0 = Math.min(...faces.map((x) => x.x)), x1 = Math.max(...faces.map((x) => x.x + x.w));
    const y0 = Math.min(...faces.map((x) => x.y));
    const cx = (x0 + x1) / 2, cy = Math.min(0.85, y0 + (1 - y0) * 0.35);
    geo.push({ pri: 2, m: { name: "Around the people", type: "Radial Gradient", invert: true, overlay: { kind: "radial", cx, cy, rx: clamp((x1 - x0) * 1.1, 0.13, 0.4), ry: 0.35, invert: true }, instructions: `Draw an oval around the ${faces.length > 1 ? "group" : "person"} (centered ${where(cx, cy)}, about ${pct(clamp((x1 - x0) * 2.2, 0.25, 0.8))} of the frame wide, heads to waist), Feather 100, then tick Invert so it affects everything outside.`,
      adjustments: [{ slider: "Exposure", value: -0.15 }, { slider: "Saturation", value: -5 }],
      why: "A soft, invisible spotlight: the surroundings drop slightly so the eye goes to the people first." } });
  }
  // Edges brighter than the center: custom vignette with an inverted radial (better than post-crop vignette).
  if (grid.length === 24) {
    const at = (gx, gy) => grid[gy * 6 + gx];
    const corners = [at(0, 0), at(5, 0), at(0, 3), at(5, 3)].filter((c) => c.sky < 0.3);
    const centerY = [at(2, 1), at(3, 1), at(2, 2), at(3, 2)].reduce((a, c) => a + c.y, 0) / 4;
    const cornerY = corners.reduce((a, c) => a + c.y, 0) / corners.length;
    if (corners.length >= 2 && cornerY - centerY > 0.08 && !faces.length && !silhouette && !wildlife) {
      geo.push({ pri: 3, m: { name: "Edges", type: "Radial Gradient", invert: true, overlay: { kind: "radial", cx: 0.5, cy: 0.5, rx: 0.5, ry: 0.5, invert: true }, instructions: "Draw an oval covering most of the frame, Feather 100, and tick Invert so only the edges and corners change.",
        adjustments: [{ slider: "Exposure", value: -0.2 }, { slider: "Highlights", value: -10 }],
        why: `The ${skyPresent ? "lower corners" : "corners"} are brighter than the center (${pct(cornerY)} vs ${pct(centerY)}); a shaped vignette keeps attention in the middle more naturally than the Effects vignette.` } });
    }
    // Point of interest: the most detailed non-sky area away from the edges, in landscapes only.
    if (!hasPeople && !wildlife && style !== "Bright & Airy") {
      const inner = grid.filter((c) => c.gx > 0 && c.gx < 5 && c.gy > 0 && c.gy < 3 && c.sky < 0.3);
      const ground = grid.filter((c) => c.sky < 0.3).map((c) => c.lc).sort((a, b) => a - b);
      const med = ground[Math.floor(ground.length / 2)] || 0;
      const best = inner.sort((a, b) => b.lc - a.lc)[0];
      if (best && med && best.lc > med * 1.4) {
        geo.push({ pri: 4, m: { name: "Point of interest", type: "Radial Gradient", invert: false, overlay: { kind: "radial", cx: best.cx, cy: best.cy, rx: 0.17, ry: 0.17 }, instructions: `Draw an oval over the ${where(best.cx, best.cy)} (the most detailed area in the scene), about a third of the frame wide, Feather 100. Move it onto your actual subject if that's somewhere else.`,
          adjustments: [{ slider: "Exposure", value: 0.1 }, { slider: "Texture", value: 5 }, { slider: "Clarity", value: 5 }],
          why: "A gentle lift on the main area of detail guides the eye there first. Viewers look at the brightest, most detailed part of a picture." } });
      }
    }
  }
  // Keep the list practical: at most 7 masks, AI masks first.
  geo.sort((a, b) => a.pri - b.pri);
  for (const x of geo) if (masks.length < 7) masks.push(x.m);

  // ---------- Detail ----------
  const lifted = Math.max(0, sh) + (darkForeground ? 20 : 0);
  const detail = { sharpening: { amount: 40, radius: 1.0, detail: 25, masking: 25 }, noiseReduction: { luminance: 0, detail: 50, contrast: 0, color: 25 }, useDenoise: false, denoiseAmount: 50, why: "" };
  if (wildlife) detail.sharpening = { amount: 50, radius: 1.0, detail: 30, masking: 40 };
  else if (hasPeople) detail.sharpening = { amount: 40, radius: 1.0, detail: 25, masking: closePortrait ? 70 : 50 };
  else if (isWide) detail.sharpening = { amount: 40, radius: 0.8, detail: 35, masking: 20 };
  let why = hasCameraData ? `ISO ${iso} on the ${exif.model === "ILCE-7M3" || !exif.model ? "a7 III's" : `${exif.model}'s`} full-frame sensor: ` : "No camera data in this file (ISO unknown), so these are safe defaults: ";
  if (!hasCameraData) why += "light sharpening, no noise reduction.";
  else if (iso <= 400) why += "essentially clean, so no luminance noise reduction is needed.";
  else if (iso <= 1600) { detail.noiseReduction.luminance = Math.round(iso / 160); detail.sharpening.masking = Math.max(detail.sharpening.masking, 35); why += "a little luminance noise reduction keeps skies smooth."; }
  else if (iso <= 3200) { detail.noiseReduction.luminance = 18; detail.sharpening.masking = 50; why += "moderate noise reduction; higher Masking keeps sharpening off smooth areas."; }
  else { detail.useDenoise = true; detail.denoiseAmount = iso >= 12800 ? 65 : iso > 6400 ? 55 : 45; detail.sharpening.masking = 50; why += "AI Denoise does a much better job than the manual sliders at this ISO."; }
  if (!detail.useDenoise && lifted >= 35 && iso >= 1600) { detail.useDenoise = true; detail.denoiseAmount = 40; why += " Shadows are lifted a lot, so Denoise is worth it."; }
  if (lens.soft && lens.wideOpen && !hasPeople) {
    detail.sharpening.amount += 10; detail.sharpening.detail += 5;
    why += ` ${(lens.note || `${lens.name} is a bit soft wide open`).replace(/\.$/, "")}; a little extra sharpening compensates.`;
  }
  if (wildlife) why += " Sharpening Masking keeps the out-of-focus background smooth while fur gets the detail.";
  if (isWide && !wildlife && !hasPeople) why += " A smaller radius suits fine landscape detail.";
  if (hasPeople) why += " Higher Masking keeps sharpening off skin so it doesn't look gritty.";
  detail.why = why;

  // ---------- Optics ----------
  const optics = { enableLensProfile: !!exif.lensKnown && lens.profile, removeChromaticAberration: hasCameraData, why: "" };
  const fnum = exif.fNumber;
  const bits = [];
  if (lens.known) {
    bits.push(`${lens.name}: typically about ${lens.vig} stop${lens.vig === 1 ? "" : "s"} of corner darkening wide open${lens.dist ? ` and ${lens.dist}` : ""}.`);
    if (lens.wideOpen) bits.push(`You shot wide open (f/${fnum}), where the profile does the most work.`);
    if (lens.ca !== "low") bits.push(`Lateral color fringing is ${lens.ca}; Remove Chromatic Aberration handles it.`);
  } else if (exif.lensKnown) {
    bits.push(`Corrects ${exif.lens}'s distortion and vignetting${fnum && fnum <= 2.8 ? ` (strongest wide open at f/${fnum})` : ""}, and removes color fringing on high-contrast edges.`);
  } else if (hasCameraData) {
    bits.push("The lens wasn't identified (manual or adapted), so there's no automatic profile; manual vignetting correction is suggested instead, and you can pick a profile by hand if Lightroom has one.");
  }
  // Purple/green fringing on out-of-focus edges with fast glass wide open.
  if (lens.loca && lens.wideOpen && lens.maxAperture && lens.maxAperture <= 2.8) {
    optics.defringe = { purpleAmount: lens.fast ? 4 : 2, purpleHueLo: 30, purpleHueHi: 70, greenAmount: lens.fast ? 2 : 1, greenHueLo: 40, greenHueHi: 60 };
    bits.push(`Fast glass wide open shows purple/green fringes on bright out-of-focus edges (branches against sky, specular highlights); Defringe cleans them up. Raise Purple Amount if you still see fringes at 100%.`);
  }
  if (hasCameraData && (!exif.lensKnown || !lens.profile)) {
    optics.manualVignette = Math.round(clamp(lens.vig * 15, 10, 40));
    bits.push(`Manual Vignetting +${optics.manualVignette} brightens the corners the lens darkens.`);
  }
  optics.why = bits.join(" ");

  // ---------- Effects ----------
  const effects = { vignette: { amount: 0, midpoint: 50, feather: 50, roundness: 0, highlights: 0 }, grain: { amount: 0, size: 25, roughness: 50 }, why: "" };
  const vig = { Moody: -15, Film: -10, Editorial: -6, "Bright & Airy": 0, Natural: wildlife || closePortrait ? -8 : 0 }[style];
  if (vig) { effects.vignette = { amount: vig, midpoint: 40, feather: 70, roundness: 0, highlights: 0 }; }
  if (style === "Film") effects.grain = { amount: 18, size: 25, roughness: 50 };
  if (vig || style === "Film") effects.why = style === "Film" ? "A soft vignette and fine grain complete the film look." : wildlife && style === "Natural" ? `A barely-there post-crop vignette nudges attention toward the ${closePortrait ? "face" : "animal"}.` : `${style} look.`;

  if (skyPresent && f.sky.sat > 0.45 && f.sky.y > 0.35) good.push("the sky has rich, deep color");
  if (st.shadowClipPct < 0.1 && P.p1 < 20) good.push("shadows hold detail");
  // ---------- Diagnosis ----------
  const goodTxt = good.length ? `${cap(good.slice(0, 2).join(" and "))}.` : "Solid starting file with recoverable tones.";
  const issueTxt = issues.length ? `What holds it back: ${issues.slice(0, 3).join(", ")}.` : "Nothing major holds it back; the edits below are refinements.";
  const sunTxt = sun ? `Shot at ${timeTxt} in ${sun.label} (sun about ${sun.elevation}° up, estimated). ` : "";
  const animalTxt = animal && !faces.length ? `${cap(animal.kind === "bird" ? "a bird" : "an animal")} detected at the ${where(animal.cx, animal.cy)}; it gets its own mask. ` : "";
  const peopleTxt = faces.length ? `${faces.length} ${faces.length === 1 ? "person" : "people"} detected; their faces get their own masks. ` : hasPeople ? "Treated as a photo with people. " : "";
  const intentTxt = intent.size ? ` Your request was applied (${[...intent].filter((k) => k !== "skyMoody").join(", ")}).` : "";
  const diagnosis = `${sunTxt}${animalTxt}${peopleTxt}${goodTxt} ${issueTxt}${isLog ? ` Shot in ${exif.pictureProfile}: the preview is flat by design, so tone moves are kept moderate.` : ""}${intentTxt}`;

  const notes = [];
  if (isWide && skyPresent) notes.push("Check the horizon with the Straighten tool (Crop & Rotate) and use Upright › Level if it's tilted.");
  if (sun?.light === "high" && st.stdDev > 65) notes.push("High midday sun makes hard shadows; if they distract, a soft Brush with Shadows +20 works better than more global Shadows.");
  if (iso >= 3200 && detail.useDenoise) notes.push("Run Denoise before other detail work; it creates the cleanest base.");
  if (animal && animal.cx > 0.4 && animal.cx < 0.6 && animal.area < 0.2) notes.push(`The ${animal.kind} sits near the center; a crop that places it on a third line, with more room on the side it's facing, often reads stronger.`);
  if (!isRaw) notes.push("This is an already-processed JPEG, so there's less room to push than with the RAW; changes are kept smaller.");
  notes.push("These are built-in estimates from the image's measurements; fine-tune by eye, especially masks.");

  return {
    diagnosis,
    profile,
    optics,
    crop: { needed: false, aspectRatio: "Original (3:2)", angle: 0, instructions: "", why: "" },
    light: B.list("light"),
    color: B.list("color", relExtra),
    presence: B.list("presence"),
    toneCurve,
    colorMixer,
    colorGrading,
    masks,
    detail,
    effects,
    extraNotes: notes.join(" "),
  };
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// Approximate on-photo shapes for masks (drawn as overlays and used by the before/after preview).
const box01 = (x, y, w, h) => { const x0 = clamp(x, 0, 1), y0 = clamp(y, 0, 1); return { kind: "box", x: x0, y: y0, w: clamp(x + w, 0, 1) - x0, h: clamp(y + h, 0, 1) - y0 }; };
const personBox = (f) => box01(f.x - f.w * 0.9, f.y - f.h * 0.3, f.w * 2.8, f.h * 5.5);
const pct = (v) => `${Math.round(v * 100)}%`;
/** "upper-left", "center", "lower-right"… for a point in 0..1 coordinates. */
function where(cx, cy) {
  const v = cy < 0.34 ? "upper" : cy < 0.67 ? "middle" : "lower";
  const h = cx < 0.34 ? "left" : cx < 0.67 ? "center" : "right";
  if (v === "middle" && h === "center") return "center of the frame";
  if (v === "middle") return `${h} side, halfway down`;
  if (h === "center") return `${v} center`;
  return `${v}-${h}`;
}
