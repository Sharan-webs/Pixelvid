import { http } from "./native.js";
import { DEFAULT_MODELS } from "./config.js";

const URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

// A model that just hit a limit or rejected the key sits out for a while.
const cooldown = {};

export class AiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function usable(api) {
  return !!api.geminiKey && !api.geminiPaused;
}

/** True when the Gemini key is set and not paused. */
export function anyModelAvailable(api) {
  return usable(api);
}

function modelList(api) {
  const list = [api.geminiModel || DEFAULT_MODELS[0], api.geminiModel2 || DEFAULT_MODELS[1], api.geminiModel3 || DEFAULT_MODELS[2]];
  return list.filter((m, i) => m && list.indexOf(m) === i);
}

async function callOne(model, api, messages, maxTokens) {
  const res = await http(
    URL,
    { "Content-Type": "application/json", Authorization: "Bearer " + api.geminiKey },
    JSON.stringify({ model, messages, temperature: 0.7, max_tokens: maxTokens })
  );
  if (res.status < 200 || res.status >= 300) {
    let detail = "";
    try {
      let j = JSON.parse(res.text);
      if (Array.isArray(j)) j = j[0] || {};
      detail = (j.error && (j.error.message || j.error)) || j.message || "";
    } catch (e) {
      detail = res.text.slice(0, 160);
    }
    const d = String(detail);
    if (res.status === 429) cooldown[model] = Date.now() + (/per.?day|daily/i.test(d) ? 30 * 60 * 1000 : 60 * 1000);
    else if (res.status === 401 || res.status === 403) cooldown[model] = Date.now() + 5 * 60 * 1000;
    else cooldown[model] = Date.now() + 15 * 1000;
    throw new AiError("http_" + res.status, `gemini ${res.status} (${model}): ${d.slice(0, 160)}`);
  }
  let data;
  try {
    data = JSON.parse(res.text);
  } catch (e) {
    throw new AiError("bad_json", "gemini returned an unreadable reply");
  }
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text || !String(text).trim()) throw new AiError("empty", "gemini returned an empty reply");
  const tokens = (data.usage && data.usage.total_tokens) || Math.ceil((JSON.stringify(messages).length + text.length) / 4);
  return { text: String(text), tokens, provider: "gemini", model };
}

/**
 * Tries the first Gemini model. If it hits its limit or fails, the same request goes
 * to the next model (Gemini counts free limits per model).
 */
export async function complete(api, messages, { maxTokens = 4096, onError } = {}) {
  if (!usable(api)) throw new AiError("no_model", "No AI model is available");
  const all = modelList(api);
  const ready = all.filter((m) => Date.now() >= (cooldown[m] || 0));
  // If every model is cooling down, still try them rather than giving up.
  const list = ready.length ? ready : all;
  let last;
  for (const model of list) {
    try {
      return await callOne(model, api, messages, maxTokens);
    } catch (e) {
      last = e;
      if (onError) onError(e);
    }
  }
  throw new AiError("all_failed", last ? last.message : "All models failed");
}
