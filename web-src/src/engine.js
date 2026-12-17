import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import * as kit from "./kit.js";

const VIDEO_SIZES = { portrait: [720, 1280], landscape: [1280, 720], square: [720, 720] };
const IMAGE_SIZES = { portrait: [960, 1280], landscape: [1280, 720], square: [1024, 1024] };
const SAMPLE_RATE = 48000;
const FPS = 30;

const VIDEO_CODECS = [
  { codec: "avc1.640028", mux: "avc" },
  { codec: "avc1.4d0028", mux: "avc" },
  { codec: "avc1.42001f", mux: "avc" },
  { codec: "vp09.00.31.08", mux: "vp9" },
];
const AUDIO_CODECS = [
  { codec: "mp4a.40.2", mux: "aac" },
  { codec: "opus", mux: "opus" },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mc = new MessageChannel();
const yieldNow = () =>
  new Promise((res) => {
    mc.port1.onmessage = () => res();
    mc.port2.postMessage(0);
  });

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = {
  clamp,
  lerp: (a, b, k) => a + (b - a) * k,
  smooth: (k) => { k = clamp(k); return k * k * (3 - 2 * k); },
  inOut: (k) => { k = clamp(k); return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; },
  out: (k) => 1 - Math.pow(1 - clamp(k), 3),
  in: (k) => Math.pow(clamp(k), 3),
  back: (k) => { k = clamp(k); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2); },
};

// ---------------------------------------------------------------- audio ---

const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const MOODS = {
  cinematic: { root: 50, prog: [[0, 7, 12, 15], [-4, 3, 7, 12], [-2, 5, 9, 12], [-5, 2, 7, 10]], bpm: 60, wave: "sawtooth", cut: 900 },
  calm: { root: 57, prog: [[0, 4, 7, 11], [5, 9, 12, 16], [7, 11, 14, 17], [0, 4, 7, 11]], bpm: 54, wave: "sine", cut: 1600 },
  epic: { root: 45, prog: [[0, 7, 12, 15], [3, 10, 15, 19], [5, 12, 17, 20], [7, 14, 19, 22]], bpm: 92, wave: "sawtooth", cut: 1800, arp: true, drums: true },
  dark: { root: 40, prog: [[0, 3, 7], [-2, 1, 5], [-4, -1, 3], [-5, -2, 2]], bpm: 50, wave: "sawtooth", cut: 520 },
  happy: { root: 60, prog: [[0, 4, 7, 12], [5, 9, 12, 17], [7, 11, 14, 19], [0, 4, 7, 12]], bpm: 112, wave: "triangle", cut: 2600, arp: true },
  mystery: { root: 52, prog: [[0, 3, 7, 10], [-2, 2, 5, 9], [-4, 0, 3, 7], [-5, -1, 2, 7]], bpm: 66, wave: "triangle", cut: 1300, arp: true },
};

class AudioKit {
  constructor(ctx, duration) {
    this.ctx = ctx;
    this.duration = duration;
    this.used = false;
    this.noiseBuf = null;
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    this.master.connect(comp);
    comp.connect(ctx.destination);
    const g = this.master.gain;
    g.setValueAtTime(0, 0);
    g.linearRampToValueAtTime(0.85, 0.4);
    g.setValueAtTime(0.85, Math.max(0.5, duration - 1.3));
    g.linearRampToValueAtTime(0, duration);
  }
  _clip(start, dur) {
    start = Math.max(0, +start || 0);
    if (start >= this.duration) return null;
    dur = Math.max(0.03, Math.min(+dur || 1, this.duration - start));
    return [start, dur];
  }
  _note(type, freq, start, dur, peak, att, rel, cutoff, detune) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = Math.max(20, Math.min(freq, 12000));
    if (detune) o.detune.value = detune;
    const g = ctx.createGain();
    att = Math.min(att, dur / 2);
    rel = Math.min(rel, dur / 2);
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(peak, start + att);
    g.gain.setValueAtTime(peak, Math.max(start + att, start + dur - rel));
    g.gain.linearRampToValueAtTime(0, start + dur);
    let node = o;
    if (cutoff) {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = cutoff;
      o.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(this.master);
    o.start(start);
    o.stop(start + dur + 0.05);
  }
  tone(freq = 440, start = 0, dur = 1, type = "sine", vol = 0.3) {
    const c = this._clip(start, dur);
    if (!c) return;
    this.used = true;
    if (!["sine", "triangle", "square", "sawtooth"].includes(type)) type = "sine";
    this._note(type, +freq || 440, c[0], c[1], clamp(+vol || 0.3, 0, 1) * 0.6, 0.03, 0.25, 0, 0);
  }
  _noiseBuffer() {
    if (!this.noiseBuf) {
      const len = this.ctx.sampleRate * 2;
      const b = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = b.getChannelData(0);
      let s = 1234567;
      for (let i = 0; i < len; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        d[i] = (s / 4294967296) * 2 - 1;
      }
      this.noiseBuf = b;
    }
    return this.noiseBuf;
  }
  noise(start = 0, dur = 1, vol = 0.2, cutoff = 1200) {
    const c = this._clip(start, dur);
    if (!c) return;
    this.used = true;
    const [s, d] = c;
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer();
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(Math.max(100, cutoff * 0.25), s);
    f.frequency.linearRampToValueAtTime(Math.max(200, cutoff), s + d * 0.7);
    const g = this.ctx.createGain();
    const peak = clamp(+vol || 0.2, 0, 1) * 0.6;
    g.gain.setValueAtTime(0, s);
    g.gain.linearRampToValueAtTime(peak, s + d * 0.6);
    g.gain.linearRampToValueAtTime(0, s + d);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(s);
    src.stop(s + d + 0.05);
  }
  hit(start = 0, vol = 0.8) {
    const c = this._clip(start, 1.4);
    if (!c) return;
    this.used = true;
    const s = c[0];
    const peak = clamp(+vol || 0.8, 0, 1);
    const o = this.ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(130, s);
    o.frequency.exponentialRampToValueAtTime(34, s + 0.6);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(peak, s);
    g.gain.exponentialRampToValueAtTime(0.001, s + 1.3);
    o.connect(g); g.connect(this.master);
    o.start(s); o.stop(s + 1.4);
    this.noise(s, 0.45, peak * 0.5, 900);
  }
  music(mood = "cinematic", vol = 0.5) {
    const M = MOODS[mood] || MOODS.cinematic;
    vol = clamp(+vol || 0.5, 0, 1);
    this.used = true;
    const beat = 60 / M.bpm;
    const chordLen = beat * 4;
    let i = 0;
    for (let t0 = 0; t0 < this.duration; t0 += chordLen, i++) {
      const chord = M.prog[i % M.prog.length];
      const len = Math.min(chordLen + 0.5, this.duration - t0 + 0.2);
      chord.forEach((semi, k) => {
        for (const det of [-7, 7]) {
          this._note(M.wave, hz(M.root + semi), t0, len, vol * 0.05, Math.min(1.3, len * 0.4), 0.9, M.cut, det + k * 2);
        }
      });
      this._note("sine", hz(M.root + chord[0] - 12), t0, len, vol * 0.22, 0.4, 0.8, 0, 0);
      if (M.arp) {
        const step = beat / 2;
        for (let s = 0; s < 8; s++) {
          const tt = t0 + s * step;
          if (tt >= this.duration) break;
          this._note("triangle", hz(M.root + chord[s % chord.length] + 12), tt, step * 0.9, vol * 0.07, 0.01, step * 0.7, 3000, 0);
        }
      }
      if (M.drums) {
        for (let b = 0; b < 4; b++) {
          const tt = t0 + b * beat;
          if (tt >= this.duration) break;
          const o = this.ctx.createOscillator();
          o.frequency.setValueAtTime(110, tt);
          o.frequency.exponentialRampToValueAtTime(40, tt + 0.18);
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(vol * 0.5, tt);
          g.gain.exponentialRampToValueAtTime(0.001, tt + 0.3);
          o.connect(g); g.connect(this.master);
          o.start(tt); o.stop(tt + 0.32);
        }
      }
    }
    this.noise(Math.max(0, this.duration - 3.2), 3, vol * 0.18, 2400);
  }
}

// ---------------------------------------------------------------- stage ---

const BLOCKED = /\b(Android|__native|fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|document|window|globalThis|navigator|eval|importScripts|postMessage|__proto__)\b|\.\s*constructor\b|\[\s*['"]constructor|\bFunction\s*\(|\bimport\s*\(|\bsetTimeout\b|\bsetInterval\b|\brequestAnimationFrame\b/;

function makeStage(W, H, duration, withAudio, data) {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  } catch (e) {
    throw new Error("This phone could not start 3D graphics (WebGL).");
  }
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05060a);
  const camera = new THREE.PerspectiveCamera(60, W / H, 0.1, 1000);
  camera.position.set(0, 0, 6);

  const rnd = mulberry32(20260101);
  const audio = withAudio ? new AudioKit(new OfflineAudioContext(2, Math.ceil(SAMPLE_RATE * duration), SAMPLE_RATE), duration) : null;
  let bloomCfg = null;
  let composer = null;

  const api = {
    width: W, height: H, duration, random: rnd, ease, kit, data: data || null,
    text(str, o = {}) {
      const weight = o.weight || 800;
      const size = +o.size || 1;
      let fs = 128;
      const probe = document.createElement("canvas").getContext("2d");
      const lines = String(str).split("\n").slice(0, 6);
      const measure = () => { probe.font = `${weight} ${fs}px Manrope, "Segoe UI", Arial, sans-serif`; return Math.max(...lines.map((l) => probe.measureText(l).width)); };
      let w = measure();
      if (w > 1900) { fs = Math.floor((fs * 1900) / w); w = measure(); }
      const pad = Math.round(fs * 0.3);
      const lh = fs * 1.2;
      const c = document.createElement("canvas");
      c.width = Math.ceil(w + pad * 2);
      c.height = Math.ceil(lines.length * lh + pad * 2);
      const ctx = c.getContext("2d");
      ctx.font = `${weight} ${fs}px Manrope, "Segoe UI", Arial, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (o.background) {
        ctx.fillStyle = o.background;
        ctx.beginPath();
        ctx.roundRect(0, 0, c.width, c.height, fs * 0.25);
        ctx.fill();
      }
      ctx.fillStyle = o.color || "#ffffff";
      lines.forEach((l, i) => ctx.fillText(l, c.width / 2, pad + lh * (i + 0.5)));
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false });
      const k = size / fs;
      return new THREE.Mesh(new THREE.PlaneGeometry(c.width * k, c.height * k), mat);
    },
    canvas(w, h, fn) {
      const c = document.createElement("canvas");
      c.width = Math.min(2048, Math.max(2, w | 0));
      c.height = Math.min(2048, Math.max(2, h | 0));
      fn(c.getContext("2d"), c.width, c.height);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    },
    gradient(top, bottom) {
      const c = document.createElement("canvas");
      c.width = 4; c.height = 512;
      const ctx = c.getContext("2d");
      const g = ctx.createLinearGradient(0, 0, 0, 512);
      g.addColorStop(0, String(top));
      g.addColorStop(1, String(bottom));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 4, 512);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    },
    stars(count = 800, radius = 40, size = 0.08, color = 0xffffff) {
      count = Math.min(6000, Math.max(1, count | 0));
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = radius * (0.4 + 0.6 * rnd());
        const s = Math.sqrt(1 - u * u);
        pos[i * 3] = r * s * Math.cos(th);
        pos[i * 3 + 1] = r * u;
        pos[i * 3 + 2] = r * s * Math.sin(th);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      return new THREE.Points(g, new THREE.PointsMaterial({ color, size, sizeAttenuation: true, transparent: true, depthWrite: false }));
    },
    bloom(o = {}) {
      bloomCfg = { strength: o.strength ?? 0.8, radius: o.radius ?? 0.5, threshold: o.threshold ?? 0.2 };
    },
    music: (m, v) => audio && audio.music(m, v),
    tone: (...a) => audio && audio.tone(...a),
    noise: (...a) => audio && audio.noise(...a),
    hit: (...a) => audio && audio.hit(...a),
  };

  function run(code) {
    if (typeof code !== "string" || !code.trim()) throw new Error("The scene was empty.");
    if (code.length > 150000) throw new Error("The scene code was too long.");
    const bad = BLOCKED.exec(code);
    if (bad) throw new Error(`The scene used something that is not allowed (${bad[0].trim()}).`);
    let fn;
    try {
      fn = new Function("THREE", "scene", "camera", "renderer", "api", "Android", "window", "document", "globalThis", "fetch", "localStorage", '"use strict";\n' + code);
    } catch (e) {
      throw new Error("Syntax error in scene: " + e.message);
    }
    let update;
    try {
      update = fn(THREE, scene, camera, renderer, api);
    } catch (e) {
      throw new Error("Error while building the scene: " + e.message);
    }
    if (typeof update !== "function") throw new Error("The scene must return an update function.");
    if (bloomCfg) {
      composer = new EffectComposer(renderer);
      composer.setPixelRatio(1);
      composer.setSize(W, H);
      composer.addPass(new RenderPass(scene, camera));
      composer.addPass(new UnrealBloomPass(new THREE.Vector2(W, H), bloomCfg.strength, bloomCfg.radius, bloomCfg.threshold));
      composer.addPass(new OutputPass());
    }
    return update;
  }

  function step(update, t, dt) {
    try {
      update(t, dt);
    } catch (e) {
      throw new Error(`Scene error at ${t.toFixed(1)}s: ${e.message}`);
    }
    if (composer) composer.render(dt);
    else renderer.render(scene, camera);
  }

  function dispose() {
    try {
      scene.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        mats.forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); });
      });
      if (composer) composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    } catch (e) { /* ignore */ }
  }

  return { canvas, audio, run, step, dispose };
}

async function loadFont() {
  try {
    await document.fonts.load('800 64px Manrope');
  } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------- image ---

export async function renderImage({ code, data, orientation = "square", onCanvas }) {
  await loadFont();
  const [W, H] = IMAGE_SIZES[orientation] || IMAGE_SIZES.square;
  const stage = makeStage(W, H, 4, false, data);
  try {
    if (onCanvas) onCanvas(stage.canvas);
    const update = stage.run(code);
    stage.step(update, 0, 1 / FPS);
    stage.step(update, 3, 1 / FPS);
    const blob = await new Promise((res) => stage.canvas.toBlob(res, "image/png"));
    if (!blob) throw new Error("Could not create the image.");
    return { blob, mime: "image/png", width: W, height: H };
  } finally {
    stage.dispose();
  }
}

// ---------------------------------------------------------------- video ---

export function videoSupported() {
  return typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined" && typeof OfflineAudioContext !== "undefined";
}

async function pickVideoCodec(W, H) {
  for (const c of VIDEO_CODECS) {
    try {
      const s = await VideoEncoder.isConfigSupported({ codec: c.codec, width: W, height: H, bitrate: 5_000_000, framerate: FPS });
      if (s.supported) return c;
    } catch (e) { /* try next */ }
  }
  return null;
}

async function pickAudioCodec() {
  if (typeof AudioEncoder === "undefined" || typeof AudioData === "undefined") return null;
  for (const a of AUDIO_CODECS) {
    try {
      const s = await AudioEncoder.isConfigSupported({ codec: a.codec, sampleRate: SAMPLE_RATE, numberOfChannels: 2, bitrate: 128000 });
      if (s.supported) return a;
    } catch (e) { /* try next */ }
  }
  return null;
}

async function encodeAudio(buffer, choice, muxer) {
  let err = null;
  const enc = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (e) => { err = e; },
  });
  enc.configure({ codec: choice.codec, sampleRate: SAMPLE_RATE, numberOfChannels: 2, bitrate: 128000 });
  const L = buffer.getChannelData(0);
  const R = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
  const step = SAMPLE_RATE;
  for (let o = 0; o < L.length; o += step) {
    const n = Math.min(step, L.length - o);
    const data = new Float32Array(n * 2);
    data.set(L.subarray(o, o + n), 0);
    data.set(R.subarray(o, o + n), n);
    const ad = new AudioData({ format: "f32-planar", sampleRate: SAMPLE_RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((o / SAMPLE_RATE) * 1e6), data });
    enc.encode(ad);
    ad.close();
    if (err) throw err;
  }
  await enc.flush();
  enc.close();
  if (err) throw err;
}

export async function renderVideo({ code, data, duration = 10, orientation = "portrait", onProgress, onCanvas, shouldCancel }) {
  if (!videoSupported()) throw new Error("This phone cannot encode video. Update Android System WebView and try again.");
  await loadFont();
  const [W, H] = VIDEO_SIZES[orientation] || VIDEO_SIZES.portrait;
  duration = Math.min(180, Math.max(4, duration));
  const total = Math.round(duration * FPS);
  const report = (p, label) => onProgress && onProgress(Math.min(1, p), label);

  const stage = makeStage(W, H, duration, true, data);
  try {
    if (onCanvas) onCanvas(stage.canvas);
    report(0.02, "Building scene");
    const update = stage.run(code);
    if (!stage.audio.used) stage.audio.music("cinematic", 0.35);

    const vc = await pickVideoCodec(W, H);
    if (!vc) throw new Error("This phone cannot encode video at 720p.");
    const ac = await pickAudioCodec();

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: vc.mux, width: W, height: H },
      ...(ac ? { audio: { codec: ac.mux, numberOfChannels: 2, sampleRate: SAMPLE_RATE } } : {}),
      fastStart: "in-memory",
    });
    let encErr = null;
    const venc = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => { encErr = e; },
    });
    venc.configure({ codec: vc.codec, width: W, height: H, bitrate: 5_000_000, framerate: FPS });

    report(0.06, "Rendering");
    for (let i = 0; i < total; i++) {
      if (shouldCancel && shouldCancel()) throw new Error("Cancelled");
      if (encErr) throw encErr;
      stage.step(update, i / FPS, 1 / FPS);
      const frame = new VideoFrame(stage.canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      venc.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
      frame.close();
      while (venc.encodeQueueSize > 8) await sleep(3);
      if (i % 3 === 0) {
        report(0.06 + 0.84 * ((i + 1) / total), "Rendering");
        await yieldNow();
      }
    }
    await venc.flush();
    venc.close();
    if (encErr) throw encErr;

    if (ac) {
      report(0.92, "Adding sound");
      const buf = await stage.audio.ctx.startRendering();
      await encodeAudio(buf, ac, muxer);
    }
    report(0.97, "Finishing");
    muxer.finalize();
    const blob = new Blob([target.buffer], { type: "video/mp4" });
    return { blob, mime: "video/mp4", width: W, height: H, duration, videoCodec: vc.codec, audioCodec: ac ? ac.codec : "none" };
  } finally {
    stage.dispose();
  }
}
