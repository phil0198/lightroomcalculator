// Claude API call, straight from the browser with the official SDK (vendored, no CDN).
import Anthropic from "../vendor/anthropic-sdk.mjs";
import { MODEL, PRICING, EFFORT, MAX_TOKENS, USE_REFUSAL_FALLBACK } from "./config.js";
import { SCHEMA } from "./schema.js";

export class AnalysisError extends Error {
  constructor(message, kind) { super(message); this.kind = kind; }
}

export function estimateCost(usage) {
  if (!usage) return null;
  const inTok = usage.input_tokens || 0;
  const outTok = usage.output_tokens || 0;
  const cr = usage.cache_read_input_tokens || 0;
  const cw = usage.cache_creation_input_tokens || 0;
  const usd = (inTok * PRICING.input + outTok * PRICING.output + cr * PRICING.cacheRead + cw * PRICING.cacheWrite) / 1e6;
  return { usd, inputTokens: inTok + cr + cw, outputTokens: outTok };
}

/**
 * @param {{apiKey:string, system:string, userText:string, imageBase64:string, onProgress?:(s:string)=>void, signal?:AbortSignal,
 *          followUps?:Array<{previous:string, feedback:string}>}} p  followUps: earlier answers + the feedback on each (refinement)
 */
export async function analyzePhoto({ apiKey, system, userText, imageBase64, onProgress, signal, followUps = [] }) {
  if (!apiKey) throw new AnalysisError("Add your Anthropic API key in Settings first.", "no-key");
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });

  const params = {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    thinking: { type: "adaptive" },
    output_config: { effort: EFFORT, format: { type: "json_schema", schema: SCHEMA } },
    system,
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: imageBase64 } },
        { type: "text", text: userText },
      ],
    }],
  };
  for (const f of followUps) {
    params.messages.push({ role: "assistant", content: f.previous });
    params.messages.push({ role: "user", content: `Feedback on these recommendations: "${f.feedback}". Revise them to address it, keeping everything that was already right. Return the complete set of edits again.` });
  }
  if (USE_REFUSAL_FALLBACK) {
    params.betas = ["server-side-fallback-2026-07-01"];
    params.fallbacks = "default";
  }

  let message;
  try {
    const stream = USE_REFUSAL_FALLBACK
      ? client.beta.messages.stream(params, { signal })
      : client.messages.stream(params, { signal });
    let chars = 0;
    let announced = false;
    stream.on("streamEvent", (ev) => {
      if (!announced && ev.type === "content_block_start" && ev.content_block?.type === "thinking") {
        onProgress?.("Claude is studying the photo…");
        announced = true;
      }
    });
    stream.on("text", (delta) => {
      chars += delta.length;
      onProgress?.(`Writing recommendations… ${Math.round(chars / 100) / 10}k characters`);
    });
    message = await stream.finalMessage();
  } catch (e) {
    throw mapError(e);
  }

  if (message.stop_reason === "refusal") {
    throw new AnalysisError("Claude declined to analyze this image. Try another photo.", "refusal");
  }
  if (message.stop_reason === "max_tokens") {
    throw new AnalysisError("The response was cut off before it finished. Try again.", "truncated");
  }

  // With fallbacks, use the text that follows the last fallback switch point.
  const blocks = message.content || [];
  let start = 0;
  blocks.forEach((b, i) => { if (b.type === "fallback") start = i + 1; });
  const text = blocks.slice(start).filter((b) => b.type === "text").map((b) => b.text).join("");
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AnalysisError("Claude's response wasn't valid JSON. Try again.", "bad-json");
  }
  const fallbackUsed = (message.usage?.iterations || []).some((it) => it.type === "fallback_message") || start > 0;
  return { raw, usage: message.usage, cost: estimateCost(message.usage), model: message.model || MODEL, fallbackUsed };
}

function mapError(e) {
  if (e?.name === "AbortError" || e instanceof Anthropic.APIUserAbortError) return new AnalysisError("Analysis cancelled.", "aborted");
  if (e instanceof Anthropic.AuthenticationError) return new AnalysisError("Your API key was rejected (401). Check it in Settings. It should start with \"sk-ant-\".", "bad-key");
  if (e instanceof Anthropic.PermissionDeniedError) return new AnalysisError("This API key doesn't have permission to use the model (403).", "permission");
  if (e instanceof Anthropic.RateLimitError) return new AnalysisError("Rate limited by the API (429). Wait a minute and try again.", "rate-limit");
  if (e instanceof Anthropic.BadRequestError) {
    const msg = e.error?.error?.message || e.message || "";
    if (/credit balance/i.test(msg)) return new AnalysisError("Your Anthropic account is out of credits. Add credits in the Claude Console.", "credits");
    return new AnalysisError(`The API rejected the request (400): ${msg}`, "bad-request");
  }
  if (e instanceof Anthropic.InternalServerError || e?.status === 529) return new AnalysisError("The Anthropic API is overloaded or having trouble right now. Try again in a minute.", "server");
  if (e instanceof Anthropic.APIConnectionError) return new AnalysisError("Couldn't reach the Anthropic API. Check your internet connection.", "network");
  if (e instanceof Anthropic.APIError) return new AnalysisError(`API error${e.status ? ` (${e.status})` : ""}: ${e.message}`, "api");
  return new AnalysisError(e?.message || String(e), "unknown");
}
