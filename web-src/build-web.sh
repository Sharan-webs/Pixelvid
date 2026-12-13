#!/bin/bash
# Rebuilds the app's web UI into app/src/main/assets (needs Node.js). Run: npm install && ./build-web.sh
set -e
cd "$(dirname "$0")"
cp public/index.html ../app/src/main/assets/index.html
mkdir -p ../app/src/main/assets/css ../app/src/main/assets/js
cp public/css/app.css ../app/src/main/assets/css/app.css
npx esbuild src/main.js --bundle --minify --format=iife --target=chrome100 --outfile=../app/src/main/assets/js/app.bundle.js
