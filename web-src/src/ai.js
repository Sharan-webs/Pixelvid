import { http } from "./native.js";
import { DEFAULT_MODELS } from "./config.js";

const URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

// A model that just hit a limit or rejected the key sits out for a while.
const cooldown = {};

// ---- the person's own API (Settings > AI > Custom API). All four speak the same chat format.
// Every provider has built-in models, tried in this order; a model that is gone or limited is skipped for a while.
// [model id, the most it may write in one reply]. Free plans and limits were checked on 29 Dec 2026 (Groq retired llama-3.1-8b-instant and llama-3.3-70b-versatile in Aug 2026) and change often.
export const PROVIDERS = {
  groq: {
    name: "Groq", url: "https://api.groq.com/openai/v1/chat/completions", hint: "gsk_...", site: "console.groq.com/keys",
    sub: "Free models built in",
    note: "Groq's free plan has small limits, so long videos may need a paid plan.",
    models: [["openai/gpt-oss-120b", 65000], ["openai/gpt-oss-20b", 65000], ["qwen/qwen3.8-27b", 16000]],
  },
  gemini: {
    name: "Gemini", url: URL, hint: "AIza...", site: "aistudio.google.com/apikey",
    sub: "Free models built in",
    note: "Google's free plan counts limits for each model, so the app switches between them.",
    models: [...DEFAULT_MODELS, "gemini-2.5-flash", "gemini-2.5-flash-lite"].map((m) => [m, 60000]),
  },
  openai: {
    name: "GPT", url: "https://api.openai.com/v1/chat/completions", hint: "sk-...", site: "platform.openai.com/api-keys", openai: true,
    sub: "No free plan",
    note: "OpenAI has no free API plan. Usage is charged to your OpenAI account, and the cheapest model is tried first.",
    models: [["gpt-6-luna", 60000], ["gpt-4.1-mini", 32000], ["gpt-4o-mini", 16000], ["gpt-6.1-terra", 60000]],
  },
  openrouter: {
    name: "OpenRouter", url: "https://openrouter.ai/api/v1/chat/completions", hint: "sk-or-...", site: "openrouter.ai/keys",
    sub: "Free models built in",
    note: "Free models allow about 50 requests a day, or about 1000 a day after adding $10 of credit.",
    headers: { "X-Title": "PixelX Motion Lab" },
    models: [["nvidia/nemotron-3-ultra-550b-a55b:free", 16000], ["z-ai/glm-5.3:free", 16000], ["google/gemma-4-31b-it:free", 16000], ["google/gemma-4-26b-a4b-it:free", 16000], ["nvidia/nemotron-3.5-lightning:free", 16000], ["prime-intellect/intellect-4:free", 16000], ["openrouter/free", 16000]],
  },
};
let custom = null; // { prov, key } while the person uses their own API
export const setCustom = (c) => { custom = c && c.key && PROVIDERS[c.prov] ? { prov: c.prov, key: c.key } : null; };
export const customActive = () => custom;

const headersFor = (P, key) => ({ "Content-Type": "application/json", Authorization: "Bearer " + key, ...(P.headers || {}) });
const bodyFor = (P, model, messages, max) =>
  JSON.stringify(P.openai ? { model, messages, max_completion_tokens: max } : { model, messages, temperature: 0.7, max_tokens: max });

/** What the next request goes to: the person's own API, or the app's built-in Gemini. */
function target(api) {
  if (custom) { const P = PROVIDERS[custom.prov]; return { id: "custom:" + custom.prov, label: P.name, P, key: custom.key, models: P.models }; }
  return { id: "gemini", label: "gemini", P: { url: URL }, key: api.geminiKey, models: modelList(api).map((m) => [m, 1e9]) };
}

/** Checks a pasted key with one tiny request. { ok:false, msg } only when the provider clearly refuses it. */
export async function testKey(prov, key) {
  const P = PROVIDERS[prov];
  if (!P) return { ok: false, msg: "Unknown provider." };
  for (const [model] of P.models.slice(0, 3)) {
    const res = await http(P.url, headersFor(P, key), bodyFor(P, model, [{ role: "user", content: "Say OK" }], 16));
    if (res.status >= 200 && res.status < 300) return { ok: true };
    if (res.status === 429) return { ok: true, limited: true };
    if (res.status === 401 || res.status === 403 || /api key not valid|invalid api key|incorrect api key|invalid_api_key|unauthorized/i.test(String(res.text))) return { ok: false, msg: "That key was not accepted. Please check it and try again." };
  }
  return { ok: true, unchecked: true }; // offline or models busy: keep the key, the first real use will show any problem
}

export class AiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function usable(api) {
  return !!custom || (!!api.geminiKey && !api.geminiPaused);
}

/** True when the Gemini key is set and not paused. */
export function anyModelAvailable(api) {
  return usable(api);
}

function modelList(api) {
  const list = [api.geminiModel || DEFAULT_MODELS[0], api.geminiModel2 || DEFAULT_MODELS[1], api.geminiModel3 || DEFAULT_MODELS[2]];
  return list.filter((m, i) => m && list.indexOf(m) === i);
}

async function callOne(T, entry, api, messages, maxTokens) {
  const [model, cap] = entry;
  const ck = T.id + ":" + model;
  const res = await http(T.P.url, headersFor(T.P, T.key), bodyFor(T.P, model, messages, Math.min(maxTokens, cap)));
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
    if (res.status === 429) cooldown[ck] = Date.now() + (/per.?day|daily/i.test(d) ? 30 * 60 * 1000 : 60 * 1000);
    else if (res.status === 401 || res.status === 403) cooldown[ck] = Date.now() + 5 * 60 * 1000;
    else if (res.status === 404) cooldown[ck] = Date.now() + 24 * 60 * 60 * 1000; // this provider no longer has that model
    else cooldown[ck] = Date.now() + 15 * 1000;
    throw new AiError("http_" + res.status, `${T.label} ${res.status} (${model}): ${d.slice(0, 160)}`);
  }
  let data;
  try {
    data = JSON.parse(res.text);
  } catch (e) {
    throw new AiError("bad_json", T.label + " returned an unreadable reply");
  }
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text || !String(text).trim()) throw new AiError("empty", T.label + " returned an empty reply");
  const tokens = (data.usage && data.usage.total_tokens) || Math.ceil((JSON.stringify(messages).length + text.length) / 4);
  return { text: String(text), tokens, provider: custom ? "custom" : "gemini", model };
}

/**
 * Tries the first Gemini model. If it hits its limit or fails, the same request goes
 * to the next model (Gemini counts free limits per model).
 */
export async function complete(api, messages, { maxTokens = 4096, onError } = {}) {
  if (!usable(api)) throw new AiError("no_model", "No AI model is available");
  const T = target(api);
  const all = T.models;
  const ready = all.filter((m) => Date.now() >= (cooldown[T.id + ":" + m[0]] || 0));
  // If every model is cooling down, still try them rather than giving up.
  const list = ready.length ? ready : all;
  let last;
  for (const entry of list) {
    try {
      return await callOne(T, entry, api, messages, maxTokens);
    } catch (e) {
      last = e;
      if (onError) onError(e);
      if (custom && (e.code === "http_401" || e.code === "http_403")) break; // a refused key will not work on the next model either
    }
  }
  throw new AiError("all_failed", last ? last.message : "All models failed");
}
