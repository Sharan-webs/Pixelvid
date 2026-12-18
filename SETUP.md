# pixelX

Android app (WebView UI + native bridge) for the pixelX 3D video generator.

- `app/`            Android project (Kotlin). The UI lives in `app/src/main/assets`.
- `web-src/`        Source of the UI. To change it: `cd web-src && npm install && ./build-web.sh`
- `firestore.rules` Paste into Firebase, Firestore Database, Rules, then Publish.

Build the APK with GitHub Actions using `build.yml` (see the chat instructions).
Keys are never in this project: add the Gemini key in the admin website.

## How the AI works (brain)
- `web-src/src/brain.js`: the director. Plans like a creative director, obeys the person's instructions first, checks length, orientation, slide count and exact wording in plain code, repairs once.
- `web-src/src/skills.js`: the skills it thinks with (story, design, motion, layout, palettes, beats, data, type, sound). Edit these to change its taste.
- `web-src/src/kit.js` + `kitdraw.js`: the 2D motion engine. The AI writes a storyboard (data), the engine draws it.
- `web-src/src/kitdoc.js`: the reference that tells the AI what the engine can draw.
- Several skills are distilled from HeyGen's open source HyperFrames (Apache-2.0).

## Settings screen
Menu (three bars) -> gear next to the username. Username (2 changes per month), My credits (live used/limit from the admin Credit management), Refresh app, Delete chat history, Contact admin (Instagram @_sharan.in).
Deleting chats needs the updated `firestore.rules` (chats may be deleted). Publish them in Firebase once.

## Optional: render server
See the separate `pixelx-render-server` package (Node 22 + FFmpeg) for server-side MP4 rendering.
