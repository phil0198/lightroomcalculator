// Typical optical behavior of common E-mount lenses, used to make Optics/Detail advice specific.
// Values are typical-copy tendencies from reviews and Adobe's lens-profile behavior, not lab data.
// vig = vignetting wide open in stops (at the wide end for zooms); ca = lateral color; loca = purple/green
// fringing on out-of-focus edges wide open; soft = corners soft wide open; profile = Adobe ships a profile.

const L = (re, name, o) => ({ re, name, profile: true, vig: 1, ca: "low", loca: false, soft: false, ...o });

export const LENSES = [
  // Sony zooms
  L(/FE 28-70mm F3\.5-5\.6 OSS/, "Sony FE 28-70mm kit zoom", { vig: 1.5, ca: "moderate", soft: true, dist: "noticeable barrel distortion at 28mm", note: "Corners soften wide open, especially at 70mm; stopping down to f/8 helps." }),
  L(/FE 24-105mm F4 G OSS/, "Sony FE 24-105mm F4 G", { vig: 1.5, dist: "strong barrel distortion at 24mm, pincushion at 105mm" }),
  L(/FE 24-70mm F2\.8 GM II/, "Sony FE 24-70mm F2.8 GM II", { vig: 1.3 }),
  L(/FE 24-70mm F2\.8 GM/, "Sony FE 24-70mm F2.8 GM", { vig: 1.7, loca: true }),
  L(/FE 24-70mm F4 ZA/, "Sony FE 24-70mm F4 ZA", { vig: 1.5, ca: "moderate", soft: true }),
  L(/FE 24-240mm/, "Sony FE 24-240mm", { vig: 1.8, ca: "moderate", soft: true, dist: "strong distortion at both ends" }),
  L(/FE 16-35mm F4/, "Sony FE 16-35mm F4", { vig: 2, ca: "moderate", dist: "barrel distortion at 16mm" }),
  L(/FE 16-35mm F2\.8 GM/, "Sony FE 16-35mm F2.8 GM", { vig: 2, loca: true }),
  L(/FE 12-24mm/, "Sony FE 12-24mm", { vig: 2.3, ca: "moderate" }),
  L(/FE 20-70mm F4 G/, "Sony FE 20-70mm F4 G", { vig: 1.5 }),
  L(/FE 70-200mm F4/, "Sony FE 70-200mm F4", { vig: 0.8 }),
  L(/FE 70-200mm F2\.8 GM/, "Sony FE 70-200mm F2.8 GM", { vig: 1, loca: true }),
  L(/FE 70-300mm/, "Sony FE 70-300mm", { vig: 0.8, soft: true, note: "Softer at 300mm wide open; Texture and Sharpening help." }),
  L(/FE 100-400mm F4\.5-5\.6 GM/, "Sony FE 100-400mm GM", { vig: 0.8 }),
  L(/FE 200-600mm/, "Sony FE 200-600mm G", { vig: 0.7, soft: true, note: "Slightly soft at 600mm wide open; long-distance heat shimmer also costs detail." }),
  L(/FE 400-800mm/, "Sony FE 400-800mm G", { vig: 0.8, soft: true }),
  // Sony primes (fast primes: strong vignetting and fringing wide open)
  L(/FE 85mm F1\.8/, "Sony FE 85mm F1.8", { vig: 1.8, loca: true }),
  L(/FE 85mm F1\.4 GM/, "Sony FE 85mm F1.4 GM", { vig: 2, loca: true }),
  L(/FE 50mm F1\.8/, "Sony FE 50mm F1.8", { vig: 2, loca: true, soft: true }),
  L(/FE 55mm F1\.8/, "Sony FE 55mm F1.8 ZA", { vig: 1.5, loca: true }),
  L(/FE 35mm F1\.8/, "Sony FE 35mm F1.8", { vig: 2, loca: true }),
  L(/FE 24mm F1\.4 GM/, "Sony FE 24mm F1.4 GM", { vig: 2.3, loca: true }),
  L(/FE 20mm F1\.8 G/, "Sony FE 20mm F1.8 G", { vig: 2.3, loca: true }),
  L(/FE 135mm F1\.8 GM/, "Sony FE 135mm F1.8 GM", { vig: 1.3, loca: true }),
  L(/FE 90mm F2\.8 Macro/, "Sony FE 90mm Macro", { vig: 1 }),
  // Tamron
  L(/28-75mm F2\.8 Di III VXD G2|A063/, "Tamron 28-75mm G2", { vig: 1.8, loca: true }),
  L(/28-75mm F2\.8 Di III RXD|A036/, "Tamron 28-75mm (A036)", { vig: 1.8, loca: true, soft: true }),
  L(/17-28mm F2\.8|A046/, "Tamron 17-28mm", { vig: 2.2, ca: "moderate" }),
  L(/70-180mm F2\.8|A056|A065/, "Tamron 70-180mm", { vig: 1.2, loca: true }),
  L(/150-500mm|A057/, "Tamron 150-500mm", { vig: 0.8, soft: true }),
  L(/28-200mm|A071/, "Tamron 28-200mm", { vig: 1.8, ca: "moderate", soft: true }),
  L(/50-400mm|A067/, "Tamron 50-400mm", { vig: 1, soft: true }),
  // Sigma
  L(/24-70mm F2\.8 DG DN/, "Sigma 24-70mm F2.8 DG DN Art", { vig: 1.8, loca: true }),
  L(/14-24mm F2\.8 DG DN/, "Sigma 14-24mm F2.8 Art", { vig: 2.3, ca: "moderate" }),
  L(/100-400mm F5-6\.3 DG DN/, "Sigma 100-400mm Contemporary", { vig: 0.8, soft: true }),
  L(/150-600mm F5-6\.3 DG DN/, "Sigma 150-600mm Sports", { vig: 0.8, soft: true }),
  L(/60-600mm F4\.5-6\.3 DG DN/, "Sigma 60-600mm Sports", { vig: 1, soft: true }),
  L(/(35|50|85|24)mm F1\.[24] DG DN/, "Sigma fast Art prime", { vig: 2, loca: true }),
  L(/(24|35|65|90)mm F2 DG DN/, "Sigma I-series prime", { vig: 1.5 }),
  L(/16-28mm F2\.8 DG DN/, "Sigma 16-28mm Contemporary", { vig: 2, ca: "moderate" }),
  // Samyang / Rokinon
  L(/AF (24|35|45|75|18)mm F(1\.8|2\.8)/, "Samyang AF prime", { vig: 1.8, ca: "moderate", loca: true }),
  L(/AF (14|35|50|85)mm F1\.4/, "Samyang AF f/1.4 prime", { vig: 2.3, ca: "moderate", loca: true, soft: true }),
];

/** Max aperture available at this focal length (linear between the lens spec's wide and tele values). */
export function maxApertureAt(spec, focal) {
  if (!spec || !focal) return null;
  const [minF, maxF, minA, maxA] = spec;
  if (!minA) return null;
  if (!maxF || maxF === minF || !maxA) return minA;
  const t = Math.min(1, Math.max(0, (focal - minF) / (maxF - minF)));
  return minA + (maxA - minA) * t;
}

/**
 * @returns {{name:string, profile:boolean, vig:number, ca:string, loca:boolean, soft:boolean, dist?:string, note?:string,
 *            known:boolean, wideOpen:boolean, maxAperture:number|null, fast:boolean}}
 */
export function lensInfo(exif) {
  const model = exif.lens || "";
  const hit = exif.lensKnown ? LENSES.find((l) => l.re.test(model)) : null;
  const maxAperture = maxApertureAt(exif.lensSpecNums, exif.focalLength);
  const wideOpen = !!(maxAperture && exif.fNumber && exif.fNumber <= maxAperture * 1.06 + 0.05);
  const fast = !!(maxAperture && maxAperture <= 2.0);
  if (hit) return { ...hit, known: true, wideOpen, maxAperture, fast };
  // Unknown lens: infer from aperture and focal length.
  return {
    name: exif.lensKnown ? model : "unidentified lens", profile: !!exif.lensKnown, known: false,
    vig: fast ? 2 : (exif.focalLength || 50) <= 24 ? 1.8 : 1, ca: "moderate", loca: fast, soft: false,
    wideOpen, maxAperture, fast,
  };
}
