// kit.js: the motion engine. It turns a storyboard (plain data) into frames on a canvas.
// The AI never has to write drawing code: it describes scenes, this file draws them.
import {
  clamp, lerp, eo, eb, fin, hash, hex, rgba, mix, lum, readable, setFont, wrap, fit, rr, icon, ICON_NAMES,
  drawBg, bgColors, BG_KINDS, drawParticles, PARTICLE_KINDS, ILLUSTRATIONS, ILLUSTRATION_NAMES,
} from "./kitdraw.js";

export const TRANSITIONS = ["fade", "slide", "zoom", "wipe", "cut"];
export const ANIMS = ["rise", "fade", "pop", "slide", "none"];
export const MOODS = ["cinematic", "calm", "epic", "dark", "happy", "mystery", "none"];
// Gemini's prebuilt voices, each with its manner. The director may choose one by name.
export const VOICE_NAMES = ["Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede", "Callirrhoe", "Autonoe", "Enceladus", "Iapetus", "Umbriel", "Algieba", "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar", "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi", "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat"];
export const LAYER_TYPES = ["title", "text", "bullets", "stat", "chips", "bars", "columns", "line", "donut", "steps", "compare", "quote", "timeline", "icons", "photo", "spacer"];
/** pictures found on the web before rendering: query -> { bmp, credit } */
export const PHOTOS = new Map();
/** free-licence music found online before rendering: query -> { samples, rate, credit } */
export const BEDS = new Map();
export { ICON_NAMES, BG_KINDS, PARTICLE_KINDS, ILLUSTRATION_NAMES };

const BLOCKED = /\b(Android|__native|fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|document|window|globalThis|navigator|eval|importScripts|postMessage|__proto__)\b|\.\s*constructor\b|\[\s*['"]constructor|\bFunction\s*\(|\bimport\s*\(|\bsetTimeout\b|\bsetInterval\b|\brequestAnimationFrame\b/;

// ------------------------------------------------------------ normalizing --
const str = (v, n = 200) => (typeof v === "string" ? v.trim().slice(0, n) : typeof v === "number" && isFinite(v) ? String(v) : "");
const num = (v, d, lo, hi) => {
  if (typeof v === "string") v = parseFloat(v);
  return Math.min(hi, Math.max(lo, fin(v, d)));
};
const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const pick = (v, list, d) => (list.includes(v) ? v : d);
const strs = (v, max, n) => arr(v, max).map((x) => str(x, n)).filter(Boolean);

const DEFAULT_PAL = { bg: "#0e1320", bg2: "#161d30", ink: "#f1f4fa", mute: "#9aa6bd", accent: "#6aa8ff", accent2: "#ffc857" };

function layer(o) {
  if (!o || typeof o !== "object") return null;
  const type = str(o.type, 20).toLowerCase();
  if (!LAYER_TYPES.includes(type)) return null;
  const L = { type, delay: num(o.delay, -1, -1, 90), anim: pick(o.anim, ANIMS, "rise"), color: str(o.color, 20) };
  const items = (v, max, n) => strs(v, max, n);
  const pairs = (v, max, keys) => arr(v, max).map((r) => {
    if (typeof r === "string") return { label: str(r, 60), text: "", title: str(r, 60), value: 0 };
    r = r || {};
    return { label: str(r.label, 60), title: str(r.title || r.label, 60), text: str(r.text, 140), value: num(r.value, 0, -1e12, 1e12), icon: str(r.icon, 20), tone: str(r.tone, 8) };
  });
  switch (type) {
    case "title":
      L.text = str(o.text, 120); L.sub = str(o.sub, 160); L.size = pick(o.size, ["xl", "l", "m"], "l");
      if (!L.text) return null;
      break;
    case "text":
      L.text = str(o.text, 400); L.size = typeof o.size === "number" ? num(o.size, 4.5, 2.4, 10) : pick(o.size, ["s", "m", "l", "xl"], "m");
      L.weight = num(o.weight, 600, 300, 900);
      if (!L.text) return null;
      break;
    case "bullets":
      L.items = items(o.items, 8, 140); L.mark = str(o.mark, 12) || "dot";
      if (!L.items.length) return null;
      break;
    case "stat":
      L.value = typeof o.value === "number" ? o.value : str(o.value, 80);
      if (L.value === "" || (typeof L.value === "number" && !isFinite(L.value))) return null;
      L.prefix = typeof o.prefix === "string" ? o.prefix.slice(0, 8) : ""; L.suffix = typeof o.suffix === "string" ? o.suffix.slice(0, 16) : ""; L.label = str(o.label, 160); L.count = o.count !== false;
      break;
    case "chips":
      L.items = items(o.items, 10, 40);
      if (!L.items.length) return null;
      break;
    case "bars":
    case "columns":
      L.items = pairs(o.items, 7); L.unit = str(o.unit, 10); L.max = num(o.max, 0, 0, 1e12);
      if (!L.items.length) return null;
      break;
    case "line":
      L.labels = items(o.labels, 10, 16); L.unit = str(o.unit, 10);
      L.series = arr(o.series, 3).map((s) => ({ name: str(s && s.name, 30), values: arr(s && s.values, 12).map((v) => num(v, 0, -1e12, 1e12)) })).filter((s) => s.values.length > 1);
      if (!L.series.length) return null;
      break;
    case "donut":
      L.items = pairs(o.items, 6).filter((r) => r.value > 0); L.center = str(o.center, 14); L.sub = str(o.sub, 30);
      if (!L.items.length) return null;
      break;
    case "steps":
      L.items = pairs(o.items, 5);
      if (!L.items.length) return null;
      break;
    case "compare": {
      const side = (s, tone) => ({ title: str(s && s.title, 50), items: items(s && s.items, 6, 90), tone: pick(s && s.tone, ["bad", "good", "neutral"], tone) });
      L.left = side(o.left, "bad"); L.right = side(o.right, "good");
      if (!L.left.items.length && !L.right.items.length) return null;
      break;
    }
    case "quote":
      L.text = str(o.text, 260); L.who = str(o.who, 60);
      if (!L.text) return null;
      break;
    case "photo":
      L.query = str(o.query, 80); L.caption = str(o.caption, 100);
      if (!L.query) return null;
      break;
    case "timeline":
      L.items = pairs(o.items, 6);
      if (!L.items.length) return null;
      break;
    case "icons":
      L.items = pairs(o.items, 5);
      if (!L.items.length) return null;
      break;
    case "spacer":
      L.h = num(o.h, 4, 0, 30);
      break;
  }
  return L;
}

export function normalize(raw, W, H, duration) {
  const sb = raw && typeof raw === "object" ? raw : {};
  const P = sb.palette && typeof sb.palette === "object" ? sb.palette : {};
  const pal = {};
  for (const k of Object.keys(DEFAULT_PAL)) pal[k] = hex(P[k], DEFAULT_PAL[k]);
  const src = arr(sb.scenes, 40).filter((s) => s && typeof s === "object");
  const scenes = src.map((s, i) => {
    const bg = s.bg && typeof s.bg === "object" ? s.bg : {};
    return {
      start: num(s.start, i, 0, 1e5),
      transition: pick(s.transition, TRANSITIONS, i === 0 ? "cut" : "fade"),
      bg: { kind: pick(bg.kind, BG_KINDS, "gradient"), c1: bg.c1 ? hex(bg.c1, "") || undefined : undefined, c2: bg.c2 ? hex(bg.c2, "") || undefined : undefined, vignette: bg.vignette },
      backdrop: arr(s.backdrop, 5).map((b) => {
        if (!b || typeof b !== "object") return null;
        if (b.type === "particles") return { type: "particles", kind: pick(b.kind, PARTICLE_KINDS, "dust"), density: num(b.density, 1, 0.1, 2), color: b.color ? hex(b.color, "") || undefined : undefined };
        if (b.type === "illustration" && ILLUSTRATION_NAMES.includes(b.name)) return { type: "illustration", name: b.name, pos: pick(b.pos, ["bottom", "right", "left", "center", "full"], "bottom"), scale: num(b.scale, 1, 0.4, 1.5), tint: b.tint ? hex(b.tint, "") || undefined : undefined };
        return null;
      }).filter(Boolean),
      anchor: pick(s.anchor, ["top", "center", "bottom"], "center"),
      align: pick(s.align, ["left", "center"], "left"),
      width: pick(s.width, ["narrow", "auto", "wide"], "auto"),
      layers: arr(s.layers, 9).map(layer).filter(Boolean),
      custom: typeof s.custom === "string" ? s.custom.slice(0, 4000) : "",
      narration: str(s.narration, 480),
    };
  });
  if (!scenes.length) scenes.push({ start: 0, transition: "cut", bg: { kind: "gradient" }, backdrop: [], anchor: "center", align: "center", width: "auto", layers: [{ type: "title", text: str(sb.title, 80) || "PixelX Motion Lab", sub: "", size: "l", delay: 0.2, anim: "rise", color: "" }], custom: "" });
  scenes.sort((a, b) => a.start - b.start);
  const dur = num(duration, num(sb.duration, 10, 4, 600), 3, 600);
  // contiguous scenes that fill the whole video
  const srcDur = Math.max(num(sb.duration, 0, 0, 600), ...src.map((s) => num(s.end, 0, 0, 600)), scenes[scenes.length - 1].start + 1);
  const k = srcDur > 0 ? dur / srcDur : 1;
  scenes.forEach((s, i) => { s.start = i === 0 ? 0 : s.start * k; });
  for (let i = 0; i < scenes.length; i++) {
    const next = i < scenes.length - 1 ? scenes[i + 1].start : dur;
    scenes[i].end = Math.max(scenes[i].start + 0.6, next);
    if (i < scenes.length - 1) scenes[i + 1].start = scenes[i].end;
    scenes[i].tin = i === 0 ? 0 : scenes[i].transition === "cut" ? 0 : Math.min(0.6, (scenes[i].end - scenes[i].start) * 0.4);
    // stagger anything without an explicit delay
    let d = i === 0 ? 0.08 : 0.25;
    scenes[i].layers.forEach((l) => {
      if (l.delay < 0) { l.delay = d; d += l.type === "bullets" || l.type === "steps" ? 0.6 : 0.35; }
    });
    if (i === 0 && scenes[0].layers.length) { const f = scenes[0].layers[0]; if (f.delay > 0.15) f.delay = 0.15; } // the opening shows up with the music
  }
  return {
    pal,
    duration: dur,
    scenes,
    music: { mood: pick(sb.music && sb.music.mood, MOODS, "calm"), volume: num(sb.music && sb.music.volume, 0.5, 0, 1), search: str(sb.music && sb.music.search, 60) },
    progress: sb.progress !== false && scenes.length > 2,
    voice: { enabled: !!(sb.voice && sb.voice.enabled), voice: pick(sb.voice && sb.voice.voice, ["female", "male"], "female"), name: pick(sb.voice && sb.voice.name, VOICE_NAMES, ""), lang: str(sb.voice && sb.voice.lang, 12) || "en", style: str(sb.voice && sb.voice.style, 80) },
    look: { grade: pick(sb.look && sb.look.grade, ["none", "warm", "cool", "noir", "film"], "none"), grain: num(sb.look && sb.look.grain, 0, 0, 1) },
    still: !!sb.still,
    portrait: H > W * 1.1,
  };
}

// ------------------------------------------------------------- components --
const col = (L, c) => {
  if (c === "ink" || c === "mute" || c === "accent" || c === "accent2") return L.pal[c];
  if (c === "bad") return "#e5654d";
  if (c === "good") return "#3ea66b";
  return hex(c, L.pal.ink);
};
const fmtNum = (v, dec) => v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const decimalsOf = (s) => { const m = /\.(\d+)/.exec(String(s)); return m ? Math.min(2, m[1].length) : 0; };
const rev = (tl, d = 0, dur = 0.6) => eo((tl - d) / dur);
const mark = (ctx, L, name, cx, cy, size, tone) => {
  const c = tone === "bad" ? "#e5654d" : tone === "good" ? "#3ea66b" : L.pal.accent;
  if (name === "dot") { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(cx, cy, size * 0.2, 0, Math.PI * 2); ctx.fill(); }
  else icon(ctx, ICON_NAMES.includes(name) ? name : "dot", cx, cy, size * 0.62, c);
};
const lines = (ctx, ls, px, lh, x, y, w, align) => {
  ctx.textBaseline = "top";
  ctx.textAlign = align === "center" ? "center" : "left";
  const tx = align === "center" ? x + w / 2 : x;
  ls.forEach((ln, i) => ctx.fillText(ln, tx, y + i * lh));
};
const SIZE = { s: 3.4, m: 4.5, l: 6.2, xl: 8 };

const COMP = {
  title: {
    h(ctx, o, w, L) {
      const px = L.u * ({ xl: 11, l: 8.6, m: 6.6 }[o.size] || 8.6);
      o._f = fit(ctx, o.text, px, 800, w, 3);
      let h = o._f.lines.length * o._f.px * 1.1;
      o._s = null;
      if (o.sub) { o._s = fit(ctx, o.sub, L.u * 4.2, 500, w, 3); h += L.u * 1.6 + o._s.lines.length * o._s.px * 1.3; }
      return h;
    },
    d(ctx, o, x, y, w, tl, L) {
      setFont(ctx, o._f.px, 800);
      ctx.fillStyle = col(L, o.color || "ink");
      lines(ctx, o._f.lines, o._f.px, o._f.px * 1.1, x, y, w, L.align);
      if (o._s) {
        setFont(ctx, o._s.px, 500);
        ctx.fillStyle = L.pal.mute;
        lines(ctx, o._s.lines, o._s.px, o._s.px * 1.3, x, y + o._f.lines.length * o._f.px * 1.1 + L.u * 1.6, w, L.align);
      }
    },
  },
  text: {
    h(ctx, o, w, L) {
      const px = L.u * (typeof o.size === "number" ? o.size : SIZE[o.size] || 4.5);
      o._f = fit(ctx, o.text, px, o.weight, w, 7);
      return o._f.lines.length * o._f.px * 1.35;
    },
    d(ctx, o, x, y, w, tl, L) {
      setFont(ctx, o._f.px, o.weight);
      ctx.fillStyle = col(L, o.color || "ink");
      lines(ctx, o._f.lines, o._f.px, o._f.px * 1.35, x, y, w, L.align);
    },
  },
  bullets: {
    h(ctx, o, w, L) {
      const px = L.u * 4.4, mw = L.u * 5.4;
      o._rows = o.items.map((t) => fit(ctx, t, px, 500, w - mw, 3));
      return o._rows.reduce((s, r) => s + r.lines.length * r.px * 1.3 + L.u * 1.8, 0) - L.u * 1.8;
    },
    d(ctx, o, x, y, w, tl, L) {
      const mw = L.u * 5.4;
      let yy = y;
      o._rows.forEach((r, i) => {
        const k = rev(tl, i * 0.3, 0.55);
        const rh = r.lines.length * r.px * 1.3;
        if (k > 0) {
          ctx.save();
          ctx.globalAlpha *= k;
          ctx.translate((1 - k) * -L.u * 3, 0);
          if (o.mark === "num") {
            ctx.fillStyle = L.pal.accent;
            ctx.beginPath(); ctx.arc(x + mw * 0.3, yy + r.px * 0.65, r.px * 0.5, 0, Math.PI * 2); ctx.fill();
            setFont(ctx, r.px * 0.62, 800);
            ctx.fillStyle = readable(L.pal.accent, "#ffffff", "#101319");
            ctx.textAlign = "center"; ctx.textBaseline = "middle";
            ctx.fillText(String(i + 1), x + mw * 0.3, yy + r.px * 0.68);
          } else mark(ctx, L, o.mark, x + mw * 0.3, yy + r.px * 0.65, r.px * 1.1, o.mark === "cross" ? "bad" : o.mark === "check" ? "good" : "");
          setFont(ctx, r.px, 500);
          ctx.fillStyle = L.pal.ink;
          lines(ctx, r.lines, r.px, r.px * 1.3, x + mw, yy, w - mw, "left");
          ctx.restore();
        }
        yy += rh + L.u * 1.8;
      });
    },
  },
  stat: {
    h(ctx, o, w, L) {
      const text = (o.prefix || "") + String(o.value) + (o.suffix || "");
      o._v = fit(ctx, text, L.u * (text.length > 14 ? 9 : 16), 800, w, text.length > 14 ? 3 : 1);
      o._l = o.label ? fit(ctx, o.label, L.u * 3.8, 500, w, 3) : null;
      return o._v.lines.length * o._v.px * 1.05 + (o._l ? L.u * 1.2 + o._l.lines.length * o._l.px * 1.3 : 0);
    },
    d(ctx, o, x, y, w, tl, L) {
      let shown;
      const raw = typeof o.value === "number" ? o.value : /^-?[\d,]+(\.\d+)?$/.test(o.value) ? parseFloat(String(o.value).replace(/,/g, "")) : null;
      if (raw !== null && o.count) shown = (o.prefix || "") + fmtNum(raw * eo(tl / 1.5), decimalsOf(o.value)) + (o.suffix || "");
      else shown = (o.prefix || "") + (raw !== null ? fmtNum(raw, decimalsOf(o.value)) : o.value) + (o.suffix || "");
      setFont(ctx, o._v.px, 800);
      ctx.fillStyle = col(L, o.color || "accent2");
      ctx.textBaseline = "top";
      ctx.textAlign = L.align === "center" ? "center" : "left";
      if (o._v.lines.length > 1) lines(ctx, o._v.lines, o._v.px, o._v.px * 1.05, x, y, w, L.align);
      else ctx.fillText(shown, L.align === "center" ? x + w / 2 : x, y);
      if (o._l) {
        setFont(ctx, o._l.px, 500);
        ctx.fillStyle = L.pal.mute;
        lines(ctx, o._l.lines, o._l.px, o._l.px * 1.3, x, y + o._v.lines.length * o._v.px * 1.05 + L.u * 1.2, w, L.align);
      }
    },
  },
  chips: {
    h(ctx, o, w, L) {
      const px = L.u * 3.6, ph = L.u * 6.4, gap = L.u * 1.4;
      setFont(ctx, px, 600);
      const rows = [[]];
      let cur = 0;
      o.items.forEach((t) => {
        const cw = ctx.measureText(t).width + L.u * 4.6;
        if (cur + cw > w && rows[rows.length - 1].length) { rows.push([]); cur = 0; }
        rows[rows.length - 1].push({ t, cw });
        cur += cw + gap;
      });
      o._rows = rows; o._px = px; o._ph = ph; o._gap = gap;
      return rows.length * ph + (rows.length - 1) * gap;
    },
    d(ctx, o, x, y, w, tl, L) {
      let i = 0;
      o._rows.forEach((row, r) => {
        const tw = row.reduce((s, c) => s + c.cw, 0) + (row.length - 1) * o._gap;
        let cx = L.align === "center" ? x + (w - tw) / 2 : x;
        row.forEach((c) => {
          const k = rev(tl, i * 0.14, 0.45);
          i++;
          if (k > 0) {
            ctx.save();
            const s = 0.85 + 0.15 * eb(tl / 0.6 - i * 0.2);
            ctx.globalAlpha *= k;
            ctx.translate(cx + c.cw / 2, y + r * (o._ph + o._gap) + o._ph / 2);
            ctx.scale(s, s);
            rr(ctx, -c.cw / 2, -o._ph / 2, c.cw, o._ph, o._ph / 2);
            ctx.fillStyle = rgba(L.pal.ink, 0.12);
            ctx.fill();
            setFont(ctx, o._px, 600);
            ctx.fillStyle = L.pal.ink;
            ctx.textAlign = "center"; ctx.textBaseline = "middle";
            ctx.fillText(c.t, 0, o._px * 0.04);
            ctx.restore();
          }
          cx += c.cw + o._gap;
        });
      });
    },
  },
  bars: {
    h(ctx, o, w, L) { return o.items.length * (L.u * 5.4 + L.u * 1.8) - L.u * 1.8; },
    d(ctx, o, x, y, w, tl, L) {
      const rh = L.u * 5.4, lw = w * 0.3, vw = L.u * 11, bx = x + lw + L.u * 1.2, bw = Math.max(10, w - lw - L.u * 1.2 - vw);
      const max = o.max || Math.max(1e-9, ...o.items.map((r) => r.value));
      o.items.forEach((r, i) => {
        const yy = y + i * (rh + L.u * 1.8), k = rev(tl, i * 0.16, 0.9);
        setFont(ctx, L.u * 3.5, 600);
        ctx.fillStyle = L.pal.ink; ctx.textAlign = "left"; ctx.textBaseline = "middle";
        const f = fit(ctx, r.label, L.u * 3.5, 600, lw - L.u, 1);
        setFont(ctx, f.px, 600);
        ctx.globalAlpha *= 1;
        ctx.fillText(f.lines[0] || "", x, yy + rh / 2);
        rr(ctx, bx, yy + rh * 0.2, bw, rh * 0.6, rh * 0.3);
        ctx.fillStyle = rgba(L.pal.ink, 0.1); ctx.fill();
        const fw = Math.max(0, bw * clamp(r.value / max) * k);
        if (fw > 1) { rr(ctx, bx, yy + rh * 0.2, fw, rh * 0.6, rh * 0.3); ctx.fillStyle = col(L, r.tone === "bad" ? "bad" : r.tone === "good" ? "good" : "accent"); ctx.fill(); }
        setFont(ctx, L.u * 3.5, 700);
        ctx.fillStyle = L.pal.ink;
        ctx.fillText(fmtNum(r.value * k, decimalsOf(r.value)) + (o.unit ? " " + o.unit : ""), bx + fw + L.u, yy + rh / 2);
      });
    },
  },
  columns: {
    h(ctx, o, w, L) { return L.u * 36; },
    d(ctx, o, x, y, w, tl, L) {
      const ch = L.u * 26, n = o.items.length, slot = w / n, bw = Math.min(slot * 0.56, L.u * 14);
      const max = o.max || Math.max(1e-9, ...o.items.map((r) => r.value));
      ctx.strokeStyle = rgba(L.pal.ink, 0.25); ctx.lineWidth = Math.max(1, L.u * 0.25);
      ctx.beginPath(); ctx.moveTo(x, y + ch + L.u * 6); ctx.lineTo(x + w, y + ch + L.u * 6); ctx.stroke();
      o.items.forEach((r, i) => {
        const k = rev(tl, i * 0.14, 0.9), hh = (ch * clamp(r.value / max)) * k, cx = x + slot * (i + 0.5);
        rr(ctx, cx - bw / 2, y + ch + L.u * 6 - hh, bw, Math.max(1, hh), Math.min(L.u * 1.2, bw / 2));
        ctx.fillStyle = col(L, r.tone === "bad" ? "bad" : r.tone === "good" ? "good" : "accent"); ctx.fill();
        setFont(ctx, L.u * 3.3, 700);
        ctx.fillStyle = L.pal.ink; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
        if (k > 0.2) ctx.fillText(fmtNum(r.value * k, decimalsOf(r.value)) + (o.unit ? o.unit : ""), cx, y + ch + L.u * 6 - hh - L.u * 0.6);
        setFont(ctx, L.u * 2.9, 500);
        ctx.fillStyle = L.pal.mute; ctx.textBaseline = "top";
        wrap(ctx, r.label, slot * 0.95).slice(0, 2).forEach((ln, j) => ctx.fillText(ln, cx, y + ch + L.u * 7.2 + j * L.u * 3.4));
      });
    },
  },
  line: {
    h(ctx, o, w, L) { return L.u * 36; },
    d(ctx, o, x, y, w, tl, L) {
      const ch = L.u * 24, top = y + L.u * 2, bot = top + ch;
      const all = o.series.flatMap((s) => s.values);
      let lo = Math.min(...all), hi = Math.max(...all);
      if (hi - lo < 1e-9) { hi += 1; lo -= 1; }
      const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
      ctx.strokeStyle = rgba(L.pal.ink, 0.22); ctx.lineWidth = Math.max(1, L.u * 0.25);
      ctx.beginPath(); ctx.moveTo(x, bot); ctx.lineTo(x + w, bot); ctx.stroke();
      const palette = [L.pal.accent, L.pal.accent2, L.pal.mute];
      const n = Math.max(...o.series.map((s) => s.values.length));
      o.series.forEach((s, si) => {
        const pts = s.values.map((v, i) => [x + L.u + ((w - L.u * 2) * i) / (n - 1), bot - ((v - lo) / (hi - lo)) * ch]);
        const p = eo(tl / 1.6) * (pts.length - 1);
        ctx.strokeStyle = palette[si % 3]; ctx.lineWidth = Math.max(2, L.u * 0.7); ctx.lineJoin = "round"; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) {
          if (p >= i) ctx.lineTo(pts[i][0], pts[i][1]);
          else if (p > i - 1) { const f = p - (i - 1); ctx.lineTo(lerp(pts[i - 1][0], pts[i][0], f), lerp(pts[i - 1][1], pts[i][1], f)); break; }
          else break;
        }
        ctx.stroke();
        ctx.fillStyle = palette[si % 3];
        pts.forEach((pt, i) => { if (p >= i) { ctx.beginPath(); ctx.arc(pt[0], pt[1], L.u * 0.9, 0, Math.PI * 2); ctx.fill(); } });
        if (s.name) { setFont(ctx, L.u * 3, 600); ctx.fillStyle = palette[si % 3]; ctx.textAlign = "left"; ctx.textBaseline = "top"; ctx.fillText(s.name, x + si * w * 0.3, y + ch + L.u * 8.4); }
      });
      setFont(ctx, L.u * 2.8, 500);
      ctx.fillStyle = L.pal.mute; ctx.textAlign = "center"; ctx.textBaseline = "top";
      o.labels.slice(0, n).forEach((lb, i) => ctx.fillText(lb, x + L.u + ((w - L.u * 2) * i) / Math.max(1, n - 1), bot + L.u * 1.2));
    },
  },
  donut: {
    h(ctx, o, w, L) { o._size = Math.min(w * 0.5, L.u * 32); o._side = w >= L.u * 70; return o._side ? o._size : o._size + o.items.length * L.u * 4.2 + L.u * 2; },
    d(ctx, o, x, y, w, tl, L) {
      const size = o._size, r = size * 0.42, th = size * 0.16, cx = (L.align === "center" && !o._side ? x + w / 2 : x + size / 2), cy = y + size / 2;
      const sum = o.items.reduce((s, r2) => s + r2.value, 0) || 1;
      const palette = [L.pal.accent, L.pal.accent2, mix(L.pal.accent, L.pal.ink, 0.45), mix(L.pal.accent2, L.pal.ink, 0.45), L.pal.mute, mix(L.pal.accent, L.pal.accent2, 0.5)];
      const p = eo(tl / 1.4);
      let a0 = -Math.PI / 2;
      ctx.lineWidth = th; ctx.lineCap = "butt";
      o.items.forEach((it, i) => {
        const a1 = a0 + (it.value / sum) * Math.PI * 2 * p;
        if (a1 > a0 + 0.001) { ctx.strokeStyle = palette[i % 6]; ctx.beginPath(); ctx.arc(cx, cy, r, a0, a1); ctx.stroke(); }
        a0 += (it.value / sum) * Math.PI * 2 * p;
      });
      if (o.center) { setFont(ctx, size * 0.18, 800); ctx.fillStyle = L.pal.ink; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(o.center, cx, cy - (o.sub ? size * 0.04 : 0)); }
      if (o.sub) { setFont(ctx, size * 0.07, 500); ctx.fillStyle = L.pal.mute; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(o.sub, cx, cy + size * 0.12); }
      const lx = o._side ? x + size + L.u * 3 : x, ly = o._side ? y + size / 2 - (o.items.length * L.u * 4.6) / 2 : y + size + L.u * 2;
      o.items.forEach((it, i) => {
        const k = rev(tl, 0.4 + i * 0.12, 0.4);
        ctx.save(); ctx.globalAlpha *= k;
        ctx.fillStyle = palette[i % 6]; ctx.beginPath(); ctx.arc(lx + L.u, ly + i * L.u * 4.6 + L.u * 1.6, L.u * 1.1, 0, Math.PI * 2); ctx.fill();
        setFont(ctx, L.u * 3.5, 600); ctx.fillStyle = L.pal.ink; ctx.textAlign = "left"; ctx.textBaseline = "middle";
        ctx.fillText(`${it.label}  ${Math.round((it.value / sum) * 100)}%`, lx + L.u * 3.2, ly + i * L.u * 4.6 + L.u * 1.6);
        ctx.restore();
      });
    },
  },
  steps: {
    h(ctx, o, w, L) {
      o._row = w > L.u * 80 && o.items.length > 1;
      const n = o.items.length, gap = L.u * 3;
      if (o._row) {
        o._cw = (w - gap * (n - 1)) / n;
        o._fs = o.items.map((s) => ({ t: fit(ctx, s.title, L.u * 3.9, 800, o._cw - L.u * 4, 2), b: s.text ? fit(ctx, s.text, L.u * 3.1, 500, o._cw - L.u * 4, 4) : null }));
        return L.u * 30;
      }
      o._fs = o.items.map((s) => ({ t: fit(ctx, s.title, L.u * 4, 800, w - L.u * 17, 2), b: s.text ? fit(ctx, s.text, L.u * 3.3, 500, w - L.u * 17, 3) : null }));
      return n * L.u * 17 + (n - 1) * L.u * 2;
    },
    d(ctx, o, x, y, w, tl, L) {
      const n = o.items.length, gap = L.u * 3;
      o.items.forEach((s, i) => {
        const k = rev(tl, i * 0.35, 0.55), f = o._fs[i];
        if (k <= 0) return;
        ctx.save();
        ctx.globalAlpha *= k;
        const cx = o._row ? x + i * (o._cw + gap) : x, cy = o._row ? y : y + i * L.u * 19, cw = o._row ? o._cw : w, chh = o._row ? L.u * 30 : L.u * 17;
        ctx.translate(0, (1 - k) * L.u * 2);
        rr(ctx, cx, cy, cw, chh, L.u * 2.2);
        ctx.fillStyle = rgba(L.pal.ink, 0.07); ctx.fill();
        ctx.strokeStyle = rgba(L.pal.ink, 0.14); ctx.lineWidth = Math.max(1, L.u * 0.2); ctx.stroke();
        const ir = L.u * 4.2, ix = cx + L.u * 2.4 + ir, iy = cy + L.u * 2.4 + ir;
        ctx.fillStyle = L.pal.accent; ctx.beginPath(); ctx.arc(ix, iy, ir, 0, Math.PI * 2); ctx.fill();
        if (s.icon && ICON_NAMES.includes(s.icon)) icon(ctx, s.icon, ix, iy, ir * 1.2, readable(L.pal.accent, "#ffffff", "#101319"));
        else { setFont(ctx, ir * 1.1, 800); ctx.fillStyle = readable(L.pal.accent, "#ffffff", "#101319"); ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(String(i + 1), ix, iy + ir * 0.05); }
        const tx = o._row ? cx + L.u * 2.4 : ix + ir + L.u * 2.4, ty = o._row ? iy + ir + L.u * 2 : cy + L.u * 2.4;
        setFont(ctx, f.t.px, 800); ctx.fillStyle = L.pal.ink;
        lines(ctx, f.t.lines, f.t.px, f.t.px * 1.2, tx, ty, cw, "left");
        if (f.b) { setFont(ctx, f.b.px, 500); ctx.fillStyle = L.pal.mute; lines(ctx, f.b.lines, f.b.px, f.b.px * 1.3, tx, ty + f.t.lines.length * f.t.px * 1.2 + L.u * 0.8, cw, "left"); }
        ctx.restore();
        if (o._row && i < n - 1) icon(ctx, "arrow", cx + cw + gap / 2, y + L.u * 15, L.u * 2.6, rgba(L.pal.ink, 0.45 * k));
      });
    },
  },
  compare: {
    h(ctx, o, w, L) {
      o._two = w > L.u * 80;
      const pw = o._two ? (w - L.u * 4) / 2 : w;
      const side = (s) => { const rows = s.items.map((t) => fit(ctx, t, L.u * 3.7, 500, pw - L.u * 11, 3)); return { rows, title: s.title ? fit(ctx, s.title, L.u * 4.6, 800, pw - L.u * 5, 2) : null, h: L.u * 5 + (s.title ? 0 : 0) + rows.reduce((a, r) => a + r.lines.length * r.px * 1.3 + L.u * 1.6, 0) + (s.title ? L.u * 8 : 0) }; };
      o._L = side(o.left); o._R = side(o.right); o._pw = pw;
      return o._two ? Math.max(o._L.h, o._R.h) : o._L.h + o._R.h + L.u * 3;
    },
    d(ctx, o, x, y, w, tl, L) {
      const draw = (s, S, px, py, k) => {
        if (k <= 0) return;
        ctx.save(); ctx.globalAlpha *= k;
        const tone = s.tone === "good" ? "good" : s.tone === "bad" ? "bad" : "";
        rr(ctx, px, py, o._pw, S.h, L.u * 2.2);
        ctx.fillStyle = rgba(tone ? col(L, tone) : L.pal.ink, tone ? 0.1 : 0.07); ctx.fill();
        ctx.strokeStyle = rgba(tone ? col(L, tone) : L.pal.ink, 0.35); ctx.lineWidth = Math.max(1, L.u * 0.25); ctx.stroke();
        let yy = py + L.u * 2.4;
        if (S.title) { setFont(ctx, S.title.px, 800); ctx.fillStyle = tone ? col(L, tone) : L.pal.ink; lines(ctx, S.title.lines, S.title.px, S.title.px * 1.2, px + L.u * 2.6, yy, o._pw - L.u * 5, "left"); yy += S.title.lines.length * S.title.px * 1.2 + L.u * 2; }
        S.rows.forEach((r) => {
          mark(ctx, L, tone === "bad" ? "cross" : tone === "good" ? "check" : "dot", px + L.u * 4, yy + r.px * 0.65, r.px * 1.1, tone);
          setFont(ctx, r.px, 500); ctx.fillStyle = L.pal.ink;
          lines(ctx, r.lines, r.px, r.px * 1.3, px + L.u * 7, yy, o._pw - L.u * 9, "left");
          yy += r.lines.length * r.px * 1.3 + L.u * 1.6;
        });
        ctx.restore();
      };
      draw(o.left, o._L, x, y, rev(tl, 0, 0.6));
      if (o._two) draw(o.right, o._R, x + o._pw + L.u * 4, y, rev(tl, 0.35, 0.6));
      else draw(o.right, o._R, x, y + o._L.h + L.u * 3, rev(tl, 0.35, 0.6));
    },
  },
  photo: {
    // a free-licence picture found on the web; if none was found the layer takes no space and the scene stays as designed
    h(ctx, o, w, L) {
      o._im = PHOTOS.get(o.query) || null;
      if (!o._im) return 0;
      o._ph = Math.min(w * 0.6, L.u * 30);
      return o._ph + L.u * 3.4;
    },
    d(ctx, o, x, y, w, tl, L) {
      const im = o._im;
      if (!im) return;
      const k = eo(Math.min(1, tl / 0.8)), hh = o._ph;
      ctx.save();
      ctx.globalAlpha *= k;
      ctx.beginPath(); ctx.roundRect(x, y, w, hh, L.u * 1.6); ctx.clip();
      const sc = Math.max(w / im.bmp.width, hh / im.bmp.height) * (1 + 0.07 * Math.min(1, tl / 9));
      const dw = im.bmp.width * sc, dh = im.bmp.height * sc;
      ctx.drawImage(im.bmp, x + (w - dw) / 2, y + (hh - dh) / 2, dw, dh);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha *= k; ctx.textAlign = "left"; ctx.textBaseline = "top";
      setFont(ctx, L.u * 1.9, 500); ctx.fillStyle = L.pal.mute;
      ctx.fillText((o.caption ? o.caption + "  \u2014  " : "") + im.credit.slice(0, 90), x, y + hh + L.u * 0.9, w);
      ctx.restore();
    },
  },
  quote: {
    h(ctx, o, w, L) {
      o._f = fit(ctx, o.text, L.u * 5.6, 600, w - L.u * 2, 5);
      o._w = o.who ? fit(ctx, o.who, L.u * 3.6, 500, w, 1) : null;
      return L.u * 6 + o._f.lines.length * o._f.px * 1.3 + (o._w ? L.u * 3.4 + o._w.px * 1.3 : 0);
    },
    d(ctx, o, x, y, w, tl, L) {
      setFont(ctx, L.u * 16, 800);
      ctx.fillStyle = rgba(L.pal.accent, 0.9); ctx.textAlign = "left"; ctx.textBaseline = "top";
      ctx.fillText("\u201C", x, y - L.u * 3);
      setFont(ctx, o._f.px, 600); ctx.fillStyle = L.pal.ink;
      lines(ctx, o._f.lines, o._f.px, o._f.px * 1.3, x + L.u * 1, y + L.u * 6, w - L.u * 2, "left");
      if (o._w) { setFont(ctx, o._w.px, 500); ctx.fillStyle = L.pal.mute; lines(ctx, o._w.lines, o._w.px, o._w.px * 1.3, x + L.u, y + L.u * 9.4 + o._f.lines.length * o._f.px * 1.3, w, "left"); }
    },
  },
  timeline: {
    h(ctx, o, w, L) {
      o._rows = o.items.map((s) => ({ t: fit(ctx, s.title || s.label, L.u * 4, 800, w - L.u * 9, 1), b: s.text ? fit(ctx, s.text, L.u * 3.2, 500, w - L.u * 9, 2) : null }));
      o._hs = o._rows.map((r) => r.t.px * 1.3 + (r.b ? r.b.lines.length * r.b.px * 1.3 + L.u * 0.6 : 0) + L.u * 2.6);
      return o._hs.reduce((a, b) => a + b, 0);
    },
    d(ctx, o, x, y, w, tl, L) {
      const total = o._hs.reduce((a, b) => a + b, 0);
      ctx.strokeStyle = rgba(L.pal.ink, 0.25); ctx.lineWidth = Math.max(2, L.u * 0.4);
      ctx.beginPath(); ctx.moveTo(x + L.u * 1.6, y + L.u * 1); ctx.lineTo(x + L.u * 1.6, y + L.u + (total - L.u * 3) * eo(tl / (0.4 + o.items.length * 0.4))); ctx.stroke();
      let yy = y;
      o._rows.forEach((r, i) => {
        const k = rev(tl, i * 0.4, 0.5);
        if (k > 0) {
          ctx.save(); ctx.globalAlpha *= k;
          ctx.fillStyle = L.pal.accent; ctx.beginPath(); ctx.arc(x + L.u * 1.6, yy + L.u * 1.8, L.u * 1.2, 0, Math.PI * 2); ctx.fill();
          setFont(ctx, r.t.px, 800); ctx.fillStyle = L.pal.ink;
          lines(ctx, r.t.lines, r.t.px, r.t.px * 1.3, x + L.u * 5, yy, w - L.u * 6, "left");
          if (r.b) { setFont(ctx, r.b.px, 500); ctx.fillStyle = L.pal.mute; lines(ctx, r.b.lines, r.b.px, r.b.px * 1.3, x + L.u * 5, yy + r.t.px * 1.3 + L.u * 0.6, w - L.u * 6, "left"); }
          ctx.restore();
        }
        yy += o._hs[i];
      });
    },
  },
  icons: {
    h(ctx, o, w, L) { o._ls = o.items.map((s) => fit(ctx, s.label || s.title, L.u * 3.2, 600, w / o.items.length - L.u, 2)); return L.u * 12 + L.u * 2 + Math.max(...o._ls.map((f) => f.lines.length)) * L.u * 4.2; },
    d(ctx, o, x, y, w, tl, L) {
      const n = o.items.length, slot = w / n;
      o.items.forEach((s, i) => {
        const k = rev(tl, i * 0.2, 0.5), cx = x + slot * (i + 0.5);
        if (k <= 0) return;
        ctx.save(); ctx.globalAlpha *= k;
        ctx.fillStyle = rgba(L.pal.accent, 0.2); ctx.beginPath(); ctx.arc(cx, y + L.u * 6, L.u * 5.8 * (0.85 + 0.15 * eb(tl / 0.7 - i * 0.2)), 0, Math.PI * 2); ctx.fill();
        icon(ctx, ICON_NAMES.includes(s.icon) ? s.icon : "dot", cx, y + L.u * 6, L.u * 6.4, L.pal.accent);
        setFont(ctx, o._ls[i].px, 600); ctx.fillStyle = L.pal.ink; ctx.textAlign = "center"; ctx.textBaseline = "top";
        o._ls[i].lines.forEach((ln, j) => ctx.fillText(ln, cx, y + L.u * 13.5 + j * L.u * 4.2));
        ctx.restore();
      });
    },
  },
  spacer: { h: (ctx, o, w, L) => o.h * L.u, d() {} },
};

// ------------------------------------------------------------------ scenes --
const BOX = {
  bottom: (W, H, s) => ({ x: 0, y: H - H * 0.46 * s, w: W, h: H * 0.46 * s }),
  right: (W, H, s, portrait) => (portrait ? BOX.bottom(W, H, s) : { x: W * (1 - 0.5 * s), y: H * (0.5 - 0.4 * s), w: W * 0.5 * s, h: H * 0.8 * s }),
  left: (W, H, s, portrait) => (portrait ? BOX.bottom(W, H, s) : { x: 0, y: H * (0.5 - 0.4 * s), w: W * 0.5 * s, h: H * 0.8 * s }),
  center: (W, H, s) => ({ x: W * (0.5 - 0.3 * s), y: H * (0.5 - 0.3 * s), w: W * 0.6 * s, h: H * 0.6 * s }),
  full: (W, H) => ({ x: 0, y: 0, w: W, h: H }),
};

function sceneColours(S, sc) {
  // make sure the text is readable on this scene's background
  const [c1, c2] = bgColors(sc.bg, S.pal);
  const mid = mix(c1, c2, 0.5);
  const pal = { ...S.pal };
  if (Math.abs(lum(mid) - lum(pal.ink)) < 0.32) {
    pal.ink = readable(mid, "#f5f7fb", "#141821");
    pal.mute = mix(mid, pal.ink, 0.62);
  } else if (Math.abs(lum(mid) - lum(pal.mute)) < 0.2) {
    pal.mute = mix(mid, pal.ink, 0.65);
  }
  pal.dark = mix(mid, "#000000", lum(mid) > 0.5 ? 0.62 : 0.7);
  return pal;
}

function compileCustom(code) {
  if (code.length > 4000 || BLOCKED.test(code)) return null;
  try {
    const fn = new Function("ctx", "W", "H", "t", "u", "pal", "Android", "window", "document", "globalThis", "fetch", "localStorage", '"use strict";\n' + code);
    return (ctx, W, H, t, u, pal) => fn(ctx, W, H, t, u, pal);
  } catch (e) {
    return null;
  }
}

function layout(ctx, S, sc, W, H) {
  const u = (Math.min(W, H) / 100) * (S.portrait ? 1.1 : 1);
  const hasR = sc.backdrop.some((b) => b.type === "illustration" && b.pos === "right");
  const hasL = sc.backdrop.some((b) => b.type === "illustration" && b.pos === "left");
  const mx = W * (S.portrait ? 0.08 : 0.07), my = H * (S.portrait ? 0.07 : 0.09);
  const side = !S.portrait && (hasR || hasL);
  let cw = W - mx * 2;
  if (sc.width === "narrow") cw = Math.min(cw, W * 0.5);
  else if (sc.width === "auto" && !S.portrait) cw = Math.min(cw, side ? W * 0.46 : W * 0.78);
  const cx = sc.align === "center" && !side ? (W - cw) / 2 : hasL && !hasR && side ? W - mx - cw : mx;
  const L = { W, H, u, pal: sceneColours(S, sc), align: sc.align === "center" && !side ? "center" : "left" };
  const gap = u * 3.2;
  const hs = sc.layers.map((l) => COMP[l.type].h(ctx, l, cw, L));
  const total = hs.reduce((a, b) => a + b, 0) + gap * Math.max(0, hs.length - 1);
  // text lives above artwork that sits at the bottom of the frame
  const art = sc.backdrop.some((b) => b.type === "illustration" && b.pos === "bottom");
  const areaTop = my, areaBottom = art ? H * (1 - 0.46 * Math.min(1.2, Math.max(...sc.backdrop.filter((b) => b.type === "illustration" && b.pos === "bottom").map((b) => b.scale))) ) - my * 0.3 : H - my;
  const free = Math.max(0, areaBottom - areaTop - total);
  let y = areaTop + (sc.anchor === "top" || (art && sc.anchor === "bottom") ? 0 : sc.anchor === "bottom" ? free : free / 2);
  y = Math.max(my * 0.6, y);
  const pos = sc.layers.map((l, i) => { const p = { x: cx, y, w: cw, h: hs[i] }; y += hs[i] + gap; return p; });
  return { L, pos };
}

function drawScene(ctx, S, sc, W, H, t, tg, ts) {
  if (!sc._lay) sc._lay = layout(ctx, S, sc, W, H);
  const { L, pos } = sc._lay;
  drawBg(ctx, W, H, sc.bg, L.pal, tg);
  sc.backdrop.forEach((b, i) => {
    if (b.type === "particles") drawParticles(ctx, W, H, b.kind, b.density, b.color || L.pal.mute, tg, i);
    else {
      const box = BOX[b.pos](W, H, b.scale, S.portrait);
      ctx.save();
      ILLUSTRATIONS[b.name](ctx, box, tg, L.pal, b.tint);
      ctx.restore();
    }
  });
  // the scene's own drawing goes behind the text, so a glow or shape can never cover words
  if (sc.custom && !sc._bad) {
    if (sc._fn === undefined) sc._fn = compileCustom(sc.custom);
    if (!sc._fn) sc._bad = true;
    else {
      ctx.save();
      try { sc._fn(ctx, W, H, ts, L.u, L.pal); } catch (e) { sc._bad = true; }
      ctx.restore();
    }
  }
  adaptInk(ctx, sc, W, H, ts, pos, L);
  sc.layers.forEach((l, i) => {
    const tl = ts - l.delay;
    if (tl <= 0 && !S.still) return;
    const p = pos[i];
    const t2 = S.still ? 5 : tl;
    ctx.save();
    if (l.anim !== "none") {
      const k = S.still ? 1 : eo(t2 / 0.5);
      ctx.globalAlpha *= clamp(t2 / 0.3);
      if (l.anim === "rise") ctx.translate(0, (1 - k) * L.u * 3.2);
      else if (l.anim === "slide") ctx.translate((1 - k) * -L.u * 7, 0);
      else if (l.anim === "pop") {
        const s = 0.9 + 0.1 * eb(t2 / 0.7);
        ctx.translate(p.x + p.w / 2, p.y + p.h / 2); ctx.scale(s, s); ctx.translate(-(p.x + p.w / 2), -(p.y + p.h / 2));
      }
    }
    COMP[l.type].d(ctx, l, p.x, p.y, p.w, t2, L);
    ctx.restore();
  });
}

// Text colour follows what is really behind the text (the background, pictures, glows). On a light picture the words turn dark,
// on a dark one they turn light. It looks at a few points a few times a second, and only changes when the background really changed.
function adaptInk(ctx, sc, W, H, ts, pos, L) {
  if (!pos.length) return;
  if (sc._inkT !== undefined && ts >= sc._inkT && ts - sc._inkT < 1.2) return;
  if (sc.tin > 0 && ts < sc.tin + 0.05) return; // during a transition the frame still holds the old scene
  sc._inkT = ts;
  let bgL = 0, n = 0;
  try {
    const x0 = pos[0].x, w = pos[0].w, y0 = pos[0].y, last = pos[pos.length - 1], y1 = last.y + last.h;
    for (let iy = 0; iy < 3; iy++) {
      for (let ix = 0; ix < 3; ix++) {
        const px = Math.round(clamp(x0 + w * (0.1 + 0.4 * ix), 0, W - 1)), py = Math.round(clamp(y0 + (y1 - y0) * (0.1 + 0.4 * iy), 0, H - 1));
        const d = ctx.getImageData(px, py, 1, 1).data;
        bgL += lum("#" + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, "0")).join(""));
        n++;
      }
    }
  } catch (e) { return; }
  bgL /= n;
  if (sc._bgL !== undefined && Math.abs(bgL - sc._bgL) < 0.1) return;
  sc._bgL = bgL;
  const base = sc._base || (sc._base = { ink: L.pal.ink, mute: L.pal.mute, accent: L.pal.accent, accent2: L.pal.accent2 });
  const cr = (c) => { const a = lum(c) + 0.05, b = bgL + 0.05; return a > b ? a / b : b / a; };
  const toward = bgL > 0.4 ? "#0b0e14" : "#ffffff";
  const fix = (c, min) => { if (cr(c) >= min) return c; for (let k = 0.3; k <= 1.001; k += 0.1) { const o = mix(c, toward, k); if (cr(o) >= min) return o; } return toward; };
  L.pal.ink = cr(base.ink) >= 4.5 ? base.ink : bgL > 0.4 ? "#12151c" : "#f5f7fb";
  L.pal.mute = fix(base.mute, 3.2);
  L.pal.accent = fix(base.accent, 3);
  L.pal.accent2 = fix(base.accent2, 3);
}

function applyLook(ctx, look, W, H, t) {
  if (look.grade === "none" && look.grain <= 0) return;
  ctx.save();
  if (look.grade === "warm" || look.grade === "film") { ctx.globalCompositeOperation = "soft-light"; ctx.fillStyle = look.grade === "film" ? "rgba(255,170,90,0.22)" : "rgba(255,150,70,0.32)"; ctx.fillRect(0, 0, W, H); }
  else if (look.grade === "cool") { ctx.globalCompositeOperation = "soft-light"; ctx.fillStyle = "rgba(70,130,255,0.30)"; ctx.fillRect(0, 0, W, H); }
  else if (look.grade === "noir") { ctx.globalCompositeOperation = "saturation"; ctx.fillStyle = "rgba(128,128,128,0.9)"; ctx.fillRect(0, 0, W, H); }
  if (look.grade === "film" || look.grade === "noir") {
    ctx.globalCompositeOperation = "source-over";
    const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.72);
    v.addColorStop(0, "rgba(0,0,0,0)");
    v.addColorStop(1, "rgba(0,0,0,0.32)");
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  }
  if (look.grain > 0) {
    ctx.globalCompositeOperation = "source-over";
    const f = Math.floor(t * 24), n = Math.round(260 * look.grain + 40), s = Math.max(1, Math.round(Math.min(W, H) / 700));
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = hash(i, f) > 0.5 ? `rgba(255,255,255,${(0.05 + 0.1 * look.grain).toFixed(3)})` : `rgba(0,0,0,${(0.06 + 0.1 * look.grain).toFixed(3)})`;
      ctx.fillRect(hash(i, f + 9) * W, hash(i, f + 17) * H, s, s);
    }
  }
  ctx.restore();
}

export function drawFrame(ctx, S, W, H, t) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = S.pal.bg;
  ctx.fillRect(0, 0, W, H);
  const n = S.scenes.length;
  for (let i = 0; i < n; i++) {
    const sc = S.scenes[i];
    const nextIn = i < n - 1 ? S.scenes[i + 1].tin : 0;
    const from = sc.start - sc.tin / 2, to = sc.end + nextIn / 2;
    if (!S.still && (t < from || t > to)) continue;
    if (S.still && i !== 0) continue;
    const k = sc.tin > 0 ? clamp((t - from) / sc.tin) : 1;
    ctx.save();
    if (sc.tin > 0 && k < 1) {
      const e = eo(k);
      if (sc.transition === "wipe") { ctx.beginPath(); ctx.rect(0, 0, W * e, H); ctx.clip(); }
      else {
        ctx.globalAlpha = e;
        if (sc.transition === "slide") ctx.translate((1 - e) * W * 0.1, 0);
        else if (sc.transition === "zoom") { ctx.translate(W / 2, H / 2); ctx.scale(1.07 - 0.07 * e, 1.07 - 0.07 * e); ctx.translate(-W / 2, -H / 2); }
      }
    }
    drawScene(ctx, S, sc, W, H, t, S.still ? 4 : t + i * 3.7, S.still ? 5 : Math.max(0, t - sc.start));
    ctx.restore();
  }
  applyLook(ctx, S.look, W, H, t);
  if (S.progress && !S.still) {
    const bh = Math.max(3, H * 0.008);
    ctx.fillStyle = rgba(S.pal.ink, 0.12);
    ctx.fillRect(0, H - bh, W, bh);
    ctx.fillStyle = S.pal.accent;
    ctx.fillRect(0, H - bh, W * clamp(t / S.duration), bh);
  }
}

// -------------------------------------------------------------------- sound --
// A different tune for every video: the seed comes from the storyboard's own content.
function seedOf(raw) {
  let h = 5381;
  const s = JSON.stringify(raw || {}).slice(0, 6000);
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return h;
}

// Sound effects that follow what the picture does: ticks while a number counts, pops for chips, whooshes on transitions.
function scheduleFoley(api, S) {
  const TRANSITION = { fade: "swish", slide: "whoosh", zoom: "boom", wipe: "whoosh", cut: "click" };
  S.scenes.forEach((sc, i) => {
    if (i > 0) api.sfx(TRANSITION[sc.transition] || "swish", Math.max(0, sc.start - sc.tin / 2), 0.5);
    sc.layers.forEach((l) => {
      const at = sc.start + l.delay;
      const each = (name, gap, vol) => (l.items || []).forEach((_, k) => api.sfx(name, at + k * gap, vol));
      switch (l.type) {
        case "title": api.sfx(i === 0 ? "thud" : "swish", at, 0.4); break;
        case "text": case "quote": api.sfx("swish", at, 0.25); break;
        case "stat": for (let k = 0; k < 14; k++) api.sfx("tick", at + (k * 1.5) / 14, 0.5); api.sfx("chime", at + 1.5, 0.5); break;
        case "bullets": each("click", 0.3, 0.5); break;
        case "chips": each("pop", 0.14, 0.4); break;
        case "steps": each("pop", 0.35, 0.45); break;
        case "timeline": each("pop", 0.4, 0.45); break;
        case "icons": each("pop", 0.2, 0.4); break;
        case "bars": each("pop", 0.16, 0.35); api.sfx("swish", at, 0.2); break;
        case "columns": each("pop", 0.14, 0.35); api.sfx("swish", at, 0.2); break;
        case "line": api.sfx("riser", at, 0.35); break;
        case "donut": api.sfx("whoosh", at, 0.35); break;
        case "compare": api.sfx("pop", at, 0.4); api.sfx("pop", at + 0.35, 0.4); break;
        default: break;
      }
    });
  });
}

// ------------------------------------------------------------------- play --
// Called by the engine: builds the canvas plane and returns update(t).
export function play(api, scene, camera, THREE, raw) {
  const W = api.width, H = api.height;
  const S = normalize(raw, W, H, api.duration);
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d");
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  const vh = Math.tan(Math.PI / 6) * 12;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(vh * (W / H) * 1.004, vh * 1.004), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  scene.add(mesh);
  camera.position.set(0, 0, 6);
  camera.lookAt(0, 0, 0);
  scene.background = new THREE.Color(S.pal.bg);
  if (S.music.mood === "none") api.music("calm", 0);
  const bed = S.music.search && BEDS.get(S.music.search);
  if (S.music.mood !== "none" && !S.still) {
    if (bed && api.bed) api.bed(bed.samples, bed.rate, S.music.volume); // real free-licence music found online
    else api.music(S.music.mood, S.music.volume, seedOf(raw));
    scheduleFoley(api, S);
  }
  // spoken narration, recorded before rendering; each clip starts just after its scene begins
  (api.voiceTracks || []).forEach((tr) => {
    const sc = S.scenes[tr.scene];
    if (sc && tr.samples && !S.still) api.voice(tr.samples, tr.sampleRate, sc.start + 0.4, sc.end - sc.start - 0.5);
  });
  return function update(t) {
    drawFrame(ctx, S, W, H, t);
    tex.needsUpdate = true;
  };
}
