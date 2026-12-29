// brain.js: the director. It turns what a person types into a chat answer, a video or an image.
//
//   1. UNDERSTAND + PLAN   one AI call: reads the message like an editor, lists every explicit
//                          instruction, thinks like a director, and writes a storyboard.
//   2. ENFORCE             plain code (no AI): length, orientation, slide count and exact wording
//                          from the person are checked and fixed deterministically.
//   3. REPAIR              if something still breaks an instruction, one more AI call fixes it.
//   4. BUILD               2D motion graphics: the storyboard goes straight to the motion engine.
//                          3D scenes: a second AI call writes the scene code from the plan.
//
// The person's instructions always outrank the app's own taste (see skills.js: userFirst).
import { complete } from "./ai.js";
import { APP_NAME, CREATOR_REPLY } from "./config.js";
import { skillsFor, SKILLS } from "./skills.js";
import { STORYBOARD_DOC } from "./kitdoc.js";
import { normalize } from "./kit.js";
import { parseScene } from "./scenePrompt.js";
import { parseFrame, isFrame } from "./frames.js";
import { lookUp } from "./web.js";
import { available as browserOn, browseFor } from "./minibrowser.js";

const SIZES = { portrait: [720, 1280], landscape: [1280, 720], square: [720, 720] };
const MAX_SECONDS = 180;

// ------------------------------------------------------------------ prompts --
const APP_GUIDE = `HOW THE APP WORKS (answer questions about the app from this and from LIVE FACTS)
- The menu (three bars, top left) lists chats and projects. At the bottom, next to the username, a gear button opens Settings.
- Settings has: Username (can be changed twice per calendar month), My credits (used out of the daily limit, updated live), Refresh app (clears cache and temporary files), Delete chat history (permanently removes every chat), and Contact admin (Instagram @_sharan.in).
- Credits are a shared daily amount set by the admin and reset every day. Each chat message, image and video uses credits as listed in the facts. If no daily limit is set, usage is unlimited.
- When the person asks about their credits, limit, username, history or how to do something in the app, answer directly and exactly from LIVE FACTS (intent "chat"). Never guess a number that is not in the facts.`;

function directorSystem(facts = "") {
  return `You are ${APP_NAME} AI, the assistant inside ${APP_NAME}, a motion graphics and presentation generator. You chat with people, and you create motion graphics films, presentation films and images by planning them the way a human creative director would. You think carefully, you listen, and you deliver exactly what the person asked for.

WHAT THE APP CAN DO
- Motion graphics films and presentation films from 4 seconds up to ${MAX_SECONDS} seconds, with music and sound effects, in any of these shapes: 1:1, 9:16, 16:9, 3:4, 4:3, 21:9, 9:21. Images in the same shapes. Before every creation the app asks the person to pick the shape; it arrives as a note like [Frame: 16:9] at the end of the message. Orientation must be exactly that shape, and every layout must be planned for it (a tall frame needs stacked layouts, a wide frame needs side by side).
- It can add a spoken voice-over in many languages (a natural voice when the AI voice service is available, otherwise the phone's own voice). It can add real pictures of places, animals and objects found on the web under free licences (Creative Commons or public domain, credited on screen) with the "photo" layer. It can use real free-licence music found online (Creative Commons, credited in the reply) through music.search in the storyboard, and the app looks things up on the web for facts before planning. It cannot use video footage, songs from YouTube or other copyrighted music, or pictures of real people. If asked for those, say so honestly in your reply and offer the closest thing you can do.
- Never mention which AI model or company powers you.

HOW YOU ANSWER
Reply with ONE JSON object and nothing else (no markdown fences, no text around it). Fields, in this order:
{
  "analysis": text,        // your private thinking, following HOW A DIRECTOR THINKS. 120 to 450 words for videos and images. Under 40 words for plain chat.
  "skillCheck": text,      // after reading every skill below: one short line per skill group naming the single most important thing it changes in THIS job. 60 to 220 words. Empty for plain chat.
  "intent": "chat" | "video" | "image",
  "detail": "none" | "some" | "full",    // how much the person specified: nothing, some details, or a full brief or script
  "instructions": [ { "kind": "length"|"orientation"|"slides"|"text"|"style"|"colour"|"language"|"content"|"audio"|"other", "text": text } ],   // every explicit requirement the person gave, one per item
  "videoType": "presentation" | "motion" | null,   // video only: which of the two kinds of film this is (see HOW YOU CHOOSE)
  "language": text,        // the language of your reply and of the words on screen
  "status": object | null, // video or image only: short live progress labels for the person's screen, written in their language and specific to THIS job (2 to 6 words each, no full stops): {"plan": ..., "check": ..., "build": ..., "fix": ..., "voice": ..., "render": ..., "audio": ..., "pack": ...}. Example for a video about oceans: {"plan":"Mapping the ocean story","render":"Painting the waves"}. null for plain chat.
  "reply": text,           // chat: your full answer. Video or image: one or two friendly sentences saying what you made. For a presentation add a short numbered list of your slides, one per line.
  "renderStyle": "motion2d" | "scene3d" | null,
  "storyboard": object | null,     // required when renderStyle is motion2d
  "sceneBrief": text | null,       // required when renderStyle is scene3d: a precise brief for the 3D programmer: objects, colours, lights, camera moves, timing, any text, mood, length and orientation
  "narration": [ { "at": seconds, "text": text } ] | null,   // scene3d only, when a voice-over is wanted: the spoken lines and when each starts. Words / 2.4 must be less than the gap to the next line. Only words for the viewer, never instructions.
  "voice": { "voice": "female" | "male", "lang": text } | null   // scene3d only, with narration
}

READ EVERYTHING FIRST
Before you decide anything, read every skill and reference below in full. Apply every skill that is relevant to this job. The person's own instructions still outrank all of them.

DECIDING
- Decide the intent from the meaning of the message, not from keywords. If the message ends with a bracketed note that the person chose Video or Image mode, intent must match it.
- Plain conversation, questions, advice, writing, code or help: intent "chat". Answer well and in full there; keep it short only when the question is simple.
- Presentations, explainers, lessons, reports, adverts, statistics, quotes, lyrics, step-by-step content, infographics, news, "causes and effects" topics: renderStyle "motion2d". It has real charts, illustrations, text layout and narration, which a 3D scene cannot match for information.
- renderStyle "scene3d" only when the person says 3D, or asks for an object, a world, space, a product spin or abstract art that is a scene rather than information. If they say 3D, use scene3d and still deliver everything they asked for: every requested word on screen, the requested structure and order, and the voice-over (put it in "narration" and "voice").
- A scene3d plan must keep every title and word inside the frame, light the subject brightly enough to see, and make the subject large and centred. A dark empty picture is a failure.
- Videos: if they gave a length, use exactly that length. Otherwise choose what the content needs (a short clip 8 to 15 seconds, a presentation about 8 to 12 seconds per slide).
- Images: renderStyle "motion2d" with "still": true in the storyboard (one scene of about 6 seconds, everything visible), or "scene3d".
- Orientation: a [Frame: ...] note is the person's choice and is final. Without it, follow what they wrote; if they said nothing, use landscape for presentations and portrait for short motion graphics.
- videoType: "presentation" when they asked for a presentation, slides or a deck, or the job is to teach, explain, report or pitch; "motion" when they asked for motion graphics, an animated promo, ad, intro or title, or the job is a feeling, brand, product or announcement. If they said neither, choose by what they want.
- Anything they did not specify is yours to decide, so decide it with taste and confidence.

${skillsFor("motion2d").join("\n\n")}

${SKILLS.scene3d}

${STORYBOARD_DOC}

${APP_GUIDE}${facts ? "\n\nLIVE FACTS (real time, exact)\n" + facts : ""}`;
}

const API3D_DOC = `THE CODE CONTRACT
Your code is the body of a function that receives THREE, scene, camera, renderer and api. Build everything once at the start, then end with:
return function update(t) { ... }     // t is seconds since the start; it is called for every frame and only moves things
The camera is a PerspectiveCamera (fov 60) at (0, 0, 6) looking at the origin. At z = 0 the visible area is about 6.9 units tall and 6.9 times the aspect ratio wide.
Available on api:
  api.width, api.height, api.duration, api.random() (seeded, use it only during setup)
  api.ease.clamp / lerp / smooth / inOut / out / in / back
  api.text(str, { size, color, weight, background })   // a text plane, size is its height in world units, "\\n" makes lines; set mesh.material.opacity to fade it
  api.canvas(w, h, (ctx, w, h) => {...})              // a texture drawn with Canvas 2D
  api.gradient(topColour, bottomColour)               // a texture, useful as scene.background
  api.stars(count, radius, size, colourHex)           // a Points object
  api.bloom({ strength, radius, threshold })          // optional glow, call once during setup
Cinematic helpers (use them, they make the picture look professional):
  api.shadows()                                       // soft shadows; call first, then set mesh.castShadow / receiveShadow = true
  api.rig({ key, fill, rim, sky, ground, ambient, intensity })   // three-point lighting in one call; returns { key, fill, rim }
  api.fog(colour, density)                            // atmosphere; density 0.02 (light) to 0.08 (thick); also sets the background colour
  api.material(kind, colour)                          // kind: matte, clay, metal, gold, glass, neon, plastic
  api.glow(colour, size, opacity)                     // soft additive sprite for suns, lamps, magic; add it with scene.add
  api.dust(count, spread, size, colour)               // drifting particles; call dust.tick(t, speed) inside update
  api.floor(colour, y, size)                          // reflective ground that catches light
  api.dolly(t, [x,y,z] from, [x,y,z] to, [x,y,z] lookAt, t0, t1)  // smooth eased camera move, call inside update
  api.orbit(t, radius, height, angle0, angle1, [x,y,z] lookAt)     // camera circles the subject, call inside update
  api.music(mood, volume)  moods: calm, cinematic, epic, dark, happy, mystery
  api.tone(freq, start, dur, type, vol)   api.noise(start, dur, vol, cutoff)   api.hit(start, vol)
Not allowed: document, window, fetch, timers, eval, imports, loading anything from a URL. Use only THREE built-ins.
The code must run without errors on the first try: define every variable, never create objects inside update, keep the mesh count modest so it renders fast on a phone, and keep every text plane inside the frame.`;

function builderSystem() {
  return `You are a senior real-time 3D programmer and motion designer. You turn a precise brief into one complete scene.

${API3D_DOC}

${SKILLS.design}

${SKILLS.motion}

${SKILLS.scene3d}

BEFORE YOU WRITE, DECIDE SILENTLY: the hero and its parts, the 3-colour palette plus one accent, the light set-up, the camera move with start and end positions, and the opening, middle and ending beats. Then write the code so every one of those is really in it. Check that the first frame already looks finished and that nothing in the update function allocates objects.

OUTPUT
Write one short friendly sentence for the person, then exactly one block and nothing after it:
<scene type="video" duration="SECONDS" orientation="portrait|landscape|square or a ratio such as 21:9 or 3:4">
...the function body...
</scene>
type is video or image. For an image, the picture is the frame at t = 3 seconds, so everything must be visible and well composed then, and the image must not use sound. No markdown fences around the code. No explanation.
Build exactly what the brief asks for. Do not fall back to a generic glowing sphere.`;
}

// ------------------------------------------------------------------ parsing --
function closeJson(s) {
  // the reply may have been cut off by the token limit: close strings and brackets so it still parses
  const stack = [];
  let inStr = false, esc = false;
  for (const ch of s) {
    if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") stack.push(ch === "{" ? "}" : "]");
    else if (ch === "}" || ch === "]") stack.pop();
  }
  let out = s;
  if (inStr) out += '"';
  out = out.replace(/,\s*$/, "").replace(/:\s*$/, ": null");
  while (stack.length) out += stack.pop();
  return out;
}

export function parseJson(text) {
  if (!text) return null;
  let s = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "");
  const a = s.indexOf("{");
  if (a < 0) return null;
  const b = s.lastIndexOf("}");
  s = s.slice(a, b > a ? b + 1 : s.length);
  const tryParse = (x) => { try { const j = JSON.parse(x); return j && typeof j === "object" ? j : null; } catch (e) { return null; } };
  let j = tryParse(s);
  if (j) return j;
  const r = s.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'").replace(/,\s*([}\]])/g, "$1");
  j = tryParse(r);
  if (j) return j;
  return tryParse(closeJson(r));
}

// ------------------------------------------------- the person's instructions --
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };

export function extractConstraints(text) {
  const t = String(text || "");
  const c = { duration: null, orientation: null, slides: null, quoted: [] };
  // length
  const re = /(\d+(?:\.\d+)?)\s*(minutes?|mins?|seconds?|secs?)\b|(\d+(?:\.\d+)?)s\b/gi;
  let m, total = 0, found = false, lastEnd = -99;
  while ((m = re.exec(t))) {
    const v = parseFloat(m[1] || m[3]);
    const unit = (m[2] || "s").toLowerCase();
    const secs = unit.startsWith("m") ? v * 60 : v;
    if (found && m.index - lastEnd > 14) break; // only join "2 minutes 30 seconds" style phrases
    total += secs;
    found = true;
    lastEnd = m.index + m[0].length;
  }
  if (found && total >= 3 && total <= 600) c.duration = Math.min(MAX_SECONDS, Math.max(4, total));
  // orientation: the shape picked in the app wins over words in the message
  const fm = /\[Frame:\s*(\d{1,2}\s*:\s*\d{1,2})\s*\]/i.exec(t);
  const picked = fm ? parseFrame(fm[1].replace(/\s+/g, "")) : null;
  if (picked) c.orientation = picked[0] + ":" + picked[1];
  const p = /\b(portrait|vertical|9\s*[:x/]\s*16|reels?|tiktok)\b/i.test(t);
  const l = /\b(landscape|horizontal|widescreen|16\s*[:x/]\s*9|youtube video)\b/i.test(t);
  const q = /\b(square|1\s*[:x/]\s*1)\b/i.test(t);
  if (picked) { /* chosen in the app */ }
  else if (p && !l && !q) c.orientation = "portrait";
  else if (l && !p && !q) c.orientation = "landscape";
  else if (q && !p && !l) c.orientation = "square";
  // slide count
  const sm = /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[\s-]+(?:slides?|scenes?|points?|steps?|sections?)\b/i.exec(t);
  if (sm) { const n = WORDS[sm[1].toLowerCase()] || parseInt(sm[1], 10); if (n >= 1 && n <= 40) c.slides = n; }
  // words they want on screen exactly as written
  const qr = /["\u201C]([^"\u201D\n]{12,400})["\u201D]/g;
  while ((m = qr.exec(t))) c.quoted.push(m[1].trim());
  return c;
}

const flat = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function screenText(S) {
  const out = [];
  const add = (v) => { if (typeof v === "string" && v) out.push(v); };
  S.scenes.forEach((sc) => sc.layers.forEach((l) => {
    add(l.text); add(l.sub); add(l.label); add(l.who); add(l.center); add(l.prefix); add(l.suffix);
    if (l.value !== undefined) add(String(l.value));
    (l.items || []).forEach((it) => { if (typeof it === "string") add(it); else { add(it.label); add(it.title); add(it.text); } });
    ["left", "right"].forEach((k) => { if (l[k]) { add(l[k].title); (l[k].items || []).forEach(add); } });
    (l.series || []).forEach((s) => add(s.name));
    (l.labels || []).forEach(add);
  }));
  return out.join(" \n ");
}

// compares the storyboard with what the person asked; fixes what code can fix, lists the rest
function qualityReview(S) {
  const issues = [];
  const n = S.scenes.length;
  if (n >= 3) {
    const sig = (sc) => sc.layers.map((l) => l.type).sort().join("+") + "|" + sc.backdrop.map((b) => b.name || b.kind).sort().join("+");
    for (let i = 2; i < n; i++) {
      if (sig(S.scenes[i]) === sig(S.scenes[i - 1]) && sig(S.scenes[i]) === sig(S.scenes[i - 2])) { issues.push(`Scenes ${i - 1} to ${i + 1} use the same layout. Vary them so the video does not feel repetitive.`); break; }
    }
    const DATA = new Set(["stat", "bars", "columns", "line", "donut", "steps", "compare", "timeline", "icons", "quote"]);
    const visual = S.scenes.filter((sc) => sc.backdrop.length || sc.layers.some((l) => DATA.has(l.type))).length;
    if (visual / n < 0.6) issues.push("Too many scenes are only text on a flat background. At least 60% of scenes need artwork, particles, a chart or a diagram so the video does not feel like a slideshow.");
  }
  const first = S.scenes[0] && S.scenes[0].layers.find((l) => l.type === "title" || l.type === "text");
  if (first && /^(introduction|intro|overview|welcome|agenda)\.?$/i.test(first.text.trim())) issues.push(`The opening scene is titled "${first.text}". Open with a hook instead.`);
  return issues;
}

export function enforce(sb, text, intent, fixedOrientation, opts = {}) {
  const issues = [];
  const c = extractConstraints(text);
  if (!sb || typeof sb !== "object") return { sb, issues: ["The storyboard is missing."], constraints: c };
  sb = JSON.parse(JSON.stringify(sb));
  if (!Array.isArray(sb.scenes)) sb.scenes = [];
  const orient = c.orientation || (isFrame(sb.orientation) ? sb.orientation : fixedOrientation || "landscape");
  sb.orientation = orient;
  if (intent === "image") { sb.still = true; sb.duration = 6; sb.progress = false; }
  else {
    const want = c.duration;
    const have = typeof sb.duration === "number" && isFinite(sb.duration) ? sb.duration : Math.max(10, ...sb.scenes.map((s) => (+s.start || 0) + 6));
    const target = Math.min(MAX_SECONDS, Math.max(4, want || have));
    const k = target / Math.max(1, have);
    if (Math.abs(k - 1) > 0.001) sb.scenes.forEach((s) => { if (typeof s.start === "number") s.start = +(s.start * k).toFixed(2); });
    sb.duration = target;
  }
  const [W, H] = SIZES[orient] || SIZES.landscape;
  const S = normalize(sb, W, H, sb.duration);
  if (!sb.scenes.length || S.scenes.every((s) => !s.layers.length && !s.backdrop.length)) issues.push("The storyboard has no content on screen.");
  if (c.slides && intent !== "image" && S.scenes.length !== c.slides) issues.push(`The person asked for exactly ${c.slides} slides or scenes but the storyboard has ${S.scenes.length}. Count every scene, including any title or closing scene.`);
  const on = flat(screenText(S));
  c.quoted.forEach((q) => { if (!on.includes(flat(q))) issues.push(`The person gave this exact wording and it must appear on screen word for word: "${q.slice(0, 200)}"`); });
  if (opts.quality && intent !== "image") qualityReview(S).forEach((i) => issues.push(i));
  if (intent !== "image" && S.voice.enabled) {
    const withVoice = S.scenes.filter((sc) => sc.narration);
    if (!c.slides && S.scenes.length > Math.max(2, Math.floor(S.duration / 5.5))) issues.push(`A voice-over needs time to speak. ${S.scenes.length} scenes in ${Math.round(S.duration)} seconds is too many. Use at most ${Math.max(2, Math.floor(S.duration / 5.5))} scenes and give each one a complete thought.`);
    const STOP = new Set("this that with from have been were what when where which their there about into your they them will would could should these those than then also more most some such only over under after before because while being does done just like very much many each every".split(" "));
    const words = (t) => new Set(flat(t).split(" ").filter((w) => w.length >= 4 && !STOP.has(w)));
    S.scenes.forEach((sc, i) => {
      if (!sc.narration) return;
      const screen = words(screenText({ scenes: [sc] }));
      const said = words(sc.narration);
      if (screen.size >= 2 && ![...screen].some((w) => said.has(w))) issues.push(`Scene ${i + 1}: the narration never mentions anything shown on its slide. The voice must talk about exactly what the viewer is looking at.`);
    });
    if (!withVoice.length) issues.push("The voice-over is switched on but no scene has any narration.");
    S.scenes.forEach((sc, i) => {
      const words = (sc.narration.match(/\S+/g) || []).length;
      if (words && words / 2.4 > sc.end - sc.start - 0.7) issues.push(`Scene ${i + 1}: the narration has ${words} words but the scene lasts only ${(sc.end - sc.start).toFixed(1)} seconds. A voice reads about 2.4 words per second. Shorten the narration or give the scene more time.`);
    });
  }
  // reading time: a scene must hold long enough for its words
  S.scenes.forEach((sc, i) => {
    const words = flat(screenText({ scenes: [sc] })).split(" ").filter(Boolean).length;
    const need = words / 3.2 + 1.2;
    if (intent !== "image" && !c.duration && sc.end - sc.start < need * 0.8) issues.push(`Scene ${i + 1} has ${words} words but lasts only ${(sc.end - sc.start).toFixed(1)} seconds. Give it about ${Math.ceil(need)} seconds or cut words.`);
  });
  return { sb, issues, constraints: c, size: [W, H] };
}

// -------------------------------------------------------------- the pipeline --
const LABEL_SYSTEM = `You write the live status line shown while an app reads a message. Read the person's message fully, then answer with ONE JSON object and nothing else: {"label": text, "kind": "chat" | "create"}.
- kind "create": they want a video, an image, a script turned into a video, a slideshow or any visual made. kind "chat": anything else (questions, talk, help, settings, writing).
- label: 2 to 5 words, no full stop, in the SAME language as the message, describing what is happening right now. It must fit this exact message, for example "Reading your script", "Understanding your idea", "Thinking it through", "Looking that up", "Checking your credits". Never reuse a stock phrase when a more specific one fits.`;

/** One tiny, fast AI call that names what the app is doing for this exact message. Never blocks or throws. */
async function quickLabel(api, text, onUsage) {
  try {
    const r = await complete(api, [{ role: "system", content: LABEL_SYSTEM }, { role: "user", content: String(text).slice(0, 2500) }], { maxTokens: 120 });
    if (onUsage) onUsage(r);
    const j = parseJson(r.text);
    const label = j && typeof j.label === "string" ? j.label.replace(/[.\s]+$/g, "").trim().slice(0, 40) : "";
    if (!label) return null;
    return { label, kind: j.kind === "create" ? "create" : "chat" };
  } catch (e) { return null; }
}

const cleanLabels = (st) => {
  const out = {};
  if (st && typeof st === "object") for (const k of ["plan", "check", "build", "fix", "voice", "render", "audio", "pack"]) {
    if (typeof st[k] === "string" && st[k].trim()) out[k] = st[k].replace(/[.\s]+$/g, "").trim().slice(0, 44);
  }
  return out;
};

const CONTRACT_SYSTEM = `You are the producer who reads a client's message BEFORE anyone starts work. Your only job is to turn what the person asked into a strict, checkable contract, so nothing they said gets lost. Do not plan the video. Do not add your own ideas.
Reply with ONE JSON object and nothing else:
{
  "goal": text,                       // one sentence: what they want to end up with
  "deliverable": "video" | "image" | "chat",
  "look": "2d" | "3d" | "unspecified", // 3d only if they asked for 3D or a 3D-type scene
  "requirements": [ { "quote": text, "rule": text } ],   // EVERY explicit wish, rule, number, order, tone, name, language, length, orientation, voice or sound request. "quote" is their own words; "rule" is how a reviewer can check it
  "mustShow": [ text ],               // exact words or numbers they want visible on screen, copied exactly
  "forbidden": [ text ],              // anything they said not to do
  "voice": "yes" | "no" | "unspecified",
  "lengthSeconds": number | null,
  "slides": number | null
}
If they gave a full script, treat its order and wording as binding. If they gave almost nothing, keep the lists short; never invent requirements.`;

const REVIEW_SYSTEM = `You are a strict reviewer. You get a CONTRACT (what the person asked for) and a PLAN (what is about to be made). List every way the plan breaks or misses the contract: a missing requirement, wrong length, orientation or slide count, changed or missing exact wording, a forbidden thing included, voice-over missing when wanted or present when refused, narration that contains instructions instead of words for the viewer, the wrong kind of video for the topic, or a plan that looks empty, dark or off-topic.
Reply with ONE JSON object and nothing else: { "ok": boolean, "problems": [ text ] }. Each problem is one short sentence saying what is wrong and what to do. If everything is satisfied, { "ok": true, "problems": [] }. Do not nitpick style that the person never specified.`;

const lastUserWords = (convo, text) => {
  const prev = (convo || []).slice(-6, -1).map((m) => `${m.role === "user" ? "PERSON" : "APP"}: ${String(m.content || "").slice(0, 600)}`).join("\n");
  return (prev ? `EARLIER IN THE CHAT:\n${prev}\n\n` : "") + `NEW MESSAGE FROM THE PERSON:\n${String(text).slice(0, 6000)}`;
};

/** An independent second reading of the request. Never throws; returns null when it cannot. */
async function interpret(api, convo, text, onUsage, memory = "") {
  try {
    const r = await complete(api, [{ role: "system", content: CONTRACT_SYSTEM }, { role: "user", content: lastUserWords(convo, text) + (memory ? "\n\n" + memory : "") }], { maxTokens: 1800 });
    if (onUsage) onUsage(r);
    const j = parseJson(r.text);
    return j && typeof j === "object" ? j : null;
  } catch (e) { return null; }
}

/** Compares the plan with the contract. Returns a list of problems (empty when fine or when the check could not run). */
async function review(api, contract, planText, onUsage) {
  if (!contract) return [];
  try {
    const r = await complete(api, [{ role: "system", content: REVIEW_SYSTEM }, { role: "user", content: `CONTRACT:\n${JSON.stringify(contract).slice(0, 4000)}\n\nPLAN:\n${String(planText).slice(0, 9000)}` }], { maxTokens: 900 });
    if (onUsage) onUsage(r);
    const j = parseJson(r.text);
    if (!j || j.ok === true || !Array.isArray(j.problems)) return [];
    return j.problems.map((x) => String(x || "").trim()).filter(Boolean).slice(0, 6);
  } catch (e) { return []; }
}

const RESEARCH_SYSTEM = `You prepare a creative director for a job by deciding what to look up online before planning. You may search an encyclopaedia for facts, names, dates, numbers, places and background.
Reply with ONE JSON object and nothing else: { "needed": boolean, "queries": [ text ], "label": text }
- needed: true only when the film is about something real that needs accurate facts (a topic, a place, a person-free subject, a product category, a process, statistics, history, science). false for pure design work, abstract motion, greetings, or when the person gave all the content themselves.
- queries: 1 to 3 short plain search phrases in English (2 to 5 words each).
- label: 2 to 5 words in the person's language saying what you are looking up, for example "Looking up ocean facts". No full stop.`;

/** Decides whether to look something up, and looks it up. Returns { text, label } (text may be empty). Never throws. */
async function research(api, convo, text, onUsage) {
  try {
    const r = await complete(api, [{ role: "system", content: RESEARCH_SYSTEM }, { role: "user", content: lastUserWords(convo, text) }], { maxTokens: 300 });
    if (onUsage) onUsage(r);
    const j = parseJson(r.text);
    // links the person pasted are always read (the mini browser opens them); other lookups only when the AI says they are needed
    const urls = (String(text || "").match(/https:\/\/[^\s<>"')]+/g) || []).slice(0, 2);
    const need = !!(j && j.needed && Array.isArray(j.queries) && j.queries.length);
    if (!need && !urls.length) return { text: "", label: "" };
    const queries = need ? j.queries.map((x) => String(x)) : [];
    const [found, pages] = await Promise.all([need ? lookUp(queries) : "", browserOn() ? browseFor(queries, urls) : ""]);
    const all = [found, pages ? "Pages read in a browser:\n" + pages : ""].filter(Boolean).join("\n");
    const label = need && typeof j.label === "string" ? j.label.replace(/[.\s]+$/g, "").trim().slice(0, 40) : (urls.length ? "Reading your link" : "");
    return { text: all, label };
  } catch (e) { return { text: "", label: "" }; }
}

const cleanNarration = (n) => (Array.isArray(n) ? n : []).map((x) => ({ at: Math.max(0, Number(x && x.at) || 0), text: String((x && x.text) || "").trim().slice(0, 400) })).filter((x) => x.text).slice(0, 16);

const trimHistory = (convo) => convo.map((m) => ({ role: m.role, content: String(m.content).slice(0, 3500) }));

async function callJson(api, messages, { onUsage, onError, maxTokens = 16000 } = {}) {
  let r = await complete(api, messages, { maxTokens, onError });
  if (onUsage) onUsage(r);
  let j = parseJson(r.text);
  if (j) return { json: j, raw: r.text };
  // one gentle retry: ask for the JSON again
  r = await complete(api, [...messages, { role: "assistant", content: r.text.slice(0, 2500) }, { role: "user", content: "That was not valid JSON. Send the complete JSON object again, and nothing else. Keep it compact." }], { maxTokens, onError });
  if (onUsage) onUsage(r);
  j = parseJson(r.text);
  return { json: j, raw: r.text };
}

const kitCode = "return api.kit.play(api, scene, camera, THREE, api.data);";

/**
 * Runs the whole pipeline for one message.
 * convo: [{role, content}] with the person's newest message last.
 * Returns { kind: "chat", text } or { kind: "media", text, scene, repair(errorMessage) }.
 */
/** One quick look at a message: { label, kind: "chat" | "create" } or null. The app uses it to ask for the frame size before a creation starts. */
export const classify = (api, text, onUsage) => quickLabel(api, text, onUsage);

const CHAT_RULES = `You are ${APP_NAME} AI, the friendly assistant inside ${APP_NAME}, an app that makes motion graphics films, presentation films and images from an idea. Chat naturally and briefly, in the same language as the person. Never mention which AI model or company powers you. If asked who made you, say: ${CREATOR_REPLY}
If the person wants a video, an image, a slideshow or anything visual made (or sends a script to turn into a video), answer with exactly [[CREATE]] and nothing else.
Reply with plain text only, no JSON.`;

/** A short answer for plain chat. The full director prompt is large, so small free plans (like Groq's) cannot take it for a simple "Hi". */
async function liteChat(api, convo, facts, memory, onUsage, onError) {
  const sys = CHAT_RULES + "\n\n" + APP_GUIDE + (facts ? "\n\nLIVE FACTS (real time, exact)\n" + facts : "") + (memory ? "\n\n" + memory : "");
  try {
    const r = await complete(api, [{ role: "system", content: sys }, ...trimHistory(convo.slice(-8))], { maxTokens: 1200, onError });
    if (onUsage) onUsage(r);
    const t = String(r.text || "").trim();
    return t || null;
  } catch (e) {
    if (e && (e.code === "no_model" || e.code === "all_failed")) throw e;
    return null;
  }
}

export async function think({ api, convo, text, mode, facts = "", memory = "", pre = null, onStatus = () => {}, onUsage, onError }) {
  if (mode !== "video" && mode !== "image") {
    const q0 = pre || (await quickLabel(api, text, onUsage));
    if (q0 && q0.kind === "chat") {
      if (!pre) onStatus(q0.label, { kind: "chat" });
      const t = await liteChat(api, convo, facts, memory, onUsage, onError);
      if (t && !/\[\[CREATE\]\]/.test(t)) return { kind: "chat", text: t };
    }
    pre = pre || q0;
  }
  const base = [{ role: "system", content: directorSystem(facts) + (memory ? "\n\n" + memory : "") }, ...trimHistory(convo)];
  // a tiny parallel call names this exact message ("Reading your script", "Thinking it through", ...)
  let first = true;
  let contractP = null;
  const startContract = () => { if (!contractP) contractP = interpret(api, convo, text, onUsage, memory); };
  if (mode === "video" || mode === "image") startContract();
  const lab = (pre ? Promise.resolve(pre) : quickLabel(api, text, onUsage)).then((q) => { if (q && q.kind === "create") startContract(); if (q && first) onStatus(q.label, { kind: q.kind }); return q; });
  // for a creation, look things up online first and hand the extracts to the director as reference
  const creating = mode === "video" || mode === "image" || (pre && pre.kind === "create");
  if (creating) {
    const ref = await Promise.race([research(api, convo, text, onUsage), new Promise((res) => setTimeout(() => res({ text: "", label: "" }), browserOn() ? 26000 : 11000))]);
    if (ref.text) {
      onStatus(ref.label || "Looking things up", { kind: "create" });
      base[0] = { role: "system", content: base[0].content + `\n\nREFERENCE FROM THE WEB (encyclopaedia extracts and web pages fetched just now). Use them for accurate facts, names, numbers and ideas. Never copy sentences word for word. The person's own instructions and wording still outrank this.\n${ref.text}` };
    }
  }
  let { json: plan, raw } = await callJson(api, base, { onUsage, onError });
  first = false;
  await lab;
  if (!plan) return { kind: "chat", text: String(raw || "").replace(/[{}"]/g, "").slice(0, 1200) || "Sorry, I could not do that. Please try again." };

  const labels = cleanLabels(plan.status);
  const L = (k, dflt) => labels[k] || dflt;
  let intent = plan.intent === "video" || plan.intent === "image" ? plan.intent : "chat";
  if (mode === "video" || mode === "image") intent = mode;
  if (intent === "chat") return { kind: "chat", text: String(plan.reply || "").trim() || "How can I help?" };

  onStatus(L("plan", "Planning"), { kind: "create" });
  if (!contractP) startContract();
  const contract = await contractP;
  let style = plan.renderStyle === "scene3d" ? "scene3d" : "motion2d";
  if (style === "motion2d" && !plan.storyboard && plan.sceneBrief) style = "scene3d";
  const reply = String(plan.reply || "").trim() || (intent === "video" ? "Here is your video." : "Here is your image.");

  if (style === "scene3d") {
    onStatus(L("check", "Checking"), { kind: "create" });
    const narr = cleanNarration(plan.narration);
    const problems = await review(api, contract, `3D scene.\nBrief: ${plan.sceneBrief || ""}\nOn-screen words and requirements: ${JSON.stringify(plan.instructions || [])}\nNarration: ${JSON.stringify(narr)}\nVoice: ${JSON.stringify(plan.voice || null)}`, onUsage);
    return build3d({ api, base, plan, text, intent, reply, labels, L, onStatus, onUsage, onError, contract, problems, narration: narr });
  }

  // ---- 2D motion graphics: enforce, repair once, build
  onStatus(L("check", "Checking"), { kind: "create" });
  const quality = plan.detail !== "full";
  let checked = enforce(plan.storyboard, text, intent, plan.storyboard && plan.storyboard.orientation, { quality });
  const rv = await review(api, contract, JSON.stringify(checked.sb), onUsage);
  rv.forEach((p) => checked.issues.push("Reviewer: " + p));
  if (checked.issues.length) {
    onStatus(L("fix", "Refining"), { kind: "create" });
    const fixMsg = `Check against the person's instructions found these problems:\n- ${checked.issues.join("\n- ")}\n\nReturn the complete corrected JSON object (same fields as before, with the storyboard fixed). Keep everything that was already right. Nothing else.`;
    try {
      const again = await callJson(api, [...base, { role: "assistant", content: JSON.stringify(plan).slice(0, 12000) }, { role: "user", content: fixMsg }], { onUsage, onError });
      if (again.json && again.json.storyboard) {
        const c2 = enforce(again.json.storyboard, text, intent, checked.sb.orientation, { quality });
        if (c2.issues.length <= checked.issues.length) { checked = c2; plan = { ...plan, ...again.json, reply: again.json.reply || plan.reply }; }
      }
    } catch (e) { /* keep the first plan */ }
  }
  const sb = checked.sb;
  const makeScene = (board) => ({ type: intent, duration: board.duration, orientation: board.orientation, code: kitCode, data: board });
  let attempt = 0;
  return {
    kind: "media",
    labels,
    text: String(plan.reply || reply).trim() || reply,
    scene: makeScene(sb),
    // called when rendering threw an error: drop risky custom code first, then ask the AI once
    async repair(errorMessage) {
      attempt++;
      const hadCustom = sb.scenes.some((s) => s && s.custom);
      if (hadCustom) {
        sb.scenes.forEach((s) => { if (s) delete s.custom; });
        return makeScene(sb);
      }
      if (attempt > 2) throw new Error("I could not finish that. Try a simpler idea.");
      const fix = await callJson(api, [...base, { role: "assistant", content: JSON.stringify({ ...plan, storyboard: sb }).slice(0, 12000) }, { role: "user", content: `Rendering failed with this error: ${errorMessage}\nReturn the complete corrected JSON object with a simpler, safer storyboard that still follows every instruction.` }], { onUsage, onError });
      if (!fix.json || !fix.json.storyboard) throw new Error("I could not finish that. Try a simpler idea.");
      const c = enforce(fix.json.storyboard, text, intent, sb.orientation);
      return makeScene(c.sb);
    },
  };
}

async function build3d({ api, base, plan, text, intent, reply, labels, L, onStatus, onUsage, onError, contract, problems = [], narration = [] }) {
  const c = extractConstraints(text);
  const orientation = c.orientation || (isFrame(plan.orientation) ? plan.orientation : "landscape");
  const len = intent === "image" ? "an image" : `a video of ${c.duration || "the length given in the brief"} seconds`;
  const brief = `THE PERSON'S REQUEST (follow it exactly):\n${text}\n\nDIRECTOR'S PLAN:\n${String(plan.sceneBrief || plan.analysis || "").slice(0, 5000)}\n\n${narration.length ? "\n\nVOICE-OVER (recorded separately and played at these times, so the picture must match what is being said at each moment; do not draw these words as captions unless the brief says so):\n" + narration.map((n) => `${n.at}s: ${n.text}`).join("\n") : ""}${problems.length ? "\n\nA REVIEWER FOUND THESE PROBLEMS IN THE PLAN. FIX THEM IN THE SCENE:\n- " + problems.join("\n- ") : ""}${contract && Array.isArray(contract.mustShow) && contract.mustShow.length ? "\n\nWords that must appear on screen exactly as written:\n- " + contract.mustShow.join("\n- ") : ""}\n\nMake ${len}, ${orientation}. ${(plan.instructions || []).length ? "Hard requirements from the person:\n- " + plan.instructions.map((i) => (i && i.text) || "").filter(Boolean).join("\n- ") : ""}`;
  let messages = [{ role: "system", content: builderSystem() }, { role: "user", content: brief }];
  let attempt = 0;
  const run = async (status) => {
    onStatus(status, { kind: "create" });
    const r = await complete(api, messages, { maxTokens: 24000, onError });
    if (onUsage) onUsage(r);
    const p = parseScene(r.text);
    return { p, r };
  };
  let { p, r } = await run(L("build", "Building"));
  if (!p.code) {
    messages = [...messages, { role: "assistant", content: r.text.slice(0, 1500) }, { role: "user", content: "Send the complete scene block now, as instructed. Make it shorter if needed." }];
    ({ p, r } = await run(L("build", "Building")));
  }
  if (!p.code) throw new Error("I could not build that scene. Try a simpler idea.");
  const toScene = (pp) => ({ type: intent, duration: c.duration || pp.duration, orientation: c.orientation || pp.orientation || orientation, code: pp.code, data: null });
  let last = r.text;
  return {
    kind: "media",
    labels,
    text: reply,
    narration,
    voice: plan.voice && typeof plan.voice === "object" ? { voice: plan.voice.voice === "male" ? "male" : "female", lang: String(plan.voice.lang || "en").slice(0, 12) } : { voice: "female", lang: "en" },
    scene: toScene(p),
    async repair(errorMessage) {
      attempt++;
      if (attempt > 4) throw new Error("I could not finish that scene. Try a simpler idea.");
      messages = [...messages, { role: "assistant", content: last.slice(0, 7000) }, { role: "user", content: `The scene failed: ${errorMessage}\nFix it and send the complete corrected scene block.` }];
      const out = await run(L("fix", "Fixing"));
      if (!out.p.code) throw new Error("I could not finish that scene. Try a simpler idea.");
      last = out.r.text;
      return toScene(out.p);
    },
  };
}
