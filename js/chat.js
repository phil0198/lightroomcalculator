// Free mode: build a prompt to paste into a Claude.ai chat, and parse the reply that comes back.
import { buildSystemPrompt } from "./prompt.js";
import { PROFILES, ASPECTS, MIXER_COLORS, MASK_TYPES, MASK_SLIDERS, RANGES } from "./schema.js";

const TEMPLATE = {
  diagnosis: "2-3 sentences: what's working and what's holding the photo back.",
  profile: { name: "Adobe Landscape", alternative: "Camera Standard", why: "..." },
  optics: { enableLensProfile: true, removeChromaticAberration: true, why: "..." },
  crop: { needed: true, aspectRatio: "Original (3:2)", angle: 0.4, instructions: "What to trim, where the subject goes.", why: "..." },
  light: [{ slider: "Highlights", value: -40, why: "..." }],
  color: [{ slider: "Temp", value: 5400, why: "..." }, { slider: "Vibrance", value: 10, why: "..." }],
  presence: [{ slider: "Texture", value: 8, why: "..." }],
  toneCurve: { needed: false, mode: "parametric", parametric: [{ region: "Darks", value: -5 }], points: [], description: "", why: "" },
  colorMixer: [{ color: "Blue", hue: 0, saturation: -10, luminance: -5, why: "..." }],
  colorGrading: { needed: false, wheels: [{ range: "Highlights", hue: 45, saturation: 8, luminance: 0 }], blending: 50, balance: 0, why: "" },
  masks: [{ name: "Sky", type: "Sky", invert: false, instructions: "", adjustments: [{ slider: "Exposure", value: -0.3 }, { slider: "Dehaze", value: 10 }], why: "..." }],
  detail: {
    sharpening: { amount: 40, radius: 1.0, detail: 25, masking: 30 },
    noiseReduction: { luminance: 0, detail: 50, contrast: 0, color: 25 },
    useDenoise: false, denoiseAmount: 50, why: "...",
  },
  effects: { vignette: { amount: 0, midpoint: 50, feather: 50, roundness: 0, highlights: 0 }, grain: { amount: 0, size: 25, roughness: 50 }, why: "" },
  extraNotes: "",
};

/** One message for Claude.ai: instructions + photo data + the exact reply format. */
export function buildChatPrompt(lrVersion, userText) {
  return `${buildSystemPrompt(lrVersion)}

---

The attached image is the photo. Here is the measured data:

${userText}

---

REPLY FORMAT: Reply with ONLY one JSON object in a \`\`\`json code block, no other text, using exactly this structure (the values below are only examples):

\`\`\`json
${JSON.stringify(TEMPLATE, null, 1)}
\`\`\`

Rules for the JSON:
- light sliders: ${Object.keys(RANGES.light).join(", ")} (Exposure in stops -5..5, others -100..100).
- color sliders: Temp (absolute Kelvin for the RAW, include only if white balance should change), Tint (-150..150), Vibrance, Saturation.
- presence sliders: ${Object.keys(RANGES.presence).join(", ")}.
- Leave out sliders that stay at 0. Arrays may be empty. Set "needed": false for crop / toneCurve / colorGrading when unchanged.
- profile.name must be one of: ${PROFILES.join(" | ")}.
- crop.aspectRatio one of: ${ASPECTS.join(" | ")}.
- colorMixer colors: ${MIXER_COLORS.join(", ")}. toneCurve.mode: "parametric" (regions Highlights, Lights, Darks, Shadows) or "point" (points with input/output 0..255).
- mask types: ${MASK_TYPES.join(" | ")}. Mask sliders: ${MASK_SLIDERS.join(", ")} (Exposure -4..4, others -100..100).
- detail and effects: give full values; the defaults shown (sharpening 40/1.0/25/0, noise 0/50/0/25, vignette 0, grain 0) mean "no change".`;
}

/**
 * Pull the JSON object out of whatever was pasted (code fences, extra prose, smart quotes).
 * @returns {object}
 */
export function parseChatReply(text) {
  if (!text || !text.trim()) throw new Error("Paste Claude's reply first.");
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const start = t.indexOf("{"), end = t.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Couldn't find the JSON in that reply. Make sure you copied Claude's whole answer (the copy button under its reply works well).");
  t = t.slice(start, end + 1);
  const attempts = [
    t,
    t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'"),
    t.replace(/[“”]/g, '"').replace(/,\s*([}\]])/g, "$1").replace(/:\s*\+(\d)/g, ": $1"),
  ];
  for (const a of attempts) {
    try { return JSON.parse(a); } catch { /* try next */ }
  }
  throw new Error("That reply isn't valid JSON. Ask Claude: \"Please resend only the JSON\" and paste again.");
}
