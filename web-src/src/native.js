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

export const renderStart = () => A && A.renderStart();
export const renderProgress = (p, phase) => A && A.renderProgress(Math.round(p), phase || "");
export const renderEnd = () => A && A.renderEnd();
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
    await new Promise((r) => setTimeout(r, 0));
  }
  return JSON.parse(A.finishMedia(name, mime, toGallery));
}
