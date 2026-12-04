// Single place for model and pricing settings.
export const MODEL = "claude-opus-5-5";
// USD per million tokens for MODEL (input, output, cache read). Thinking tokens bill as output.
export const PRICING = { input: 4.0, output: 20.0, cacheRead: 0.2, cacheWrite: 5.0 };
// Reasoning depth: low | medium | high | xhigh | max. Opus 5.5 defaults to medium; set explicitly.
export const EFFORT = "high";
export const MAX_TOKENS = 32000;
// Server-side refusal fallback (beta). If the main model declines, the API re-runs on a fallback model.
export const USE_REFUSAL_FALLBACK = true;

export const MAX_EDGE = 1568;
export const JPEG_QUALITY = 0.9;

export const STYLES = ["Natural", "Moody", "Bright & Airy", "Film", "Editorial"];
export const LR_VERSIONS = { cloud: "Lightroom", classic: "Lightroom Classic" };
