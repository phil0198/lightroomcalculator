// Settings persisted in this browser's localStorage only.
const KEY = "lrcalc.apiKey";
const PREFS = "lrcalc.prefs";

export function getApiKey() { return localStorage.getItem(KEY) || ""; }
export function setApiKey(k) {
  if (k) localStorage.setItem(KEY, k.trim());
  else localStorage.removeItem(KEY);
}
export function getPrefs() {
  try { return { lrVersion: "cloud", style: "Natural", engine: "auto", ...JSON.parse(localStorage.getItem(PREFS) || "{}") }; }
  catch { return { lrVersion: "cloud", style: "Natural", engine: "auto" }; }
}
export function setPrefs(p) { localStorage.setItem(PREFS, JSON.stringify({ ...getPrefs(), ...p })); }
