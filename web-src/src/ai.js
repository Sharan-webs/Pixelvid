import { http } from "./native.js";
import { DEFAULT_MODELS } from "./config.js";

const PROVIDERS = {
  mistral: { url: "https://api.mistral.ai/v1/chat/completions" },
  cerebras: { url: "https://api.cerebras.ai/v1/chat/completions" },
};

// Providers that just hit a limit or rejected the key sit out for a while.
const cooldown = { mistral: 0, cerebras: 0 };

export class AiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function usable(api, name) {
  if (!api[name + "Key"]) return false;
  if (api[name + "Paused"]) return false;
  return true;
}

/** True when at least one model can currently be used. */
export function anyModelAvailable(api) {
  return usable(api, "mistral") || usable(api, "cerebras");
}

function buildBody(name, model, messages, maxTokens) {
  const body = { model, messages, temperature: 0.7 };
  if (name === "cerebras") {
    body.max_completion_tokens = maxTokens;
    if (/gpt-oss/i.test(model)) body.reasoning_effort = "low";
  } else {
    body.max_tokens = maxTokens;
  }
  return body;
}

async function callOne(name, api, messages, maxTokens) {
  const model = api[name + "Model"] || DEFAULT_MODELS[name];
  const res = await http(
    PROVIDERS[name].url,
    { "Content-Type": "application/json", Authorization: "Bearer " + api[name + "Key"] },
    JSON.stringify(buildBody(name, model, messages, maxTokens))
  );
  if (res.status < 200 || res.status >= 300) {
    if (res.status === 429) cooldown[name] = Date.now() + 60 * 1000;
    else if (res.status === 401 || res.status === 403) cooldown[name] = Date.now() + 5 * 60 * 1000;
    else cooldown[name] = Date.now() + 15 * 1000;
    let detail = "";
    try {
      const j = JSON.parse(res.text);
      detail = j.message || (j.error && (j.error.message || j.error)) || "";
    } catch (e) {
      detail = res.text.slice(0, 120);
    }
    throw new AiError("http_" + res.status, `${name} ${res.status}: ${String(detail).slice(0, 160)}`);
  }
  let data;
  try {
    data = JSON.parse(res.text);
  } catch (e) {
    throw new AiError("bad_json", `${name} returned an unreadable reply`);
  }
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text || !String(text).trim()) throw new AiError("empty", `${name} returned an empty reply`);
  const tokens = (data.usage && data.usage.total_tokens) || Math.ceil((JSON.stringify(messages).length + text.length) / 4);
  return { text: String(text), tokens, provider: name };
}

/**
 * Tries Mistral first. If it is paused, has no key, is cooling down after a limit
 * error, or fails, the same request goes to Cerebras automatically.
 */
export async function complete(api, messages, { maxTokens = 4096, onError } = {}) {
  const order = [];
  for (const name of ["mistral", "cerebras"]) {
    if (usable(api, name)) order.push(name);
  }
  if (!order.length) throw new AiError("no_model", "No AI model is available");
  const ready = order.filter((n) => Date.now() >= cooldown[n]);
  // If everything is cooling down, still try them rather than giving up.
  const list = ready.length ? ready : order;
  let last;
  for (const name of list) {
    try {
      return await callOne(name, api, messages, maxTokens);
    } catch (e) {
      last = e;
      if (onError) onError(e);
    }
  }
  throw new AiError("all_failed", last ? last.message : "All models failed");
}
