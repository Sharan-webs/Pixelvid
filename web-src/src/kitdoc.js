// kitdoc.js: the reference the director reads to know what the motion engine can draw.
// It describes fields and meanings. It deliberately contains no sample content.

export const STORYBOARD_DOC = `STORYBOARD FORMAT (for renderStyle "motion2d")
A storyboard is JSON data. The engine draws it as flat, clean motion graphics. You never write drawing code.

storyboard = {
  title: text,
  orientation: "landscape" | "portrait" | "square",
  duration: seconds (the total length),
  palette: { bg, bg2, ink, mute, accent, accent2 }  // six #rrggbb colours. ink = main text, mute = softer text, accent and accent2 = highlights
  music: { mood: "calm"|"cinematic"|"epic"|"dark"|"happy"|"mystery"|"none", volume: 0..1, search?: text },   // search (optional): 1 to 4 plain words such as "calm piano" or "upbeat electronic"; the app then looks for real free-licence music online (Creative Commons, credited in the reply) and uses it instead of the built-in tune. Use it only when the person asks for real music, a genre or an instrument. Never a song title, artist or band.
  progress: true | false,           // thin progress bar at the bottom
  voice: { enabled: true | false, voice: "female"|"male", name?: one of the voice names below, lang: "en" (the language code of the narration, for example en, hi, es, fr, ta), style: text (how it should sound, for example warm and clear) },   // optional spoken narration
  look: { grade: "none"|"warm"|"cool"|"noir"|"film", grain: 0..1 },   // optional film look for cinematic work: colour grade and film grain
  scenes: [ scene, ... ]
}

scene = {
  start: seconds,                   // scenes are contiguous: a scene ends where the next one starts, the last ends at duration
  transition: "fade"|"slide"|"zoom"|"wipe"|"cut",   // how this scene comes in
  bg: { kind, c1?, c2? },           // kind: solid, gradient, sky, dusk, night, ocean, grid, paper. c1 = top colour, c2 = bottom colour (optional #rrggbb)
  backdrop: [ ... ],                // optional artwork behind the text, see below
  anchor: "top" | "center" | "bottom",   // where the text column sits vertically
  align: "left" | "center",
  width: "narrow" | "auto" | "wide",
  layers: [ layer, ... ],           // stacked from top to bottom, up to 9
  narration?: text,                 // what the voice says during this scene (only when voice.enabled), see NARRATION
  custom?: text                     // optional: a short canvas drawing snippet for something no part covers (see CUSTOM)
}

BACKDROP ITEMS
{ type: "illustration", name, pos: "bottom"|"right"|"left"|"center"|"full", scale?: 0.4..1.5, tint?: #rrggbb }
  names: skyline (city at night with lit windows), factory (chimneys with smoke), waves (sea with floating litter), mountains, forest, sun, clouds, earth (turning globe), windmills, solar (solar panels), road (road with cars)
{ type: "particles", kind: "smoke"|"dust"|"rain"|"snow"|"bubbles"|"embers"|"stars", density?: 0.1..2, color?: #rrggbb }
Artwork at "bottom" takes the lower half of the frame, so keep the text column in the upper half. Artwork at "right" or "left" takes that side in landscape (the text moves to the other side). In portrait, "right" and "left" fall to the bottom.

LAYERS (every layer may also have: delay seconds after the scene starts, anim: "rise"|"fade"|"pop"|"slide"|"none", color: ink|mute|accent|accent2|bad|good|#rrggbb)
{ type: "title", text, sub?, size?: "xl"|"l"|"m" }                         big heading with an optional line under it
{ type: "text", text, size?: "s"|"m"|"l"|"xl", weight?: 300..900 }          a paragraph or a statement
{ type: "bullets", items: [text], mark?: "dot"|"check"|"cross"|"arrow"|"num"|<icon name> }   up to 8 short lines, revealed one by one
{ type: "stat", value: number or text, prefix?, suffix?, label?, count?: true }   one big number that counts up, with a caption
{ type: "chips", items: [text] }                                           small pills for tags or categories
{ type: "bars", items: [{label, value, tone?: "good"|"bad"}], unit?, max? }  horizontal bars that grow, up to 7
{ type: "columns", items: [{label, value, tone?}], unit?, max? }             vertical bars, up to 7
{ type: "line", labels: [text], series: [{name, values: [number]}] }          a line chart that draws itself, up to 3 series
{ type: "donut", items: [{label, value}], center?: text, sub?: text }         shares of a whole, up to 6
{ type: "steps", items: [{title, text?, icon?}] }                          a process as cards, up to 5
{ type: "compare", left: {title, items: [text], tone?: "bad"|"good"|"neutral"}, right: {...} }   two panels, such as before and after or myth and fact
{ type: "quote", text, who? }
{ type: "photo", query, caption? }   // a real picture found on the web (free-licence only; the author is credited on screen automatically). query is 1 to 4 plain English words naming a THING, PLACE, ANIMAL or OBJECT, for example "wind turbines", "coral reef", "Eiffel Tower". Never a named living person, never a private person, never a logo or brand. Use at most one per scene and at most 5 per video, only when the person asks for real pictures or the topic is a real place, animal, landmark or object that a photo shows better than an illustration. If nothing is found the scene simply goes without it, so the scene must also work without it.
{ type: "timeline", items: [{label, text?}] }                              up to 6 dated or ordered points
{ type: "icons", items: [{icon, label}] }                                  up to 5 round icon badges with captions
{ type: "spacer", h: 0..30 }
Icon names: ${"dot check cross arrow drop leaf sun cloud car tree bolt heart globe shield gear bulb book clock star warning people chart recycle factory home wind money question"}

VOICE NAMES (optional, pick the one whose manner suits the subject): Sulafat warm, Achernar soft, Vindemiatrix gentle, Sadaltager knowledgeable, Charon informative, Rasalgethi informative, Iapetus clear, Erinome clear, Aoede breezy, Zephyr bright, Puck upbeat, Laomedeia upbeat, Leda youthful, Sadachbia lively, Fenrir excitable, Kore firm, Orus firm, Alnilam firm, Schedar even, Gacrux mature, Achird friendly, Callirrhoe easy-going, Algieba smooth, Despina smooth. If you do not choose, the app uses a warm default.

NARRATION (spoken voice-over)
When voice.enabled is true, every scene that needs explaining carries a narration. The voice starts about 0.4 seconds after the scene begins and reads at about 2.4 words per second, so words / 2.4 must be less than the scene length minus 0.7 seconds. Write for the ear: short sentences, plain words, numbers said naturally. Explain and add context; never just read the on-screen text out. Write it in the person's language and put the language code in voice.lang. The narration is ONLY words a person would say to the viewer about the topic. Never put the person's instructions, the video length, orientation, voice or style settings, scene numbers, stage directions or anything about how to make the video into a narration. voice.style is two words at most, for example warm calm.

CUSTOM (rare, power use)
A scene may carry "custom": a few lines of plain Canvas 2D code, drawn behind the text (text is always on top). Available names: ctx, W, H (frame size), t (seconds since the scene started), u (one percent of the short side), pal (the palette). Only plain drawing calls and Math. Nothing else is allowed, and if it errors it is silently dropped. Use it only when no illustration or layer can show the idea, and keep it under 25 lines.

STILL IMAGES: for a picture instead of a video, make one scene about 6 seconds long and set "still": true. Everything is drawn fully visible.`;
