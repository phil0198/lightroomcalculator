// Measures what an editor looks at: tones, color per Lightroom HSL band, casts in neutrals,
// sky / snow / haze / foreground, local contrast. Works on ImageData (any size; downsample first).

// Lightroom Color Mixer band centers (degrees). Blue sits nearer 220-230 in practice.
export const BANDS = [
  ["Red", 0], ["Orange", 30], ["Yellow", 60], ["Green", 120],
  ["Aqua", 180], ["Blue", 222], ["Purple", 270], ["Magenta", 315],
];

const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

function hueOf(r, g, b, max, d) {
  if (d === 0) return 0;
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}
const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const signedHue = (h, c) => { let d = h - c; while (d > 180) d -= 360; while (d < -180) d += 360; return d; };

function bandOf(h) {
  let best = 0, bd = 999;
  for (let i = 0; i < BANDS.length; i++) {
    const d = hueDist(h, BANDS[i][1]);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

/** @param {ImageData} img (ideally ≤ ~600px on the long edge) */
export function measure(img) {
  const { data, width: W, height: H } = img;
  const N = W * H;
  const Y = new Float32Array(N);
  const band = BANDS.map(([name, center]) => ({ name, center, n: 0, sat: 0, light: 0, hueOff: 0, lowSatN: 0, brightN: 0, topN: 0 }));
  let sumR = 0, sumG = 0, sumB = 0, sumLin = 0, sumSat = 0;
  const neutral = { n: 0, br: 0, gm: 0 };
  const snow = { n: 0, br: 0 };
  const sky = { n: 0, y: 0, sat: 0, hue: 0, clip: 0 };
  const hiWarm = { n: 0, v: 0 }, loWarm = { n: 0, v: 0 };
  const rows = { top: [0, 0], mid: [0, 0], bot: [0, 0] };
  const center = [0, 0], surround = [0, 0];
  let colorful = 0;
  // Spatial profiles: 24 row bands (luminance, sky share), 24 column bands, and a 6×4 grid.
  const NB = 24, GX = 6, GY = 4;
  const rowY = new Float64Array(NB), rowSky = new Float64Array(NB), rowN = new Float64Array(NB);
  const colY = new Float64Array(NB), colN = new Float64Array(NB);
  const cell = Array.from({ length: GX * GY }, () => ({ y: 0, warm: 0, sat: 0, sky: 0, n: 0 }));
  // Sky can fill the sides too (looking up at a tree or tower), so classify sky per pixel everywhere.
  const isSky = new Uint8Array(N);
  const nsHist = new Uint32Array(64);
  let nsN = 0, nsSat = 0, nsDark = 0, nsLitY = 0, nsLitN = 0;
  const colNsY = new Float64Array(NB), colNsN = new Float64Array(NB);

  for (let y = 0, i = 0, p = 0; y < H; y++) {
    const fy = y / H;
    const rowKey = fy < 1 / 3 ? "top" : fy < 2 / 3 ? "mid" : "bot";
    for (let x = 0; x < W; x++, i += 4, p++) {
      const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
      const yv = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      Y[p] = yv;
      const sat = max === 0 ? 0 : d / max;
      sumR += r; sumG += g; sumB += b; sumSat += sat;
      sumLin += 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      rows[rowKey][0] += yv; rows[rowKey][1]++;
      const fx = x / W;
      const inCenter = fx > 0.3 && fx < 0.7 && fy > 0.25 && fy < 0.75;
      if (inCenter) { center[0] += yv; center[1]++; } else { surround[0] += yv; surround[1]++; }

      if (sat < 0.12 && yv > 0.4 && yv < 0.96) { neutral.n++; neutral.br += b - r; neutral.gm += g - (r + b) / 2; }
      if (sat < 0.14 && yv > 0.72) { snow.n++; snow.br += b - r; }
      const h = hueOf(r, g, b, max, d);
      // Highlight/shadow warmth, ignoring blue-sky pixels so a clear sky doesn't read as "cool light".
      const skyLike = d > 0.06 && h > 180 && h < 260 && fy < 0.5;
      if (!skyLike) {
        if (yv > 0.6) { hiWarm.n++; hiWarm.v += r - b; }
        if (yv < 0.3 && yv > 0.03) { loWarm.n++; loWarm.v += r - b; }
      }
      if (d > 0.06) {
        colorful++;
        const bi = bandOf(h);
        const B = band[bi];
        B.n++; B.sat += sat; B.light += (max + min) / 2; B.hueOff += signedHue(h, B.center);
        if (sat < 0.3) B.lowSatN++;
        if (yv > 0.65) B.brightN++;
        if (fy < 0.4) B.topN++;
      }
      // Sky: upper half, blue/aqua and reasonably bright, or bright near-white (overcast / cloud).
      const rb = Math.min(NB - 1, Math.floor(fy * NB)), cb = Math.min(NB - 1, Math.floor(fx * NB));
      const ci = Math.min(GY - 1, Math.floor(fy * GY)) * GX + Math.min(GX - 1, Math.floor(fx * GX));
      // Sky is smooth; rippled water and foliage aren't. Compare with the pixel to the left and above.
      const rough = x > 0 && y > 0 ? Math.abs(yv - Y[p - 1]) + Math.abs(yv - Y[p - W]) : 0;
      const skyPix = rough < 0.03 && ((d > 0.06 && h > 190 && h < 255 && yv > 0.25 && sat > 0.22) || (fy < 0.6 && d > 0.06 && h > 180 && h < 260 && yv > 0.3 && sat > 0.1) || (sat < 0.1 && yv > 0.82 && fy < 0.4));
      if (skyPix) isSky[p] = 1;
      else {
        nsN++; nsSat += sat; nsHist[Math.min(63, Math.floor(yv * 64))]++;
        if (yv < 0.08) nsDark++; else { nsLitY += yv; nsLitN++; }
        colNsY[cb] += yv; colNsN[cb]++;
      }
      rowY[rb] += yv; rowN[rb]++; if (skyPix) rowSky[rb]++;
      colY[cb] += yv; colN[cb]++;
      const C = cell[ci]; C.y += yv; C.warm += r - b; C.sat += sat; C.n++; if (skyPix) C.sky++;
      if (fy < 0.5) {
        const isBlue = d > 0.06 && h > 180 && h < 260 && yv > 0.3 && sat > 0.1;
        const isWhiteSky = sat < 0.1 && yv > 0.82 && fy < 0.35;
        if (isBlue || isWhiteSky) {
          sky.n++; sky.y += yv; sky.sat += sat;
          if (isBlue) sky.hue += h; else sky.hue += 222;
          if (yv > 0.97) sky.clip++;
        }
      }
    }
  }

  // Local contrast (mean |Y - 4-neighbour average|) and haze (dark channel over mid-tone blocks).
  let lc = 0, lcN = 0, lcNs = 0, lcNsN = 0;
  const cellLc = new Float64Array(GX * GY), cellLcN = new Float64Array(GX * GY);
  for (let y = 1; y < H - 1; y += 2) {
    for (let x = 1; x < W - 1; x += 2) {
      const p = y * W + x;
      const v = Math.abs(Y[p] - (Y[p - 1] + Y[p + 1] + Y[p - W] + Y[p + W]) / 4);
      lc += v; lcN++;
      if (!isSky[p]) { lcNs += v; lcNsN++; }
      const ci = Math.min(GY - 1, Math.floor((y / H) * GY)) * GX + Math.min(GX - 1, Math.floor((x / W) * GX));
      cellLc[ci] += v; cellLcN[ci]++;
    }
  }
  const BS = 8;
  let dark = 0, darkN = 0;
  // Skip the top 35% (usually sky, which always has a high dark channel).
  for (let by = Math.floor((H * 0.35) / BS) * BS; by + BS <= H; by += BS) {
    for (let bx = 0; bx + BS <= W; bx += BS) {
      let m = 1, ys = 0;
      for (let y = by; y < by + BS; y++) {
        for (let x = bx; x < bx + BS; x++) {
          const i = (y * W + x) * 4;
          m = Math.min(m, data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
          ys += Y[y * W + x];
        }
      }
      ys /= BS * BS;
      if (ys > 0.2 && ys < 0.8) { dark += m; darkN++; }
    }
  }

  const bands = band.map((B) => ({
    name: B.name,
    share: B.n / N,
    sat: B.n ? B.sat / B.n : 0,
    light: B.n ? B.light / B.n : 0,
    hueOffset: B.n ? B.hueOff / B.n : 0,
    lowSatFrac: B.n ? B.lowSatN / B.n : 0,
    brightFrac: B.n ? B.brightN / B.n : 0,
    topFrac: B.n ? B.topN / B.n : 0,
  }));
  const topHalf = Math.max(1, Math.round(N / 2));
  const rowsProfile = Array.from(rowY, (v, i) => ({ y: v / Math.max(1, rowN[i]), sky: rowSky[i] / Math.max(1, rowN[i]) }));
  // Skyline: bottom of the run of mostly-sky rows starting at the top (0..1 from the top; 0 = no sky).
  let skyline = 0;
  for (let i = 0; i < NB && rowsProfile[i].sky > 0.5; i++) skyline = (i + 1) / NB;
  // The ridgeline usually sits a little below the last mostly-sky band.
  if (skyline) { let i = Math.round(skyline * NB); while (i < NB && rowsProfile[i].sky > 0.15) i++; skyline = Math.min(0.9, i / NB); }
  const grid = cell.map((c, i) => ({
    gx: i % GX, gy: Math.floor(i / GX), cx: ((i % GX) + 0.5) / GX, cy: (Math.floor(i / GX) + 0.5) / GY,
    y: c.y / Math.max(1, c.n), warm: c.warm / Math.max(1, c.n), sat: c.sat / Math.max(1, c.n), sky: c.sky / Math.max(1, c.n),
    lc: cellLc[i] / Math.max(1, cellLcN[i]),
  }));
  const nsPct = (q) => { let acc = 0; for (let i = 0; i < 64; i++) { acc += nsHist[i]; if (acc >= nsN * q) return (i + 0.5) / 64; } return 1; };
  const nonSky = nsN > N * 0.05 ? {
    frac: nsN / N, median: nsPct(0.5), p10: nsPct(0.1), p90: nsPct(0.9),
    meanSat: nsSat / nsN, darkFrac: nsDark / nsN, litMean: nsLitN ? nsLitY / nsLitN : 0,
    localContrast: lcNsN ? lcNs / lcNsN : 0,
    // Only trust a column if most of it is land (not sky or clouds).
    cols: Array.from(colNsY, (v, i) => (colNsN[i] > (colN[i] || 1) * 0.6 ? v / colNsN[i] : null)),
  } : null;
  return {
    rowsProfile, skyline, grid, nonSky, skyAnyFrac: 1 - nsN / N,
    colsProfile: Array.from(colY, (v, i) => v / Math.max(1, colN[i])),
    W, H, N,
    meanLinear: sumLin / N,
    meanSat: sumSat / N,
    colorfulFrac: colorful / N,
    gray: { r: sumR / N, g: sumG / N, b: sumB / N },
    neutral: { frac: neutral.n / N, blueMinusRed: neutral.n ? neutral.br / neutral.n : 0, greenMinusMagenta: neutral.n ? neutral.gm / neutral.n : 0 },
    snow: { frac: snow.n / N, blueMinusRed: snow.n ? snow.br / snow.n : 0 },
    sky: {
      fracOfTop: sky.n / topHalf, frac: sky.n / N,
      y: sky.n ? sky.y / sky.n : 0, sat: sky.n ? sky.sat / sky.n : 0, hue: sky.n ? sky.hue / sky.n : 0,
      clip: sky.n ? sky.clip / sky.n : 0,
    },
    warmth: { highlights: hiWarm.n ? hiWarm.v / hiWarm.n : 0, shadows: loWarm.n ? loWarm.v / loWarm.n : 0 },
    rows: { top: rows.top[0] / Math.max(1, rows.top[1]), mid: rows.mid[0] / Math.max(1, rows.mid[1]), bot: rows.bot[0] / Math.max(1, rows.bot[1]) },
    centerVsSurround: center[0] / Math.max(1, center[1]) - surround[0] / Math.max(1, surround[1]),
    localContrast: lcN ? lc / lcN : 0,
    haze: darkN ? dark / darkN : 0,
    hazeBlocks: darkN,
    bands,
  };
}

export function downsampleImageData(canvas, maxEdge = 512) {
  const s = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(canvas.width * s));
  c.height = Math.max(1, Math.round(canvas.height * s));
  const ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  return ctx.getImageData(0, 0, c.width, c.height);
}
