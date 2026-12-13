# pixelX

Android app (WebView UI + native bridge) for the pixelX 3D video generator.

- `app/`            Android project (Kotlin). The UI lives in `app/src/main/assets`.
- `web-src/`        Source of the UI. To change it: `cd web-src && npm install && ./build-web.sh`
- `firestore.rules` Paste into Firebase, Firestore Database, Rules, then Publish.

Build the APK with GitHub Actions using `build.yml` (see the chat instructions).
Keys are never in this project: add the Mistral and Cerebras keys in the admin website.
