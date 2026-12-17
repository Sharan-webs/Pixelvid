import { APP_NAME } from "./config.js";

// Appended to the person's message when they pick a mode in the app.
export const MODE_HINT = {
  image: '\n\n[The person chose Image mode: intent must be "image".]',
  video: '\n\n[The person chose Video mode: intent must be "video".]',
};

export function parseScene(reply) {
  reply = String(reply).replace(/<plan>[\s\S]*?(?:<\/plan>|$)/i, "").trim();
  const m = /<scene\b([^>]*)>([\s\S]*?)<\/scene>/i.exec(reply);
  let attrs = "";
  let code = "";
  let text = reply;
  if (m) {
    attrs = m[1];
    code = m[2];
    text = reply.slice(0, m.index) + reply.slice(m.index + m[0].length);
  } else {
    // Lenient: a lone fenced JS block that returns an update function.
    const f = /```(?:js|javascript)?\s*\n([\s\S]*?)```/i.exec(reply);
    if (f && /return\s+function|return\s*\(/.test(f[1]) && /scene\./.test(f[1])) {
      code = f[1];
      text = reply.slice(0, f.index) + reply.slice(f.index + f[0].length);
    }
  }
  const get = (k, d) => {
    const r = new RegExp(k + "\\s*=\\s*[\"']?([a-z0-9.]+)", "i").exec(attrs);
    return r ? r[1].toLowerCase() : d;
  };
  code = code.replace(/^\s*```(?:js|javascript)?\s*\n/i, "").replace(/\n```\s*$/i, "").trim();
  const truncated = !m && /<scene\b/i.test(reply);
  return {
    text: text.replace(/<\/?scene[^>]*>/gi, "").trim(),
    code,
    type: get("type", "video") === "image" ? "image" : "video",
    duration: Math.min(180, Math.max(4, parseFloat(get("duration", "10")) || 10)),
    orientation: ["portrait", "landscape", "square"].includes(get("orientation", "portrait")) ? get("orientation", "portrait") : "portrait",
    truncated,
  };
}
