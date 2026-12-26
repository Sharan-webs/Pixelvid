// media.js: finds free-licence pictures on the web (Openverse: Creative Commons and public domain only) for scenes that ask for a real photo.
// Every picture carries its author and licence, which the video shows as a small credit line.
// Anything that fails (offline, blocked, no result) is skipped quietly and the scene uses its normal illustration instead.
import { PHOTOS } from "./kit.js";

const API = "https://api.openverse.org/v1/images/";
const timeout = (ms) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };

async function search(query) {
  const u = `${API}?q=${encodeURIComponent(query)}&page_size=10&license_type=commercial,modification&mature=false&aspect_ratio=wide,tall,square`;
  const r = await fetch(u, { signal: timeout(9000) });
  if (!r.ok) throw new Error("search " + r.status);
  const j = await r.json();
  return (j.results || []).filter((x) => x && (x.thumbnail || x.url));
}

async function load(item) {
  // the Openverse thumbnail is served with open CORS headers, so it can be drawn into the video; the original usually cannot
  for (const url of [item.thumbnail, item.url]) {
    if (!url) continue;
    try {
      const r = await fetch(url, { mode: "cors", signal: timeout(15000) });
      if (!r.ok) continue;
      const bmp = await createImageBitmap(await r.blob());
      if (bmp.width >= 240 && bmp.height >= 160) return bmp;
    } catch (e) { /* try the next address */ }
  }
  return null;
}

const credit = (it) => {
  const lic = it.license ? `CC ${String(it.license).toUpperCase()}${it.license_version ? " " + it.license_version : ""}`.replace("CC CC0", "CC0").replace("CC PDM", "Public domain") : "";
  return [it.creator ? "Photo: " + String(it.creator).slice(0, 40) : "Photo", lic, "Openverse"].filter(Boolean).join(" \u00B7 ");
};

/** Collects the picture queries of a storyboard (photo layers), finds and loads them. Returns how many were found. */
export async function fetchPhotos(board, { max = 6, onStatus = () => {} } = {}) {
  const queries = [];
  ((board && board.scenes) || []).forEach((sc) => ((sc && sc.layers) || []).forEach((l) => { if (l && l.type === "photo" && l.query && !queries.includes(l.query)) queries.push(l.query); }));
  let found = 0;
  for (const q of queries.slice(0, max)) {
    if (PHOTOS.has(q)) { found++; continue; }
    onStatus(q);
    try {
      const items = await search(q);
      for (const it of items.slice(0, 4)) {
        const bmp = await load(it);
        if (bmp) { PHOTOS.set(q, { bmp, credit: credit(it) }); found++; break; }
      }
    } catch (e) { /* no picture for this one */ }
  }
  return found;
}
