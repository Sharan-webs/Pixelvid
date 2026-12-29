import * as native from "./native.js";
import * as db from "./db.js";
import { anyModelAvailable, customActive } from "./ai.js";
import { buildAiSection, applyAi, aiProblem, usingCustom, voiceKeyOverride } from "./aisettings.js";
import { think, classify, extractConstraints } from "./brain.js";
import { FRAMES, parseFrame } from "./frames.js";
import { recordVoiceover, recordLines, retimeToVoice } from "./voice.js";
import { MODE_HINT } from "./scenePrompt.js";
import { fetchPhotos, fetchMusic } from "./media.js";
import { renderImage, renderVideo, videoSupported, inspectScene3d } from "./engine.js";
import { CREDIT_COST, CREATOR_REPLY, HEARTBEAT_MS, APP_VERSION } from "./config.js";
import { icon } from "./icons.js";
import { learn, wantsMemory, memoryBlock, memoryText, memoryCount, clearMem } from "./memory.js";
applyAi(); // use the person's own API from the start if they chose one
import { startTerrain } from "./bg.js";
import { $, $$, h, fmt, relTime, toast, sleep, uid } from "./ui.js";

const app = document.getElementById("app");

const S = {
  queue: [],
  screen: "",
  splashDone: false,
  user: null,
  api: {}, appCfg: {}, credits: {},
  ready: { api: false, app: false, credits: false },
  chats: [], projects: [],
  chatId: null, newChatProject: null,
  mode: "auto",
  work: null,
  mediaUrls: {},
  notices: [],
  session: null,
};
const screens = {};
const layers = []; // back-button closers, top is last
let terrainStop = null;
let dbErrorShown = false;

window.__onBack = () => {
  const top = layers[layers.length - 1];
  if (top) { top(); return true; }
  return false;
};

const dbErr = (e) => {
  console.warn("db error", e && e.message);
  if (!dbErrorShown) { dbErrorShown = true; toast("Connection problem. Check your internet."); }
  db.logEvent(S.user && S.user.phone, "DB: " + (e && e.message));
};

// ================================================================ screens ===

function mount(name, cls, html) {
  const el = h("section", { class: "screen " + (cls || ""), id: "s-" + name, html });
  app.append(el);
  screens[name] = el;
  return el;
}

function show(name) {
  const prev = screens[S.screen];
  if (prev && prev !== screens[name]) {
    prev.classList.remove("on");
    prev.classList.add("leaving");
    setTimeout(() => prev.classList.remove("leaving"), 700);
  }
  screens[name].classList.add("on");
  S.screen = name;
  const bg = ["beta", "welcome", "auth", "logs", "profile", "perms"].includes(name);
  document.body.classList.toggle("bg-on", bg);
  if (bg && !terrainStop) terrainStop = startTerrain($("#bgcanvas"));
  if (!bg && terrainStop) {
    const stop = terrainStop;
    terrainStop = null;
    setTimeout(() => { if (!terrainStop) stop(); else stop(); }, 1100);
  }
}

// ---------------------------------------------------------------- splash ---
// The opening title card is a video bundled inside the app (assets/video/intro.mp4).
function buildSplash() {
  mount("splash", "", `<video class="splash-video" src="video/intro.mp4" poster="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAC0lEQVR4nGNgQAYAAA4AAamRc7EAAAAASUVORK5CYII=" playsinline preload="auto"></video>`);
}
function runSplash() {
  show("splash");
  const v = $(".splash-video");
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    try { v.pause(); } catch (e) { /* ignore */ }
    afterSplash();
  };
  v.addEventListener("playing", () => v.classList.add("on")); // stay invisible until the first real frame
  v.addEventListener("ended", finish);
  v.addEventListener("error", () => setTimeout(finish, 200)); // missing or unplayable video: carry on
  const p = v.play();
  if (p && p.catch) p.catch(() => { v.muted = true; v.play().catch(finish); }); // sound blocked: play it silently
  setTimeout(finish, 17000); // safety: the opening can never get stuck
}

// --------------------------------------------------------------- welcome ---
const TERMS = [
  ["What PixelX Motion Lab is", "A free motion graphics and presentation generator that turns your ideas into animated films and images with AI. It is provided as it is. Results can be wrong or surprising, and quality varies."],
  ["Fair use", "One person, one account. Do not try to exploit, abuse or overload PixelX Motion Lab. That means no scripts or bots, no attempts to get around credits, limits or bans, no fake or borrowed phone numbers, and no digging into the app to pull out keys or data."],
  ["What you may not create", "Sexual content, anything involving harm to minors, hate or harassment, threats, impersonation of real people, scams, malware, or anything illegal or that infringes someone else's rights."],
  ["Credits and limits", "Daily credits are shared by everyone. A chat message costs 1 credit, an image 8 and a video 20. When the daily credits run out, PixelX Motion Lab pauses until they are added again. The team can pause, restrict or change the app at any time."],
  ["Your data", "We keep your mobile number, name, age, a device identifier, the prompts you send and basic usage such as when you are online. We use it to run, protect and improve the app. Your prompts are sent to third-party AI providers to produce results, so never type passwords or private details."],
  ["Your creations", "Videos and images are saved on your phone. You are responsible for how you use them and for checking that they are safe to share."],
  ["Enforcement", "Accounts that break these rules can be banned without warning. A registered number stays on record."],
  ["Changes", "These terms may be updated. Using PixelX Motion Lab after an update means you accept it."],
];
function buildWelcome() {
  const el = mount("welcome", "", `
    <div class="w-head">
      <div class="mark">${icon("mark")}</div>
      <p class="w-kicker">Welcome to</p>
      <h1 class="w-title">PixelX Motion Lab</h1>
      <p class="w-sub"><b>Motion graphics and presentation generator.</b><br>Designed animated films from a single idea.</p>
    </div>
    <div class="terms"><div class="terms-scroll">
      <h3>Terms of use, in short</h3>
      ${TERMS.map(([t, p]) => `<h4>${t}</h4><p>${p}</p>`).join("")}
      <p class="fine">By continuing you confirm that you are 13 or older and that you accept these terms. PixelX Motion Lab is made by Dodex Developers.</p>
    </div></div>
    <div class="w-foot"><button class="btn primary" id="accept">Accept and continue</button></div>`);
  $("#accept", el).onclick = () => {
    localStorage.setItem("px_terms", "1");
    show("auth");
  };
}

// ------------------------------------------------------------------ beta ---
// Shown once on a first install, before the welcome page. One page, no scrolling.
function buildBeta() {
  const el = mount("beta", "beta", `
    <div class="beta-in">
      <div class="caution"><i class="ring"></i><i class="ring r2"></i>${icon("alert")}</div>
      <p class="w-kicker">Please read</p>
      <h1 class="beta-title">This app is in beta</h1>
      <p class="beta-text">PixelX Motion Lab is still in its beta version, so you may run into bugs, and some generations may be interrupted.</p>
      <p class="beta-text">Please send your bug reports and feedback from <b>Settings</b>. They help us improve the app.</p>
    </div>
    <div class="w-foot"><button class="btn primary" id="betaGo">Continue</button></div>`);
  $("#betaGo", el).onclick = () => {
    try { localStorage.setItem("px_beta", "1"); } catch (e) { /* ignore */ }
    show("welcome");
  };
}

// ------------------------------------------------------------------ auth ---
let authTab = "signin";
function buildAuth() {
  const el = mount("auth", "auth", `
    <div class="seg" id="seg"><i></i><button class="on" data-t="signin">Sign in</button><button data-t="register">Register</button></div>
    <h2 id="authTitle">Welcome back</h2>
    <p class="lead" id="authLead"></p>
    <p class="label">Mobile number</p>
    <input class="field" id="phone" type="tel" inputmode="numeric" autocomplete="tel" maxlength="16" placeholder="Your mobile number">
    <div class="err-text" id="authErr"></div>
    <button class="btn primary" id="authGo">Sign in</button>
    <p class="hint" id="authHint">New here? Choose Register above.</p>`);
  const setTab = (t) => {
    authTab = t;
    $("#seg", el).classList.toggle("r", t === "register");
    $$("#seg button", el).forEach((b) => b.classList.toggle("on", b.dataset.t === t));
    $("#authTitle", el).textContent = t === "register" ? "Create your account" : "Welcome back";
    $("#authGo", el).textContent = t === "register" ? "Register" : "Sign in";
    $("#authHint", el).textContent = t === "register" ? "Register once per phone. Already did? Choose Sign in." : "New here? Choose Register above.";
    authError("");
  };
  $$("#seg button", el).forEach((b) => (b.onclick = () => setTab(b.dataset.t)));
  $("#phone", el).addEventListener("input", () => authError(""));
  $("#authGo", el).onclick = submitAuth;
  $("#phone", el).addEventListener("keydown", (e) => { if (e.key === "Enter") submitAuth(); });
}
function authError(msg, withSettings) {
  const box = $("#authErr");
  box.innerHTML = "";
  box.append(msg);
  if (withSettings) box.append(" ", h("span", { class: "link", onclick: () => native.openSettings() }, "Open settings"));
  const f = $("#phone");
  f.classList.remove("err");
  if (msg) { void f.offsetWidth; f.classList.add("err"); }
}
function waitForPhonePermission() {
  return new Promise((res) => {
    const off = native.onPermissions((p) => { off(); clearTimeout(t); res(!!p.phone); });
    const t = setTimeout(() => { off(); res(!!native.permissions().phone); }, 30000);
    native.requestPermission("phone", false);
  });
}
let authBusy = false;
async function submitAuth() {
  if (authBusy) return;
  const btn = $("#authGo");
  const digits = $("#phone").value.replace(/\D/g, "");
  if (digits.length < 10) return authError("Enter a valid mobile number.");
  const id = digits.slice(-10);
  authBusy = true;
  const label = btn.textContent;
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span>';
  const fail = (m, s) => { authBusy = false; btn.disabled = false; btn.textContent = label; authError(m, s); };
  try {
    if (!native.permissions().phone) {
      const ok = await waitForPhonePermission();
      if (!ok) return fail("Allow phone access so PixelX Motion Lab can check the SIM in this phone.", true);
    }
    const sim = native.checkSim(digits);
    if (!sim.ok) {
      return fail(sim.reason === "no_permission" ? "Allow phone access so PixelX Motion Lab can check the SIM in this phone." : "No SIM detected for this number on this device.", sim.reason === "no_permission");
    }
    let existing;
    try { existing = await db.getUser(id); } catch (e) { return fail("Could not reach the server. Check your internet and try again."); }
    if (authTab === "signin" && !existing) return fail("This number isn't registered. Please register first.");
    if (authTab === "register" && existing) return fail("This number is already registered. Please sign in.");
    authBusy = false; btn.disabled = false; btn.textContent = label;
    runLogs({ tab: authTab, id, sim, existing });
  } catch (e) {
    fail("Something went wrong. Please try again.");
  }
}

// ------------------------------------------------------------------ logs ---
const LOG_LINES = ["Checking", "Fetching", "Preparing", "Rooting sim", "Saving", "Creating profile"]; // registration
const SIGNIN_LINES = ["Checking", "Accessing", "Processing", "Allocating", "Saving", "Showing profile"];
function buildLogs() {
  mount("logs", "logs", `<h2 id="logTitle">Signing you in</h2><div id="logList"></div><div class="bar"><i id="logBar"></i></div>`);
}
async function runLogs(ctx) {
  const list = $("#logList");
  list.innerHTML = "";
  $("#logBar").style.width = "0";
  $("#logTitle").textContent = ctx.tab === "register" ? "Setting things up" : "Signing you in";
  const rows = (ctx.tab === "register" ? LOG_LINES : SIGNIN_LINES).map((l) => {
    const row = h("div", { class: "log" }, h("span", { class: "g" }), h("span", {}, l + (l.endsWith("profile") ? "" : "")));
    list.append(row);
    return row;
  });
  show("logs");
  const STEP = 1050; // 6 lines x 1.05s = 6.3s minimum
  const started = Date.now();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    row.classList.add("on");
    row.firstChild.innerHTML = '<span class="spin"></span>';
    $("#logBar").style.width = Math.round(((i + 1) / rows.length) * 100) + "%";
    await sleep(STEP);
    row.classList.add("done");
    row.firstChild.innerHTML = icon("check");
  }
  const wait = 6000 - (Date.now() - started);
  if (wait > 0) await sleep(wait);
  await sleep(350);
  if (ctx.tab === "register") {
    S.pending = { phone: ctx.id, simVerified: !!ctx.sim.verified };
    $("#pName").value = ""; $("#pAge").value = ""; profileError("");
    show("profile");
  } else {
    S.user = ctx.existing;
    localStorage.setItem("px_user", ctx.id);
    localStorage.setItem("px_profile", JSON.stringify({ phone: ctx.id, name: ctx.existing.name }));
    db.patchUser(ctx.id, { deviceId: native.deviceId(), simVerified: !!ctx.sim.verified, lastLogin: Date.now(), version: APP_VERSION }).catch(() => {});
    enterApp();
  }
}

// --------------------------------------------------------------- profile ---
function buildProfile() {
  const el = mount("profile", "auth", `
    <h2>Tell us about you</h2>
    <p class="lead">This is how you will appear in PixelX Motion Lab.</p>
    <p class="label">Name</p>
    <input class="field" id="pName" type="text" maxlength="30" autocomplete="given-name" placeholder="Your name">
    <p class="label" style="margin-top:16px">Age</p>
    <input class="field" id="pAge" type="tel" inputmode="numeric" maxlength="2" placeholder="Your age">
    <div class="err-text" id="pErr"></div>
    <button class="btn primary" id="pGo">Save and continue</button>`);
  $("#pGo", el).onclick = saveProfile;
}
function profileError(m) { $("#pErr").textContent = m; }
let profileBusy = false;
async function saveProfile() {
  if (profileBusy) return;
  const name = $("#pName").value.trim().replace(/\s+/g, " ");
  const age = parseInt($("#pAge").value, 10);
  if (name.length < 2) return profileError("Enter your name.");
  if (!(age >= 5 && age <= 99)) return profileError("Enter a valid age.");
  if (age < 13) return profileError("You must be 13 or older to use PixelX Motion Lab.");
  profileBusy = true;
  const btn = $("#pGo");
  btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
  try {
    const user = { phone: S.pending.phone, name, age, deviceId: native.deviceId(), simVerified: S.pending.simVerified };
    await db.createUser(user);
    S.user = { ...user, banned: false };
    localStorage.setItem("px_user", user.phone);
    localStorage.setItem("px_profile", JSON.stringify({ phone: user.phone, name }));
    enterApp();
  } catch (e) {
    profileError("Could not save. Check your internet and try again.");
  } finally {
    profileBusy = false; btn.disabled = false; btn.textContent = "Save and continue";
  }
}

// ----------------------------------------------------------- permissions ---
const PERMS = [
  { k: "notifications", ic: "bell", t: "Notifications", d: "Shows progress while a video is being made." },
  { k: "phone", ic: "sim", t: "Phone and SIM", d: "Checks that your number belongs to this phone." },
  { k: "battery", ic: "battery", t: "Background and battery", d: "Lets PixelX Motion Lab keep working when you switch apps." },
];
function buildPerms() {
  const el = mount("perms", "perms", `
    <div class="top"><h2>Allow what PixelX Motion Lab needs</h2><p class="lead">Tap each one. Settings open automatically and you come back here.</p></div>
    <div class="perm-list" id="permList"></div>
    <div class="foot"><button class="btn primary" id="permGo" disabled>Continue</button></div>`);
  const list = $("#permList", el);
  PERMS.forEach((p) => {
    list.append(h("div", { class: "perm", "data-k": p.k },
      h("div", { class: "ic", html: icon(p.ic) }),
      h("div", { class: "tx" }, h("b", {}, p.t), h("span", {}, p.d)),
      h("button", { class: "go", onclick: () => native.requestPermission(p.k, true) }, "Allow")));
  });
  $("#permGo", el).onclick = () => startHome();
}
function paintPerms(state) {
  const s = state || native.permissions();
  $$(".perm").forEach((row) => {
    const done = !!s[row.dataset.k];
    row.classList.toggle("done", done);
    const b = $(".go", row);
    b.innerHTML = done ? icon("check") + "Done" : "Allow";
  });
  $("#permGo").disabled = !PERMS.every((p) => s[p.k]);
}
const allPermsDone = () => { const s = native.permissions(); return PERMS.every((p) => s[p.k]); };
let permTimer = null;
function showPerms() {
  show("perms");
  paintPerms();
  $$(".perm").forEach((r, i) => { r.classList.remove("in"); setTimeout(() => r.classList.add("in"), 350 + i * 260); });
  clearInterval(permTimer);
  permTimer = setInterval(() => { if (S.screen !== "perms") return clearInterval(permTimer); paintPerms(); }, 1000);
}
native.onPermissions((p) => { if (S.screen === "perms") paintPerms(p); });

// ------------------------------------------------------------------ boot ---
function startPresence() {
  const ping = () => db.presencePing(S.user ? S.user.phone : "").catch(() => {});
  ping();
  setInterval(ping, HEARTBEAT_MS);
  window.addEventListener("pagehide", () => { db.presenceOff().catch(() => {}); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") ping(); });
}

async function afterSplash() {
  S.splashDone = true;
  evaluate();
  const id = localStorage.getItem("px_user");
  if (id) {
    let u = null;
    try { u = await db.getUser(id); } catch (e) {
      try { const c = JSON.parse(localStorage.getItem("px_profile") || "null"); if (c && c.phone === id) u = { phone: id, name: c.name }; } catch (e2) { /* ignore */ }
    }
    if (u) { S.user = u; return enterApp(); }
  }
  const first = !localStorage.getItem("px_terms");
  show(first ? (localStorage.getItem("px_beta") ? "welcome" : "beta") : "auth");
}

function enterApp() {
  if (allPermsDone()) startHome();
  else showPerms();
}

// ============================================================ live state ===

function remaining() {
  const c = S.credits;
  if (!c.limit) return Infinity; // no daily limit set by the admin = unlimited
  const used = c.day === db.today() ? c.used || 0 : 0;
  return (c.limit || 0) - used;
}

function blockReason() {
  if (!S.splashDone) return null;
  if (S.user && S.user.banned) return "banned";
  if (!(S.ready.api && S.ready.app && S.ready.credits)) return null;
  const own = usingCustom(); // the person's own API: the app's AI and daily credits do not apply
  if (!own && !anyModelAvailable(S.api)) return "models";
  if ((S.appCfg.restrictedUntil || 0) > Date.now()) return "restricted";
  if (!own && remaining() <= 0) return "credits";
  return null;
}

const LOCK_TEXT = {
  models: ["Under management", "The app is currently under management. Please check back soon."],
  restricted: ["Under management", "Please co-operate. The app is temporarily unavailable."],
  credits: ["Under management", "Today's capacity has been reached. The app will be back soon."],
  banned: ["Access suspended", "This account has been suspended by the administrator."],
};
let lockEl, lockReason = null, restrictTimer = null;
function buildLock() {
  lockEl = h("div", { class: "lock", html: `
    <div class="rings"><i></i><i></i><i></i>${icon("shield")}</div>
    <h2></h2><p></p><button class="btn ghost">Exit app</button>` });
  $("button", lockEl).onclick = () => native.exitApp();
  app.append(lockEl);
}
function evaluate() {
  const r = blockReason();
  if (r !== lockReason) {
    lockReason = r;
    if (r) {
      $("h2", lockEl).textContent = LOCK_TEXT[r][0];
      $("p", lockEl).textContent = LOCK_TEXT[r][1];
      lockEl.classList.add("on");
    } else {
      lockEl.classList.remove("on");
    }
  }
  clearTimeout(restrictTimer);
  const until = S.appCfg.restrictedUntil || 0;
  if (until > Date.now()) restrictTimer = setTimeout(evaluate, until - Date.now() + 300);
  if (S.screen === "home") paintComposer();
}

function startListeners() {
  db.onApi((d) => { S.api = d; S.ready.api = true; evaluate(); }, dbErr);
  db.onApp((d) => { S.appCfg = d; S.ready.app = true; handleRefreshSignal(d); evaluate(); }, dbErr);
  db.onCredits((d) => { S.credits = d; S.ready.credits = true; evaluate(); renderSettings(); }, dbErr);
  db.onNotices((list) => { S.notices = list; showNextNotice(); }, dbErr);
}

// ---------------------------------------------------------- admin messages ---
// Every message is shown once. The id is remembered on this phone, so a message already seen never comes back.
// A message the admin deletes while it is open closes at once. "link" messages get an Open link button.
let modalOpen = null, closeNotice = null;
const seenIds = () => { try { return new Set(JSON.parse(localStorage.getItem("px_seen_notices") || "[]")); } catch (e) { return new Set(); } };
function markSeen(id) {
  const s = seenIds(); s.add(id);
  try { localStorage.setItem("px_seen_notices", JSON.stringify([...s].slice(-200))); } catch (e) { /* storage full: worst case it shows once more */ }
}
function showNextNotice() {
  if (!S.user || S.splashDone === false) { return; }
  const list = S.notices || [];
  if (modalOpen && !list.some((n) => n.id === modalOpen) && closeNotice) closeNotice();
  if (modalOpen) return;
  const seen = seenIds();
  const mine = list
    .filter((n) => !seen.has(n.id) && (!n.target || n.target === "all" || n.target === S.user.phone) && Date.now() - (n.createdAt || 0) < 7 * 86400000)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))[0];
  if (!mine) return;
  modalOpen = mine.id;
  markSeen(mine.id); // counted as seen the moment it appears
  const link = mine.link && /^https?:\/\//i.test(mine.link) ? mine.link : "";
  closeNotice = openModal({
    title: "Message",
    text: mine.message || "",
    dismissible: true,
    buttons: link ? [{ label: "Open link", primary: true, onClick: () => { native.openLink(link); } }] : [],
    onClose: () => { modalOpen = null; closeNotice = null; setTimeout(showNextNotice, 400); },
  });
}
// the admin can tell every phone to clear its message memory
function handleRefreshSignal(cfg) {
  const at = (cfg && cfg.refreshAt) || 0;
  const last = Number(localStorage.getItem("px_refresh_at") || 0);
  if (at && at > last) {
    try { localStorage.setItem("px_refresh_at", String(at)); localStorage.removeItem("px_seen_notices"); } catch (e) { /* ignore */ }
    if (modalOpen && closeNotice) closeNotice();
  }
}

// ================================================================= modal ===
let modalWrap;
function buildModal() {
  modalWrap = h("div", { class: "modal-wrap" });
  app.append(modalWrap);
}
function openModal({ title, text, input, dismissible = true, buttons = [], onClose }) {
  modalWrap.innerHTML = "";
  const box = h("div", { class: "modal" });
  const close = () => {
    modalWrap.classList.remove("on");
    const i = layers.indexOf(close);
    if (i >= 0) layers.splice(i, 1);
    onClose && onClose();
  };
  if (dismissible) box.append(h("button", { class: "x", html: icon("close"), onclick: close }));
  box.append(h("h3", {}, title));
  if (text) box.append(h("p", {}, text));
  let field;
  if (input && input.multiline) { field = h("textarea", { class: "field area", maxlength: "700", rows: "5", placeholder: input.placeholder || "" }); box.append(field); }
  else if (input) { field = h("input", { class: "field", type: "text", maxlength: "40", placeholder: input.placeholder || "", value: input.value || "" }); box.append(field); }
  if (buttons.length) {
    const row = h("div", { class: "btns" });
    buttons.forEach((b) => row.append(h("button", { class: "btn " + (b.danger ? "danger" : b.primary ? "primary" : "ghost"), onclick: () => { const keep = b.onClick && b.onClick(field ? field.value : ""); if (!b.keepOpen && keep !== false) close(); } }, b.label)));
    box.append(row);
  }
  modalWrap.append(box);
  requestAnimationFrame(() => { modalWrap.classList.add("on"); if (field) field.focus(); });
  if (dismissible) layers.push(close);
  else layers.push(() => {}); // swallow back button for forced dialogs
  return close;
}

// ============================================================ settings ===

const NAME_CHANGES_PER_MONTH = 2;
const ADMIN_INSTAGRAM = "https://www.instagram.com/_sharan.in/";
let settingsEl = null;

function nameChangesLeft() {
  const nc = (S.user && S.user.nameChanges) || {};
  const used = nc.month === db.today().slice(0, 7) ? nc.count || 0 : 0;
  return Math.max(0, NAME_CHANGES_PER_MONTH - used);
}
function creditNumbers() {
  const c = S.credits || {};
  const used = c.day === db.today() ? c.used || 0 : 0;
  const limit = c.limit || 0;
  return { used, limit, unlimited: !limit, left: limit ? Math.max(0, limit - used) : Infinity };
}
const num = (n) => Number(n || 0).toLocaleString("en-US");

// Live facts the AI may use when the person asks about their account in chat.
function appFacts() {
  const cr = creditNumbers();
  return [
    `Username: ${S.user ? S.user.name : "unknown"}`,
    cr.unlimited ? `Credits today: ${cr.used} used, no daily limit is set, so usage is unlimited` : `Credits today: ${cr.used} used of ${cr.limit}, ${cr.left} left (the daily credit resets every day)`,
    `Credit costs per request: chat ${CREDIT_COST.chat}, image ${CREDIT_COST.image}, video ${CREDIT_COST.video}`,
    `Username changes left this month: ${nameChangesLeft()} of ${NAME_CHANGES_PER_MONTH}`,
    `Saved chats: ${S.chats.length}`,
    `Today's date: ${db.today()}`,
  ].join("\n");
}

function buildSettings() {
  settingsEl = h("div", { class: "settings" });
  app.append(settingsEl);
}
function openSettings() {
  closeDrawer();
  renderSettings();
  settingsEl.classList.add("on");
  if (!layers.includes(closeSettings)) layers.push(closeSettings);
  if (S.user) db.getUser(S.user.phone).then((u) => { if (u) { S.user = { ...S.user, ...u }; renderSettings(); } }).catch(() => {});
}
function closeSettings() {
  if (!settingsEl) return;
  settingsEl.classList.remove("on");
  const i = layers.indexOf(closeSettings);
  if (i >= 0) layers.splice(i, 1);
}

function setRow(iconName, title, sub, onclick, opts = {}) {
  return h("button", { class: "set-row" + (opts.danger ? " danger" : ""), onclick },
    h("span", { class: "ri", html: icon(iconName) }),
    h("span", { class: "rt" }, h("b", {}, title), sub ? h("small", {}, sub) : null),
    h("span", { class: "rc" }, opts.value ? h("em", {}, opts.value) : null, h("i", { html: icon(opts.right || "chevron") })));
}

function renderSettings() {
  if (!settingsEl) return;
  const old = $(".body", settingsEl);
  const keep = old ? old.scrollTop : 0;
  settingsEl.innerHTML = "";
  const name = S.user ? S.user.name : "";
  const cr = creditNumbers();
  const pct = cr.unlimited ? 0 : Math.min(100, (cr.used / cr.limit) * 100);
  const low = !cr.unlimited && cr.left <= cr.limit * 0.15;
  settingsEl.append(h("div", { class: "hbar" },
    h("button", { class: "ibtn", html: icon("back"), onclick: closeSettings, "aria-label": "Back" }),
    h("div", { class: "ttl" }, "Settings"),
    h("div", { style: "width:44px" })));
  const body = h("div", { class: "body" });
  body.append(
    h("div", { class: "set-profile" },
      h("div", { class: "avatar big" }, (name[0] || "?").toUpperCase()),
      h("div", {}, h("b", {}, name), h("small", {}, "PixelX Motion Lab account"))),

    h("div", { class: "set-sec" }, "Usage"),
    h("div", { class: "set-credits" },
      h("div", { class: "sc-top" }, h("span", { class: "sc-lbl" }, h("i", { html: icon("coin") }), "My credits"), h("span", { class: "sc-live" }, h("i", {}), "Live")),
      h("div", { class: "sc-big" }, num(cr.used), cr.unlimited ? h("span", {}, " used today") : h("span", {}, "/" + num(cr.limit))),
      h("div", { class: "sc-bar" + (low ? " low" : "") }, h("i", { style: "width:" + (cr.unlimited ? 100 : pct) + "%" })),
      h("div", { class: "sc-sub" }, cr.unlimited ? "No daily limit is set" : num(cr.left) + " left today. Resets every day."),
      h("div", { class: "sc-costs" }, `Chat ${CREDIT_COST.chat}  \u00b7  Image ${CREDIT_COST.image}  \u00b7  Video ${CREDIT_COST.video}`)),

    h("div", { class: "set-sec" }, "Account"),
    h("div", { class: "set-group" },
      setRow("user", "Username", nameChangesLeft() + " of " + NAME_CHANGES_PER_MONTH + " changes left this month", changeName, { value: name, right: "pencil" })),

    h("div", { class: "set-sec" }, "AI"),
    aiSection().el,

    h("div", { class: "set-sec" }, "Data and storage"),
    h("div", { class: "set-group" },
      setRow("refresh", "Refresh app", "Clear cache and temporary files to keep it fast", refreshApp),
      setRow("trash", "Delete chat history", "Permanently remove every chat", deleteHistory, { danger: true })),

    h("div", { class: "set-sec" }, "Support"),
    h("div", { class: "set-group" },
      setRow("pencil", "Saved memory", memoryCount(S.user.phone) ? memoryCount(S.user.phone) + " saved on this phone" : "Say \"remember ...\" in the chat", openMemory),
      setRow("chat", "Send feedback", "Report a bug or share an idea", sendFeedback),
      setRow("camera", "Contact admin", "@_sharan.in on Instagram", () => native.openLink(ADMIN_INSTAGRAM), { right: "open" })),

    h("div", { class: "set-foot" }, "PixelX Motion Lab \u00B7 v" + APP_VERSION));
  settingsEl.append(body);
  body.scrollTop = keep;
}

let aiSec = null;
function aiSection() {
  if (!aiSec) aiSec = buildAiSection({ closeSettings: () => closeSettings(), onChange: () => evaluate() });
  aiSec.paint();
  return aiSec;
}

function prevUserText(chat) {
  const u = ((chat && chat.messages) || []).filter((m) => m.role === "user");
  return u.length > 1 ? u[u.length - 2].text : "";
}

function openMemory() {
  const uid = S.user.phone;
  openModal({
    title: "Saved memory",
    text: memoryText(uid),
    buttons: [
      { label: "Close" },
      ...(memoryCount(uid) ? [{ label: "Clear all", danger: true, onClick: () => { clearMem(uid); toast("Memory cleared"); } }] : []),
    ],
  });
}

function sendFeedback() {
  openModal({
    title: "Send feedback",
    text: "Tell us about a bug or share an idea. If it is a bug, please say what you were doing when it happened.",
    input: { multiline: true, placeholder: "Write your message here" },
    buttons: [
      { label: "Cancel" },
      { label: "Send", primary: true, onClick: (v) => {
        const text = String(v || "").trim();
        if (text.length < 5) { toast("Please write a little more"); return false; }
        const last = Number(localStorage.getItem("px_fb_at") || 0);
        if (Date.now() - last < 20000) { toast("Please wait a few seconds before sending again"); return false; }
        try { localStorage.setItem("px_fb_at", String(Date.now())); } catch (e) { /* ignore */ }
        db.addFeedback({ uid: S.user && S.user.phone, username: S.user && S.user.name, text, version: APP_VERSION })
          .then(() => toast("Thank you. Your feedback was sent."))
          .catch(() => toast("Could not send. Check your internet and try again."));
      } },
    ],
  });
}

function changeName() {
  const left = nameChangesLeft();
  if (left <= 0) {
    openModal({ title: "No changes left", text: "You can change your username " + NAME_CHANGES_PER_MONTH + " times a month. Try again next month.", buttons: [{ label: "OK", primary: true }] });
    return;
  }
  const close = openModal({
    title: "Change username",
    text: left + " of " + NAME_CHANGES_PER_MONTH + " changes left this month.",
    input: { placeholder: "New username", value: S.user.name },
    buttons: [
      { label: "Cancel" },
      { label: "Save", primary: true, keepOpen: true, onClick: async (v) => {
        const next = v.replace(/\s+/g, " ").trim();
        if (next.length < 2 || next.length > 24 || !/^[\p{L}\p{N} ._-]+$/u.test(next)) { toast("Use 2 to 24 letters, numbers, spaces, . _ or -"); return; }
        if (next === S.user.name) { toast("That is already your username"); return; }
        try {
          const r = await db.changeUsername(S.user.phone, next, NAME_CHANGES_PER_MONTH);
          S.user = { ...S.user, name: next, nameChanges: r };
          try { localStorage.setItem("px_profile", JSON.stringify({ phone: S.user.phone, name: next })); } catch (e) { /* ignore */ }
          close(); renderSettings(); renderDrawer(); toast("Username changed");
        } catch (e) {
          toast(e.message === "limit" ? "No changes left this month" : "Could not change it. Check your connection.");
        }
      } },
    ],
  });
}

function deleteHistory() {
  if (S.work) { toast("Wait for the current work to finish"); return; }
  const close = openModal({
    title: "Delete all chat history?",
    text: "This permanently deletes every chat in your account. It cannot be undone. Your credits and username stay the same.",
    buttons: [
      { label: "Cancel" },
      { label: "Delete everything", danger: true, keepOpen: true, onClick: async () => {
        try {
          const n = await db.deleteAllChats(S.user.phone);
          close();
          S.chats = [];
          newChat();
          renderSettings();
          toast(n ? "Chat history deleted" : "There was no chat history");
        } catch (e) {
          close();
          toast("Could not delete. Check your connection and try again.");
        }
      } },
    ],
  });
}

async function refreshApp() {
  if (S.work) { toast("Wait for the current work to finish"); return; }
  toast("Refreshing...");
  try { if (window.caches) { const ks = await caches.keys(); await Promise.all(ks.map((k) => caches.delete(k))); } } catch (e) { /* ignore */ }
  try { sessionStorage.clear(); } catch (e) { /* ignore */ }
  const r = native.refreshApp();
  renderChat(false);
  renderDrawer();
  const mb = (r.freedBytes || 0) / 1048576;
  toast(mb >= 0.05 ? "Refreshed. Freed " + mb.toFixed(1) + " MB" : "Refreshed. Your app is clean and fast");
}

// ================================================================== home ===

const SUGGESTIONS = [
  "A neon city at night with the camera flying through the streets",
  "A glowing planet with rings, slow cinematic orbit",
  "Make an image of a floating island with waterfalls at sunset",
];
function buildHome() {
  const el = mount("home", "", `
    <div class="hbar">
      <button class="ibtn" id="btnMenu" aria-label="Menu">${icon("menu")}</button>
      <div class="ttl" id="hTitle">PixelX Motion Lab</div>
      <button class="ibtn" id="btnNew" aria-label="New chat">${icon("plus")}</button>
    </div>
    <div class="msgs" id="msgs"></div>
    <div class="comp">
      <div class="chips" id="chips">
        <button class="chip on" data-m="auto">${icon("wand")}Auto</button>
        <button class="chip" data-m="image">${icon("image")}Image</button>
        <button class="chip" data-m="video">${icon("video")}Video</button>
      </div>
      <div class="box">
        <textarea id="inp" rows="1" placeholder="Describe a video, a picture, or ask anything"></textarea>
        <button class="send" id="btnSend" disabled aria-label="Send">${icon("send")}</button>
      </div>
    </div>`);
  $("#btnMenu", el).onclick = openDrawer;
  $("#btnNew", el).onclick = () => newChat();
  $$(".chip", el).forEach((c) => (c.onclick = () => { S.mode = c.dataset.m; paintChips(); }));
  const inp = $("#inp", el);
  const msgsBox = $("#msgs", el);
  msgsBox.dataset.stick = "1";
  msgsBox.addEventListener("scroll", () => { msgsBox.dataset.stick = msgsBox.scrollHeight - msgsBox.scrollTop - msgsBox.clientHeight < 140 ? "1" : "0"; }, { passive: true });
  inp.addEventListener("input", () => { inp.style.height = "42px"; inp.style.height = Math.min(130, Math.max(42, inp.scrollHeight)) + "px"; paintComposer(); });
  $("#btnSend", el).onclick = onSend;
}
function paintChips() { $$(".chip").forEach((c) => c.classList.toggle("on", c.dataset.m === S.mode)); }
function paintComposer() {
  const inp = $("#inp");
  if (!inp) return;
  const busy = !!S.work;
  $("#btnSend").disabled = !inp.value.trim() || !!lockReason;
  inp.placeholder = busy ? "Working on it. You can still send a message" : "Describe a video, a picture, or ask anything";
}
function onSend() {
  const inp = $("#inp");
  const text = inp.value.trim();
  if (!text || lockReason) return;
  const problem = aiProblem();
  if (problem) { toast(problem); return; }
  inp.value = ""; inp.style.height = "42px";
  const mode = S.mode;
  S.mode = "auto"; paintChips();
  if (S.work) { enqueue(text, mode); return; }
  send(text, mode);
}

// A creation is already running: the new message is saved in its chat right away and starts when the running one is finished.
async function enqueue(text, mode) {
  const chat = ensureChat(text);
  const userMsg = { id: uid(), role: "user", text, t: Date.now() };
  S.queue.push({ chat, userMsg, text, mode });
  renderChat(true);
  paintComposer();
  await addMsg(chat, userMsg);
}
function runQueue() {
  if (S.work) return;
  const q = S.queue.shift();
  if (q) setTimeout(() => { if (!S.work) send(q.text, q.mode, q); else S.queue.unshift(q); }, 350);
}

function startHome() {
  clearInterval(permTimer);
  startSession();
  show("home");
  renderChat(true);
  renderDrawer();
  showNextNotice();
}

function startSession() {
  if (S.session) return;
  const id = S.user.phone;
  S.session = {
    unsubs: [
      db.onUser(id, (u) => { if (u) { S.user = { ...S.user, ...u }; evaluate(); renderDrawer(); renderSettings(); } }, dbErr),
      db.onChats(id, (list) => { S.chats = list; renderDrawer(); if (S.screen === "home") renderChat(false); }, dbErr),
      db.onProjects(id, (list) => { S.projects = list; if (sheetEl && sheetEl.classList.contains("on")) renderSheet(); }, dbErr),
    ],
  };
  db.markOnline(id).catch(() => {});
  S.session.timer = setInterval(() => db.heartbeat(id).catch(() => {}), HEARTBEAT_MS);
  window.addEventListener("pagehide", () => { db.markOffline(id).catch(() => {}); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") db.heartbeat(id).catch(() => {}); });
}

const currentChat = () => S.chats.find((c) => c.id === S.chatId) || null;

function msgEl(m) {
  if (m.role === "user") return h("div", { class: "m-user" }, m.text);
  const wrap = h("div", { class: "m-ai" + (m.error ? " error" : "") });
  if (m.text) wrap.innerHTML = fmt(m.text);
  if (m.media) wrap.append(mediaEl(m.media));
  return wrap;
}
function mediaUrl(md) {
  return S.mediaUrls[md.name] || (native.isNative ? "https://appassets.androidplatform.net/media/" + md.name : "");
}
function mediaEl(md) {
  const wrap = h("div", { class: "media" });
  const url = mediaUrl(md);
  const gone = () => { wrap.innerHTML = ""; wrap.append(h("div", { class: "gone" }, "This " + md.type + " is not on this device.")); };
  if (!url) { gone(); return wrap; }
  if (md.type === "video") {
    const v = h("video", { src: url + "#t=0.1", controls: true, playsinline: true, preload: "metadata" });
    v.addEventListener("error", gone);
    v.addEventListener("loadedmetadata", () => { const box = $("#msgs"); if (box && box.dataset.stick === "1") box.scrollTop = box.scrollHeight; });
    wrap.append(v);
  } else {
    const img = h("img", { src: url, alt: "Generated image" });
    img.addEventListener("error", gone);
    img.onclick = () => openImage(url);
    wrap.append(img);
  }
  const cap = h("div", { class: "cap" }, h("span", {}, (md.type === "video" ? (md.dur ? Math.round(md.dur) + " s video" : "Video") : "Image") + (md.gallery ? " saved to gallery" : " saved in the app")));
  if (md.gallery) cap.append(h("button", { html: icon("open") + "Open", onclick: () => native.openUri(md.gallery, md.type === "video" ? "video/mp4" : "image/png") }));
  wrap.append(cap);
  return wrap;
}

let imgView;
function openImage(url) {
  if (!imgView) {
    imgView = h("div", { class: "imgview" }, h("img"), h("button", { class: "ibtn", html: icon("close") }));
    app.append(imgView);
  }
  const close = () => { imgView.classList.remove("on"); const i = layers.indexOf(close); if (i >= 0) layers.splice(i, 1); };
  $("img", imgView).src = url;
  $(".ibtn", imgView).onclick = close;
  imgView.classList.add("on");
  layers.push(close);
}

function stick() {
  const b = $("#msgs");
  if (b && b.dataset.stick === "1") b.scrollTop = b.scrollHeight;
}

function renderChat(forceBottom) {
  const box = $("#msgs");
  if (!box) return;
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  const chat = currentChat();
  const working = S.work && S.work.chatId === S.chatId;
  const waiting = S.queue.some((q) => q.chat.id === S.chatId);
  if (S.work) S.work.el.remove();
  box.innerHTML = "";
  $("#hTitle").textContent = chat ? chat.title : "PixelX Motion Lab";
  if ((!chat || !chat.messages || !chat.messages.length) && !working && !waiting) {
    const name = S.user ? S.user.name : "";
    const empty = h("div", { class: "empty" },
      h("div", { class: "spark", html: icon("spark") }),
      h("h1", {}, "Welcome, " + name),
      h("p", {}, "What shall we create today?"),
      h("div", { class: "sug" }, SUGGESTIONS.map((s) => h("button", { onclick: () => { const i = $("#inp"); i.value = s; i.dispatchEvent(new Event("input")); i.focus(); } }, s))));
    box.append(empty);
  } else {
    (chat ? chat.messages : []).forEach((m) => box.append(msgEl(m)));
    if (working) box.append(S.work.el);
    S.queue.filter((q) => q.chat.id === S.chatId).forEach(() => box.append(h("div", { class: "queued" }, "Waiting for your other creation to finish...")));
  }
  box.dataset.stick = forceBottom || near ? "1" : "0";
  if (forceBottom || near) requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; setTimeout(() => { box.scrollTop = box.scrollHeight; }, 350); });
  paintComposer();
}

function newChat(projectId = null) {
  S.chatId = null;
  S.newChatProject = projectId;
  closeSheet(); closeDrawer();
  renderChat(true);
  renderDrawer();
}
function openChat(id) {
  S.chatId = id;
  closeSheet(); closeDrawer();
  renderChat(true);
  renderDrawer();
}

// =============================================================== drawer ===
let drawerEl, scrimEl, sheetEl, sheetState = { view: "list", project: null };
function buildDrawer() {
  scrimEl = h("div", { class: "scrim" });
  drawerEl = h("aside", { class: "drawer", html: `
    <div class="dr-head">PixelX Motion Lab</div>
    <div class="dr-nav">
      <button class="dr-item" id="drNew">${icon("plus")}New chat</button>
      <button class="dr-item" id="drProj">${icon("folder")}Projects</button>
    </div>
    <div class="dr-sec">Chat history</div>
    <div class="dr-list" id="drList"></div>
    <div class="dr-foot"><div class="avatar" id="drAv"></div><b id="drName"></b><button class="ibtn" id="drSet" aria-label="Settings">${icon("gear")}</button></div>` });
  sheetEl = h("div", { class: "sheet" });
  app.append(scrimEl, drawerEl, sheetEl);
  scrimEl.onclick = closeDrawer;
  $("#drNew", drawerEl).onclick = () => newChat();
  $("#drSet", drawerEl).onclick = () => openSettings();
  $("#drProj", drawerEl).onclick = () => { sheetState = { view: "list", project: null }; renderSheet(); openSheet(); };
}
function openDrawer() { renderDrawer(); drawerEl.classList.add("on"); scrimEl.classList.add("on"); if (!layers.includes(closeDrawer)) layers.push(closeDrawer); }
function closeDrawer() { drawerEl.classList.remove("on"); scrimEl.classList.remove("on"); const i = layers.indexOf(closeDrawer); if (i >= 0) layers.splice(i, 1); }
function renderDrawer() {
  if (!drawerEl) return;
  const name = S.user ? S.user.name : "";
  $("#drName").textContent = name;
  $("#drAv").textContent = (name[0] || "?").toUpperCase();
  const list = $("#drList");
  list.innerHTML = "";
  const chats = [...S.chats].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  if (!chats.length) list.append(h("div", { class: "dr-empty" }, "Your chats will show up here."));
  chats.forEach((c) => list.append(h("button", { class: "hist" + (c.id === S.chatId ? " cur" : ""), onclick: () => openChat(c.id) }, h("span", { class: "t" }, c.title || "New chat"), h("span", { class: "d" }, relTime(c.updatedAt)))));
}

// ------------------------------------------------------------- projects ---
function openSheet() { sheetEl.classList.add("on"); if (!layers.includes(closeSheet)) layers.push(closeSheet); }
function closeSheet() {
  if (!sheetEl) return;
  sheetEl.classList.remove("on");
  const i = layers.indexOf(closeSheet);
  if (i >= 0) layers.splice(i, 1);
}
function renderSheet() {
  sheetEl.innerHTML = "";
  const inProject = sheetState.view === "project";
  const proj = inProject ? S.projects.find((p) => p.id === sheetState.project) : null;
  const back = h("button", { class: "ibtn", html: icon("back"), onclick: () => { if (inProject) { sheetState = { view: "list", project: null }; renderSheet(); } else closeSheet(); } });
  sheetEl.append(h("div", { class: "hbar" }, back, h("div", { class: "ttl" }, inProject && proj ? proj.name : "Projects"), h("div", { style: "width:44px" })));
  const body = h("div", { class: "body" });
  if (!inProject) {
    if (!S.projects.length) body.append(h("div", { class: "dr-empty" }, "No projects yet. Create one to keep related chats together."));
    S.projects.forEach((p) => {
      const n = S.chats.filter((c) => c.projectId === p.id).length;
      body.append(h("button", { class: "proj", onclick: () => { sheetState = { view: "project", project: p.id }; renderSheet(); } },
        h("div", { class: "pi", html: icon("folder") }), h("div", {}, h("b", {}, p.name), h("span", {}, n + (n === 1 ? " chat" : " chats")))));
    });
    sheetEl.append(body, h("div", { class: "acts" }, h("button", { class: "btn primary", onclick: () => openModal({ title: "New project", input: { placeholder: "Project name" }, buttons: [{ label: "Cancel" }, { label: "Create", primary: true, onClick: (v) => { v = v.trim(); if (!v) return false; db.addProject(S.user.phone, v).catch(dbErr); } }] }) }, "New project")));
  } else {
    const chats = S.chats.filter((c) => c.projectId === sheetState.project).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!chats.length) body.append(h("div", { class: "dr-empty" }, "No chats in this project yet."));
    chats.forEach((c) => body.append(h("button", { class: "hist", onclick: () => openChat(c.id) }, h("span", { class: "t" }, c.title), h("span", { class: "d" }, relTime(c.updatedAt)))));
    sheetEl.append(body, h("div", { class: "acts" }, h("button", { class: "btn primary", onclick: () => newChat(sheetState.project) }, "New chat in this project")));
  }
}

// ============================================================ generation ===

const CREATOR_RE = /\b(who|whom)\b[^?.!]*\b(creat(ed|or|ors)|made|built|develop(ed|er|ers)|own(er|s)|programmed|designed|founded)\b[^?.!]*\b(you|u|pixelx|this app|the app|ur)\b|\b(your|ur)\s+(creator|creators|developer|developers|maker|owner|founder|builder)\b/i;

function ensureChat(firstText) {
  let chat = currentChat();
  if (chat) return chat;
  chat = { id: uid(), uid: S.user.phone, title: firstText.replace(/\s+/g, " ").slice(0, 48), projectId: S.newChatProject || null, createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
  S.chatId = chat.id;
  S.chats = [chat, ...S.chats];
  S.newChatProject = null;
  return chat;
}

async function addMsg(chat, msg) {
  chat.messages = [...(chat.messages || []), msg];
  chat.updatedAt = Date.now();
  if (chat.messages.length === 1) await db.saveChat(chat).catch(dbErr);
  else await db.pushMessage(chat.id, msg).catch(dbErr);
  if (S.chatId === chat.id) renderChat(true);
  renderDrawer();
}

const SVGNS = "http://www.w3.org/2000/svg";
const rr = (a, b) => a + Math.random() * (b - a);
function svgEl(tag, attrs) { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; }

// the moving picture shown instead of a live preview: drifting fog, flowing waves, floating shapes (all random per video)
function ambientLayers() {
  const box = h("div", { class: "amb" });
  for (let i = 0; i < 6; i++) {
    const f = h("div", { class: "fog" });
    f.style.cssText = `--x:${rr(-30, 90).toFixed(0)}%;--y:${rr(-10, 90).toFixed(0)}%;--s:${rr(70, 140).toFixed(0)}%;--o:${rr(0.5, 0.95).toFixed(2)};--d:${rr(9, 20).toFixed(1)}s;--dx:${rr(-40, 40).toFixed(0)}%;--dy:${rr(-30, 30).toFixed(0)}%;animation-delay:${(-rr(0, 14)).toFixed(1)}s`;
    box.append(f);
  }
  box.append(h("div", { class: "beam" }));
  const waves = svgEl("svg", { class: "waves", viewBox: "0 0 400 200", preserveAspectRatio: "none" });
  for (let i = 0; i < 5; i++) {
    const y = 70 + i * 18, a = rr(8, 22), k = rr(0.8, 1.8);
    let d = `M-400 ${y}`;
    for (let x = -400; x <= 800; x += 50) d += ` Q${x + 25} ${(y + (((x / 50) | 0) % 2 ? a : -a) * k).toFixed(1)} ${x + 50} ${y}`;
    const p = svgEl("path", { d, fill: "none", stroke: "#fff", "stroke-width": rr(0.6, 1.6).toFixed(2), "stroke-opacity": rr(0.18, 0.6).toFixed(2) });
    p.setAttribute("class", "wave");
    p.style.cssText = `--d:${rr(7, 16).toFixed(1)}s;--y:${rr(-8, 8).toFixed(1)}px;animation-delay:${(-rr(0, 10)).toFixed(1)}s`;
    waves.append(p);
  }
  box.append(waves);
  return box;
}

// ask which picture shape to make, inside the generating card; resolves with e.g. "16:9" (or null if the card went away)
function askFrame(kind) {
  return new Promise((resolve) => {
    if (!S.work) return resolve(null);
    showAmbient();
    const row = h("div", { class: "fr-row" });
    const box = h("div", { class: "frames" },
      h("div", { class: "fr-t" }, kind === "image" ? "Select image size" : kind === "video" ? "Select video size" : "Select size"), row);
    let done = false;
    const finish = (v) => { if (done) return; done = true; clearInterval(watch); box.remove(); resolve(v); };
    FRAMES.forEach((f) => {
      const [fw, fh] = parseFrame(f), k = 72 / Math.max(fw, fh);
      row.append(h("button", { class: "fr", style: `width:${Math.max(40, Math.round(fw * k))}px;height:${Math.round(fh * k)}px`, onclick: () => finish(f) }, f));
    });
    S.work.el.querySelector(".wb").insertBefore(box, S.work.el.querySelector(".note"));
    const watch = setInterval(() => { if (!S.work || !box.isConnected) finish(null); }, 600);
    stick();
  });
}

// a faint watermark line under the progress steps; the two messages swap every 5 seconds
const TIPS = ["You can keep using PixelX Motion Lab while it generates.", "This app is in beta, so errors may appear. Please report them in Settings."];
function tipsBox() {
  const box = h("div", { class: "tips" }, ...TIPS.map((t, i) => h("span", { class: i === 0 ? "on" : "" }, t)));
  let n = 0;
  const timer = setInterval(() => {
    if (!box.isConnected) { clearInterval(timer); return; }
    n = (n + 1) % TIPS.length;
    Array.from(box.children).forEach((c, i) => c.classList.toggle("on", i === n));
  }, 5000);
  return box;
}
// the voice always uses Gemini; with the person's own Gemini key it uses that key
function voiceApi() { const k = voiceKeyOverride(); return k ? { ...S.api, geminiKey: k, geminiPaused: false } : S.api; }

function makeWork(chatId) {
  const el = h("div", { class: "work" },
    ambientLayers(),
    h("div", { class: "beta-mark" }, "BETA"),
    h("div", { class: "wb" },
      h("ul", { class: "steps" }, h("li", { class: "now wait" }, h("i"), h("span", {}))),
      tipsBox()));
  return { chatId, el, cur: "", labels: {} };
}
// every status line is written by the AI; each new one is added under the animation and the earlier ones tick off
function setWork(phase, pct) {
  if (!S.work || !phase) return;
  const el = S.work.el, ul = $(".steps", el);
  let li = ul.lastElementChild;
  if (S.work.cur !== phase) {
    if (li && li.classList.contains("wait")) li.remove();
    else if (li) { li.classList.remove("now"); li.classList.add("done"); const old = $("em", li); if (old) old.remove(); }
    S.work.cur = phase;
    li = h("li", { class: "now" }, h("i"), h("span", {}, phase), h("em", {}));
    ul.append(li);
    while (ul.children.length > 4) ul.firstElementChild.remove();
  }
  const em = $("em", li);
  if (em) em.textContent = pct == null ? "" : Math.round(pct * 100) + "%";
  if (pct == null) native.renderProgress(0, phase); // the notification shows the same step names
  stick();
}
function showAmbient() { if (S.work) S.work.el.classList.add("big"); }
// maps the engine's stage names to the AI-written labels for this job
function stageLabel(raw) {
  const L = (S.work && S.work.labels) || {}, t = String(raw || "").toLowerCase();
  if (/sound|audio|music/.test(t)) return L.audio || raw;
  if (/finish|pack|sav|mux|encod/.test(t)) return L.pack || raw;
  if (/build|scene/.test(t)) return L.build || raw;
  return L.render || raw;
}

function buildHistory(chat, mode, text) {
  const past = (chat.messages || []).slice(0, -1).slice(-10);
  const out = past.map((m) => ({
    role: m.role,
    content: (m.text || "") + (m.media ? `\n(I made a ${m.media.type} for this.)` : ""),
  })).filter((m) => m.content.trim());
  out.push({ role: "user", content: text + (MODE_HINT[mode] || "") });
  return out;
}

async function send(text, mode, queued) {
  try { await sendNow(text, mode, queued); } finally { runQueue(); }
}

async function sendNow(text, mode, queued) {
  const chat = queued ? queued.chat : ensureChat(text);
  if (!queued) await addMsg(chat, { id: uid(), role: "user", text, t: Date.now() });

  if (CREATOR_RE.test(text)) {
    await addMsg(chat, { id: uid(), role: "assistant", text: CREATOR_REPLY, t: Date.now() });
    db.addPrompt({ uid: S.user.phone, username: S.user.name, text: text.slice(0, 1000), kind: mode, result: "chat" }).catch(() => {});
    return;
  }

  S.work = makeWork(chat.id);
  try { new ResizeObserver(stick).observe(S.work.el); } catch (e) { /* older WebView: progress updates still scroll */ }
  renderChat(true);
  paintComposer();
  const promptId = await db.addPrompt({ uid: S.user.phone, username: S.user.name, text: text.slice(0, 1000), kind: mode, result: "pending" }).catch(() => null);
  let rendering = false, alive = false;
  try {
    let provider = "";
    // "remember ...", "save this prompt / style", "forget ...": update the memory first, so this very reply already sees it
    const learnP = learn(S.api, S.user.phone, text, prevUserText(chat), (r) => { if (!usingCustom()) db.trackUsage(r.provider, r.tokens).catch(() => {}); }).catch(() => null);
    let learned = await Promise.race([learnP, new Promise((res) => setTimeout(() => res(null), 600))]);
    if (learned === null && wantsMemory(text)) { setWork("Saving to memory", null); learned = await learnP; }
    if (learned && (learned.saved || learned.forgot)) toast(learned.saved ? "Saved to memory" : "Removed from memory");
    const usage = (r) => { provider = r.provider || provider; if (!usingCustom()) db.trackUsage(r.provider, r.tokens).catch(() => {}); };
    // every picture or video starts by asking for its shape; the choice is final and the AI plans for it
    const wantsMedia = mode === "video" || mode === "image";
    let pre = null, frame = null;
    if (!wantsMedia) { pre = await classify(S.api, text, usage); if (pre) setWork(pre.label, null); }
    if (wantsMedia || (pre && pre.kind === "create")) {
      if (S.chatId !== chat.id) { openChat(chat.id); toast("Choose a size to start your next creation"); }
      frame = await askFrame(mode);
      if (!frame) { S.work = null; return; }
    }
    // from here the phone keeps the app running in the background (notification) until the result is saved
    native.renderStart(); alive = true; creatingNow = true;
    const framed = frame ? text + `\n[Frame: ${frame}]` : text;
    const convo = buildHistory(chat, mode, framed);
    const out = await think({
      api: S.api, convo, text: framed, mode, pre, facts: appFacts(), memory: memoryBlock(S.user.phone),
      onStatus: (s, info) => { setWork(s, null); if (info && info.kind === "create") showAmbient(); },
      onUsage: usage,
      onError: (e) => db.logEvent(S.user.phone, "AI: " + e.message),
    });
    let media = null, final = null;
    if (out.labels) S.work.labels = out.labels;
    if (out.kind !== "chat") showAmbient();
    if (out.kind === "chat") final = { text: out.text };
    else {
      let scene = out.scene;
      // 3D scenes: look at a few small frames first and fix black pictures, cut-off titles and dead scenes before the real render
      if (!scene.data && scene.code) {
        for (let i = 0; i < 2; i++) {
          const issues = await inspectScene3d({ code: scene.code, orientation: scene.orientation, duration: scene.duration || 10 });
          if (!issues.length) break;
          db.logEvent(S.user.phone, "Check3D: " + issues.join(" | "), "check");
          setWork((out.labels && out.labels.fix) || "Fixing", null);
          try { scene = await out.repair("A look at the finished picture found these problems: " + issues.join(" ")); } catch (e) { break; }
        }
      }
      // real pictures the storyboard asked for (free-licence, found on the web); skipped quietly if anything fails
      if (scene.data) {
        try {
          const n = await fetchPhotos(scene.data, { onStatus: (q) => setWork("Finding a picture of " + q.slice(0, 30), null) });
          if (n) db.logEvent(S.user.phone, "Photos found: " + n, "info");
          const mc = await fetchMusic(scene.data, { onStatus: (q) => setWork("Finding " + q.slice(0, 30) + " music", null) });
          if (mc) out.text = (out.text ? out.text + "\n\n" : "") + mc;
          if (scene.data.music && scene.data.music.search) db.logEvent(S.user.phone, mc ? "Music found: " + mc : "Music: none found, built-in tune used", "info");
        } catch (e) { /* no pictures, the scenes still work */ }
      }
      // spoken narration, recorded before rendering (Gemini voice first, the phone's own voice as backup)
      let voice = [];
      if (scene.type === "video" && scene.data && scene.data.voice && scene.data.voice.enabled) {
        setWork((out.labels && out.labels.voice) || "Recording the voice", null);
        try {
          voice = await recordVoiceover(voiceApi(), scene.data, { onStatus: (s) => setWork(s, null), onError: (e) => db.logEvent(S.user.phone, "Voice: " + e.message), onLog: (t) => db.logEvent(S.user.phone, t, "voice") });
        } catch (e) { voice = []; }
        if (!voice.length) toast("Voice-over was not available, so this video has music only");
        else {
          // fit every scene to its spoken narration so the voice is never cut off
          const fitted = retimeToVoice(scene.data, voice, { lock: !!extractConstraints(text).duration });
          if (fitted.changed) scene = { ...scene, data: fitted.board, duration: fitted.board.duration };
          if (voice.engines && voice.engines.phone && !voice.engines.gemini) toast("Used your phone's voice. The AI voice was not available right now.");
        }
      }
      // voice-over for a 3D scene: lines with their own start times
      if (scene.type === "video" && !scene.data && out.narration && out.narration.length) {
        setWork((out.labels && out.labels.voice) || "Recording the voice", null);
        try {
          voice = await recordLines(voiceApi(), out.narration, out.voice, { onStatus: (s) => setWork(s, null), onError: (e) => db.logEvent(S.user.phone, "Voice: " + e.message), onLog: (t) => db.logEvent(S.user.phone, t, "voice") });
        } catch (e) { voice = []; }
        if (!voice.length) toast("Voice-over was not available, so this video has music only");
        else if (!extractConstraints(text).duration && voice.end + 1.2 > (scene.duration || 10)) scene = { ...scene, duration: Math.min(180, Math.ceil(voice.end + 1.2)) };
      }
      scene = { ...scene, voice };
      if (scene.type === "video" && !videoSupported()) scene = { ...scene, type: "image", data: scene.data ? { ...scene.data, still: true } : null };
      let attempts = 0;
      for (;;) {
        try {
          rendering = true;
          media = await renderScene(scene);
          rendering = false;
          break;
        } catch (e) {
          rendering = false;
          db.logEvent(S.user.phone, "Render: " + e.message);
          attempts++;
          if (attempts >= 3) throw new Error("I could not finish that scene. Try a simpler idea.");
          setWork((out.labels && out.labels.fix) || "Fixing", null);
          scene = { ...(await out.repair(e.message)), voice };
          if (scene.type === "video" && !videoSupported()) scene = { ...scene, type: "image", data: scene.data ? { ...scene.data, still: true } : null };
        }
      }
      final = { text: out.text || (media.type === "video" ? "Here is your video." : "Here is your image."), media };
    }
    const cost = final.media ? CREDIT_COST[final.media.type] : CREDIT_COST.chat;
    if (!usingCustom()) db.charge(cost).catch(dbErr);
    if (promptId) db.patchPrompt(promptId, { result: final.media ? final.media.type : "chat", provider }).catch(() => {});
    S.work = null;
    await addMsg(chat, { id: uid(), role: "assistant", text: final.text, media: final.media || null, t: Date.now() });
  } catch (e) {
    const own = customActive();
    const big = own && /\b413\b|too large|tokens per minute|\bTPM\b|\bITPM\b/i.test(String(e.message || ""));
    const msg = big
      ? "This is too big for your plan's token limit (Groq's free plan allows only about 8K tokens a minute). Chatting works, but making a video needs more. Please wait a minute and try again, or switch to Gemini or OpenRouter in Settings > AI."
      : own && (e.code === "all_failed" || e.code === "no_model")
      ? "Your own API did not answer. " + String(e.message || "").replace(/^Error:\s*/, "").slice(0, 200) + " Please check your key in Settings > AI."
      : e.code === "no_model" || e.code === "all_failed" ? "The AI is busy right now. Please try again in a moment." : e.message || "Something went wrong.";
    db.logEvent(S.user.phone, "Send: " + (e.message || e));
    if (promptId) db.patchPrompt(promptId, { result: "error" }).catch(() => {});
    S.work = null;
    await addMsg(chat, { id: uid(), role: "assistant", text: msg, error: true, t: Date.now() });
  } finally {
    if (alive) native.renderEnd();
    creatingNow = false;
    S.work = null;
    renderChat(false);
    paintComposer();
  }
}

// if the screen goes away while a creation runs, note it in the logs (helps find out why a job stopped)
let creatingNow = false;
document.addEventListener("visibilitychange", () => {
  if (creatingNow && S.user) db.logEvent(S.user.phone, "App " + (document.hidden ? "went to background" : "came back") + " while creating: " + ((S.work && S.work.cur) || "starting"), "info");
});

async function renderScene(p) {
  const isVideo = p.type === "video";
  native.renderStart();
  let lastNote = 0;
  const onCanvas = () => {}; // no live preview: the person sees the calm animation until the finished video is ready
  try {
    let out;
    if (isVideo) {
      out = await renderVideo({
        code: p.code, data: p.data, voice: p.voice, duration: p.duration, orientation: p.orientation, onCanvas,
        onProgress: (pct, label) => {
          setWork(stageLabel(label), pct);
          if (Date.now() - lastNote > 900) { lastNote = Date.now(); native.renderProgress(pct * 100, label); }
        },
      });
    } else {
      setWork(stageLabel("Rendering"), null);
      out = await renderImage({ code: p.code, data: p.data, orientation: p.orientation, onCanvas });
    }
    setWork(stageLabel("Packing"), null);
    native.renderProgress(99, "Saving");
    const name = `PixelX_MotionLab_${Date.now()}.${isVideo ? "mp4" : "png"}`;
    const saved = await native.saveMedia(name, out.mime, out.blob, true);
    S.mediaUrls[name] = saved.url;
    return { type: isVideo ? "video" : "image", name, gallery: saved.gallery || "", dur: isVideo ? out.duration : 0, w: out.width, h: out.height };
  } finally {
    native.renderEnd();
  }
}

// ================================================================== init ===
function init() {
  buildSplash(); buildBeta(); buildWelcome(); buildAuth(); buildLogs(); buildProfile(); buildPerms(); buildHome();
  buildDrawer(); buildModal(); buildLock(); buildSettings();
  window.addEventListener("offline", () => toast("You are offline"));
  startListeners();
  startPresence();
  runSplash();
}
init();
