// voice.js: records the spoken narration for each scene before the video is rendered.
//   1. Gemini text to speech (natural voices, many languages). Free tier is about 3 requests a minute, so requests are spaced out.
//   2. The phone's own text to speech engine as a fallback (offline, unlimited, more robotic).
// It returns [{ scene, samples, sampleRate }] and the audio engine places each clip on the timeline.
import * as nativeBridge from "./native.js";
import { normalize } from "./kit.js";

const TTS_MODELS = ["gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts", "gemini-2.5-flash-preview-tts"];
const VOICES = { female: "Sulafat", male: "Sadaltager" }; // warm, knowledgeable defaults
const SAFE_VOICE = "Kore";
const REQUESTS_PER_MINUTE = 3;
const SPACING_MS = 61000;

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function pcm16ToFloat(bytes, offset = 0) {
  const n = Math.floor((bytes.length - offset) / 2);
  const f = new Float32Array(n);
  const dv = new DataView(bytes.buffer, bytes.byteOffset + offset, n * 2);
  for (let i = 0; i < n; i++) f[i] = dv.getInt16(i * 2, true) / 32768;
  return f;
}

/** Reads the audio Gemini sends back: raw 16-bit PCM (24 kHz) or a WAV file. */
export function parseGeminiAudio(responseText) {
  const j = JSON.parse(responseText);
  const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
  const part = parts.find((p) => p && p.inlineData && p.inlineData.data);
  if (!part) return null;
  const bytes = b64ToBytes(part.inlineData.data);
  const mime = String(part.inlineData.mimeType || "");
  if (bytes.length > 44 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    return { samples: pcm16ToFloat(bytes, 44), sampleRate: dv.getUint32(24, true) || 24000 };
  }
  const m = /rate=(\d{4,6})/.exec(mime);
  const samples = pcm16ToFloat(bytes);
  return samples.length ? { samples, sampleRate: m ? parseInt(m[1], 10) : 24000 } : null;
}

async function decodeWavBase64(b64) {
  const bytes = b64ToBytes(b64);
  const ctx = new OfflineAudioContext(1, 1, 44100);
  const buf = await ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  return { samples: buf.getChannelData(0).slice(), sampleRate: buf.sampleRate };
}

function makeLimiter(sleep, now) {
  const stamps = [];
  return async function wait() {
    for (;;) {
      const t = now();
      while (stamps.length && t - stamps[0] >= SPACING_MS) stamps.shift();
      if (stamps.length < REQUESTS_PER_MINUTE) break;
      await sleep(Math.max(250, stamps[0] + SPACING_MS - t));
    }
    stamps.push(now());
  };
}

// The voice model reads whatever text it is given, including any "say it like this" line placed before the words,
// so ONLY the words to be spoken are sent. The manner of speaking comes from the choice of voice instead.

// Sentences that are instructions for making the video, not words for the viewer. They are never spoken.
const INSTRUCTION = [
  /\b(?:voice[- ]?over|narrator|narration|text[- ]to[- ]speech|tts|voice style|tone of voice|storyboard|orientation|aspect ratio|on[- ]screen text)\b/i,
  /\b(?:portrait|landscape|square)\s+(?:video|mode|format|orientation)\b/i,
  /\b\d+\s*(?:-|\s)?(?:seconds?|secs?|minutes?)\s+(?:long\b|video|clip|duration)/i,
  /^\s*(?:please\s+)?(?:make|create|generate|build|produce|use|add|include|keep|write|show|do not|don't|never|always|speak|say|read|narrate|sound|talk)\b[^.!?]*\b(?:video|slide|scene|voice|narrat\w*|vocals?|audio|music|seconds?|tone|style|instruction\w*|prompt)\b/i,
  /\b(?:as (?:you|the user|the person) (?:asked|requested|instructed)|per (?:your|the) (?:instructions?|request)|the (?:user|person) (?:asked|wants|requested))\b/i,
];

// Only the words to be spoken: no stage directions, speaker labels, markdown or instructions.
export function spokenText(t) {
  const clean = String(t || "")
    .replace(/\[[^\]]*\]|\([^)]*\)/g, " ")
    .replace(/^\s*(narrator|voice|voice-over|voiceover|speaker)\s*[:\-]\s*/gim, "")
    .replace(/(^|[.!?]\s+)(?:scene|slide|part|section)\s*(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*[:\-)]\s*/gi, "$1")
    .replace(/[*_#`>]+/g, "")
    .replace(/\s+/g, " ").trim();
  const sentences = clean.match(/[^.!?।。]+[.!?।。]*/g) || [clean];
  const kept = sentences.filter((x) => x.trim() && !INSTRUCTION.some((re) => re.test(x)));
  return (kept.length ? kept : []).join(" ").replace(/\s+/g, " ").trim();
}

function makeBody(text, voice, voiceName) {
  return JSON.stringify({
    contents: [{ parts: [{ text: spokenText(text) }] }],
    generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } } },
  });
}

async function geminiTts(api, text, voice, state, deps) {
  let voiceName = voice.name || VOICES[voice.voice] || VOICES.female;
  for (let mi = state.model; mi < TTS_MODELS.length; mi++) {
    for (let attempt = 0; attempt < 4; attempt++) {
      await state.limiter();
      const res = await deps.http(`https://generativelanguage.googleapis.com/v1beta/models/${TTS_MODELS[mi]}:generateContent`, { "Content-Type": "application/json", "x-goog-api-key": api.geminiKey }, makeBody(text, voice, voiceName));
      if (res.status >= 200 && res.status < 300) {
        const audio = parseGeminiAudio(res.text);
        if (audio) { state.model = mi; return audio; }
        state.note(`Gemini voice (${TTS_MODELS[mi]}) answered without audio`);
        break; // no audio in the reply: try the next model
      }
      state.note(`Gemini voice ${res.status} (${TTS_MODELS[mi]}): ${String(res.text).replace(/\s+/g, " ").slice(0, 140)}`);
      if (res.status === 429) { await deps.sleep(22000); continue; }
      if (res.status === 400 && voiceName !== SAFE_VOICE) { voiceName = SAFE_VOICE; continue; } // an unknown voice name: use the safe one
      if (res.status === 404 || res.status === 400) break; // this model name is not available: try the next one
      return null; // key problem or server error: give up on Gemini
    }
  }
  return null;
}

/**
 * Fits every scene to its narration so the voice is never cut off.
 * lock = true keeps the total length (scenes share the time in proportion to what they need).
 * lock = false lets the video grow as long as the narration needs (up to 180 seconds).
 */
export function retimeToVoice(board, tracks, { lock = false } = {}) {
  const S = normalize(board, 1280, 720, board && board.duration);
  const n = S.scenes.length;
  if (!n || !tracks || !tracks.length) return { board, changed: false };
  const len = new Array(n).fill(0);
  tracks.forEach((t) => { if (t.scene >= 0 && t.scene < n) len[t.scene] = t.samples.length / t.sampleRate; });
  const base = S.scenes.map((sc) => sc.end - sc.start);
  const total0 = S.duration;
  const floors = (rate) => len.map((l, i) => (l > 0 ? 0.4 + l / rate + 0.7 : Math.min(base[i], 3)));
  let rate = 1;
  let floor = floors(rate);
  let sizes;
  if (lock) {
    let sum = floor.reduce((a, b) => a + b, 0);
    if (sum > total0) { rate = Math.min(1.2, sum / total0); floor = floors(rate); sum = floor.reduce((a, b) => a + b, 0); }
    if (sum <= total0) {
      const extra = total0 - sum, sb = base.reduce((a, b) => a + b, 0) || 1;
      sizes = floor.map((f, i) => f + (extra * base[i]) / sb);
    } else sizes = floor.map((f) => (f * total0) / sum);
  } else {
    sizes = floor.map((f, i) => Math.max(base[i], f));
    const sum = sizes.reduce((a, b) => a + b, 0);
    if (sum > 180) sizes = sizes.map((s) => (s * 180) / sum);
  }
  let at = 0;
  const scenes = S.scenes.map((sc, i) => {
    const out = { start: +at.toFixed(3), transition: sc.transition, bg: sc.bg, backdrop: sc.backdrop, anchor: sc.anchor, align: sc.align, width: sc.width, layers: sc.layers, custom: sc.custom, narration: sc.narration };
    at += sizes[i];
    return out;
  });
  const next = { palette: S.pal, music: S.music, progress: S.progress, still: S.still, look: S.look, voice: S.voice, duration: +at.toFixed(2), scenes };
  return { board: next, changed: Math.abs(next.duration - total0) > 0.05 || sizes.some((s, i) => Math.abs(s - base[i]) > 0.25) };
}

function makeDeps(deps) {
  return {
    http: deps.http || nativeBridge.http,
    sleep: deps.sleep || defaultSleep,
    now: deps.now || Date.now,
    nativeTts: deps.nativeTts || ((text, lang, rate) => nativeBridge.ttsSynthesize(text, lang, rate)),
    decode: deps.decode || decodeWavBase64,
  };
}

export async function recordVoiceover(api, board, { onStatus = () => {}, onError, onLog = () => {}, deps = {} } = {}) {
  const S = normalize(board, 1280, 720, board && board.duration);
  if (!S.voice.enabled) return [];
  const jobs = [];
  S.scenes.forEach((sc, i) => { const t = spokenText(sc.narration); if (t) jobs.push({ scene: i, text: spokenText(sc.narration) }); });
  return recordJobs(api, jobs, S.voice, { onStatus, onError, onLog, deps });
}

/**
 * Narration for a 3D scene: lines = [{ at, text }]. Each clip gets a start time (never before its own "at" and never
 * on top of the previous clip), and tracks.end says when the last word finishes.
 */
export async function recordLines(api, lines, voice, { onStatus = () => {}, onError, onLog = () => {}, deps = {} } = {}) {
  const jobs = [];
  (lines || []).forEach((l, i) => { const t = spokenText(l.text); if (t) jobs.push({ scene: i, text: t, at: Math.max(0, Number(l.at) || 0) }); });
  const tracks = await recordJobs(api, jobs, { voice: "female", lang: "en", ...(voice || {}) }, { onStatus, onError, onLog, deps });
  let cursor = 0;
  tracks.forEach((tr) => {
    const job = jobs.find((j) => j.scene === tr.scene);
    tr.at = Math.max(job ? job.at : 0, cursor);
    cursor = tr.at + tr.samples.length / tr.sampleRate + 0.35;
  });
  tracks.end = tracks.length ? cursor - 0.35 : 0;
  return tracks;
}

async function recordJobs(api, jobs, voiceCfg, { onStatus, onError, onLog, deps }) {
  const d = makeDeps(deps);
  const S = { voice: voiceCfg };
  if (!jobs.length) return [];
  const state = { model: 0, limiter: makeLimiter(d.sleep, d.now), note: (m) => { if (onError) onError(new Error(m)); } };
  const engines = { gemini: 0, phone: 0 };
  let useGemini = !!api.geminiKey && !api.geminiPaused;
  let usePhone = true;
  const tracks = [];
  for (let n = 0; n < jobs.length; n++) {
    onStatus(`Recording voice-over ${n + 1}/${jobs.length}`);
    let r = null;
    if (useGemini) {
      try { r = await geminiTts(api, jobs[n].text, S.voice, state, d); } catch (e) { if (onError) onError(e); }
      if (!r) useGemini = false;
    }
    if (!r && usePhone) {
      try {
        const b64 = await d.nativeTts(jobs[n].text, S.voice.lang, 1.0);
        if (b64) { r = await d.decode(b64); if (r) r.fromPhone = true; }
      } catch (e) { if (onError) onError(e); }
      if (!r) usePhone = false;
    }
    if (r && r.samples && r.samples.length) {
      tracks.push({ scene: jobs[n].scene, samples: r.samples, sampleRate: r.sampleRate });
      try {
        const secs = r.samples.length / r.sampleRate, words = (jobs[n].text.match(/\S+/g) || []).length;
        onLog(`Voice scene ${jobs[n].scene + 1}: ${words} words, ${secs.toFixed(1)}s audio${secs > words / 1.6 + 2 ? " (LONGER THAN THE TEXT, extra words may have been spoken)" : ""}: ${jobs[n].text.slice(0, 220)}`);
      } catch (e) { /* logging only */ }
      if (useGemini && r.sampleRate === 24000 && state.model >= 0 && !r.fromPhone) engines.gemini++; else engines.phone++;
    }
  }
  tracks.engines = engines;
  return tracks;
}
