// media.js: finds free-licence pictures on the web (Openverse: Creative Commons and public domain only) for scenes that ask for a real photo.
// Every picture carries its author and licence, which the video shows as a small credit line.
// Anything that fails (offline, blocked, no result) is skipped quietly and the scene uses its normal illustration instead.
import { PHOTOS, BEDS } from "./kit.js";
import { fetchBytes } from "./minibrowser.js";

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
    // the website blocks pages from reading it: the phone's own downloader (mini browser) is not blocked
    try {
      const d = await fetchBytes(url, 6000000);
      if (d) {
        const bmp = await createImageBitmap(new Blob([d.bytes], { type: d.mime || "image/jpeg" }));
        if (bmp.width >= 240 && bmp.height >= 160) return bmp;
      }
    } catch (e) { /* try the next address */ }
  }
  return null;
}

// Wikimedia Commons: a second free source. Only freely reusable licences are accepted (no NonCommercial, no NoDerivatives).
async function commons(query) {
  const u = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=8&gsrsearch=${encodeURIComponent(query + " filetype:bitmap")}&prop=imageinfo&iiprop=url%7Cextmetadata&iiurlwidth=1000&format=json&origin=*`;
  const r = await fetch(u, { signal: timeout(9000) });
  if (!r.ok) return [];
  const j = await r.json();
  const strip = (x) => String((x && x.value) || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
  return Object.values((j.query && j.query.pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0)).map((p) => {
    const ii = p.imageinfo && p.imageinfo[0];
    if (!ii || !ii.thumburl) return null;
    const lic = strip(ii.extmetadata && ii.extmetadata.LicenseShortName);
    if (!/^(CC0|CC BY(-SA)? [\d.]+|Public domain|PD)/i.test(lic) || /NC|ND/.test(lic)) return null;
    const who = strip(ii.extmetadata && ii.extmetadata.Artist).slice(0, 40);
    return { thumbnail: ii.thumburl, url: "", credit: ["Photo" + (who ? ": " + who : ""), lic, "Wikimedia Commons"].join(" \u00B7 ") };
  }).filter(Boolean);
}

const credit = (it) => {
  if (it.credit) return it.credit;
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
      let items = await search(q).catch(() => []);
      if (!items.length) items = await commons(q).catch(() => []);
      for (const it of items.slice(0, 4)) {
        const bmp = await load(it);
        if (bmp) { PHOTOS.set(q, { bmp, credit: credit(it) }); found++; break; }
      }
    } catch (e) { /* no picture for this one */ }
  }
  return found;
}


// ---------------------------------------------------------------- music ---
// Free-licence music from Openverse (Creative Commons only). Decoded to one mono track and kept in memory for the render.
async function searchMusic(query) {
  const u = `https://api.openverse.org/v1/audio/?q=${encodeURIComponent(query)}&page_size=12&license_type=commercial,modification&category=music`;
  const r = await fetch(u, { signal: timeout(9000) });
  if (!r.ok) throw new Error("music search " + r.status);
  const j = await r.json();
  return (j.results || []).filter((x) => x && x.url && (!x.duration || (x.duration > 20000 && x.duration < 420000)));
}

async function decode(url) {
  let buf;
  try {
    const r = await fetch(url, { mode: "cors", signal: timeout(25000) });
    if (!r.ok) throw new Error("audio " + r.status);
    buf = await r.arrayBuffer();
  } catch (e) {
    const d = await fetchBytes(url, 9000000); // blocked for web pages: use the phone's own downloader
    if (!d) throw e;
    buf = d.bytes.buffer.slice(d.bytes.byteOffset, d.bytes.byteOffset + d.bytes.byteLength);
  }
  if (buf.byteLength > 14 * 1024 * 1024) throw new Error("audio too large");
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  try {
    const a = await ctx.decodeAudioData(buf);
    const ch = a.getChannelData(0), n = Math.min(ch.length, Math.round(a.sampleRate * 240));
    return { samples: ch.slice(0, n), rate: a.sampleRate };
  } finally { try { ctx.close(); } catch (e) { /* ignore */ } }
}

/** If the storyboard asks for real music (music.search), finds, downloads and decodes it. Returns a credit line or "". */
export async function fetchMusic(board, { onStatus = () => {} } = {}) {
  const q = board && board.music && board.music.search;
  if (!q || BEDS.has(q)) return BEDS.has(q) ? BEDS.get(q).credit : "";
  onStatus(q);
  try {
    const items = await searchMusic(q);
    for (const it of items.slice(0, 4)) {
      try {
        const d = await decode(it.url);
        const lic = it.license ? `CC ${String(it.license).toUpperCase()}${it.license_version ? " " + it.license_version : ""}`.replace("CC CC0", "CC0").replace("CC PDM", "Public domain") : "";
        const credit = `Music: ${String(it.title || "untitled").slice(0, 60)}${it.creator ? " by " + String(it.creator).slice(0, 40) : ""}${lic ? " (" + lic + ")" : ""}, via Openverse`;
        BEDS.set(q, { ...d, credit });
        return credit;
      } catch (e) { /* try the next track */ }
    }
  } catch (e) { /* no music found: the built-in tune is used */ }
  return "";
}
