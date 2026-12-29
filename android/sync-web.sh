#!/bin/sh
# Copies the desktop installer UI verbatim (same HTML/CSS/JS/logos/config), the shared phone
# layout (ios/web/ios.css), the bundled signing/certificate code and the fallback Samsung
# certificate authorities into the APK assets.
set -e
cd "$(dirname "$0")"
ROOT=..
ASSETS=app/src/main/assets
WEB=$ASSETS/web
rm -rf "$WEB/app" && mkdir -p "$WEB/app/src/renderer" "$WEB/app/logo"
cp -R "$ROOT"/src/vidaa-probe "$ROOT"/src/vidaa-install "$WEB"/app/
cp "$ROOT"/src/renderer/vidaa-lab.js "$ROOT"/src/renderer/vidaa-install.js "$ROOT"/src/renderer/index.html "$ROOT"/src/renderer/styles.css "$ROOT"/src/renderer/vega-setup.js "$ROOT"/src/renderer/renderer.js "$ROOT"/src/renderer/i18n.js "$ROOT"/src/renderer/i18n-data.js "$WEB/app/src/renderer/"
cp "$ROOT"/logo/* "$WEB/app/logo/"
cp "$ROOT"/installer.config.json "$WEB/"
cp "$ROOT"/ios/web/ios.css "$WEB/mobile.css"
[ -x "$ROOT"/ios/core/node_modules/.bin/esbuild ] || (cd "$ROOT"/ios/core && npm ci --no-audit --no-fund)
"$ROOT"/ios/core/build.sh
cp "$ROOT"/ios/web/nuvio-core.js "$WEB/nuvio-core.js"
rm -rf "$ASSETS/samsung-certificate-authorities"
mkdir -p "$ASSETS/samsung-certificate-authorities"
cp "$ROOT"/src/samsung-certificate-authorities/* "$ASSETS/samsung-certificate-authorities/"
