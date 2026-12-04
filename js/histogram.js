// Histogram + exposure statistics computed from the decoded preview pixels.

/**
 * @param {ImageData} img
 * @returns {object} histograms (256 bins) and summary stats
 */
export function computeHistogram(img) {
  const { data } = img;
  const lum = new Uint32Array(256), r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256);
  let n = 0, sumL = 0, sumL2 = 0, sumSat = 0, sumR = 0, sumG = 0, sumB = 0;
  let clipHi = 0, clipLo = 0, clipHiAny = 0;
  for (let i = 0; i < data.length; i += 4) {
    const R = data[i], G = data[i + 1], B = data[i + 2];
    // Rec. 709 luma on the sRGB-encoded values (what Lightroom's histogram approximates).
    const L = Math.round(0.2126 * R + 0.7152 * G + 0.0722 * B);
    lum[L]++; r[R]++; g[G]++; b[B]++;
    sumL += L; sumL2 += L * L; sumR += R; sumG += G; sumB += B;
    const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
    sumSat += mx === 0 ? 0 : (mx - mn) / mx;
    if (R >= 254 && G >= 254 && B >= 254) clipHi++;
    if (mx >= 254) clipHiAny++;
    if (mx <= 2) clipLo++;
    n++;
  }
  const mean = sumL / n;
  const std = Math.sqrt(Math.max(0, sumL2 / n - mean * mean));
  const pct = (p) => {
    const target = n * p;
    let acc = 0;
    for (let i = 0; i < 256; i++) { acc += lum[i]; if (acc >= target) return i; }
    return 255;
  };
  const zones = { shadows: 0, darkMidtones: 0, lightMidtones: 0, highlights: 0 };
  for (let i = 0; i < 256; i++) {
    if (i < 64) zones.shadows += lum[i];
    else if (i < 128) zones.darkMidtones += lum[i];
    else if (i < 192) zones.lightMidtones += lum[i];
    else zones.highlights += lum[i];
  }
  const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
  for (const k of Object.keys(zones)) zones[k] = round((zones[k] / n) * 100, 1);

  const stats = {
    pixels: n,
    meanLuminance: round(mean, 1),
    meanLuminancePct: round((mean / 255) * 100, 1),
    stdDev: round(std, 1),
    percentiles: { p1: pct(0.01), p5: pct(0.05), p25: pct(0.25), p50: pct(0.5), p75: pct(0.75), p95: pct(0.95), p99: pct(0.99) },
    highlightClipPct: round((clipHi / n) * 100, 2),
    anyChannelClipPct: round((clipHiAny / n) * 100, 2),
    shadowClipPct: round((clipLo / n) * 100, 2),
    channelMeans: { r: round(sumR / n, 1), g: round(sumG / n, 1), b: round(sumB / n, 1) },
    meanSaturation: round(sumSat / n, 3),
    tonalZonesPct: zones,
  };
  // Heuristic for log/flat-looking previews (backs up the MakerNote Picture Profile read).
  stats.looksFlat = stats.percentiles.p1 >= 18 && stats.percentiles.p99 <= 235 && stats.stdDev < 48 && stats.meanSaturation < 0.22;
  return { lum, r, g, b, stats };
}

/** 32-bin luminance histogram as % of pixels, compact enough for the prompt. */
export function compactHistogram(lum, bins = 32) {
  const per = 256 / bins;
  let total = 0;
  for (const v of lum) total += v;
  const out = [];
  for (let i = 0; i < bins; i++) {
    let s = 0;
    for (let j = i * per; j < (i + 1) * per; j++) s += lum[j];
    out.push(Math.round((s / total) * 1000) / 10);
  }
  return out;
}

/**
 * Draws a Lightroom-style histogram: R, G, B channels blended additively plus a luminance outline.
 * Channel colors are fixed by convention (they ARE the channels), not a categorical palette.
 */
const TONE_RANGES = { blacks: [0, 28], shadows: [20, 100], exposure: [70, 185], contrast: [0, 255], highlights: [150, 235], whites: [215, 255] };

/** @param {string|null} tone highlight the range a slider affects (blacks, shadows, exposure, highlights, whites) */
export function drawHistogram(canvas, hist, tone = null) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 320, h = canvas.clientHeight || 110;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // Scale to the 99.5th-percentile bin height so one spike (e.g. clipped sky) doesn't flatten everything.
  const all = [...hist.r, ...hist.g, ...hist.b, ...hist.lum].sort((a, b) => a - b);
  const cap = Math.max(1, all[Math.floor(all.length * 0.995)]);
  const y = (v) => h - Math.min(1, v / cap) * (h - 4);
  const x = (i) => (i / 255) * w;

  // Recessive quarter-tone gridlines.
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  for (const q of [64, 128, 192]) { ctx.beginPath(); ctx.moveTo(x(q) + 0.5, 0); ctx.lineTo(x(q) + 0.5, h); ctx.stroke(); }

  if (tone && TONE_RANGES[tone]) {
    const [a, b] = TONE_RANGES[tone];
    ctx.fillStyle = "rgba(74,158,255,.16)";
    ctx.fillRect(x(a), 0, x(b) - x(a), h);
    ctx.strokeStyle = "rgba(74,158,255,.6)";
    ctx.beginPath(); ctx.moveTo(x(a) + 0.5, 0); ctx.lineTo(x(a) + 0.5, h); ctx.moveTo(x(b) - 0.5, 0); ctx.lineTo(x(b) - 0.5, h); ctx.stroke();
  }
  ctx.globalCompositeOperation = "lighter";
  for (const [arr, color] of [[hist.r, "rgba(230,70,70,0.75)"], [hist.g, "rgba(70,200,90,0.75)"], [hist.b, "rgba(80,120,240,0.75)"]]) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i < 256; i++) ctx.lineTo(x(i), y(arr[i]));
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalCompositeOperation = "source-over";
  ctx.strokeStyle = "rgba(240,240,240,0.9)";
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.beginPath();
  for (let i = 0; i < 256; i++) (i ? ctx.lineTo : ctx.moveTo).call(ctx, x(i), y(hist.lum[i]));
  ctx.stroke();

  // Clipping indicators (triangles like Lightroom's) when > 0.1% clipped.
  const s = hist.stats;
  const tri = (left, on) => {
    ctx.fillStyle = on ? "#f5f5f5" : "rgba(255,255,255,0.18)";
    ctx.beginPath();
    if (left) { ctx.moveTo(2, 2); ctx.lineTo(12, 2); ctx.lineTo(2, 12); } else { ctx.moveTo(w - 2, 2); ctx.lineTo(w - 12, 2); ctx.lineTo(w - 2, 12); }
    ctx.fill();
  };
  tri(true, s.shadowClipPct > 0.1);
  tri(false, s.highlightClipPct > 0.1);
}

/** Hover readout: which tone the pointer is over and the % of pixels there. */
export function attachHistogramHover(canvas, tooltip, getHist) {
  const move = (ev) => {
    const hist = getHist();
    if (!hist) return;
    const rect = canvas.getBoundingClientRect();
    const px = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
    const lo = Math.max(0, Math.round((px / rect.width) * 255) - 4), hi = Math.min(255, lo + 8);
    let s = 0;
    for (let i = lo; i <= hi; i++) s += hist.lum[i];
    const zone = lo < 26 ? "Blacks" : lo < 64 ? "Shadows" : lo < 192 ? "Exposure (midtones)" : lo < 230 ? "Highlights" : "Whites";
    tooltip.textContent = `${zone} · tones ${lo}–${hi} · ${((s / hist.stats.pixels) * 100).toFixed(1)}% of pixels`;
    tooltip.hidden = false;
  };
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerdown", move);
  canvas.addEventListener("pointerleave", () => { tooltip.hidden = true; });
}
