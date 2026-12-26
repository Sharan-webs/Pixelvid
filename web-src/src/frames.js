// frames.js: the picture shapes the person can choose, and the pixel size of each.
// "orientation" in the app is either an old word (portrait, landscape, square) or a ratio such as "21:9".
export const FRAMES = ["1:1", "9:16", "16:9", "3:4", "4:3", "21:9", "9:21"];
const OLD = { portrait: "9:16", landscape: "16:9", square: "1:1" };

/** "21:9" -> [21, 9]; old words map to their ratio; anything unknown -> null */
export function parseFrame(o) {
  const s = OLD[String(o || "").toLowerCase()] || String(o || "").trim();
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(s);
  if (!m) return null;
  const w = +m[1], h = +m[2];
  return w > 0 && h > 0 && w / h <= 3 && h / w <= 3 ? [w, h] : null;
}
export const isFrame = (o) => !!parseFrame(o);
export const frameName = (o) => { const f = parseFrame(o); return f ? f[0] + ":" + f[1] : "16:9"; };
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/** Pixel size for a frame. Videos keep about the pixels of 720p so phones stay fast; images use a longer side. */
export function frameSize(o, kind = "video") {
  const [w, h] = parseFrame(o) || [16, 9];
  if (kind === "image") {
    const long = w === h ? 1024 : 1280;
    return w >= h ? [even(long), even((long * h) / w)] : [even((long * w) / h), even(long)];
  }
  if (w === h) return [720, 720];
  const k = Math.sqrt((1280 * 720) / (w * h));
  let W = w * k, H = h * k;
  const m = Math.max(W, H);
  if (m > 1280) { W *= 1280 / m; H *= 1280 / m; }
  return [even(W), even(H)];
}
