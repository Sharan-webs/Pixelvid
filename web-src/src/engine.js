import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import * as kit from "./kit.js";

const VIDEO_SIZES = { portrait: [720, 1280], landscape: [1280, 720], square: [720, 720] };
import { frameSize } from "./frames.js";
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
// waits until the encoder has taken a frame from its queue; uses the encoder's own event so a hidden page (timers run once a second) is not slowed
const waitQueue = (enc) => new Promise((res) => {
  if ("ondequeue" in enc) { enc.ondequeue = () => { enc.ondequeue = null; res(); }; setTimeout(res, 250); }
  else setTimeout(res, 3);
});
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
    this.ducks = [];
    this.master = ctx.createGain(); // music and effects; the voice-over lowers this one
    this.mix = ctx.createGain(); // everything, with the fade in and out
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    this.master.connect(this.mix);
    this.mix.connect(comp);
    comp.connect(ctx.destination);
    const g = this.mix.gain;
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
  music(mood = "cinematic", vol = 0.5, seed = 0) {
    const base = MOODS[mood] || MOODS.cinematic;
    vol = clamp(+vol || 0.5, 0, 1);
    this.used = true;
    // the seed comes from the video's own content, so no two videos share the same music
    const R = mulberry32(((seed | 0) ^ 0x9e3779b9) >>> 0);
    const shift = [-5, -3, -2, 0, 2, 3, 5][Math.floor(R() * 7)];
    const rot = Math.floor(R() * base.prog.length);
    const M = { ...base, root: base.root + shift, bpm: base.bpm * (0.9 + R() * 0.2), prog: base.prog.map((_, k) => base.prog[(k + rot) % base.prog.length]) };
    if (R() < 0.4) M.prog = M.prog.slice().reverse();
    const useMelody = !base.drums && R() < 0.85 || (base.drums && R() < 0.4);
    const useGroove = base.drums || R() < 0.35;
    const SCALE = [0, 2, 4, 7, 9];
    const beat = 60 / M.bpm;
    const chordLen = beat * 4;
    let i = 0;
    for (let t0 = 0; t0 < this.duration; t0 += chordLen, i++) {
      const chord = M.prog[i % M.prog.length];
      if (useMelody) {
        let prev = Math.floor(R() * SCALE.length);
        for (let s = 0; s < 8; s++) {
          if (R() < 0.45) continue;
          prev = Math.max(0, Math.min(SCALE.length - 1, prev + Math.floor(R() * 3) - 1));
          const tt = t0 + s * (beat / 2) + (R() < 0.2 ? beat / 4 : 0);
          if (tt >= this.duration) break;
          this._note("triangle", hz(M.root + chord[0] + 24 + SCALE[prev]), tt, beat * (0.7 + R() * 0.9), vol * 0.06, 0.02, beat * 0.5, 2800, 0);
        }
      }
      if (useGroove && !M.drums) {
        for (let b = 0; b < 8; b++) {
          const tt = t0 + b * (beat / 2);
          if (tt >= this.duration) break;
          if (b % 2 === 1) this.noise(tt, 0.06, vol * 0.05, 9000);
        }
      }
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

  // ---- voice-over: a recorded narration placed on the timeline; the music dips while it speaks
  /** a recorded music track under everything (looped or trimmed to the video, faded in and out); the voice-over ducks it like the built-in music */
  bed(samples, sampleRate, vol = 0.5) {
    if (!samples || !samples.length || !(sampleRate > 3000)) return;
    const buf = this.ctx.createBuffer(1, samples.length, sampleRate);
    buf.copyToChannel(samples, 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const g = this.ctx.createGain(), d = this.duration;
    g.gain.setValueAtTime(0, 0);
    g.gain.linearRampToValueAtTime(Math.max(0, Math.min(1, vol)) * 0.7, Math.min(1.2, d / 4));
    g.gain.setValueAtTime(Math.max(0, Math.min(1, vol)) * 0.7, Math.max(0, d - 1.5));
    g.gain.linearRampToValueAtTime(0, d);
    src.connect(g); g.connect(this.master);
    src.start(0); src.stop(d + 0.05);
    this.used = true;
  }
  voice(samples, sampleRate, start = 0, maxDur = 30) {
    start = Math.max(0, +start || 0);
    if (!samples || !samples.length || !(sampleRate > 3000) || start >= this.duration - 0.2) return;
    const buf = this.ctx.createBuffer(1, samples.length, sampleRate);
    buf.copyToChannel(samples, 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const natural = samples.length / sampleRate;
    const avail = Math.max(0.3, Math.min(+maxDur || 30, this.duration - start - 0.1));
    const rate = natural > avail ? Math.min(1.25, natural / avail) : 1;
    src.playbackRate.value = rate;
    const play = Math.min(natural / rate, avail);
    const end = start + play;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(1.15, start);
    g.gain.setValueAtTime(1.15, Math.max(start, end - 0.12));
    g.gain.linearRampToValueAtTime(0, end);
    src.connect(g);
    g.connect(this.mix);
    src.start(start);
    src.stop(end + 0.03);
    this.used = true;
    this.ducks.push([start, end]);
  }
  // call once, right before rendering: schedules the music dips (merged, in time order)
  prepare() {
    const g = this.master.gain;
    g.setValueAtTime(1, 0);
    const list = this.ducks.slice().sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const d of list) {
      const last = merged[merged.length - 1];
      if (last && d[0] <= last[1] + 0.6) last[1] = Math.max(last[1], d[1]);
      else merged.push([d[0], d[1]]);
    }
    for (const [a, b] of merged) {
      const t = Math.max(0.01, a - 0.12);
      g.setValueAtTime(1, t);
      g.linearRampToValueAtTime(0.32, a + 0.05);
      g.setValueAtTime(0.32, b);
      g.linearRampToValueAtTime(1, b + 0.5);
    }
    this.ducks = [];
  }

  // ---- sound effects that sit on top of what the picture does
  _blip(type, f0, f1, start, dur, peak) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(20, f0), start);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), start + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(peak, start + Math.min(0.01, dur / 3));
    g.gain.exponentialRampToValueAtTime(0.0008, start + dur);
    o.connect(g); g.connect(this.master);
    o.start(start); o.stop(start + dur + 0.03);
  }
  _sweep(start, dur, f0, f1, peak, q = 0.9) {
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer();
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, start);
    f.frequency.exponentialRampToValueAtTime(f1, start + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(peak, start + dur * 0.45);
    g.gain.linearRampToValueAtTime(0.0001, start + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(start); src.stop(start + dur + 0.05);
  }
  sfx(name = "pop", start = 0, vol = 0.5) {
    const c = this._clip(start, 1);
    if (!c) return;
    this.used = true;
    const s = c[0], v = clamp(+vol || 0.5, 0, 1);
    switch (name) {
      case "tick": this._blip("square", 2200, 1500, s, 0.035, v * 0.06); break;
      case "click": this._blip("triangle", 1300, 650, s, 0.05, v * 0.12); break;
      case "pop": this._blip("sine", 420, 820, s, 0.1, v * 0.22); break;
      case "chime": this._blip("sine", 880, 880, s, 0.9, v * 0.12); this._blip("sine", 1320, 1320, s + 0.07, 0.8, v * 0.09); this._blip("sine", 1760, 1760, s + 0.14, 0.7, v * 0.06); break;
      case "swish": this._sweep(s, 0.45, 500, 2600, v * 0.10, 0.7); break;
      case "whoosh": this._sweep(s, 0.6, 250, 3800, v * 0.16, 0.8); break;
      case "boom": this.hit(s, v * 0.7); break;
      case "riser": this._sweep(s, 1.4, 300, 5000, v * 0.12, 1.2); this._blip("sine", 180, 720, s, 1.4, v * 0.06); break;
      case "thud": this._blip("sine", 150, 48, s, 0.35, v * 0.4); break;
      default: this._blip("sine", 600, 900, s, 0.08, v * 0.15);
    }
  }
}

// ---------------------------------------------------------------- stage ---

const BLOCKED = /\b(Android|__native|fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|document|window|globalThis|navigator|eval|importScripts|postMessage|__proto__)\b|\.\s*constructor\b|\[\s*['"]constructor|\bFunction\s*\(|\bimport\s*\(|\bsetTimeout\b|\bsetInterval\b|\brequestAnimationFrame\b/;

function makeStage(W, H, duration, withAudio, data, voice) {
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
  let shadowsOn = false;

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
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(c.width * k, c.height * k), mat);
      mesh.userData.isText = String(str).replace(/\s+/g, " ").slice(0, 40);
      return mesh;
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
    // ---- cinematic helpers (all optional; they only use three.js built-ins)
    /** key + fill + rim + ambient, the standard three-point light set. Returns { key, fill, rim }. */
    rig(o = {}) {
      const k = o.intensity ?? 1;
      scene.add(new THREE.HemisphereLight(o.sky ?? 0xbfd4ff, o.ground ?? 0x1a1410, (o.ambient ?? 0.45) * k));
      const key = new THREE.DirectionalLight(o.key ?? 0xfff0dc, 2.6 * k);
      key.position.set(4, 6, 5);
      const fill = new THREE.DirectionalLight(o.fill ?? 0x7a98ff, 0.8 * k);
      fill.position.set(-5, 2, 3);
      const rim = new THREE.DirectionalLight(o.rim ?? 0xffffff, 2.2 * k);
      rim.position.set(-2, 4, -6);
      if (shadowsOn) {
        key.castShadow = true;
        key.shadow.mapSize.set(1024, 1024);
        const c = key.shadow.camera; c.left = -8; c.right = 8; c.top = 8; c.bottom = -8; c.near = 0.5; c.far = 30;
        key.shadow.bias = -0.0004;
      }
      scene.add(key, fill, rim);
      return { key, fill, rim };
    },
    /** turn on soft shadows (call before rig); then set mesh.castShadow / mesh.receiveShadow */
    shadows() {
      shadowsOn = true;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    },
    /** atmospheric fog; use the same colour as the background so far things fade into it */
    fog(color = 0x0a0d14, density = 0.045) {
      scene.fog = new THREE.FogExp2(color, density);
      if (!(scene.background && scene.background.isTexture)) scene.background = new THREE.Color(color);
    },
    /** ready-made materials: matte, clay, metal, glass, neon, gold, plastic */
    material(kind = "matte", color = 0xdddddd) {
      const c = new THREE.Color(color);
      switch (kind) {
        case "metal": return new THREE.MeshStandardMaterial({ color: c, metalness: 1, roughness: 0.28 });
        case "gold": return new THREE.MeshStandardMaterial({ color: 0xffc766, metalness: 1, roughness: 0.22 });
        case "glass": return new THREE.MeshPhysicalMaterial({ color: c, metalness: 0, roughness: 0.05, transmission: 0.9, thickness: 0.6, ior: 1.45, transparent: true });
        case "neon": return new THREE.MeshStandardMaterial({ color: 0x000000, emissive: c, emissiveIntensity: 2.4 });
        case "plastic": return new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.15 });
        case "clay": return new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, metalness: 0 });
        default: return new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, metalness: 0.05 });
      }
    },
    /** a soft glowing sprite (lights, suns, magic). size is in world units */
    glow(color = 0xffffff, size = 3, opacity = 0.8) {
      const tex = api.canvas(128, 128, (ctx, w, h) => {
        const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
        g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.25, "rgba(255,255,255,0.55)"); g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      });
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
      sp.scale.set(size, size, 1);
      return sp;
    },
    /** floating dust or sparks. Call points.tick(t) inside update to make them drift. */
    dust(count = 400, spread = 8, size = 0.05, color = 0xffffff) {
      count = Math.min(3000, Math.max(1, count | 0));
      const pos = new Float32Array(count * 3), base = new Float32Array(count * 3), ph = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        base[i * 3] = (rnd() - 0.5) * spread * 2; base[i * 3 + 1] = (rnd() - 0.5) * spread; base[i * 3 + 2] = (rnd() - 0.5) * spread * 2;
        ph[i] = rnd() * 6.283;
      }
      pos.set(base);
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const tex = api.canvas(64, 64, (ctx, w, h) => {
        const gr = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
        gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
      });
      const pts = new THREE.Points(g, new THREE.PointsMaterial({ color, size, map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
      pts.tick = (t, speed = 0.25) => {
        for (let i = 0; i < count; i++) {
          const p = ph[i];
          pos[i * 3] = base[i * 3] + Math.sin(t * speed + p) * 0.35;
          pos[i * 3 + 1] = base[i * 3 + 1] + Math.sin(t * speed * 1.3 + p * 2) * 0.3;
          pos[i * 3 + 2] = base[i * 3 + 2] + Math.cos(t * speed * 0.8 + p) * 0.35;
        }
        g.attributes.position.needsUpdate = true;
      };
      return pts;
    },
    /** a large floor that catches light and shadow */
    floor(color = 0x11141c, y = -1.2, size = 60) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ color, roughness: 0.38, metalness: 0.25 }));
      m.rotation.x = -Math.PI / 2; m.position.y = y; m.receiveShadow = true;
      return m;
    },
    /** smooth camera move from one position to another while looking at a target, between seconds t0 and t1 */
    dolly(t, from, to, look = [0, 0, 0], t0 = 0, t1 = duration) {
      const k = ease.inOut((t - t0) / Math.max(0.001, t1 - t0));
      camera.position.set(from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, from[2] + (to[2] - from[2]) * k);
      camera.lookAt(look[0], look[1], look[2]);
    },
    /** camera circles the target; angle0 and angle1 in radians over the whole video */
    orbit(t, radius = 6, height = 1.5, a0 = -0.5, a1 = 0.5, look = [0, 0, 0]) {
      const a = a0 + (a1 - a0) * ease.smooth(t / Math.max(0.001, duration));
      camera.position.set(look[0] + Math.sin(a) * radius, look[1] + height, look[2] + Math.cos(a) * radius);
      camera.lookAt(look[0], look[1], look[2]);
    },
    music: (m, v, seed) => audio && audio.music(m, v, seed),
    bed: (s, r, v) => audio && audio.bed(s, r, v),
    sfx: (...a) => audio && audio.sfx(...a),
    voice: (...a) => audio && audio.voice(...a),
    voiceTracks: voice || [],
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

  return { canvas, audio, run, step, dispose, scene, camera };
}

async function loadFont() {
  try {
    await document.fonts.load('800 64px Manrope');
  } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------- image ---

export async function renderImage({ code, data, orientation = "square", onCanvas }) {
  await loadFont();
  const [W, H] = frameSize(orientation, "image");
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

export async function renderVideo({ code, data, voice, duration = 10, orientation = "portrait", onProgress, onCanvas, shouldCancel }) {
  if (!videoSupported()) throw new Error("This phone cannot encode video. Update Android System WebView and try again.");
  await loadFont();
  const [W, H] = frameSize(orientation, "video");
  duration = Math.min(180, Math.max(4, duration));
  const total = Math.round(duration * FPS);
  const report = (p, label) => onProgress && onProgress(Math.min(1, p), label);

  const stage = makeStage(W, H, duration, true, data, voice);
  try {
    if (onCanvas) onCanvas(stage.canvas);
    report(0.02, "Building scene");
    const update = stage.run(code);
    // narration recorded for a 3D scene carries its own start time
    (voice || []).forEach((tr) => { if (tr && tr.at != null && tr.samples) stage.audio.voice(tr.samples, tr.sampleRate, tr.at, tr.maxDur || 30); });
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
      while (venc.encodeQueueSize > 8) await waitQueue(venc);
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
      stage.audio.prepare();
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


// ------------------------------------------------------------- inspection ---

/**
 * Looks at a 3D scene the way a person would, before the real render: renders a few small frames and checks that the
 * picture is not black, not blown out, actually moves, and that every title stays inside the frame and is big enough
 * to read. Returns a list of plain-language problems (empty = looks fine). It never throws and never blocks a render.
 */
export async function inspectScene3d({ code, data, orientation = "landscape", duration = 10 }) {
  let stage = null;
  try {
    await loadFont();
    const [W0, H0] = frameSize(orientation, "video");
    const W = Math.round(W0 / 4), H = Math.round(H0 / 4);
    duration = Math.min(180, Math.max(4, duration));
    stage = makeStage(W, H, duration, false, data);
    const update = stage.run(code);
    const probe = document.createElement("canvas");
    probe.width = W; probe.height = H;
    const pc = probe.getContext("2d", { willReadFrequently: true });
    const issues = [];
    const grids = [];
    const dark = [], blown = [], cut = new Map(), small = new Map();
    const fractions = [0.08, 0.3, 0.5, 0.7, 0.92];
    const V = new THREE.Vector3(), box = new THREE.Box3();
    for (const f of fractions) {
      const t = f * duration;
      stage.step(update, t, 1 / FPS);
      pc.drawImage(stage.canvas, 0, 0, W, H);
      const px = pc.getImageData(0, 0, W, H).data;
      let sum = 0, nDark = 0, nBright = 0;
      const gx = 8, gy = 6, grid = new Float32Array(gx * gy), cnt = new Float32Array(gx * gy);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const l = 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
        sum += l;
        if (l < 14) nDark++;
        if (l > 240) nBright++;
        const k = Math.min(gy - 1, ((y / H) * gy) | 0) * gx + Math.min(gx - 1, ((x / W) * gx) | 0);
        grid[k] += l; cnt[k]++;
      }
      for (let k = 0; k < grid.length; k++) grid[k] /= cnt[k] || 1;
      grids.push(grid);
      const n = W * H;
      if (nDark / n > 0.93) dark.push(t);
      if (sum / n > 205 || nBright / n > 0.6) blown.push(t);
      stage.camera.updateMatrixWorld(true);
      stage.scene.traverse((o) => {
        const label = o.userData && o.userData.isText;
        if (!label || !o.material || !o.visible) return;
        let vis = true;
        for (let p = o.parent; p; p = p.parent) if (p.visible === false) vis = false;
        if (!vis || o.material.opacity < 0.5) return;
        box.setFromObject(o);
        if (box.isEmpty()) return;
        let minX = 9, maxX = -9, minY = 9, maxY = -9, behind = false;
        for (let c = 0; c < 8; c++) {
          V.set(c & 1 ? box.max.x : box.min.x, c & 2 ? box.max.y : box.min.y, c & 4 ? box.max.z : box.min.z).project(stage.camera);
          if (V.z > 1) behind = true;
          minX = Math.min(minX, V.x); maxX = Math.max(maxX, V.x); minY = Math.min(minY, V.y); maxY = Math.max(maxY, V.y);
        }
        if (behind) return;
        const inView = maxX > -1 && minX < 1 && maxY > -1 && minY < 1;
        if (!inView) return;
        if (minX < -1.02 || maxX > 1.02 || minY < -1.02 || maxY > 1.02) { if (!cut.has(label)) cut.set(label, t); }
        else if (maxY - minY < 0.07 && o.material.opacity > 0.9) { if (!small.has(label)) small.set(label, t); }
      });
    }
    if (dark.length >= 2) issues.push(`The picture is almost completely black at ${dark.slice(0, 3).map((t) => t.toFixed(0) + "s").join(", ")}. Light the subject clearly (api.rig plus a brighter background or emissive parts), make it large and centred in the camera view, and check the camera is pointing at it.`);
    if (blown.length >= 2) issues.push(`The picture is washed out white at ${blown.slice(0, 3).map((t) => t.toFixed(0) + "s").join(", ")}. Lower the light intensity or the bloom strength and raise the bloom threshold.`);
    for (const [label, t] of cut) { if (issues.length < 6) issues.push(`The text "${label}" is cut off by the edge of the frame at ${t.toFixed(0)}s. Make it smaller, move it toward the centre, or pull the camera back so the whole text stays inside the view.`); }
    for (const [label, t] of small) { if (issues.length < 6) issues.push(`The text "${label}" is too small to read on a phone at ${t.toFixed(0)}s. Make it bigger.`); }
    let motion = 0;
    for (let i = 1; i < grids.length; i++) for (let k = 0; k < grids[i].length; k++) motion = Math.max(motion, Math.abs(grids[i][k] - grids[0][k]));
    if (motion < 3 && duration > 5 && issues.length < 6) issues.push("The picture barely changes over the whole video. Add a slow camera move (api.dolly or api.orbit) and animate the subject so something is always moving.");
    return issues;
  } catch (e) {
    const m = String((e && e.message) || "");
    return /^(Scene error|Error while building|Syntax error|The scene)/.test(m) ? [m] : [];
  } finally {
    if (stage) stage.dispose();
  }
}
