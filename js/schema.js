// JSON schema for Claude's structured output + Lightroom's real slider ranges/defaults.
// Structured outputs don't support numeric min/max, so ranges live here and are enforced in validate.js.

export const RANGES = {
  light: {
    Exposure: { min: -5, max: 5, step: 0.01, def: 0 },
    Contrast: { min: -100, max: 100, step: 1, def: 0 },
    Highlights: { min: -100, max: 100, step: 1, def: 0 },
    Shadows: { min: -100, max: 100, step: 1, def: 0 },
    Whites: { min: -100, max: 100, step: 1, def: 0 },
    Blacks: { min: -100, max: 100, step: 1, def: 0 },
  },
  color: {
    Temp: { min: 2000, max: 50000, step: 50, def: null, unit: "K" }, // absolute Kelvin; no fixed default
    Tint: { min: -150, max: 150, step: 1, def: null },
    Vibrance: { min: -100, max: 100, step: 1, def: 0 },
    Saturation: { min: -100, max: 100, step: 1, def: 0 },
  },
  presence: {
    Texture: { min: -100, max: 100, step: 1, def: 0 },
    Clarity: { min: -100, max: 100, step: 1, def: 0 },
    Dehaze: { min: -100, max: 100, step: 1, def: 0 },
  },
  curve: { min: -100, max: 100, step: 1, def: 0 },
  mixer: { min: -100, max: 100, step: 1, def: 0 },
  grading: {
    hue: { min: 0, max: 359, step: 1 },
    saturation: { min: 0, max: 100, step: 1, def: 0 },
    luminance: { min: -100, max: 100, step: 1, def: 0 },
    blending: { min: 0, max: 100, step: 1, def: 50 },
    balance: { min: -100, max: 100, step: 1, def: 0 },
  },
  sharpening: {
    amount: { min: 0, max: 150, step: 1, def: 40 },
    radius: { min: 0.5, max: 3, step: 0.1, def: 1.0 },
    detail: { min: 0, max: 100, step: 1, def: 25 },
    masking: { min: 0, max: 100, step: 1, def: 0 },
  },
  noise: {
    luminance: { min: 0, max: 100, step: 1, def: 0 },
    detail: { min: 0, max: 100, step: 1, def: 50 },
    contrast: { min: 0, max: 100, step: 1, def: 0 },
    color: { min: 0, max: 100, step: 1, def: 25 },
  },
  denoise: { amount: { min: 0, max: 100, step: 1, def: 50 } },
  vignette: {
    amount: { min: -100, max: 100, step: 1, def: 0 },
    midpoint: { min: 0, max: 100, step: 1, def: 50 },
    feather: { min: 0, max: 100, step: 1, def: 50 },
    roundness: { min: -100, max: 100, step: 1, def: 0 },
    highlights: { min: 0, max: 100, step: 1, def: 0 },
  },
  grain: {
    amount: { min: 0, max: 100, step: 1, def: 0 },
    size: { min: 0, max: 100, step: 1, def: 25 },
    roughness: { min: 0, max: 100, step: 1, def: 50 },
  },
  cropAngle: { min: -45, max: 45, step: 0.1, def: 0 },
  mask: {
    Exposure: { min: -4, max: 4, step: 0.01 },
    _default: { min: -100, max: 100, step: 1 },
  },
};

export const PROFILES = [
  "Adobe Adaptive: Color", "Adobe Color", "Adobe Landscape", "Adobe Neutral", "Adobe Portrait", "Adobe Vivid", "Adobe Standard",
  "Camera Standard", "Camera Neutral", "Camera Vivid", "Camera Clear", "Camera Deep", "Camera Light",
  "Camera Portrait", "Camera Landscape", "Camera Sunset", "Camera Autumn Leaves", "Adobe Monochrome",
];
export const ASPECTS = ["Original (3:2)", "1:1", "4:5", "5:7", "4:3", "16:9", "2:1", "Custom"];
export const MIXER_COLORS = ["Red", "Orange", "Yellow", "Green", "Aqua", "Blue", "Purple", "Magenta"];
export const MASK_TYPES = [
  "Subject", "Sky", "Background", "Objects", "People",
  "Landscape: Mountains", "Landscape: Water", "Landscape: Vegetation", "Landscape: Natural Ground",
  "Landscape: Artificial Ground", "Landscape: Architecture",
  "Linear Gradient", "Radial Gradient", "Brush", "Color Range", "Luminance Range",
];
export const MASK_SLIDERS = ["Exposure", "Contrast", "Highlights", "Shadows", "Whites", "Blacks", "Temp", "Tint", "Hue",
  "Saturation", "Texture", "Clarity", "Dehaze", "Sharpness", "Noise"];

const str = (description) => ({ type: "string", description });
const num = (description) => ({ type: "number", description });
const bool = (description) => ({ type: "boolean", description });
const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const arr = (items, description) => ({ type: "array", items, description });
const sliderList = (names, description) => arr(obj({
  slider: { type: "string", enum: names },
  value: num("Target slider value in Lightroom's own units."),
  why: str("One short sentence: why this change, citing histogram numbers or visible evidence."),
}), description);

export const SCHEMA = obj({
  diagnosis: str("2-3 sentences: what's working and what's holding the photo back."),
  profile: obj({
    name: { type: "string", enum: PROFILES },
    alternative: str("A second profile worth trying, or empty string."),
    why: str("Why this profile."),
  }),
  optics: obj({
    enableLensProfile: bool("Turn on 'Use lens profile' / 'Enable Profile Corrections'."),
    removeChromaticAberration: bool("Turn on 'Remove chromatic aberration'."),
    why: str("Why, referencing the lens."),
  }),
  crop: obj({
    needed: bool("False if the framing should stay as shot."),
    aspectRatio: { type: "string", enum: ASPECTS },
    angle: num("Straighten angle in degrees, -45..45. 0 if level."),
    instructions: str("What to trim and where to place the subject. Empty if not needed."),
    why: str("Why."),
  }),
  light: sliderList(Object.keys(RANGES.light), "Only the Light sliders that should change from 0. Exposure in stops (-5..5), others -100..100."),
  color: sliderList(Object.keys(RANGES.color), "White balance and color. Temp is an absolute Kelvin value for the RAW (2000..50000); Tint -150..150; Vibrance/Saturation -100..100. Include Temp/Tint only if the as-shot white balance should change."),
  presence: sliderList(Object.keys(RANGES.presence), "Texture, Clarity, Dehaze (-100..100). Only the ones that change."),
  toneCurve: obj({
    needed: bool("False if no curve adjustment."),
    mode: { type: "string", enum: ["parametric", "point"] },
    parametric: arr(obj({
      region: { type: "string", enum: ["Highlights", "Lights", "Darks", "Shadows"] },
      value: num("-100..100"),
    }), "Parametric region values (only non-zero). Empty when mode is point."),
    points: arr(obj({ input: num("0..255"), output: num("0..255") }), "RGB point curve, including endpoints. Empty when mode is parametric."),
    description: str("Plain-language description of the curve shape."),
    why: str("Why."),
  }),
  colorMixer: arr(obj({
    color: { type: "string", enum: MIXER_COLORS },
    hue: num("-100..100"), saturation: num("-100..100"), luminance: num("-100..100"),
    why: str("Why."),
  }), "Only the colors that need changing."),
  colorGrading: obj({
    needed: bool("False if no color grading."),
    wheels: arr(obj({
      range: { type: "string", enum: ["Shadows", "Midtones", "Highlights", "Global"] },
      hue: num("0..359 degrees"), saturation: num("0..100"), luminance: num("-100..100"),
    }), "Only the wheels that change."),
    blending: num("0..100, default 50"),
    balance: num("-100..100, default 0"),
    why: str("Why."),
  }),
  masks: arr(obj({
    name: str("Short label, e.g. 'Sky' or 'Elk'."),
    type: { type: "string", enum: MASK_TYPES },
    invert: bool("Invert the mask."),
    instructions: str("Placement or refinement, e.g. 'drag from top edge to the ridgeline', or 'subtract the antlers'. Empty if none."),
    adjustments: arr(obj({ slider: { type: "string", enum: MASK_SLIDERS }, value: num("Exposure -4..4; others -100..100") }), "Only sliders that change."),
    why: str("Why."),
  }), "Local adjustments, in the order to create them. Empty if none."),
  detail: obj({
    sharpening: obj({ amount: num("0..150 (default 40)"), radius: num("0.5..3.0 (default 1.0)"), detail: num("0..100 (default 25)"), masking: num("0..100 (default 0)") }),
    noiseReduction: obj({ luminance: num("0..100 (default 0)"), detail: num("0..100 (default 50)"), contrast: num("0..100 (default 0)"), color: num("0..100 (default 25)") }),
    useDenoise: bool("Recommend AI Denoise instead of manual luminance noise reduction."),
    denoiseAmount: num("0..100 (default 50). Ignored unless useDenoise."),
    why: str("Why, based on ISO, sensor and lens, not on the small preview."),
  }),
  effects: obj({
    vignette: obj({ amount: num("-100..100"), midpoint: num("0..100 (50)"), feather: num("0..100 (50)"), roundness: num("-100..100 (0)"), highlights: num("0..100 (0)") }),
    grain: obj({ amount: num("0..100"), size: num("0..100 (25)"), roughness: num("0..100 (50)") }),
    why: str("Why, or empty if nothing changes."),
  }),
  extraNotes: str("Anything else worth doing (spot removal, Upright, Point Color, Lens Blur). Empty if none."),
});
