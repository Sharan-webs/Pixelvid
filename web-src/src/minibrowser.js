// minibrowser.js: the AI's small browser. Inside the phone app it is a hidden web view; the idea (a text "snapshot" of a page with numbered
// things to click or fill) follows ego lite (MIT, github.com/citrolabs/ego-lite). Nothing here shows on screen.
// Everything fails quietly: with no mini browser (older app, no internet) every call just returns nothing.
import { hasMiniBrowser, mbOpen, mbRun, mbFetch, mbClose } from "./native.js";

export const available = () => hasMiniBrowser();

// Never read or download from these (copyright / terms of service). The phone side enforces the same list.
const BLOCKED = /(youtube\.com|youtu\.be|googlevideo\.com|pinterest\.|pinimg\.com|audio\.com|facebook\.com|instagram\.com|tiktok\.com|spotify\.com|soundcloud\.com)/i;
export const allowed = (u) => { try { const x = new URL(u); return x.protocol === "https:" && !BLOCKED.test(x.hostname); } catch (e) { return false; } };

// The snapshot: readable text, then every link, button, field, picture and sound as a numbered line. Numbers are stamped on the page (data-pxr).
const SNAP = `(function(){try{
var out=[],n=0,len=0,MAX=7000,buf="";
var old=document.querySelectorAll("[data-pxr]");for(var i=0;i<old.length;i++)old[i].removeAttribute("data-pxr");
function add(t){if(len>MAX)return;out.push(t);len+=t.length+1;}
function flush(){var t=buf.replace(/\\s+/g," ").trim();buf="";if(t.length>1)add(t.slice(0,400));}
function vis(e){var s=getComputedStyle(e);if(s.display==="none"||s.visibility==="hidden")return false;var r=e.getBoundingClientRect();return r.width>0||r.height>0||e.tagName==="BODY";}
function txt(e){return(e.innerText||e.textContent||"").replace(/\\s+/g," ").trim();}
function mark(e){var id=++n;e.setAttribute("data-pxr",id);return id;}
function walk(e,d){
 if(len>MAX||d>60)return;
 var tag=e.tagName.toLowerCase();
 if(/^(script|style|noscript|svg|template|head|iframe|canvas)$/.test(tag))return;
 if(tag==="audio"||tag==="video"){flush();var u=e.currentSrc||e.src||"";if(!u){var so=e.querySelector("source");u=so?so.src:"";}if(u)add("["+tag+"] "+u.slice(0,220));return;}
 if(!vis(e))return;
 if(tag==="a"&&e.href){flush();var t=txt(e)||e.getAttribute("aria-label")||e.title||"";add("[@"+mark(e)+" link] "+t.slice(0,90)+" -> "+e.href.slice(0,180));return;}
 if(tag==="button"||e.getAttribute("role")==="button"||(tag==="input"&&/^(button|submit)$/.test(e.type))){flush();add("[@"+mark(e)+" button] "+(txt(e)||e.value||e.getAttribute("aria-label")||"").slice(0,60));return;}
 if(tag==="input"||tag==="textarea"||tag==="select"){if(e.type==="hidden")return;flush();add("[@"+mark(e)+" "+(tag==="input"?e.type:tag)+"] "+(e.placeholder||e.name||e.getAttribute("aria-label")||"")+(e.value?" = "+String(e.value).slice(0,40):""));return;}
 if(tag==="img"){var s=e.currentSrc||e.src;if(s&&s.indexOf("data:")!==0&&(e.naturalWidth>=120||e.width>=120)){flush();add("[img] "+(e.alt||"").slice(0,80)+" -> "+s.slice(0,220));}return;}
 if(/^h[1-6]$/.test(tag)){flush();add("# "+txt(e).slice(0,120));return;}
 var c=e.childNodes;
 for(var i=0;i<c.length;i++){var k=c[i];if(k.nodeType===3){buf+=" "+k.nodeValue;}else if(k.nodeType===1){walk(k,d+1);}}
 if(/^(p|div|li|section|article|tr|br|ul|ol|table|header|footer|main|nav)$/.test(tag))flush();
}
walk(document.body,0);flush();
return JSON.stringify({url:location.href,title:document.title,count:n,text:out.join("\\n")});
}catch(e){return JSON.stringify({url:"",title:"",count:0,text:"",error:String(e)});}})()`;

const READ = (max) => `(function(){try{
var el=document.querySelector("main,article,[role=main]")||document.body;
var c=el.cloneNode(true);
c.querySelectorAll("script,style,nav,footer,aside,header,form,noscript,svg,iframe,button").forEach(function(x){x.remove();});
c.querySelectorAll("p,h1,h2,h3,h4,h5,h6,li,div,br,tr,td").forEach(function(x){x.appendChild(document.createTextNode(" "));});
var t=(c.textContent||"").replace(/\\s+/g," ").trim();
return JSON.stringify({title:document.title,text:t.slice(0,${max})});
}catch(e){return JSON.stringify({title:"",text:""});}})()`;

const unwrap = (r) => { try { if (!r || !r.ok) return null; const v = JSON.parse(r.value); return typeof v === "string" ? JSON.parse(v) : v; } catch (e) { return null; } };

/** Opens a page. Resolves true when it loaded. */
export async function open(url) {
  if (!available() || !allowed(url)) return false;
  const r = await mbOpen(url);
  return !!(r && r.ok);
}

/** Text snapshot of the open page: { url, title, count, text } or null. */
export async function snapshot() { return available() ? unwrap(await mbRun(SNAP)) : null; }

const q = (s) => JSON.stringify(String(s));
/** Clicks item @n from the last snapshot. */
export async function click(n) {
  if (!available()) return false;
  const r = unwrap(await mbRun(`(function(){var e=document.querySelector('[data-pxr="${Number(n) | 0}"]');if(!e)return JSON.stringify({ok:false});e.scrollIntoView();e.click();return JSON.stringify({ok:true});})()`));
  return !!(r && r.ok);
}
/** Types into field @n; enter=true also submits its form. */
export async function fill(n, text, enter = false) {
  if (!available()) return false;
  const r = unwrap(await mbRun(`(function(){var e=document.querySelector('[data-pxr="${Number(n) | 0}"]');if(!e)return JSON.stringify({ok:false});
var set=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),"value");if(set&&set.set)set.set.call(e,${q(text)});else e.value=${q(text)};
e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));
${enter ? 'if(e.form){if(e.form.requestSubmit)e.form.requestSubmit();else e.form.submit();}' : ""}
return JSON.stringify({ok:true});})()`));
  return !!(r && r.ok);
}

/** The main readable text of the open page. */
export async function pageText(max = 2500) { return available() ? unwrap(await mbRun(READ(max))) : null; }

/** Opens a page and returns { title, text, url } or null. */
export async function readPage(url, max = 2500) {
  if (!(await open(url))) return null;
  const t = await pageText(max);
  return t && t.text ? { title: t.title || "", text: t.text, url } : null;
}

// Web search through the mini browser (DuckDuckGo's plain page, then Bing). Returns [{ title, url }] without the blocked sites.
const LINKS = (sel) => `(function(){var o=[];document.querySelectorAll(${q(sel)}).forEach(function(a){var h=a.href||"";var m=h.match(/[?&]uddg=([^&]+)/);if(m){try{h=decodeURIComponent(m[1]);}catch(e){}}if(h&&/^https:/.test(h))o.push({title:(a.innerText||"").trim().slice(0,100),url:h});});return JSON.stringify(o.slice(0,12));})()`;
export async function searchWeb(query) {
  if (!available()) return [];
  const tries = [[`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, "a.result__a"], [`https://www.bing.com/search?q=${encodeURIComponent(query)}`, "li.b_algo h2 a"]];
  for (const [u, sel] of tries) {
    if (!(await open(u))) continue;
    const list = unwrap(await mbRun(LINKS(sel)));
    const ok = (Array.isArray(list) ? list : []).filter((x) => x.url && allowed(x.url) && !/duckduckgo\.com|bing\.com|microsoft\.com\/en-us\/bing/i.test(x.url));
    if (ok.length) return ok;
  }
  return [];
}

/** Downloads a file with the phone's own network stack, so websites cannot block it. Returns { bytes: Uint8Array, mime } or null. */
export async function fetchBytes(url, maxBytes = 8000000) {
  if (!available() || !allowed(url)) return null;
  const r = await mbFetch(url, maxBytes);
  return r && r.ok ? { bytes: r.bytes, mime: r.mime || "" } : null;
}

export const close = () => mbClose();

/**
 * Looks things up like a person with a browser would: searches the web for the queries, opens the best pages and reads them,
 * and reads any link the person pasted. Returns a block of text for the director ("" when nothing was found).
 */
export async function browseFor(queries, urls = [], { max = 2, perPage = 1400 } = {}) {
  if (!available()) return "";
  const pages = [], seen = new Set();
  const take = async (u) => {
    if (seen.has(u) || !allowed(u)) return;
    seen.add(u);
    const p = await readPage(u, perPage).catch(() => null);
    if (p) pages.push(p);
  };
  try {
    for (const u of (urls || []).slice(0, 2)) await take(u);
    if (queries && queries.length) {
      const results = await searchWeb(String(queries[0]).slice(0, 90));
      for (const r of results.slice(0, max + 2)) { if (pages.length >= max + (urls || []).slice(0, 2).length) break; await take(r.url); }
    }
  } catch (e) { /* no pages */ } finally { close(); }
  return pages.map((p) => `- ${p.title.slice(0, 80)} (${p.url.slice(0, 120)}): ${p.text}`).join("\n");
}
