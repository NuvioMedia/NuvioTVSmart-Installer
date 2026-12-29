#!/bin/sh
# Copies the desktop installer UI verbatim (same HTML/CSS/JS/logos/config), the app icon,
# bundles the desktop signing/certificate code for the iOS WebView, and ships the fallback
# Samsung certificate authorities.
set -e
cd "$(dirname "$0")"
ROOT=..
rm -rf web/app && mkdir -p web/app/src/renderer web/app/logo
cp -R "$ROOT"/src/vidaa-probe "$ROOT"/src/vidaa-install web/app/
cp "$ROOT"/src/renderer/vidaa-lab.js "$ROOT"/src/renderer/vidaa-install.js "$ROOT"/src/renderer/index.html "$ROOT"/src/renderer/styles.css "$ROOT"/src/renderer/vega-setup.js "$ROOT"/src/renderer/renderer.js "$ROOT"/src/renderer/i18n.js "$ROOT"/src/renderer/i18n-data.js web/app/src/renderer/
cp "$ROOT"/logo/* web/app/logo/
cp "$ROOT"/installer.config.json web/
rm -rf web/samsung-certificate-authorities && mkdir -p web/samsung-certificate-authorities
cp "$ROOT"/src/samsung-certificate-authorities/* web/samsung-certificate-authorities/
sips -s format png -z 1024 1024 "$ROOT"/build/icon.png --out Sources/Assets.xcassets/AppIcon.appiconset/icon.png >/dev/null
[ -x core/node_modules/.bin/esbuild ] || (cd core && npm ci --no-audit --no-fund)
core/build.sh
