import { initializeApp } from "firebase/app";
import {
  initializeFirestore, doc, collection, onSnapshot, setDoc, updateDoc, addDoc, getDoc,
  query, where, orderBy, limit, serverTimestamp, increment, arrayUnion, runTransaction,
  getDocs, writeBatch,
} from "firebase/firestore";
import { FIREBASE_CONFIG, HEARTBEAT_MS, APP_VERSION } from "./config.js";

const app = initializeApp(FIREBASE_CONFIG);
const db = initializeFirestore(app, { experimentalAutoDetectLongPolling: true });

export const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const clean = (o) => JSON.parse(JSON.stringify(o));

// ---- live settings -------------------------------------------------------
const watchDoc = (path, cb, onErr) =>
  onSnapshot(doc(db, ...path), (s) => cb(s.exists() ? s.data() : {}), (e) => onErr && onErr(e));

export const onApi = (cb, err) => watchDoc(["settings", "api"], cb, err);
export const onApp = (cb, err) => watchDoc(["settings", "app"], cb, err);
export const onCredits = (cb, err) => watchDoc(["settings", "credits"], cb, err);

// admin messages: the newest 30, live. A message the admin deletes disappears from this list straight away.
export function onNotices(cb, err) {
  const q = query(collection(db, "notices"), orderBy("createdAt", "desc"), limit(30));
  return onSnapshot(q, (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }))), (e) => err && err(e));
}

// ---- users ---------------------------------------------------------------
export async function getUser(id) {
  const s = await getDoc(doc(db, "users", id));
  return s.exists() ? s.data() : null;
}
export async function createUser(u) {
  await setDoc(doc(db, "users", u.phone), clean({
    ...u, createdAt: Date.now(), banned: false, online: false, totalSeconds: 0, promptCount: 0,
  }));
}
export const patchUser = (id, patch) => updateDoc(doc(db, "users", id), clean(patch));
export const onUser = (id, cb, err) =>
  onSnapshot(doc(db, "users", id), (s) => cb(s.exists() ? s.data() : null), (e) => err && err(e));

export const markOnline = (id) =>
  updateDoc(doc(db, "users", id), {
    online: true, onlineSince: serverTimestamp(), lastSeen: serverTimestamp(), sessions: increment(1),
  });
export const markOffline = (id) =>
  updateDoc(doc(db, "users", id), { online: false, lastSeen: serverTimestamp() });
export const heartbeat = (id) =>
  updateDoc(doc(db, "users", id), {
    online: true, lastSeen: serverTimestamp(), totalSeconds: increment(HEARTBEAT_MS / 1000), version: APP_VERSION,
  });

// ---- chats & projects ----------------------------------------------------
export function onChats(uid, cb, err) {
  const q = query(collection(db, "chats"), where("uid", "==", uid));
  return onSnapshot(q, (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }))), (e) => err && err(e));
}
export function onProjects(uid, cb, err) {
  const q = query(collection(db, "projects"), where("uid", "==", uid));
  return onSnapshot(q, (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }))), (e) => err && err(e));
}
/** Permanently deletes every chat that belongs to this person. Returns how many were removed. */
export async function deleteAllChats(uid) {
  const snap = await getDocs(query(collection(db, "chats"), where("uid", "==", uid)));
  let n = 0;
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = writeBatch(db);
    snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
    n += Math.min(400, snap.docs.length - i);
  }
  return n;
}

/** Changes the username, at most `max` times per calendar month. Throws Error("limit") when used up. */
export function changeUsername(id, name, max = 2) {
  const month = today().slice(0, 7);
  const ref = doc(db, "users", id);
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error("missing");
    const nc = snap.data().nameChanges || {};
    const used = nc.month === month ? nc.count || 0 : 0;
    if (used >= max) throw new Error("limit");
    tx.update(ref, { name, nameChanges: { month, count: used + 1 } });
    return { month, count: used + 1 };
  });
}

export const saveChat = (chat) => setDoc(doc(db, "chats", chat.id), clean(chat), { merge: true });
export const pushMessage = (chatId, msg, patch = {}) =>
  updateDoc(doc(db, "chats", chatId), {
    ...clean(patch), updatedAt: Date.now(), messages: arrayUnion(clean(msg)),
  });
export const addProject = (uid, name) =>
  addDoc(collection(db, "projects"), { uid, name, createdAt: Date.now() }).then((r) => r.id);

// ---- prompts & logs ------------------------------------------------------
export const addPrompt = (p) => addDoc(collection(db, "prompts"), clean({ ...p, createdAt: Date.now() })).then((r) => r.id);
export const patchPrompt = (id, patch) => updateDoc(doc(db, "prompts", id), clean(patch));
export const logEvent = (uid, message, level = "error") =>
  addDoc(collection(db, "logs"), { uid: uid || "", message: String(message).slice(0, 400), level, createdAt: Date.now() }).catch(() => {});

/** A bug report or feedback written by a person in Settings; the admin site lists them. */
export const addFeedback = (f) =>
  addDoc(collection(db, "feedback"), { uid: f.uid || "", username: String(f.username || "").slice(0, 40), text: String(f.text || "").slice(0, 1200), version: f.version || "", createdAt: Date.now() });

// ---- credits & usage -----------------------------------------------------
export function charge(cost) {
  const ref = doc(db, "settings", "credits");
  return runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    const d = s.exists() ? s.data() : {};
    const day = today();
    const used = (d.day === day ? d.used || 0 : 0) + cost;
    tx.set(ref, { limit: d.limit || 0, used, day }, { merge: true });
    return { used, limit: d.limit || 0 };
  });
}

export function trackUsage(provider, tokens) {
  const ref = doc(db, "settings", "api");
  const p = provider;
  return runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    const d = s.exists() ? s.data() : {};
    const day = today();
    const fresh = d.usageDay !== day;
    const patch = {
      usageDay: day,
      geminiDayReq: fresh ? 0 : d.geminiDayReq || 0,
      geminiDayTok: fresh ? 0 : d.geminiDayTok || 0,
    };
    patch[p + "DayReq"] += 1;
    patch[p + "DayTok"] += tokens;
    patch[p + "Req"] = (d[p + "Req"] || 0) + 1;
    patch[p + "Tok"] = (d[p + "Tok"] || 0) + tokens;
    tx.set(ref, patch, { merge: true });
  });
}

// ---- presence: counts the app as active even before anyone logs in ---------
const DEVICE_KEY = "px_presence_id";
export function presenceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}
export const presencePing = (phone) =>
  setDoc(doc(db, "presence", presenceId()), {
    online: true, lastSeen: serverTimestamp(), phone: phone || "", loggedIn: !!phone, version: APP_VERSION,
  }, { merge: true });
export const presenceOff = () =>
  setDoc(doc(db, "presence", presenceId()), { online: false, lastSeen: serverTimestamp() }, { merge: true });
