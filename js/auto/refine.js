// Turns plain-language feedback ("too warm", "sky moodier", "make the elk pop") into changes
// on top of a recommendation. Works on the raw (schema-shaped) recommendation before validation,
// so the list, the copied text and the .xmp all update together.

const MASKS_SKY = /\bsky|skies|clouds?\b/;
const MASKS_FG = /\b(foreground|ground|bottom|front)\b/;
const MASKS_PEOPLE = /\b(face|faces|people|person|skin|them|him|her|kids?|family|couple|portrait)\b/;
const MASKS_SUBJECT = /\b(elk|deer|moose|bighorn|sheep|goat|pika|marmot|bird|eagle|hawk|owl|ptarmigan|fox|bear|coyote|wolf|animal|wildlife|subject)\b/;

function amount(text) {
  if (/\b(a (little|touch|bit)|slightly|tiny|subtle|bit)\b/.test(text)) return 0.5;
  if (/\b(much|way|a lot|lots|very|really|super|too much|far)\b/.test(text)) return 1.6;
  return 1;
}

// ---------- helpers that edit the raw recommendation ----------
function slider(list, name, delta, why, extra = {}) {
  const it = list.find((x) => x.slider === name && !!x.relative === !!extra.relative);
  if (it) { it.value = (+it.value || 0) + delta; it.why = [it.why, why].filter(Boolean).join(" "); }
  else list.push({ slider: name, value: delta, why, ...extra });
}
function temp(raw, deltaK, why) {
  const abs = raw.color.find((x) => x.slider === "Temp" && !x.relative);
  if (abs) { abs.value += deltaK; abs.why = [abs.why, why].join(" "); }
  else slider(raw.color, "Temp", deltaK, why, { relative: true });
}
function mixer(raw, color, k, delta, why) {
  let m = raw.colorMixer.find((x) => x.color === color);
  if (!m) { m = { color, hue: 0, saturation: 0, luminance: 0, why: "" }; raw.colorMixer.push(m); }
  m[k] = (+m[k] || 0) + delta;
  m.why = [m.why, why].filter(Boolean).join(" ");
}
function findMasks(raw, test) { return raw.masks.filter(test); }
function maskAdj(mask, name, delta) {
  const a = mask.adjustments.find((x) => x.slider === name);
  if (a) a.value = (+a.value || 0) + delta; else mask.adjustments.push({ slider: name, value: delta });
}
function ensureMask(raw, test, create) {
  const found = findMasks(raw, test);
  if (found.length) return found;
  const m = create();
  raw.masks.push(m);
  return [m];
}
const skyMask = (raw) => ensureMask(raw, (m) => m.type === "Sky", () => ({ name: "Sky", type: "Sky", invert: false, instructions: "Masking › Sky.", adjustments: [], why: "Added from your feedback." }));
const fgMask = (raw) => ensureMask(raw, (m) => m.name === "Foreground", () => ({ name: "Foreground", type: "Linear Gradient", invert: false, instructions: "Drag from the bottom edge up to about a third of the frame.", adjustments: [], why: "Added from your feedback." }));
const peopleMasks = (raw) => ensureMask(raw, (m) => m.type === "People" && m.name !== "Eyes", () => ({ name: "People", type: "People", invert: false, instructions: "Masking › People › tick Face Skin and Body Skin.", adjustments: [], why: "Added from your feedback." }));
const subjectMask = (raw) => ensureMask(raw, (m) => m.type === "Subject", () => ({ name: "Subject", type: "Subject", invert: false, instructions: "Masking › Subject.", adjustments: [], why: "Added from your feedback." }));
function grade(raw, range, hue, satDelta) {
  if (!raw.colorGrading || !raw.colorGrading.needed) raw.colorGrading = { needed: true, wheels: [], blending: 50, balance: 0, why: "From your feedback." };
  let w = raw.colorGrading.wheels.find((x) => x.range === range);
  if (!w) { w = { range, hue, saturation: 0, luminance: 0 }; raw.colorGrading.wheels.push(w); }
  w.saturation = Math.max(0, (+w.saturation || 0) + satDelta);
  if (satDelta > 0) w.hue = hue;
}
function scaleAll(raw, f) {
  for (const list of [raw.light, raw.color, raw.presence]) for (const it of list) if (!(it.slider === "Temp" && !it.relative)) it.value *= f;
  for (const m of raw.colorMixer) { m.hue *= f; m.saturation *= f; m.luminance *= f; }
  if (raw.colorGrading?.wheels) for (const w of raw.colorGrading.wheels) w.saturation *= f;
  for (const m of raw.masks) for (const a of m.adjustments) a.value *= f;
}

// ---------- rules: [pattern, apply(raw, k, text) → short label] ----------
const RULES = [
  // Specific color-grading requests first, so "warmer highlights" isn't read as "warmer".
  [/\bwarm(er)? highlights|golden (glow|feel|look)/, (r, k) => { grade(r, "Highlights", 42, 6 * k); return "warmer highlights"; }],
  [/\bcool(er)? shadows|blue shadows/, (r, k) => { grade(r, "Shadows", 215, 6 * k); return "cooler shadows"; }],
  [/\b(too|so) (warm|yellow|orange)|less warm|cool(er)? (it )?down|not so warm/, (r, k) => { temp(r, -250 * k, "Cooler, from your feedback."); if (r.colorGrading?.wheels) for (const w of r.colorGrading.wheels) if (w.range === "Highlights") w.saturation = Math.max(0, w.saturation - 4 * k); return "cooler"; }],
  [/\b(too|so) (cool|cold|blue)\b(?! sky)|warmer|more warm|warm (it )?up/, (r, k) => { temp(r, 250 * k, "Warmer, from your feedback."); return "warmer"; }],
  [/\btoo green\b(?!s)|\bgreen(ish)? (tint|cast)/, (r, k) => { slider(r.color, "Tint", 6 * k, "Less green, from your feedback.", { relative: true }); return "less green tint"; }],
  [/\btoo (magenta|pink|purple)\b|\b(magenta|pink|purple)(ish)? (tint|cast)/, (r, k) => { slider(r.color, "Tint", -6 * k, "Less magenta, from your feedback.", { relative: true }); return "less magenta"; }],
  // sky first (more specific than overall brightness)
  [/\bsky\b.*\b(moodier|darker|deeper|dramatic|richer|heavier)|\b(moodier|darker|deeper|dramatic|richer) sky/, (r, k) => { for (const m of skyMask(r)) { maskAdj(m, "Exposure", -0.2 * k); maskAdj(m, "Dehaze", 5 * k); } mixer(r, "Blue", "luminance", -8 * k, "Deeper sky, from your feedback."); return "moodier sky"; }],
  [/\bsky\b.*\b(brighter|lighter|softer)|\b(brighter|lighter) sky/, (r, k) => { for (const m of skyMask(r)) maskAdj(m, "Exposure", 0.2 * k); return "brighter sky"; }],
  [/\bsky\b.*\b(too|so) (blue|saturated|electric)|\b(less|tone down( the)?) (blue|saturated) sky/, (r, k) => { mixer(r, "Blue", "saturation", -10 * k, "Calmer sky, from your feedback."); return "less saturated sky"; }],
  [/\b(foreground|ground|bottom)\b.*\b(brighter|lighter|lift|open)|\b(brighter|lift( the)?) (foreground|ground)/, (r, k) => { for (const m of fgMask(r)) { maskAdj(m, "Exposure", 0.2 * k); maskAdj(m, "Shadows", 10 * k); } return "brighter foreground"; }],
  [/\b(foreground|ground)\b.*\b(darker|deeper)/, (r, k) => { for (const m of fgMask(r)) maskAdj(m, "Exposure", -0.2 * k); return "darker foreground"; }],
  // people / subject
  [/\b(face|faces|people|person|skin)\b.*\b(brighter|lighter|lift|dark)|\b(brighten|lift)( the)? (face|faces|people)/, (r, k) => { for (const m of peopleMasks(r)) { maskAdj(m, "Exposure", 0.15 * k); maskAdj(m, "Shadows", 5 * k); } return "brighter faces"; }],
  [/\bskin\b.*\b(red|orange|ruddy|sunburn)|\b(red|ruddy|orange) (skin|faces?)/, (r, k) => { for (const m of peopleMasks(r)) { maskAdj(m, "Saturation", -6 * k); maskAdj(m, "Hue", 3 * k); } return "calmer skin tones"; }],
  [/\bsmooth(er)? skin|soften (the )?skin|skin (too )?(sharp|textured)/, (r, k) => { for (const m of peopleMasks(r)) maskAdj(m, "Texture", -8 * k); return "smoother skin"; }],
  [MASKS_SUBJECT, (r, k, t) => {
    if (!/\b(pop|stand out|brighter|separate|more|contrast|sharper|detail)\b/.test(t)) return null;
    for (const m of subjectMask(r)) { maskAdj(m, "Exposure", 0.15 * k); maskAdj(m, "Texture", 6 * k); if (/contrast/.test(t)) maskAdj(m, "Contrast", 15 * k); }
    const bg = findMasks(r, (m) => m.type === "Background");
    if (bg.length) for (const m of bg) maskAdj(m, "Exposure", -0.1 * k);
    else r.masks.push({ name: "Background", type: "Background", invert: false, instructions: "", adjustments: [{ slider: "Exposure", value: -0.1 * k }], why: "Darker background for separation, from your feedback." });
    return "subject pops more";
  }],
  // overall tone
  [/\b(too|so) (bright|light|washed)|darker( overall)?$|\b(make it|a bit|bit) darker|tone (it )?down the brightness/, (r, k) => { slider(r.light, "Exposure", -0.2 * k, "Darker, from your feedback."); return "darker"; }],
  [/\b(too|so) dark\b|brighter( overall)?$|\b(make it|a bit|bit) brighter|lighten( it)?( up)?$/, (r, k) => { slider(r.light, "Exposure", 0.2 * k, "Brighter, from your feedback."); return "brighter"; }],
  [/\bmore contrast|punchier|\b(too|so) flat|more punch/, (r, k) => { slider(r.light, "Contrast", 10 * k, "More contrast, from your feedback."); return "more contrast"; }],
  [/\bless contrast|too contrasty|(too|so) harsh|softer contrast/, (r, k) => { slider(r.light, "Contrast", -10 * k, "Less contrast, from your feedback."); slider(r.light, "Shadows", 8 * k, ""); return "less contrast"; }],
  [/\b(open|lift|brighter|more detail in)( the)? shadows|shadows (too )?(dark|blocked|crushed)/, (r, k) => { slider(r.light, "Shadows", 15 * k, "More shadow detail, from your feedback."); return "lifted shadows"; }],
  [/\b(deeper|darker|richer) shadows|shadows (too )?(light|lifted|flat|gray|grey)/, (r, k) => { slider(r.light, "Shadows", -10 * k, "Deeper shadows, from your feedback."); slider(r.light, "Blacks", -5 * k, ""); return "deeper shadows"; }],
  [/\b(highlights?|clouds?|whites?) (too )?(bright|blown|hot)|recover( the)? highlights/, (r, k) => { slider(r.light, "Highlights", -15 * k, "More highlight recovery, from your feedback."); return "softer highlights"; }],
  [/\bsnow\b.*\b(whiter|brighter|gray|grey|dull|dingy)|\b(whiter|brighter) snow/, (r, k) => { slider(r.light, "Whites", 10 * k, "Whiter snow, from your feedback."); slider(r.light, "Exposure", 0.1 * k, ""); return "whiter snow"; }],
  [/\bsnow\b.*\bblue|blue snow/, (r, k) => { temp(r, 150 * k, "Neutral snow, from your feedback."); mixer(r, "Blue", "saturation", -8 * k, "Neutral snow."); return "less blue snow"; }],
  // color
  [/\b(too|over)[- ]?saturated|too (much )?colou?r|less colou?r|more muted|tone down( the)? colou?rs?/, (r, k) => { slider(r.color, "Vibrance", -8 * k, "Less color, from your feedback."); slider(r.color, "Saturation", -5 * k, ""); return "less color"; }],
  [/\bmore colou?r|more saturat|more vibran|(too|so) (dull|muted|washed out)/, (r, k) => { slider(r.color, "Vibrance", 10 * k, "More color, from your feedback."); return "more color"; }],
  [/\bgreens?\b.*\b(neon|too bright|too saturated|fake|radioactive)|\b(neon|fake) greens?/, (r, k) => { mixer(r, "Green", "saturation", -10 * k, "Calmer greens, from your feedback."); mixer(r, "Green", "hue", 5 * k, ""); return "calmer greens"; }],
  [/\bgreens?\b.*\byellow/, (r, k) => { mixer(r, "Green", "hue", 8 * k, "Less yellow greens, from your feedback."); return "less yellow greens"; }],
  [/\b(fall|autumn) colou?rs?|\b(yellows|oranges|aspens|leaves)\b.*\b(pop|more|richer|brighter)/, (r, k) => { mixer(r, "Yellow", "saturation", 10 * k, "Richer fall color, from your feedback."); mixer(r, "Orange", "saturation", 8 * k, ""); return "richer fall color"; }],
  // presence / effects
  [/\b(too )?(processed|crunchy|gritty|hdr|over[- ]?sharpened|overdone)|\bless (clarity|texture)/, (r, k) => { slider(r.presence, "Clarity", -8 * k, "Less processed, from your feedback."); slider(r.presence, "Texture", -6 * k, ""); slider(r.presence, "Dehaze", -5 * k, ""); return "less processed"; }],
  [/\b(sharper|crisper|more detail|more texture)\b/, (r, k) => { slider(r.presence, "Texture", 8 * k, "More detail, from your feedback."); return "more detail"; }],
  [/\b(too )?hazy|less haze|more (dehaze|clarity in the distance)/, (r, k) => { slider(r.presence, "Dehaze", 8 * k, "Less haze, from your feedback."); return "less haze"; }],
  [/\bmore vignette|darker (edges|corners)/, (r, k) => { r.effects.vignette.amount = (r.effects.vignette.amount || 0) - 10 * k; r.effects.vignette.midpoint = 40; r.effects.vignette.feather = 70; return "more vignette"; }],
  [/\b(no|less|remove( the)?) vignette/, (r) => { r.effects.vignette.amount = 0; return "no vignette"; }],
  [/\bmore grain|filmic/, (r, k) => { r.effects.grain.amount = (r.effects.grain.amount || 0) + 12 * k; return "more grain"; }],
  [/\b(no|less|remove( the)?) grain/, (r) => { r.effects.grain.amount = 0; return "no grain"; }],
  // whole-edit strength
  [/\b(more natural|keep it natural|subtler|less edited|less editing|tone (it|everything) down|too much|overcooked)\b/, (r) => { scaleAll(r, 0.7); return "subtler overall"; }],
  [/\b(stronger|push it|more dramatic|bolder|go further)\b/, (r) => { scaleAll(r, 1.3); return "stronger overall"; }],
];

/**
 * @param {object} raw schema-shaped recommendation (mutated copy is returned)
 * @param {string[]} feedback list of feedback strings, oldest first
 * @returns {{raw:object, applied:Array<{text:string, labels:string[]}>, unknown:string[]}}
 */
export function applyFeedback(raw, feedback) {
  const r = JSON.parse(JSON.stringify(raw));
  r.light ||= []; r.color ||= []; r.presence ||= []; r.colorMixer ||= []; r.masks ||= [];
  r.effects ||= { vignette: { amount: 0, midpoint: 50, feather: 50, roundness: 0, highlights: 0 }, grain: { amount: 0, size: 25, roughness: 50 }, why: "" };
  const applied = [], unknown = [];
  for (const fb of feedback) {
    // Allow several requests in one line: "too warm, and the sky moodier".
    const parts = fb.toLowerCase().split(/[,;]| and | but | also |\.(?:\s|$)/).map((x) => x.trim()).filter(Boolean);
    const labels = [];
    for (const part of parts) {
      const k = amount(part);
      let hit = false;
      for (const [re, fn] of RULES) {
        if (!re.test(part)) continue;
        const label = fn(r, k, part);
        if (label) { labels.push(label); hit = true; break; }
      }
      if (!hit) unknown.push(part);
    }
    if (labels.length) applied.push({ text: fb, labels });
  }
  if (applied.length) {
    const summary = applied.flatMap((a) => a.labels).join(", ");
    r.diagnosis = `${r.diagnosis || ""} Refined from your feedback: ${summary}.`.trim();
  }
  return { raw: r, applied, unknown };
}

export const FEEDBACK_EXAMPLES = ["too warm", "sky moodier", "make the elk pop", "brighter faces", "more contrast", "greens look neon", "less processed", "whiter snow", "a little darker"];
