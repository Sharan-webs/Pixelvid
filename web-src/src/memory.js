// memory.js: the person's chat memory. It lives only in this phone's localStorage (one list per account), is shown to the AI on every message,
// and grows when the person asks to remember something or to save a prompt or a style.
import { complete } from "./ai.js";
import { parseJson } from "./brain.js";

const KEY = (u) => "px_mem_" + (u || "guest");
const MAX_NOTES = 60;
const MAX_CHARS = 3600; // how much of the memory goes to the AI on each message

export function loadMem(u) {
  try {
    const a = JSON.parse(localStorage.getItem(KEY(u)) || "[]");
    return Array.isArray(a) ? a.filter((n) => n && typeof n.text === "string" && n.text) : [];
  } catch (e) { return []; }
}
function store(u, notes) { try { localStorage.setItem(KEY(u), JSON.stringify(notes.slice(-MAX_NOTES))); } catch (e) { /* storage full or blocked */ } }
export function clearMem(u) { try { localStorage.removeItem(KEY(u)); } catch (e) { /* ignore */ } }

// Only messages that clearly talk about memory start a (small) extra AI call.
const TRIGGER = /\b(remember|don'?t forget|do not forget|keep (this )?in mind|memori[sz]e|note (this|that|down)|forget (my|the|this|that|it|about|everything|all)|from now on|(save|store|keep|add) (this|that|it|these|my|the)\b.{0,40}\b(prompt|style|look|theme|template|preset|brand|format|colou?rs?|font|setup|memory|notes?)|(save|store|add|keep) (it |this |that )?(in|to|into) (my )?(memory|notes)|my (name|brand|channel|logo|style|colou?rs?|font|usual|favou?rite)\b.{0,25}\b(is|are)\b|always (use|make|do|add|keep|write|start|end|include|pick|show))/i;
export const wantsMemory = (t) => TRIGGER.test(String(t || ""));

const LEARN_SYSTEM = `You manage the saved memory of a person using PixelX Motion Lab, an app that makes motion graphics films and images. Decide what, if anything, the person's latest message asks you to remember or forget.
Return only JSON: {"save":[{"kind":"fact|prompt|style","text":"..."}],"forget":["id"]}
- "prompt": a complete reusable prompt the person wants saved. Keep their exact words. If they say "save this prompt" and give no text, save their PREVIOUS message.
- "style": a visual style or look (colours, fonts, mood, layout habits) in one or two clear sentences. If they say "save this style" about the thing they just described or asked for, describe that style.
- "fact": a short standing fact or instruction (name, brand, language, voice, habits). Write it so it makes sense on its own, for example "The person's name is Sharan." or "Always add a subscribe slide at the end."
- Save only what the person clearly asked to remember, or a clear standing preference. Never save a one-time creation request.
- "forget": the ids of saved notes the person asks to delete (every id if they say forget everything). If they change something that is already saved, forget the old id and save the new note.
- Nothing to do: {"save":[],"forget":[]}`;

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const newId = () => Math.random().toString(36).slice(2, 7);

/**
 * Reads the message and updates the memory. Returns { saved, forgot } counts, or null when nothing was asked.
 * Falls back to saving the sentence itself when the AI cannot be reached.
 */
export async function learn(api, uid, text, prevText, onUsage) {
  if (!wantsMemory(text)) return null;
  const notes = loadMem(uid);
  let save = [], forget = [];
  try {
    const list = notes.length ? notes.map((n) => `${n.id}: [${n.kind}] ${n.text.slice(0, 200)}`).join("\n") : "(nothing saved yet)";
    const r = await complete(api, [
      { role: "system", content: LEARN_SYSTEM + "\n\nSAVED NOTES:\n" + list },
      { role: "user", content: `PREVIOUS MESSAGE: ${String(prevText || "").slice(0, 900) || "(none)"}\n\nLATEST MESSAGE: ${String(text).slice(0, 1500)}` },
    ], { maxTokens: 900 });
    if (onUsage) onUsage(r);
    const j = parseJson(r.text);
    if (j && typeof j === "object") { save = Array.isArray(j.save) ? j.save : []; forget = Array.isArray(j.forget) ? j.forget.map(String) : []; }
  } catch (e) {
    if (/\b(remember|don'?t forget|from now on|save)\b/i.test(text)) save = [{ kind: "fact", text: String(text).trim().slice(0, 500) }];
  }
  let gone = 0, added = 0;
  const kept = notes.filter((n) => { const del = forget.includes(n.id); if (del) gone++; return !del; });
  save.forEach((s) => {
    const t = String((s && s.text) || "").trim().slice(0, s && s.kind === "prompt" ? 1200 : 400);
    if (t.length < 3) return;
    if (kept.some((n) => norm(n.text) === norm(t))) return;
    kept.push({ id: newId(), kind: ["prompt", "style"].includes(s.kind) ? s.kind : "fact", text: t, t: Date.now() });
    added++;
  });
  if (!added && !gone) return { saved: 0, forgot: 0 };
  store(uid, kept);
  return { saved: added, forgot: gone };
}

/** The memory as a block for the AI's instructions ("" when empty). Newest notes win when it is long. */
export function memoryBlock(uid) {
  const notes = loadMem(uid);
  if (!notes.length) return "";
  let used = 0;
  const lines = [];
  for (let i = notes.length - 1; i >= 0; i--) {
    const line = `- [${notes[i].kind}] ${notes[i].text}`;
    if (used + line.length > MAX_CHARS) break;
    used += line.length;
    lines.unshift(line);
  }
  return `THE PERSON'S SAVED MEMORY (they asked the app to remember these; it is stored only on their phone)
${lines.join("\n")}
How to use it: look at it before every reply and compare it with the new message. If the message refers to something saved ("my style", "my saved prompt", "like before", "remind me", their name, their brand), find it here and use it. If it fits the request and does not clash with it, apply it quietly. If the new message asks for something different, the new message wins this time. If they ask what you remember or what they saved, list it plainly. Do not mention the memory when it is not relevant.`;
}

/** A readable list for the Settings page. */
export function memoryText(uid) {
  const notes = loadMem(uid);
  if (!notes.length) return "Nothing saved yet. In the chat, say things like \"remember my name is Sam\" or \"save this style\".";
  return notes.map((n, i) => `${i + 1}. ${n.kind === "prompt" ? "Prompt" : n.kind === "style" ? "Style" : "Note"}: ${n.text.length > 160 ? n.text.slice(0, 160) + "..." : n.text}`).join("\n\n");
}
export const memoryCount = (uid) => loadMem(uid).length;
