// Thin wrapper over the Android bridge. In a normal browser it falls back to
// harmless stand-ins so the UI can be previewed and tested without a phone.
const A = typeof window !== "undefined" ? window.Android : undefined;
export const isNative = !!A;

const httpPending = new Map();
const permListeners = new Set();

window.__native = {
  onHttp(id, status, b64) {
    const p = httpPending.get(id);
    if (!p) return;
    httpPending.delete(id);
    let text = "";
    try {
      const bin = atob(b64);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      text = new TextDecoder().decode(bytes);
    } catch (e) {
      text = "";
    }
    p({ status, text });
  },
  onPermissions(p) {
    permListeners.forEach((cb) => cb(p));
  },
};

export function onPermissions(cb) {
  permListeners.add(cb);
  return () => permListeners.delete(cb);
}

// ---- browser fallback state (tests / previews only) ----
const fallbackPerm = () => JSON.parse(localStorage.getItem("px_fake_perm") || "{}");
const setFallbackPerm = (k) => {
  const p = fallbackPerm();
  p[k] = true;
  localStorage.setItem("px_fake_perm", JSON.stringify(p));
};

export function deviceId() {
  if (A) return A.deviceId();
  let id = localStorage.getItem("px_dev");
  if (!id) {
    id = "web-" + Math.random().toString(36).slice(2, 10);
    localStorage.setItem("px_dev", id);
  }
  return id;
}

export function permissions() {
  if (A) {
    try {
      return JSON.parse(A.permissions());
    } catch (e) {
      return {};
    }
  }
  const p = fallbackPerm();
  return { notifications: !!p.notifications, battery: !!p.battery, phone: !!p.phone };
}

export function requestPermission(kind, settingsOnDeny = true) {
  if (A) return A.requestPermission(kind, settingsOnDeny);
  setTimeout(() => {
    setFallbackPerm(kind);
    permListeners.forEach((cb) => cb(permissions()));
  }, 350);
}

export function openSettings() {
  if (A) A.openSettings();
}

export function checkSim(phone) {
  if (A) {
    try {
      return JSON.parse(A.checkSim(phone));
    } catch (e) {
      return { ok: false, reason: "no_sim", verified: false };
    }
  }
  const d = String(phone).replace(/\D/g, "");
  if (d.endsWith("1111111111")) return { ok: false, reason: "no_sim", verified: false };
  return { ok: true, reason: "ok", verified: true };
}

export function http(url, headers, body) {
  if (A) {
    const id = "h" + Math.random().toString(36).slice(2, 10);
    return new Promise((resolve) => {
      httpPending.set(id, resolve);
      A.http(id, url, JSON.stringify(headers), body);
    });
  }
  if (window.__mockHttp) return Promise.resolve(window.__mockHttp(url, headers, body));
  return fetch(url, { method: "POST", headers, body })
    .then(async (r) => ({ status: r.status, text: await r.text() }))
    .catch((e) => ({ status: -1, text: String(e.message || e) }));
}

const ttsPending = new Map();
let ttsSeq = 0;
if (typeof window !== "undefined") {
  window.__ttsDone = (id, b64, err) => {
    const p = ttsPending.get(id);
    if (!p) return;
    ttsPending.delete(id);
    p(err ? null : b64);
  };
}
/** Asks the phone's own text to speech engine for a WAV file (base64). Resolves null when unavailable. */
export function ttsSynthesize(text, lang, rate) {
  if (!A || !A.ttsSynthesize) return Promise.resolve(null);
  return new Promise((resolve) => {
    const id = "t" + ++ttsSeq;
    ttsPending.set(id, resolve);
    setTimeout(() => { if (ttsPending.has(id)) { ttsPending.delete(id); resolve(null); } }, 60000);
    A.ttsSynthesize(id, String(text).slice(0, 3900), lang || "en", rate || 1);
  });
}

// One background "hold" per running job. The phone's background service starts with the first hold and stops after the last one is released,
// so it stays on from the moment a creation starts (thinking, voice, music, rendering) until the result is saved.
let holds = 0;
export const renderStart = () => { holds++; if (holds === 1 && A) A.renderStart(); };
export const renderProgress = (p, phase) => A && holds > 0 && A.renderProgress(Math.round(p), phase || "");
export const renderEnd = () => { if (holds <= 0) return; holds--; if (holds === 0 && A) A.renderEnd(); };
export const exitApp = () => {
  if (A) A.exitApp();
  else window.close();
};
export const toast = (m) => {
  if (A) A.toast(m);
};
export const openUri = (uri, mime) => A && A.openUri(uri, mime);
export function openLink(url) {
  if (A && A.openLink) A.openLink(url);
  else window.open(url, "_blank");
}
/** Clears the phone-side cache and temp files. Returns { freedBytes }. */
export function refreshApp() {
  if (A && A.refreshApp) {
    try { return JSON.parse(A.refreshApp()); } catch (e) { return { freedBytes: 0 }; }
  }
  return { freedBytes: 0 };
}

function u8ToB64(u8) {
  let s = "";
  const step = 0x8000;
  for (let i = 0; i < u8.length; i += step) {
    s += String.fromCharCode.apply(null, u8.subarray(i, i + step));
  }
  return btoa(s);
}

const yieldFast = () => new Promise((res) => { const c = new MessageChannel(); c.port1.onmessage = () => res(); c.port2.postMessage(0); });

/** Saves a Blob to the app's storage (and the phone gallery). Returns {url, gallery}. */
export async function saveMedia(name, mime, blob, toGallery = true) {
  if (!A) {
    return { url: URL.createObjectURL(blob), gallery: "" };
  }
  const buf = new Uint8Array(await blob.arrayBuffer());
  A.beginMedia(name);
  const CH = 3 * 256 * 1024; // multiple of 3 so base64 chunks join cleanly
  for (let o = 0; o < buf.length; o += CH) {
    A.appendMedia(name, u8ToB64(buf.subarray(o, o + CH)));
    await yieldFast(); // not setTimeout: a hidden page runs timers only once a second
  }
  return JSON.parse(A.finishMedia(name, mime, toGallery));
}

// ---- mini browser (hidden second web view the AI uses to read pages and download free media) ----
const mbPending = new Map();
let mbSeq = 0;
if (typeof window !== "undefined") {
  window.__mbDone = (id, b64) => {
    const p = mbPending.get(id);
    if (!p) return;
    mbPending.delete(id);
    try {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      p(JSON.parse(new TextDecoder().decode(bytes)));
    } catch (e) { p({ ok: false, error: "parse" }); }
  };
  window.__mbBytes = (id, status, mime, b64) => {
    const p = mbPending.get(id);
    if (!p) return;
    mbPending.delete(id);
    try {
      p(status >= 200 && status < 300 && b64 ? { ok: true, mime, bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) } : { ok: false, status });
    } catch (e) { p({ ok: false, error: "parse" }); }
  };
}
const mbCall = (start, ms) => new Promise((resolve) => {
  const id = "m" + ++mbSeq;
  mbPending.set(id, resolve);
  setTimeout(() => { if (mbPending.has(id)) { mbPending.delete(id); resolve({ ok: false, error: "timeout" }); } }, ms);
  try { start(id); } catch (e) { mbPending.delete(id); resolve({ ok: false, error: "error" }); }
});
/** true when this version of the app has the hidden mini browser */
export const hasMiniBrowser = () => !!(A && A.mbOpen);
export const mbOpen = (url, ms = 20000) => mbCall((id) => A.mbOpen(id, url), ms);
export const mbRun = (js, ms = 8000) => mbCall((id) => A.mbRun(id, js), ms);
export const mbFetch = (url, maxBytes = 8000000, ms = 30000) => mbCall((id) => A.mbFetch(id, url, maxBytes), ms);
export const mbClose = () => { try { if (A && A.mbClose) A.mbClose(); } catch (e) { /* ignore */ } };
