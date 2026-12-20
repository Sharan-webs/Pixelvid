// kitdraw.js: low level drawing helpers for the motion engine (Canvas 2D only).
// Everything here is deterministic: the same time t always gives the same picture.

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, k) => a + (b - a) * k;
export const eo = (k) => 1 - Math.pow(1 - clamp(k), 3);
export const eio = (k) => { k = clamp(k); return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };
export const eb = (k) => { k = clamp(k); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2); };
export const fin = (x, d = 0) => (typeof x === "number" && isFinite(x) ? x : d);

// repeatable pseudo random number from two numbers (no state, so every frame agrees)
export const hash = (i, k = 0) => {
  const s = Math.sin(i * 12.9898 + k * 78.233 + 4.1) * 43758.5453;
  return s - Math.floor(s);
};

// ------------------------------------------------------------------ colour --
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
export function hex(c, fallback = "#888888") {
  if (typeof c !== "string") return fallback;
  c = c.trim();
  if (!HEX.test(c)) return fallback;
  if (c.length === 4) c = "#" + c[1] + c[1] + c[2] + c[2] + c[3] + c[3];
  return c.toLowerCase();
}
export function rgbOf(c) {
  c = hex(c);
  return [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
}
export function rgba(c, a = 1) {
  const [r, g, b] = rgbOf(c);
  return `rgba(${r},${g},${b},${clamp(a).toFixed(3)})`;
}
export function mix(c1, c2, k) {
  const a = rgbOf(c1), b = rgbOf(c2);
  const h = (i) => Math.round(lerp(a[i], b[i], clamp(k))).toString(16).padStart(2, "0");
  return "#" + h(0) + h(1) + h(2);
}
export function lum(c) {
  const [r, g, b] = rgbOf(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
// pick the readable one of two colours on top of a background
export const readable = (bg, light, dark) => (lum(bg) > 0.42 ? dark : light);

// -------------------------------------------------------------------- text --
export const FONT = '"Manrope","Segoe UI",Roboto,Arial,sans-serif';
export function setFont(ctx, px, weight = 700) {
  ctx.font = `${weight} ${Math.max(6, Math.round(px))}px ${FONT}`;
}
export function wrap(ctx, str, maxW) {
  const words = String(str).replace(/\s+/g, " ").trim().split(" ");
  const lines = [];
  let cur = "";
  for (const w of words) {
    const test = cur ? cur + " " + w : w;
    if (ctx.measureText(test).width <= maxW || !cur) cur = test;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}
// same line count, but evenly filled lines (no lonely last word)
function balanced(ctx, str, maxW) {
  const base = wrap(ctx, str, maxW);
  if (base.length < 2 || base.length > 4) return base;
  const widest = Math.max(...base.map((l) => ctx.measureText(l).width));
  const last = ctx.measureText(base[base.length - 1]).width;
  if (last >= widest * 0.38) return base;
  let best = base;
  for (let w = maxW * 0.95; w >= maxW * 0.5; w -= maxW * 0.05) {
    const t = wrap(ctx, str, w);
    if (t.length !== base.length) break;
    best = t;
    if (ctx.measureText(t[t.length - 1]).width >= Math.max(...t.map((l) => ctx.measureText(l).width)) * 0.45) break;
  }
  return best;
}

// shrink the font until the text fits in maxLines
export function fit(ctx, str, px, weight, maxW, maxLines) {
  let size = px;
  for (let i = 0; i < 40; i++) {
    setFont(ctx, size, weight);
    const lines = balanced(ctx, str, maxW);
    const widest = Math.max(1, ...lines.map((l) => ctx.measureText(l).width));
    if ((lines.length <= maxLines && widest <= maxW * 1.001) || size <= px * 0.28) return { px: size, lines };
    size *= i < 8 ? 0.93 : 0.88;
  }
  setFont(ctx, size, weight);
  return { px: size, lines: wrap(ctx, str, maxW) };
}
export function rr(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// -------------------------------------------------------------------- icons --
// Every icon is drawn in a box from -1 to 1 (the caller scales and sets the colour).
const circ = (ctx, x, y, r, fill) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); fill ? ctx.fill() : ctx.stroke(); };
const poly = (ctx, pts, fill) => {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.closePath();
  fill ? ctx.fill() : ctx.stroke();
};
const line = (ctx, a, b, c, d) => { ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c, d); ctx.stroke(); };
export const ICONS = {
  dot: (c) => circ(c, 0, 0, 0.35, true),
  check: (c) => { c.beginPath(); c.moveTo(-0.6, 0); c.lineTo(-0.15, 0.5); c.lineTo(0.65, -0.5); c.stroke(); },
  cross: (c) => { line(c, -0.55, -0.55, 0.55, 0.55); line(c, 0.55, -0.55, -0.55, 0.55); },
  arrow: (c) => { line(c, -0.7, 0, 0.7, 0); c.beginPath(); c.moveTo(0.2, -0.5); c.lineTo(0.7, 0); c.lineTo(0.2, 0.5); c.stroke(); },
  drop: (c) => { c.beginPath(); c.moveTo(0, -0.9); c.bezierCurveTo(0.8, 0, 0.7, 0.85, 0, 0.85); c.bezierCurveTo(-0.7, 0.85, -0.8, 0, 0, -0.9); c.fill(); },
  leaf: (c) => { c.beginPath(); c.moveTo(-0.7, 0.7); c.bezierCurveTo(-0.7, -0.4, 0, -0.9, 0.8, -0.8); c.bezierCurveTo(0.8, 0, 0.3, 0.7, -0.7, 0.7); c.fill(); },
  sun: (c) => { circ(c, 0, 0, 0.38, true); for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; line(c, Math.cos(a) * 0.6, Math.sin(a) * 0.6, Math.cos(a) * 0.92, Math.sin(a) * 0.92); } },
  cloud: (c) => { circ(c, -0.35, 0.15, 0.35, true); circ(c, 0.05, -0.1, 0.45, true); circ(c, 0.45, 0.2, 0.3, true); c.fillRect(-0.35, 0.15, 0.8, 0.35); },
  car: (c) => { c.fillRect(-0.85, 0, 1.7, 0.45); c.fillRect(-0.45, -0.4, 0.95, 0.45); circ(c, -0.45, 0.5, 0.2, true); circ(c, 0.45, 0.5, 0.2, true); },
  tree: (c) => { c.fillRect(-0.1, 0.3, 0.2, 0.55); poly(c, [[0, -0.9], [0.62, 0.38], [-0.62, 0.38]], true); },
  bolt: (c) => poly(c, [[0.1, -0.95], [-0.5, 0.1], [-0.05, 0.1], [-0.15, 0.95], [0.5, -0.15], [0.05, -0.15]], true),
  heart: (c) => { c.beginPath(); c.moveTo(0, 0.75); c.bezierCurveTo(-1, 0, -0.55, -0.8, 0, -0.3); c.bezierCurveTo(0.55, -0.8, 1, 0, 0, 0.75); c.fill(); },
  globe: (c) => { circ(c, 0, 0, 0.8, false); c.beginPath(); c.ellipse(0, 0, 0.35, 0.8, 0, 0, Math.PI * 2); c.stroke(); line(c, -0.8, 0, 0.8, 0); },
  shield: (c) => { c.beginPath(); c.moveTo(0, -0.9); c.lineTo(0.7, -0.6); c.lineTo(0.65, 0.1); c.bezierCurveTo(0.6, 0.6, 0.2, 0.8, 0, 0.95); c.bezierCurveTo(-0.2, 0.8, -0.6, 0.6, -0.65, 0.1); c.lineTo(-0.7, -0.6); c.closePath(); c.stroke(); },
  gear: (c) => { circ(c, 0, 0, 0.45, false); for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; line(c, Math.cos(a) * 0.6, Math.sin(a) * 0.6, Math.cos(a) * 0.88, Math.sin(a) * 0.88); } },
  bulb: (c) => { circ(c, 0, -0.2, 0.5, false); line(c, -0.2, 0.45, 0.2, 0.45); line(c, -0.15, 0.72, 0.15, 0.72); },
  book: (c) => { c.strokeRect(-0.85, -0.6, 0.8, 1.2); c.strokeRect(0.05, -0.6, 0.8, 1.2); },
  clock: (c) => { circ(c, 0, 0, 0.82, false); line(c, 0, 0, 0, -0.5); line(c, 0, 0, 0.36, 0.2); },
  star: (c) => { const p = []; for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.4 : 0.95, a = -Math.PI / 2 + (i / 10) * Math.PI * 2; p.push([Math.cos(a) * r, Math.sin(a) * r]); } poly(c, p, true); },
  warning: (c) => { poly(c, [[0, -0.8], [0.85, 0.7], [-0.85, 0.7]], false); line(c, 0, -0.25, 0, 0.2); circ(c, 0, 0.45, 0.06, true); },
  people: (c) => { circ(c, 0, -0.4, 0.3, true); c.beginPath(); c.arc(0, 0.75, 0.66, Math.PI, Math.PI * 2); c.stroke(); },
  chart: (c) => { c.fillRect(-0.75, 0.1, 0.3, 0.7); c.fillRect(-0.15, -0.3, 0.3, 1.1); c.fillRect(0.45, -0.75, 0.3, 1.55); },
  recycle: (c) => { c.beginPath(); c.arc(0, 0, 0.62, 0.4, 5.3); c.stroke(); c.beginPath(); c.moveTo(0.35, -0.7); c.lineTo(0.62, -0.38); c.lineTo(0.2, -0.3); c.stroke(); },
  factory: (c) => { c.fillRect(-0.85, 0, 1.7, 0.8); c.fillRect(0.4, -0.85, 0.26, 0.85); c.fillRect(0.0, -0.5, 0.26, 0.5); },
  home: (c) => { poly(c, [[-0.85, 0], [0, -0.85], [0.85, 0]], false); c.fillRect(-0.55, 0, 1.1, 0.8); },
  wind: (c) => { line(c, 0, 0.9, 0, -0.1); for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2 - Math.PI / 2; line(c, 0, -0.1, Math.cos(a) * 0.8, -0.1 + Math.sin(a) * 0.8); } },
  money: (c) => { circ(c, 0, 0, 0.82, false); line(c, 0, -0.5, 0, 0.5); c.beginPath(); c.moveTo(0.3, -0.25); c.bezierCurveTo(-0.4, -0.5, -0.4, 0, 0, 0); c.bezierCurveTo(0.4, 0, 0.4, 0.5, -0.3, 0.25); c.stroke(); },
  question: (c) => { c.beginPath(); c.arc(0, -0.25, 0.4, Math.PI, Math.PI * 2.55); c.lineTo(0, 0.25); c.stroke(); circ(c, 0, 0.62, 0.07, true); },
};
export const ICON_NAMES = Object.keys(ICONS);
export function icon(ctx, name, cx, cy, size, color, alpha = 1) {
  const fn = ICONS[name] || ICONS.dot;
  const s = size / 2;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  ctx.lineWidth = 0.15;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  fn(ctx);
  ctx.restore();
}

// -------------------------------------------------------------- backgrounds --
const BG_DEFAULT = {
  solid: ["#101319", "#101319"],
  gradient: ["#16213a", "#0a0e18"],
  sky: ["#7fa6c9", "#e2ebf0"],
  dusk: ["#2b2d4e", "#e8a87c"],
  night: ["#050816", "#1b2750"],
  ocean: ["#165a6b", "#06222e"],
  grid: ["#0c1224", "#16264a"],
  paper: ["#f1ede4", "#e6e0d3"],
};
export const BG_KINDS = Object.keys(BG_DEFAULT);

export function bgColors(bg, pal) {
  const d = BG_DEFAULT[bg.kind] || BG_DEFAULT.gradient;
  return [hex(bg.c1, bg.kind === "gradient" && !bg.c1 ? pal.bg : d[0]), hex(bg.c2, bg.kind === "gradient" && !bg.c2 ? pal.bg2 : d[1])];
}

export function drawBg(ctx, W, H, bg, pal, t) {
  const [c1, c2] = bgColors(bg, pal);
  if (bg.kind === "solid") {
    ctx.fillStyle = c1;
    ctx.fillRect(0, 0, W, H);
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, c1);
    g.addColorStop(1, c2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  if (bg.kind === "night") {
    for (let i = 0; i < 70; i++) {
      const tw = 0.4 + 0.6 * Math.abs(Math.sin(t * (0.6 + hash(i, 3)) + i));
      ctx.fillStyle = `rgba(255,255,255,${(0.7 * tw).toFixed(3)})`;
      const r = 0.6 + hash(i, 4) * 1.6;
      ctx.beginPath();
      ctx.arc(hash(i, 1) * W, hash(i, 2) * H * 0.75, r * (W / 1000 + 0.6), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (bg.kind === "grid") {
    const hz = H * 0.58;
    ctx.strokeStyle = rgba(pal.accent, 0.28);
    ctx.lineWidth = Math.max(1, W / 900);
    for (let i = -12; i <= 12; i++) {
      ctx.beginPath();
      ctx.moveTo(W / 2 + i * W * 0.02, hz);
      ctx.lineTo(W / 2 + i * W * 0.2, H);
      ctx.stroke();
    }
    for (let i = 0; i < 9; i++) {
      const k = ((i / 9 + t * 0.08) % 1);
      const y = hz + Math.pow(k, 2.2) * (H - hz);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
  }
  if (bg.vignette !== false) {
    const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    v.addColorStop(0, "rgba(0,0,0,0)");
    v.addColorStop(1, "rgba(0,0,0,0.22)");
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  }
}

// ---------------------------------------------------------------- particles --
export const PARTICLE_KINDS = ["smoke", "dust", "rain", "snow", "bubbles", "embers", "stars"];
export function drawParticles(ctx, W, H, kind, density, color, t, seed = 0) {
  const n = Math.round(clamp(fin(density, 1), 0.1, 2) * (kind === "smoke" ? 26 : 46));
  const u = Math.min(W, H) / 100;
  for (let i = 0; i < n; i++) {
    const a = hash(i, seed + 1), b = hash(i, seed + 2), c = hash(i, seed + 3);
    if (kind === "smoke") {
      const ph = (t * (0.05 + c * 0.05) + a) % 1;
      const x = W * (0.55 + b * 0.4) + Math.sin(t * 0.6 + i) * u * 3 + ph * u * 8;
      const y = H * (0.72 - ph * 0.8);
      ctx.fillStyle = rgba(color, (1 - ph) * 0.34);
      ctx.beginPath();
      ctx.arc(x, y, u * (2 + ph * 9) * (0.6 + c), 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === "rain") {
      const ph = (t * (1.2 + c) + a) % 1;
      const x = W * b + ph * u * 6, y = H * ph * 1.1 - u * 8;
      ctx.strokeStyle = rgba(color, 0.5);
      ctx.lineWidth = Math.max(1, u * 0.18);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - u * 1.2, y + u * 4.5);
      ctx.stroke();
    } else if (kind === "snow") {
      const ph = (t * (0.08 + c * 0.1) + a) % 1;
      ctx.fillStyle = rgba(color, 0.35 + 0.5 * c);
      ctx.beginPath();
      ctx.arc(W * b + Math.sin(t + i) * u * 2, H * ph, u * (0.3 + c * 0.7), 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === "bubbles") {
      const ph = (t * (0.06 + c * 0.08) + a) % 1;
      ctx.strokeStyle = rgba(color, 0.55 * (1 - ph * 0.6));
      ctx.lineWidth = Math.max(1, u * 0.2);
      ctx.beginPath();
      ctx.arc(W * b + Math.sin(t * 0.9 + i) * u * 2, H * (1.05 - ph * 1.1), u * (0.6 + c * 1.8), 0, Math.PI * 2);
      ctx.stroke();
    } else if (kind === "embers") {
      const ph = (t * (0.1 + c * 0.12) + a) % 1;
      const fl = 0.5 + 0.5 * Math.sin(t * 9 + i * 3);
      ctx.fillStyle = rgba(color, (1 - ph) * (0.4 + 0.5 * fl));
      ctx.beginPath();
      ctx.arc(W * b + Math.sin(t * 1.3 + i) * u * 3, H * (1.02 - ph * 0.9), u * (0.25 + c * 0.5), 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === "stars") {
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * (0.5 + c) + i));
      ctx.fillStyle = rgba(color, 0.8 * tw);
      ctx.beginPath();
      ctx.arc(W * a, H * b * 0.8, u * (0.18 + c * 0.35), 0, Math.PI * 2);
      ctx.fill();
    } else {
      const ph = (t * (0.02 + c * 0.03) + a) % 1;
      ctx.fillStyle = rgba(color, 0.18 + 0.3 * c);
      ctx.beginPath();
      ctx.arc(W * ph, H * b, u * (0.2 + c * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

// ------------------------------------------------------------ illustrations --
// Each one draws inside a box {x, y, w, h} using the scene palette.
const poly2 = (ctx, pts) => {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  ctx.closePath();
  ctx.fill();
};
export const ILLUSTRATIONS = {
  skyline(ctx, b, t, pal, tint) {
    const base = tint || pal.dark;
    for (let L = 0; L < 2; L++) {
      const n = 13 + L * 2;
      const bw = b.w / n;
      ctx.fillStyle = mix(pal.bg2, base, L ? 0.72 : 0.38);
      for (let i = 0; i < n; i++) {
        const hh = b.h * (0.22 + 0.62 * hash(i, L + 5)) * (L ? 1 : 0.8);
        const x = b.x + i * bw, y = b.y + b.h - hh;
        ctx.fillRect(x, y, bw * 0.92, hh);
        if (L) {
          const cols = Math.max(1, Math.floor((bw * 0.92) / (bw * 0.3)));
          const rows = Math.min(10, Math.floor(hh / (b.h * 0.09)));
          for (let r = 0; r < rows; r++) {
            for (let cI = 0; cI < cols; cI++) {
              const on = hash(i * 31 + r * 7 + cI, 9) > 0.55 + 0.1 * Math.sin(t * 0.5 + i);
              if (!on) continue;
              ctx.fillStyle = rgba(pal.accent2, 0.75);
              ctx.fillRect(x + bw * 0.12 + cI * bw * 0.3, y + b.h * 0.04 + r * b.h * 0.09, bw * 0.16, b.h * 0.04);
            }
          }
          ctx.fillStyle = mix(pal.bg2, base, 0.72);
        }
      }
    }
  },
  factory(ctx, b, t, pal, tint) {
    const body = tint || pal.dark;
    const bx = b.x + b.w * 0.12, by = b.y + b.h * 0.58, bw = b.w * 0.76, bh = b.h * 0.42;
    ctx.fillStyle = body;
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillRect(bx - b.w * 0.04, by + bh * 0.82, bw + b.w * 0.08, bh * 0.18);
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = rgba(pal.accent2, 0.7 + 0.3 * Math.sin(t * 2 + i));
      ctx.fillRect(bx + bw * (0.06 + i * 0.15), by + bh * 0.3, bw * 0.08, bh * 0.14);
    }
    for (let c = 0; c < 3; c++) {
      const cx = bx + bw * (0.15 + c * 0.3), cw = bw * 0.12, top = b.y + b.h * (0.12 + 0.07 * c);
      ctx.fillStyle = body;
      ctx.fillRect(cx, top, cw, by - top + 2);
      for (let i = 0; i < 8; i++) {
        const ph = (t * 0.22 + i / 8 + c * 0.17) % 1;
        const x = cx + cw / 2 + ph * b.w * 0.14 + Math.sin(t + i + c) * b.w * 0.01;
        const y = top - ph * b.h * 0.7;
        ctx.fillStyle = `rgba(70,70,78,${((1 - ph) * 0.55).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, b.w * (0.014 + ph * 0.05), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  },
  waves(ctx, b, t, pal, tint) {
    const col = tint || "#2f8fa6";
    const wave = (x, l) => b.y + b.h * (0.34 + 0.17 * l) + Math.sin(x * 0.011 * (1 + 0.2 * l) + t * (0.8 + 0.3 * l) + l * 2) * b.h * 0.05 * (1 + l * 0.3);
    for (let l = 0; l < 3; l++) {
      ctx.fillStyle = mix(pal.bg2, col, 0.45 + l * 0.25);
      ctx.beginPath();
      ctx.moveTo(b.x, b.y + b.h);
      for (let i = 0; i <= 40; i++) {
        const x = b.x + (b.w * i) / 40;
        ctx.lineTo(x, wave(x - b.x, l));
      }
      ctx.lineTo(b.x + b.w, b.y + b.h);
      ctx.closePath();
      ctx.fill();
      if (l === 1) {
        for (let i = 0; i < 14; i++) {
          const px = b.x + ((hash(i, 2) + t * 0.025 * (0.6 + hash(i, 3))) % 1) * b.w;
          const py = wave(px - b.x, 1);
          ctx.save();
          ctx.translate(px, py - b.h * 0.012);
          ctx.rotate(Math.sin(t * 1.4 + i) * 0.4);
          ctx.fillStyle = [ "#f4f4f4", pal.accent2, "#4f86f7" ][i % 3];
          ctx.fillRect(-b.w * 0.012, -b.h * 0.008, b.w * 0.024, b.h * 0.016);
          ctx.restore();
        }
      }
    }
  },
  mountains(ctx, b, t, pal, tint) {
    const col = tint || pal.dark;
    for (let l = 0; l < 3; l++) {
      ctx.fillStyle = mix(pal.bg2, col, 0.25 + l * 0.3);
      ctx.beginPath();
      ctx.moveTo(b.x, b.y + b.h);
      for (let i = 0; i <= 24; i++) {
        const x = b.x + (b.w * i) / 24;
        const n = 0.5 + 0.28 * Math.sin(i * 0.7 + l * 2) + 0.22 * Math.sin(i * 1.9 + l * 5);
        ctx.lineTo(x, b.y + b.h - b.h * (0.25 + 0.2 * (2 - l) + 0.2 * n));
      }
      ctx.lineTo(b.x + b.w, b.y + b.h);
      ctx.closePath();
      ctx.fill();
    }
  },
  forest(ctx, b, t, pal, tint) {
    const col = tint || "#3f8f55";
    for (let r = 0; r < 2; r++) {
      const n = 11;
      for (let i = 0; i < n; i++) {
        const x = b.x + ((i + 0.5 + (r ? 0.4 : 0)) * b.w) / n;
        const hh = b.h * (0.45 + 0.4 * hash(i, r + 11)) * (r ? 1 : 0.75);
        const sway = Math.sin(t * 0.9 + i + r) * b.w * 0.004;
        const baseY = b.y + b.h;
        ctx.fillStyle = mix(pal.bg2, "#3b2a20", 0.7);
        ctx.fillRect(x - b.w * 0.004, baseY - hh * 0.25, b.w * 0.008, hh * 0.25);
        ctx.fillStyle = mix(pal.bg2, col, r ? 0.85 : 0.5);
        poly2(ctx, [[x + sway, baseY - hh], [x + b.w * 0.032, baseY - hh * 0.32], [x - b.w * 0.032, baseY - hh * 0.32]]);
        poly2(ctx, [[x + sway, baseY - hh * 0.75], [x + b.w * 0.042, baseY - hh * 0.2], [x - b.w * 0.042, baseY - hh * 0.2]]);
      }
    }
  },
  sun(ctx, b, t, pal, tint) {
    const col = tint || pal.accent2;
    const cx = b.x + b.w / 2, cy = b.y + b.h * 0.45, r = Math.min(b.w, b.h) * 0.2;
    const g = ctx.createRadialGradient(cx, cy, r * 0.3, cx, cy, r * 3);
    g.addColorStop(0, rgba(col, 0.55));
    g.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = g;
    ctx.fillRect(cx - r * 3, cy - r * 3, r * 6, r * 6);
    ctx.strokeStyle = rgba(col, 0.7);
    ctx.lineWidth = Math.max(2, r * 0.12);
    ctx.lineCap = "round";
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + t * 0.2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r * 1.3, cy + Math.sin(a) * r * 1.3);
      ctx.lineTo(cx + Math.cos(a) * r * 1.65, cy + Math.sin(a) * r * 1.65);
      ctx.stroke();
    }
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  },
  clouds(ctx, b, t, pal, tint) {
    const col = tint || "#ffffff";
    for (let i = 0; i < 4; i++) {
      const x = b.x + ((hash(i, 6) + t * 0.012 * (1 + i * 0.3)) % 1.3 - 0.15) * b.w;
      const y = b.y + b.h * (0.12 + 0.2 * i);
      const s = b.w * (0.05 + 0.03 * hash(i, 8));
      ctx.fillStyle = rgba(col, 0.65);
      [[0, 0, 1], [1.1, -0.3, 1.3], [2.2, 0, 1], [1.1, 0.3, 1.2]].forEach(([dx, dy, k]) => {
        ctx.beginPath();
        ctx.arc(x + dx * s, y + dy * s, s * k, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  },
  earth(ctx, b, t, pal, tint) {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2, r = Math.min(b.w, b.h) * 0.4;
    const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
    g.addColorStop(0, "#4aa3d8");
    g.addColorStop(1, "#0d3b66");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = tint || "#4f9d5d";
    for (let i = 0; i < 5; i++) {
      const x = cx - r + ((hash(i, 4) * 2 * r + t * r * 0.15) % (2.6 * r)) - 0.3 * r;
      ctx.beginPath();
      ctx.ellipse(x, cy + (hash(i, 5) - 0.5) * r * 1.2, r * (0.18 + 0.2 * hash(i, 6)), r * (0.12 + 0.18 * hash(i, 7)), hash(i, 8) * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = rgba("#9fd6ff", 0.45);
    ctx.lineWidth = Math.max(2, r * 0.05);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.04, 0, Math.PI * 2);
    ctx.stroke();
  },
  windmills(ctx, b, t, pal, tint) {
    const col = tint || "#f2f5f7";
    for (let i = 0; i < 3; i++) {
      const x = b.x + b.w * (0.2 + i * 0.3), s = 1 - i * 0.18;
      const top = b.y + b.h * (0.18 + i * 0.12), base = b.y + b.h;
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(2, b.w * 0.01 * s);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x, base);
      ctx.lineTo(x, top);
      ctx.stroke();
      const len = b.h * 0.26 * s, ang = t * (1.1 + i * 0.25);
      for (let k = 0; k < 3; k++) {
        const a = ang + (k / 3) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x + Math.cos(a) * len, top + Math.sin(a) * len);
        ctx.stroke();
      }
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, top, b.w * 0.011 * s, 0, Math.PI * 2);
      ctx.fill();
    }
  },
  solar(ctx, b, t, pal, tint) {
    const col = tint || "#1f4f8f";
    for (let i = 0; i < 5; i++) {
      const x = b.x + b.w * (0.06 + i * 0.18), y = b.y + b.h * (0.45 + 0.08 * (i % 2)), w = b.w * 0.15, h = b.h * 0.3;
      ctx.fillStyle = col;
      poly2(ctx, [[x + w * 0.15, y], [x + w, y], [x + w * 0.85, y + h], [x, y + h]]);
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.lineWidth = 1;
      for (let k = 1; k < 3; k++) {
        ctx.beginPath();
        ctx.moveTo(x + w * 0.15 + (w * 0.85 * k) / 3, y);
        ctx.lineTo(x + (w * 0.85 * k) / 3, y + h);
        ctx.stroke();
      }
      const gl = 0.25 + 0.25 * Math.sin(t * 1.5 + i);
      ctx.fillStyle = `rgba(255,255,255,${gl.toFixed(3)})`;
      ctx.fillRect(x + w * 0.3, y + h * 0.2, w * 0.18, h * 0.12);
    }
  },
  road(ctx, b, t, pal, tint) {
    const hz = b.y + b.h * 0.42;
    ctx.fillStyle = tint || mix(pal.bg2, pal.dark, 0.85);
    poly2(ctx, [[b.x + b.w * 0.42, hz], [b.x + b.w * 0.58, hz], [b.x + b.w * 1.05, b.y + b.h], [b.x - b.w * 0.05, b.y + b.h]]);
    for (let i = 0; i < 8; i++) {
      const k = (i / 8 + t * 0.4) % 1, y = hz + k * k * (b.y + b.h - hz), w = b.w * (0.004 + k * 0.014);
      ctx.fillStyle = "rgba(255,255,255,0.8)";
      ctx.fillRect(b.x + b.w / 2 - w / 2, y, w, b.h * (0.01 + k * 0.05));
    }
    for (let c = 0; c < 2; c++) {
      const k = ((t * 0.18 + c * 0.5) % 1), x = b.x + b.w * (0.1 + k * 0.8), y = b.y + b.h * (0.68 + 0.1 * c);
      ctx.fillStyle = c ? pal.accent2 : pal.accent;
      ctx.fillRect(x, y, b.w * 0.09, b.h * 0.06);
      ctx.fillRect(x + b.w * 0.02, y - b.h * 0.04, b.w * 0.05, b.h * 0.05);
      ctx.fillStyle = "#111";
      ctx.beginPath();
      ctx.arc(x + b.w * 0.02, y + b.h * 0.06, b.h * 0.018, 0, Math.PI * 2);
      ctx.arc(x + b.w * 0.07, y + b.h * 0.06, b.h * 0.018, 0, Math.PI * 2);
      ctx.fill();
    }
  },
};
export const ILLUSTRATION_NAMES = Object.keys(ILLUSTRATIONS);
