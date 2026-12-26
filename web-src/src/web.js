// web.js: lets the AI look things up online before it plans: short encyclopaedia extracts for facts, names, numbers and ideas.
// Wikipedia is public and open to browsers. Everything here fails quietly: no internet just means no reference.
const timeout = (ms) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };

async function wiki(query) {
  const u = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=2&prop=extracts%7Cinfo&exintro=1&explaintext=1&exchars=650&inprop=url&format=json&origin=*`;
  const r = await fetch(u, { signal: timeout(7000) });
  if (!r.ok) return [];
  const j = await r.json();
  const pages = Object.values((j.query && j.query.pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  return pages.filter((p) => p.extract).map((p) => ({ title: p.title, text: String(p.extract).replace(/\s+/g, " ").trim(), url: p.fullurl || "" }));
}

/** queries -> a block of text for the director, or "" when nothing was found */
export async function lookUp(queries) {
  const out = [], seen = new Set();
  const lists = await Promise.all((queries || []).slice(0, 3).map((q) => wiki(String(q).slice(0, 80)).catch(() => [])));
  for (const l of lists) for (const p of l) { if (!seen.has(p.title)) { seen.add(p.title); out.push(p); } }
  if (!out.length) return "";
  return out.slice(0, 5).map((p) => `- ${p.title}: ${p.text}${p.url ? " (" + p.url + ")" : ""}`).join("\n");
}
