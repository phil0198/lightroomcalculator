// Sun position from the capture time, all computed locally (the time is never sent anywhere).
// Location isn't read from the photo (GPS is deliberately ignored), so we assume Colorado-ish
// latitude and a longitude from the time zone. That's accurate to roughly ±30 minutes of sun time,
// which is enough to tell golden hour from midday.

const rad = Math.PI / 180;

/** Solar elevation in degrees for a UTC Date at lat/lon (simplified NOAA formula). */
export function solarElevation(dateUtc, lat, lon) {
  const d = (dateUtc.getTime() - Date.UTC(2000, 0, 1, 12)) / 86400000;
  const g = (357.529 + 0.98560028 * d) * rad;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / rad;
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const lst = gmst * 15 + lon;
  const H = (lst - ra) * rad;
  const el = Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(H));
  return el / rad;
}

export const DEFAULT_LAT = 39.0; // central Colorado

/**
 * @param {{year:number,month:number,day:number,hour:number,minute:number,offsetMin:number|null}} t local capture time
 * @returns {{elevation:number, light:string, label:string}|null}
 */
export function lightAt(t, lat = DEFAULT_LAT) {
  if (!t || t.offsetMin === null || t.offsetMin === undefined) return null;
  const utc = new Date(Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute) - t.offsetMin * 60000);
  // Mountain time (−7 / −6 with DST) → Colorado's longitude; elsewhere, the time zone's center.
  const offH = t.offsetMin / 60;
  const lon = offH === -7 || offH === -6 ? -105.5 : offH * 15;
  const elevation = solarElevation(utc, lat, lon);
  let light, label;
  if (elevation < -6) { light = "night"; label = "after dark"; }
  else if (elevation < -1) { light = "blue"; label = "blue hour"; }
  else if (elevation < 6) { light = "golden"; label = "golden hour"; }
  else if (elevation < 15) { light = "low"; label = "low, warm sun"; }
  else if (elevation < 45) { light = "day"; label = "daylight"; }
  else { light = "high"; label = "high midday sun"; }
  return { elevation: Math.round(elevation), light, label };
}
