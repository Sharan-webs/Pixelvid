# pixelX

Android app (WebView UI + native bridge) for the pixelX 3D video generator.

- `app/`            Android project (Kotlin). The UI lives in `app/src/main/assets`.
- `web-src/`        Source of the UI. To change it: `cd web-src && npm install && ./build-web.sh`
- `firestore.rules` Paste into Firebase, Firestore Database, Rules, then Publish.

Build the APK with GitHub Actions using `build.yml` (see the chat instructions).
Keys are never in this project: add the Gemini key in the admin website.

## pixelx55c: the AI brain
- `web-src/src/skills.json`  the skill library (36 skills). Edit or add skills here, no code changes needed.
- `web-src/src/brain.js`     how the AI thinks: a director step (understands, plans, picks skills) then a builder step (writes the scene).
- `web-src/src/audio.js`     procedural music (17 genres) and sound effects.
- `web-src/src/engine.js`    the 3D renderer and video encoder (cinematic grade, noise, terrain, scatter, glow, camera helpers).
