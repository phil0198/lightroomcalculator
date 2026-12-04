// Series consistency (like Lightroom's Sync): photos from the same scene share one "look" while
// exposure-type sliders and masks stay per photo.

const median = (a) => { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
const toMin = (t) => (t ? Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute) / 60000 - (t.offsetMin || 0) : null);

/**
 * Group photos into series: same camera and captured within `gapMin` minutes of the previous shot.
 * Photos without a capture time are not grouped.
 * @param {Array<{id:string, exif:object, batch:number}>} photos
 * @returns {Map<string,string>} photo id → series id
 */
export function groupSeries(photos, gapMin = 30) {
  const out = new Map();
  const timed = photos.filter((p) => p.exif?.captureTime).sort((a, b) => toMin(a.exif.captureTime) - toMin(b.exif.captureTime));
  let current = null, last = null, lastModel = null;
  for (const p of timed) {
    const t = toMin(p.exif.captureTime);
    if (!current || t - last > gapMin || p.exif.model !== lastModel) current = `s-${p.id}`;
    out.set(p.id, current);
    last = t; lastModel = p.exif.model;
  }
  // Without a capture time there's no evidence two photos share a scene, so each stands alone.
  for (const p of photos) if (!out.has(p.id)) out.set(p.id, `solo-${p.id}`);
  return out;
}

const SHARED_LIGHT = ["Contrast"]; // Exposure/Highlights/Shadows/Whites/Blacks stay per photo

function medianSliders(raws, key, only = null) {
  const names = new Set(raws.flatMap((r) => (r[key] || []).filter((x) => !only || only.includes(x.slider)).map((x) => `${x.slider}|${x.relative ? 1 : 0}`)));
  const out = [];
  for (const nk of names) {
    const [slider, rel] = nk.split("|");
    const vals = raws.map((r) => (r[key] || []).find((x) => x.slider === slider && !!x.relative === (rel === "1"))?.value ?? 0);
    const present = raws.map((r) => (r[key] || []).find((x) => x.slider === slider && !!x.relative === (rel === "1"))).filter(Boolean);
    const v = median(vals);
    if (!v) continue;
    out.push({ slider, value: v, why: `${present[0]?.why || ""} Matched across ${raws.length} photos in this series.`.trim(), ...(rel === "1" ? { relative: true } : {}) });
  }
  return out;
}

/**
 * @param {object[]} raws one engine output per photo (same order as the photos)
 * @returns {object[]} new raws with the shared look applied
 */
export function harmonize(raws) {
  if (raws.length < 2) return raws;
  const n = raws.length;
  // Profile: most common choice.
  const counts = {};
  for (const r of raws) counts[r.profile.name] = (counts[r.profile.name] || 0) + 1;
  const profileName = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
  const profile = { ...(raws.find((r) => r.profile.name === profileName).profile) };
  profile.why = `${profile.why} Same profile across the series for a consistent look.`;

  const color = medianSliders(raws, "color");
  const presence = medianSliders(raws, "presence");
  const contrast = medianSliders(raws, "light", SHARED_LIGHT);

  // Color Mixer: keep a color if at least half the photos adjust it; median each channel.
  const colors = new Set(raws.flatMap((r) => r.colorMixer.map((m) => m.color)));
  const colorMixer = [];
  for (const c of colors) {
    const entries = raws.map((r) => r.colorMixer.find((m) => m.color === c));
    if (entries.filter(Boolean).length < n / 2) continue;
    const m = { color: c, why: `${entries.find(Boolean).why} Matched across the series.` };
    for (const k of ["hue", "saturation", "luminance"]) m[k] = median(entries.map((e) => e?.[k] || 0));
    if (m.hue || m.saturation || m.luminance) colorMixer.push(m);
  }

  // Color grading: shared if most photos have it.
  const graded = raws.filter((r) => r.colorGrading?.needed && r.colorGrading.wheels?.length);
  let colorGrading = { needed: false, wheels: [], blending: 50, balance: 0, why: "" };
  if (graded.length >= n / 2) {
    const ranges = new Set(graded.flatMap((r) => r.colorGrading.wheels.map((w) => w.range)));
    const wheels = [...ranges].map((range) => {
      const ws = graded.map((r) => r.colorGrading.wheels.find((w) => w.range === range)).filter(Boolean);
      return { range, hue: Math.round(median(ws.map((w) => w.hue))), saturation: Math.round(median(ws.map((w) => w.saturation))), luminance: Math.round(median(ws.map((w) => w.luminance || 0))) };
    });
    colorGrading = { needed: true, wheels, blending: median(graded.map((r) => r.colorGrading.blending)), balance: median(graded.map((r) => r.colorGrading.balance)), why: `${graded[0].colorGrading.why} Same grade across the series.` };
  }

  // Tone curve: the most common one (style-driven, so usually identical).
  const curveKey = (r) => JSON.stringify(r.toneCurve?.needed ? [r.toneCurve.mode, r.toneCurve.parametric, r.toneCurve.points] : null);
  const ck = {};
  for (const r of raws) ck[curveKey(r)] = (ck[curveKey(r)] || 0) + 1;
  const topCurve = Object.entries(ck).sort((a, b) => b[1] - a[1])[0][0];
  const toneCurve = raws.find((r) => curveKey(r) === topCurve).toneCurve;

  // Sharpening and effects: medians. Noise reduction stays per photo (ISO can differ).
  const sharpKeys = ["amount", "radius", "detail", "masking"];
  const sharpening = Object.fromEntries(sharpKeys.map((k) => [k, median(raws.map((r) => r.detail.sharpening[k]))]));
  const vigKeys = ["amount", "midpoint", "feather", "roundness", "highlights"], grainKeys = ["amount", "size", "roughness"];
  const vignette = Object.fromEntries(vigKeys.map((k) => [k, median(raws.map((r) => r.effects.vignette[k]))]));
  const grain = Object.fromEntries(grainKeys.map((k) => [k, median(raws.map((r) => r.effects.grain[k]))]));

  return raws.map((r) => ({
    ...r,
    profile,
    light: [...contrast, ...r.light.filter((x) => !SHARED_LIGHT.includes(x.slider))],
    color, presence, colorMixer, colorGrading, toneCurve,
    detail: { ...r.detail, sharpening },
    effects: { ...r.effects, vignette, grain },
    diagnosis: `${r.diagnosis} Matched to ${n - 1} other photo${n > 2 ? "s" : ""} from this series: profile, white balance, color, Color Mixer, grading, presence and sharpening are shared; exposure and masks are tuned per photo.`,
    seriesMatched: n,
  }));
}

/** Keep only the settings that are shared across the series (for a "series preset"). */
export function sharedOnly(rec) {
  return {
    ...rec,
    light: rec.light.filter((x) => SHARED_LIGHT.includes(x.slider)),
    masks: [],
    crop: null,
    detail: { ...rec.detail, noise: { full: { luminance: 0, detail: 50, contrast: 0, color: 25 }, changed: {}, any: false }, useDenoise: false },
  };
}
