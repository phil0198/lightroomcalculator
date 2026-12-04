// Approximate "after" preview: applies the recommended look to the preview pixels.
// It's a rough simulation (not Lightroom's engine): good for seeing direction and balance,
// not exact values. Texture, sharpening, noise reduction and AI-mask edges aren't simulated.

const toLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const BANDS = { Red: 0, Orange: 30, Yellow: 60, Green: 120, Aqua: 180, Blue: 225, Purple: 270, Magenta: 310 };

function hsl(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function rgb(h, s, l) {
  if (!s) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { t = ((t % 360) + 360) % 360 / 360; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 0.5) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
  return [f(h + 120), f(h), f(h - 120)];
}
const hueRgb = (h) => rgb(h, 1, 0.5);

/** Weight 0..1 of a mask overlay at normalized (x, y). */
export function maskWeight(o, x, y) {
  if (!o) return 0;
  switch (o.kind) {
    case "region": return 1 - smooth(o.y1 - 0.06, o.y1 + 0.04, y);
    case "linear": {
      const dx = o.x1 - o.x0, dy = o.y1 - o.y0, len2 = dx * dx + dy * dy || 1;
      const t = ((x - o.x0) * dx + (y - o.y0) * dy) / len2;
      return 1 - smooth(0, 1, t);
    }
    case "radial": {
      const d = Math.hypot((x - o.cx) / o.rx, (y - o.cy) / o.ry);
      const w = 1 - smooth(0.25, 1, d);
      return o.invert ? 1 - w : w;
    }
    case "box": {
      const fx = Math.min(x - o.x, o.x + o.w - x) / Math.max(1e-3, o.w * 0.25);
      const fy = Math.min(y - o.y, o.y + o.h - y) / Math.max(1e-3, o.h * 0.25);
      return clamp01(Math.min(fx, fy));
    }
    case "boxes": {
      let w = 0;
      for (const b of o.boxes) w = Math.max(w, maskWeight(b, x, y));
      return o.invert ? 1 - w : w;
    }
    default: return 0;
  }
}

/**
 * @param {ImageData} src
 * @param {object} rec validated recommendation
 * @returns {ImageData}
 */
export function renderLook(src, rec) {
  const { width: W, height: H, data } = src;
  const out = new ImageData(W, H);
  const o = out.data;
  const get = (list, name) => list.find((x) => x.slider === name);
  const L = (n) => get(rec.light, n)?.value || 0;
  const temp = get(rec.color, "Temp"), tint = get(rec.color, "Tint");
  // White balance as channel gains (relative shifts; absolute values are compared to a 5500 K baseline).
  const tK = temp ? (temp.relative ? temp.value : (temp.value - 5500) * 0.5) : 0;
  const tT = tint ? (tint.relative ? tint.value : 0) : 0;
  const gainR = 1 + tK / 1000 * 0.07, gainB = 1 - tK / 1000 * 0.07, gainG = 1 - tT / 100 * 0.12;
  const ev = 2 ** L("Exposure");
  const dehaze = get(rec.presence, "Dehaze")?.value || 0, clarity = get(rec.presence, "Clarity")?.value || 0;
  const ct = (L("Contrast") + dehaze * 0.35 + clarity * 0.15) / 100;
  const hl = L("Highlights") / 100, sh = L("Shadows") / 100, wh = L("Whites") / 100, bl = L("Blacks") / 100;
  const vib = (get(rec.color, "Vibrance")?.value || 0) / 100 + dehaze / 400;
  const sat = (get(rec.color, "Saturation")?.value || 0) / 100;
  // Tone curve
  const tc = rec.toneCurve;
  const par = tc?.mode === "parametric" ? Object.fromEntries(tc.parametric.map((p) => [p.region, p.value / 100])) : null;
  const pts = tc?.mode === "point" ? tc.points.map((p) => [p.input / 255, p.output / 255]) : null;
  const curve = (v) => {
    if (!pts) return v;
    for (let i = 1; i < pts.length; i++) if (v <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + ((v - x0) / (x1 - x0 || 1)) * (y1 - y0); }
    return v;
  };
  // Color mixer and grading
  const mix = rec.colorMixer.map((m) => ({ c: BANDS[m.color], h: m.hue / 100 * 30, s: m.saturation / 100, l: m.luminance / 100 * 0.25 }));
  const grade = rec.colorGrading ? rec.colorGrading.wheels.map((w) => ({ range: w.range, c: hueRgb(w.hue), s: w.saturation / 100, l: (w.luminance || 0) / 100 * 0.15 })) : [];
  const gBal = rec.colorGrading ? rec.colorGrading.balance / 100 : 0;
  // Masks with shapes
  const masks = rec.masks.filter((m) => m.overlay).map((m) => ({
    o: m.overlay,
    ev: m.adjustments.find((a) => a.slider === "Exposure")?.value || 0,
    sh: (m.adjustments.find((a) => a.slider === "Shadows")?.value || 0) / 100,
    hl: (m.adjustments.find((a) => a.slider === "Highlights")?.value || 0) / 100,
    sat: (m.adjustments.find((a) => a.slider === "Saturation")?.value || 0) / 100,
    ct: (m.adjustments.find((a) => a.slider === "Contrast")?.value || 0) / 100 + (m.adjustments.find((a) => a.slider === "Dehaze")?.value || 0) / 300,
    temp: (m.adjustments.find((a) => a.slider === "Temp")?.value || 0) / 100,
  }));
  const vig = rec.effects?.vignette?.full;

  for (let y = 0, i = 0; y < H; y++) {
    const fy = y / H;
    for (let x = 0; x < W; x++, i += 4) {
      const fx = x / W;
      let r = toLin(data[i] / 255) * gainR * ev, g = toLin(data[i + 1] / 255) * gainG * ev, b = toLin(data[i + 2] / 255) * gainB * ev;
      // Local masks: exposure and temperature in linear light.
      let mSh = 0, mHl = 0, mSat = 0, mCt = 0;
      for (const m of masks) {
        const w = maskWeight(m.o, fx, fy);
        if (w <= 0.001) continue;
        const k = 2 ** (m.ev * w);
        r *= k * (1 + m.temp * 0.25 * w); g *= k; b *= k * (1 - m.temp * 0.25 * w);
        mSh += m.sh * w; mHl += m.hl * w; mSat += m.sat * w; mCt += m.ct * w;
      }
      r = toSrgb(clamp01(r)); g = toSrgb(clamp01(g)); b = toSrgb(clamp01(b));
      // Tone: contrast around mid-gray, then range sliders by luminance zone.
      const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      let Y2 = 0.5 + (Y - 0.5) * (1 + (ct + mCt) * 0.6);
      Y2 += 0.22 * ((bl) * (1 - smooth(0, 0.22, Y)) + (sh + mSh) * Math.max(0, 1 - Math.abs(Y - 0.25) / 0.25)
        + (hl + mHl) * Math.max(0, 1 - Math.abs(Y - 0.72) / 0.25) + wh * smooth(0.7, 1, Y));
      if (par) Y2 += 0.18 * ((par.Shadows || 0) * Math.max(0, 1 - Math.abs(Y - 0.12) / 0.15) + (par.Darks || 0) * Math.max(0, 1 - Math.abs(Y - 0.37) / 0.15)
        + (par.Lights || 0) * Math.max(0, 1 - Math.abs(Y - 0.62) / 0.15) + (par.Highlights || 0) * Math.max(0, 1 - Math.abs(Y - 0.88) / 0.15));
      const k = Y > 0.002 ? clamp01(Y2) / Y : 1;
      r = curve(clamp01(r * k)); g = curve(clamp01(g * k)); b = curve(clamp01(b * k));
      // Color: vibrance/saturation, mixer, grading.
      let [h, s, l] = hsl(r, g, b);
      s = s * (1 + sat + mSat) * (1 + vib * (1 - s));
      for (const m of mix) {
        let d = Math.abs(h - m.c); if (d > 180) d = 360 - d;
        const w = Math.max(0, 1 - d / 35);
        if (!w) continue;
        h += m.h * w; s *= 1 + m.s * w; l += m.l * w * Math.min(1, s * 2);
      }
      [r, g, b] = rgb(h, clamp01(s), clamp01(l));
      if (grade.length) {
        const Yl = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const ws = (1 - Yl) ** 2 * (1 - gBal * 0.5), whh = Yl ** 2 * (1 + gBal * 0.5), wm = 1 - Math.abs(2 * Yl - 1);
        for (const gr of grade) {
          const w = gr.range === "Shadows" ? ws : gr.range === "Highlights" ? whh : gr.range === "Midtones" ? wm : 1;
          const a = gr.s * 0.22 * w;
          r += (gr.c[0] - 0.5) * a + gr.l * w; g += (gr.c[1] - 0.5) * a + gr.l * w; b += (gr.c[2] - 0.5) * a + gr.l * w;
        }
      }
      if (vig && vig.amount) {
        const d = Math.hypot((fx - 0.5) / 0.5, (fy - 0.5) / 0.5) / Math.SQRT2;
        const f = 1 + (vig.amount / 100) * 0.6 * smooth(vig.midpoint / 100 * 0.9, 1, d);
        r *= f; g *= f; b *= f;
      }
      o[i] = clamp01(r) * 255; o[i + 1] = clamp01(g) * 255; o[i + 2] = clamp01(b) * 255; o[i + 3] = 255;
    }
  }
  return out;
}
