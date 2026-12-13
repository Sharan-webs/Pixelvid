import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { AudioKit } from "./audio.js";
import { Muxer, ArrayBufferTarget } from "mp4-muxer";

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
  spring: (k) => { k = clamp(k); return 1 - Math.exp(-6 * k) * Math.cos(14 * k); },
  pulse: (t, period = 1, sharp = 6) => { const f = (((t % period) + period) % period) / (period || 1); return Math.exp(-sharp * f); },
  sine: (t, freq = 1, phase = 0) => 0.5 + 0.5 * Math.sin(6.2831853 * (t * freq + phase)),
};

// ---------------------------------------------------------------- stage ---

const BLOCKED = /\b(Android|__native|fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|document|window|globalThis|navigator|eval|importScripts|postMessage|__proto__)\b|\.\s*constructor\b|\[\s*['"]constructor|\bFunction\s*\(|\bimport\s*\(|\bsetTimeout\b|\bsetInterval\b|\brequestAnimationFrame\b/;

const PALETTES = {
  ember: { bg: "#120805", bg2: "#2a0e08", c1: "#ff5a1f", c2: "#ffb347", c3: "#7a1f0f", accent: "#ffe3b0", text: "#fff1dc" },
  aurora: { bg: "#03121a", bg2: "#06303a", c1: "#2ee6a6", c2: "#5b8cff", c3: "#b06bff", accent: "#c9fff0", text: "#e8fffa" },
  neon: { bg: "#07020f", bg2: "#150633", c1: "#ff2bd6", c2: "#18e0ff", c3: "#7b3cff", accent: "#fff36b", text: "#f5eeff" },
  ocean: { bg: "#031321", bg2: "#06304d", c1: "#1fa7ff", c2: "#58e0d4", c3: "#0b5d8a", accent: "#d6f6ff", text: "#eaf9ff" },
  royal: { bg: "#0b0720", bg2: "#1d1250", c1: "#6c4cff", c2: "#d4af37", c3: "#3a1f8a", accent: "#ffe9a8", text: "#f4efff" },
  mono: { bg: "#08090b", bg2: "#171a1f", c1: "#e8ecf2", c2: "#8d96a5", c3: "#3a414d", accent: "#ffffff", text: "#f2f4f8" },
  sunset: { bg: "#160a1c", bg2: "#4a1d3f", c1: "#ff6b6b", c2: "#ffb86b", c3: "#8a3ffc", accent: "#ffe0c2", text: "#fff0e6" },
  forest: { bg: "#06120a", bg2: "#0e2a18", c1: "#3ddc84", c2: "#c8e86b", c3: "#1b6b3a", accent: "#eaffd0", text: "#f0ffe8" },
  candy: { bg: "#1a0b25", bg2: "#3a1456", c1: "#ff7ac8", c2: "#7af0ff", c3: "#ffd36b", accent: "#ffffff", text: "#fff4fb" },
  ice: { bg: "#050d18", bg2: "#0f2a45", c1: "#9fd8ff", c2: "#e6f4ff", c3: "#4a86c5", accent: "#ffffff", text: "#f2faff" },
  gold: { bg: "#0b0905", bg2: "#241b0a", c1: "#d4af37", c2: "#f6e27a", c3: "#8a6a1c", accent: "#fff6cf", text: "#fff9e6" },
  cyber: { bg: "#02060a", bg2: "#0a1a24", c1: "#00f0ff", c2: "#ff3d71", c3: "#f9f871", accent: "#ffffff", text: "#e8fcff" },
  earth: { bg: "#120d08", bg2: "#2b1d12", c1: "#c97b3d", c2: "#8fae5b", c3: "#6b4426", accent: "#f4e3c3", text: "#faf1e1" },
  pastel: { bg: "#17141f", bg2: "#2c2640", c1: "#ffb3c7", c2: "#b3e5ff", c3: "#d5c2ff", accent: "#fff3b0", text: "#fffaf6" },
  blood: { bg: "#0a0204", bg2: "#2a050a", c1: "#e0112b", c2: "#ff6a3d", c3: "#5a0812", accent: "#ffd1c9", text: "#fff0ee" },
  daylight: { bg: "#9fd2ff", bg2: "#e6f4ff", c1: "#2f7bff", c2: "#ffb703", c3: "#ff5d73", accent: "#ffffff", text: "#10243a" },
};

const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null }, uTime: { value: 0 }, uVig: { value: 0.3 }, uGrain: { value: 0.035 },
    uAb: { value: 0.0012 }, uCon: { value: 1.06 }, uSat: { value: 1.08 }, uExp: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) },
  },
  vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: [
    "uniform sampler2D tDiffuse; uniform float uTime, uVig, uGrain, uAb, uCon, uSat, uExp; uniform vec3 uTint; varying vec2 vUv;",
    "float rnd(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }",
    "void main(){",
    "  vec2 c = vUv - 0.5; float d = length(c);",
    "  vec2 off = c * uAb * d * 2.0;",
    "  vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);",
    "  col *= uExp * uTint;",
    "  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));",
    "  col = mix(vec3(l), col, uSat);",
    "  col = (col - 0.5) * uCon + 0.5;",
    "  col *= 1.0 - uVig * smoothstep(0.3, 0.95, d * 1.45);",
    "  col += (rnd(vUv * 900.0 + fract(uTime) * 61.0) - 0.5) * uGrain;",
    "  gl_FragColor = vec4(max(col, 0.0), 1.0);",
    "}",
  ].join("\n"),
};

function makeNoise(seedFn) {
  const P = new Uint8Array(512);
  const base = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(seedFn() * (i + 1)); [base[i], base[j]] = [base[j], base[i]]; }
  for (let i = 0; i < 512; i++) P[i] = base[i & 255];
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + (b - a) * t;
  const grad = (h, x, y, z) => { h &= 15; const u = h < 8 ? x : y, v = h < 4 ? y : h === 12 || h === 14 ? x : z; return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v); };
  return (x, y = 0, z = 0) => {
    const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
    x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
    const u = fade(x), v = fade(y), w = fade(z);
    const A = P[X] + Y, AA = P[A] + Z, AB = P[A + 1] + Z, B = P[X + 1] + Y, BA = P[B] + Z, BB = P[B + 1] + Z;
    return clamp(lerp(
      lerp(lerp(grad(P[AA], x, y, z), grad(P[BA], x - 1, y, z), u), lerp(grad(P[AB], x, y - 1, z), grad(P[BB], x - 1, y - 1, z), u), v),
      lerp(lerp(grad(P[AA + 1], x, y, z - 1), grad(P[BA + 1], x - 1, y, z - 1), u), lerp(grad(P[AB + 1], x, y - 1, z - 1), grad(P[BB + 1], x - 1, y - 1, z - 1), u), v), w), -1, 1);
  };
}

function makeStage(W, H, duration, withAudio) {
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
  const noise3 = makeNoise(mulberry32(777));
  const audio = withAudio ? new AudioKit(new OfflineAudioContext(2, Math.ceil(SAMPLE_RATE * duration), SAMPLE_RATE), duration) : null;
  let bloomCfg = null;
  let gradeCfg = { vignette: 0.3, grain: 0.035, aberration: 0.0012, contrast: 1.06, saturation: 1.08, exposure: 1, tint: "#ffffff" };
  let composer = null, gradePass = null;
  const sfxStub = new Proxy({}, { get: () => () => {} });

  const mkTex = (c) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };

  const cam = {
    orbit(t, o = {}) {
      const c = o.center || [0, 0, 0], r = o.radius ?? 6, hgt = o.height ?? 1, sp = o.speed ?? 0.2, ph = o.phase ?? 0, bob = o.bob ?? 0;
      const a = ph + t * sp;
      camera.position.set(c[0] + Math.sin(a) * r, c[1] + hgt + Math.sin(t * 0.6) * bob, c[2] + Math.cos(a) * r);
      camera.lookAt(c[0], c[1], c[2]);
    },
    dolly(t, o = {}) {
      const from = o.from || [0, 0, 8], to = o.to || [0, 0, 4], look = o.look || [0, 0, 0];
      const s = o.start ?? 0, e = o.end ?? duration;
      const k = (o.ease === "linear") ? clamp((t - s) / Math.max(0.001, e - s)) : ease.inOut((t - s) / Math.max(0.001, e - s));
      camera.position.set(from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, from[2] + (to[2] - from[2]) * k);
      camera.lookAt(look[0], look[1], look[2]);
    },
    shake(t, amount = 0.04, speed = 7) {
      camera.rotation.x += noise3(t * speed, 1.3) * amount * 0.05;
      camera.rotation.y += noise3(t * speed, 7.1) * amount * 0.05;
      camera.rotation.z += noise3(t * speed, 3.7) * amount * 0.03;
    },
    fov(v) { camera.fov = clamp(+v || 60, 15, 110); camera.updateProjectionMatrix(); },
  };

  const api = {
    width: W, height: H, duration, random: rnd, ease,
    noise: (x, y, z) => noise3(x, y, z),
    map: (x, a, b, c, d) => c + ((x - a) / (b - a || 1)) * (d - c),
    palettes: PALETTES,
    palette(name) { return PALETTES[String(name || "").toLowerCase()] || PALETTES.neon; },
    cam,
    text(str, o = {}) {
      const weight = o.weight || 800;
      const size = +o.size || 1;
      let fs = 128;
      const probe = document.createElement("canvas").getContext("2d");
      const lines = String(str).split("\n").slice(0, 8);
      const spacing = o.spacing ? `${(+o.spacing * fs).toFixed(1)}px` : "0px";
      const fontOf = () => `${weight} ${fs}px Manrope, "Segoe UI", Roboto, "Noto Sans", Arial, sans-serif`;
      const measure = () => { probe.font = fontOf(); if ("letterSpacing" in probe) probe.letterSpacing = o.spacing ? `${(+o.spacing * fs).toFixed(1)}px` : "0px"; return Math.max(...lines.map((l) => probe.measureText(l).width)); };
      let w = measure();
      if (w > 1900) { fs = Math.floor((fs * 1900) / w); w = measure(); }
      const pad = Math.round(fs * (o.glow || o.shadow ? 0.55 : 0.3));
      const lh = fs * (+o.lineHeight || 1.2);
      const c = document.createElement("canvas");
      c.width = Math.min(2048, Math.ceil(w + pad * 2));
      c.height = Math.min(2048, Math.ceil(lines.length * lh + pad * 2));
      const ctx = c.getContext("2d");
      ctx.font = fontOf();
      if ("letterSpacing" in ctx) ctx.letterSpacing = o.spacing ? `${(+o.spacing * fs).toFixed(1)}px` : "0px";
      const align = o.align === "left" || o.align === "right" ? o.align : "center";
      ctx.textAlign = align;
      ctx.textBaseline = "middle";
      if (o.background) {
        ctx.fillStyle = o.background;
        ctx.beginPath();
        ctx.roundRect(0, 0, c.width, c.height, fs * 0.28);
        ctx.fill();
      }
      const x = align === "left" ? pad : align === "right" ? c.width - pad : c.width / 2;
      if (o.glow || o.shadow) { ctx.shadowColor = o.glow || o.shadow; ctx.shadowBlur = fs * (o.glow ? 0.35 : 0.2); ctx.shadowOffsetY = o.glow ? 0 : fs * 0.06; }
      if (o.stroke) {
        ctx.lineWidth = fs * 0.07; ctx.lineJoin = "round"; ctx.strokeStyle = o.strokeColor || "#000000";
        lines.forEach((l, i) => ctx.strokeText(l, x, pad + lh * (i + 0.5)));
      }
      ctx.fillStyle = o.color || "#ffffff";
      lines.forEach((l, i) => ctx.fillText(l, x, pad + lh * (i + 0.5)));
      const mat = new THREE.MeshBasicMaterial({ map: mkTex(c), transparent: true, depthWrite: false, toneMapped: false });
      mat.map.anisotropy = 4;
      const k = size / fs;
      const geo = new THREE.PlaneGeometry(c.width * k, c.height * k);
      if (align === "left") geo.translate((c.width * k) / 2 - pad * k, 0, 0);
      if (align === "right") geo.translate(-(c.width * k) / 2 + pad * k, 0, 0);
      return new THREE.Mesh(geo, mat);
    },
    canvas(w, h, fn) {
      const c = document.createElement("canvas");
      c.width = Math.min(2048, Math.max(2, w | 0));
      c.height = Math.min(2048, Math.max(2, h | 0));
      fn(c.getContext("2d"), c.width, c.height);
      return mkTex(c);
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
      return mkTex(c);
    },
    stars(count = 800, radius = 40, size = 0.08, color = 0xffffff) {
      count = Math.min(6000, Math.max(1, count | 0));
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = radius * (0.4 + 0.6 * rnd());
        const s = Math.sqrt(1 - u * u);
        pos[i * 3] = r * s * Math.cos(th); pos[i * 3 + 1] = r * u; pos[i * 3 + 2] = r * s * Math.sin(th);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      return new THREE.Points(g, new THREE.PointsMaterial({ color, size, sizeAttenuation: true, transparent: true, depthWrite: false }));
    },
    glow(color = "#ffffff", size = 2, opacity = 0.9) {
      const c = document.createElement("canvas");
      c.width = c.height = 128;
      const ctx = c.getContext("2d");
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.2, "rgba(255,255,255,0.55)"); g.addColorStop(0.55, "rgba(255,255,255,0.12)"); g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
      const m = new THREE.SpriteMaterial({ map: mkTex(c), color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const s = new THREE.Sprite(m);
      s.scale.set(size, size, 1);
      return s;
    },
    scatter(geometry, material, count = 100, o = {}) {
      count = Math.min(4000, Math.max(1, count | 0));
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      const area = o.area || [10, 10, 10], center = o.center || [0, 0, 0], sc = o.scale || [0.5, 1.5], st = o.stretch || [1, 1, 1];
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3(), col = new THREE.Color();
      for (let i = 0; i < count; i++) {
        p.set(center[0] + (rnd() - 0.5) * area[0], center[1] + (rnd() - 0.5) * area[1], center[2] + (rnd() - 0.5) * area[2]);
        if (o.rotate === false) e.set(0, 0, 0); else e.set(rnd() * 6.283, rnd() * 6.283, rnd() * 6.283);
        q.setFromEuler(e);
        const k = sc[0] + (sc[1] - sc[0]) * rnd();
        s.set(k * st[0], k * st[1], k * st[2]);
        m.compose(p, q, s);
        mesh.setMatrixAt(i, m);
        if (o.colors && o.colors.length) { col.set(o.colors[Math.floor(rnd() * o.colors.length)]); mesh.setColorAt(i, col); }
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.frustumCulled = false;
      return mesh;
    },
    terrain(o = {}) {
      const seg = Math.min(160, Math.max(2, o.segments | 0 || 80));
      const g = new THREE.PlaneGeometry(o.width || 40, o.depth || 40, seg, seg);
      g.rotateX(-Math.PI / 2);
      const fn = typeof o.height === "function" ? o.height : () => 0;
      const pos = g.attributes.position;
      for (let i = 0; i < pos.count; i++) pos.setY(i, fn(pos.getX(i), pos.getZ(i)) || 0);
      g.computeVertexNormals();
      return new THREE.Mesh(g, o.material || new THREE.MeshStandardMaterial({ color: o.color || "#334466", roughness: 0.92, metalness: 0, flatShading: o.flat !== false, wireframe: !!o.wire }));
    },
    bloom(o = {}) {
      bloomCfg = { strength: o.strength ?? 0.8, radius: o.radius ?? 0.5, threshold: o.threshold ?? 0.2 };
    },
    grade(o = {}) {
      if (o === false) { gradeCfg = false; return; }
      gradeCfg = { ...(gradeCfg || {}), ...o };
    },
    music: (spec, vol) => (audio ? audio.music(spec, vol) : { bpm: 100, beat: 0.6, bar: 2.4, key: "C", scale: "minor" }),
    tone: (...a) => audio && audio.tone(...a),
    noiseSfx: (...a) => audio && audio.noise(...a),
    hit: (...a) => audio && audio.hit(...a),
    sfx: audio ? audio.sfx : sfxStub,
  };
  // api.noise is the 3D value noise helper above, so the audio whoosh lives at api.sfx.whoosh or api.whoosh.
  api.whoosh = (s, l, v) => (audio ? audio.sfx.whoosh(s, l, v) : undefined);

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
    if (bloomCfg || gradeCfg) {
      const target = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 });
      composer = new EffectComposer(renderer, target);
      composer.setPixelRatio(1);
      composer.setSize(W, H);
      composer.addPass(new RenderPass(scene, camera));
      if (bloomCfg) composer.addPass(new UnrealBloomPass(new THREE.Vector2(W, H), bloomCfg.strength, bloomCfg.radius, bloomCfg.threshold));
      composer.addPass(new OutputPass());
      if (gradeCfg) {
        gradePass = new ShaderPass(GRADE_SHADER);
        const u = gradePass.uniforms, g = gradeCfg;
        u.uVig.value = g.vignette ?? 0.3; u.uGrain.value = g.grain ?? 0.035; u.uAb.value = g.aberration ?? 0.0012;
        u.uCon.value = g.contrast ?? 1.06; u.uSat.value = g.saturation ?? 1.08; u.uExp.value = g.exposure ?? 1;
        const tc = new THREE.Color(g.tint || "#ffffff");
        u.uTint.value.set(tc.r, tc.g, tc.b);
        composer.addPass(gradePass);
      }
    }
    return update;
  }

  function step(update, t, dt) {
    try {
      update(t, dt);
    } catch (e) {
      throw new Error(`Scene error at ${t.toFixed(1)}s: ${e.message}`);
    }
    if (gradePass) gradePass.uniforms.uTime.value = t;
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

export async function renderImage({ code, orientation = "square", onCanvas }) {
  await loadFont();
  const [W, H] = IMAGE_SIZES[orientation] || IMAGE_SIZES.square;
  const stage = makeStage(W, H, 4, false);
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
  // Loudness: bring the loudest peak to about -1 dB so every video sounds full but never clips.
  let peak = 0;
  for (let i = 0; i < L.length; i++) { const a = Math.abs(L[i]), b2 = Math.abs(R[i]); if (a > peak) peak = a; if (b2 > peak) peak = b2; }
  if (peak > 0.0001) {
    const gain = Math.min(6, 0.89 / peak);
    for (let i = 0; i < L.length; i++) { L[i] *= gain; if (R !== L) R[i] *= gain; }
  }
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

export async function renderVideo({ code, duration = 10, orientation = "portrait", onProgress, onCanvas, shouldCancel }) {
  if (!videoSupported()) throw new Error("This phone cannot encode video. Update Android System WebView and try again.");
  await loadFont();
  const [W, H] = VIDEO_SIZES[orientation] || VIDEO_SIZES.portrait;
  duration = Math.min(180, Math.max(4, duration));
  const total = Math.round(duration * FPS);
  const report = (p, label) => onProgress && onProgress(Math.min(1, p), label);

  const stage = makeStage(W, H, duration, true);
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
