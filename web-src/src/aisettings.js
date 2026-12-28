// aisettings.js: Settings > AI. "PixelX AI" is the app's built-in AI. "Custom API" lets a person use their own key from Groq, Gemini, GPT or OpenRouter.
// Keys are kept only on this phone (never sent to the admin database).
import { h, toast } from "./ui.js";
import { PROVIDERS, setCustom, testKey } from "./ai.js";

const KEY = "px_ai";
const ORDER = ["groq", "gemini", "openai", "openrouter"];

export function loadAi() {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) || "{}");
    const keys = {};
    ORDER.forEach((p) => { if (j.keys && typeof j.keys[p] === "string" && j.keys[p]) keys[p] = j.keys[p]; });
    return { mode: j.mode === "custom" ? "custom" : "pixelx", prov: PROVIDERS[j.prov] ? j.prov : "", keys };
  } catch (e) { return { mode: "pixelx", prov: "", keys: {} }; }
}
const persist = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* ignore */ } };

export const ai = loadAi();
/** Tells the AI code which API to use. Call after every change (and once at start). */
export function applyAi() { setCustom(ai.mode === "custom" && ai.prov && ai.keys[ai.prov] ? { prov: ai.prov, key: ai.keys[ai.prov] } : null); }
/** "" when the AI is ready; otherwise a message for the person. */
export function aiProblem() {
  if (ai.mode !== "custom") return "";
  if (!ai.prov) return "Choose a model in Settings > AI first.";
  if (!ai.keys[ai.prov]) return "Add your API key in Settings > AI first.";
  return "";
}
export const usingCustom = () => ai.mode === "custom" && !!ai.prov && !!ai.keys[ai.prov];
export const voiceKeyOverride = () => (usingCustom() && ai.prov === "gemini" ? ai.keys.gemini : "");

const mask = (k) => (k.length > 10 ? k.slice(0, 4) + "\u2022\u2022\u2022\u2022\u2022\u2022" + k.slice(-4) : "\u2022\u2022\u2022\u2022\u2022\u2022");

/**
 * Builds the AI part of Settings once; call paint() whenever it is shown again.
 * onChange runs after a change (so the app can re-check its state), closeSettings after a key is saved.
 */
export function buildAiSection({ closeSettings, onChange }) {
  const ui = { open: ai.mode === "custom", prov: null, edit: false, busy: false, err: "" };
  const root = h("div", { class: "ai-sec" });

  const dot = () => h("i", { class: "gdot" });
  const pxBtn = h("button", { class: "ai-opt", onclick: () => {
    ai.mode = "pixelx"; ui.open = false; persist(ai); applyAi(); paint(); onChange(); toast("Now using PixelX AI");
  } }, dot(), h("span", { class: "rt" }, h("b", {}, "PixelX AI"), h("small", {}, "Built in. Nothing to set up")));
  const cuBtn = h("button", { class: "ai-opt", onclick: () => {
    if (ai.mode === "custom") ui.open = !ui.open;
    else { ai.mode = "custom"; ui.open = true; persist(ai); applyAi(); onChange(); }
    paint();
  } }, dot(), h("span", { class: "rt" }, h("b", {}, "Custom API"), h("small", {}, "Use your own key")));

  const cuBox = h("div", { class: "xp" }, h("div", { class: "xp-in" }));
  const inner = cuBox.firstChild;
  inner.append(h("div", { class: "ai-lbl" }, "Select model"));

  const rows = {};
  ORDER.forEach((p) => {
    const P = PROVIDERS[p];
    const tag = h("span", { class: "tag" });
    const head = h("button", { class: "prov", onclick: () => { ui.prov = ui.prov === p ? null : p; ui.edit = false; ui.err = ""; paint(true); } },
      h("span", { class: "rt" }, h("b", {}, P.name), h("small", {}, P.sub)), tag, h("i", { class: "chv" }));
    const note = h("p", { class: "pnote" }, P.note);
    const site = h("p", { class: "psite" }, "Get a key at " + P.site);
    const field = h("input", { class: "field", type: "text", autocomplete: "off", autocapitalize: "none", spellcheck: "false", placeholder: "Paste your API key  (" + P.hint + ")" });
    const err = h("p", { class: "perr" });
    const save = h("button", { class: "btn primary sm" }, "Save");
    const cancel = h("button", { class: "lnk" }, "Cancel");
    const entry = h("div", { class: "entry" }, field, err, h("div", { class: "brow" }, save, cancel));
    const maskEl = h("div", { class: "maskv" });
    const use = h("button", { class: "btn ghost sm" }, "Use this");
    const edit = h("button", { class: "btn ghost sm" }, "Edit");
    const rem = h("button", { class: "btn ghost sm danger" }, "Remove");
    const saved = h("div", { class: "savedv" }, maskEl, h("div", { class: "brow" }, use, edit, rem));
    const body = h("div", { class: "xp" }, h("div", { class: "xp-in pbody" }, note, site, saved, entry));
    const wrap = h("div", { class: "pwrap" }, head, body);
    inner.append(wrap);
    rows[p] = { wrap, tag, body, field, err, save, maskEl, saved, entry, use };

    field.addEventListener("input", () => { err.textContent = ""; });
    cancel.onclick = () => { ui.edit = false; ui.err = ""; field.value = ""; if (!ai.keys[p]) ui.prov = null; paint(); };
    edit.onclick = () => { ui.edit = true; field.value = ""; paint(); setTimeout(() => field.focus(), 250); };
    rem.onclick = () => {
      delete ai.keys[p];
      if (ai.prov === p) ai.prov = ORDER.find((x) => ai.keys[x]) || "";
      persist(ai); applyAi(); paint(); onChange(); toast(P.name + " key removed");
    };
    use.onclick = () => { ai.prov = p; ai.mode = "custom"; persist(ai); applyAi(); paint(); onChange(); toast("Using " + P.name); };
    save.onclick = async () => {
      if (ui.busy) return;
      const key = field.value.replace(/^["'\s]+|["'\s]+$/g, "");
      if (key.length < 8 || /\s/.test(key)) { err.textContent = "Please paste your full API key."; return; }
      ui.busy = true; save.disabled = true; save.textContent = "Checking...";
      let r;
      try { r = await testKey(p, key); } catch (e) { r = { ok: true, unchecked: true }; }
      ui.busy = false; save.disabled = false; save.textContent = "Save";
      if (!r.ok) { err.textContent = r.msg || "That key was not accepted."; return; }
      ai.keys[p] = key; ai.prov = p; ai.mode = "custom";
      persist(ai); applyAi(); ui.edit = false; field.value = ""; paint(); onChange();
      toast(r.unchecked ? "Saved. The key could not be checked right now." : "API key saved. Using " + P.name);
      closeSettings();
    };
  });

  root.append(h("div", { class: "set-group" }, pxBtn, cuBtn, cuBox));

  function paint(scroll) {
    pxBtn.classList.toggle("on", ai.mode === "pixelx");
    cuBtn.classList.toggle("on", ai.mode === "custom");
    cuBox.classList.toggle("open", ai.mode === "custom" && ui.open);
    ORDER.forEach((p) => {
      const r = rows[p], has = !!ai.keys[p], active = ai.mode === "custom" && ai.prov === p && has;
      r.wrap.classList.toggle("sel", ui.prov === p);
      r.body.classList.toggle("open", ui.prov === p);
      r.tag.textContent = active ? "Active" : has ? "Saved" : "";
      r.tag.className = "tag" + (active ? " act" : has ? " sv" : "");
      const showSaved = has && !(ui.prov === p && ui.edit);
      r.saved.style.display = showSaved ? "" : "none";
      r.entry.style.display = showSaved ? "none" : "";
      r.maskEl.textContent = has ? mask(ai.keys[p]) : "";
      r.use.style.display = active ? "none" : "";
    });
    if (scroll && ui.prov) setTimeout(() => { try { rows[ui.prov].wrap.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch (e) { /* ignore */ } }, 320);
  }
  paint();
  return { el: root, paint };
}
