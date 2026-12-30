# VIDAA browser diagnostics

Choose VIDAA, select either installation mode and press Diagnostics. Results appear in the installation log.

For the optional preview, build Smart with its VIDAA lab target, then run the following in the Installer checkout.

```sh
node scripts/stage-vidaa-preview.mjs ../NuvioTVSmart-vidaa/vidaa/dist/web
npm test
node scripts/test-vidaa-ui.cjs
node scripts/test-vidaa-preview.cjs
```

The two browser checks need playwright-core 1.50.1 and matching Chromium. Set NODE_PATH
if Playwright is installed outside this checkout. Only stage trusted local builds.
The generated src/vidaa-probe/smart directory is ignored. Use the normal desktop and
mobile build scripts after staging. Without staging only the short browser tests appear.

The session serves public fixtures for ten minutes on one selected private IPv4 interface.
Use a trusted LAN and one TV tab. The public page polls for nine navigation and playback
commands originating from the Installer UI. Keys expire after 1.8 seconds. They affect
only the demo page. The session has no TV pairing or authenticated device identity.
Another LAN client can consume pending keys or inject diagnostic result codes. Treat
results as tester feedback and check the visible picture separately. There is no remote
package installation, app management or automatic upload of reports.

The demo exercises the real Smart UI with synthetic catalog responses and local media.
Playback is verified in Chromium for VP9. Decoder support and remote handling must also
be tested on individual TVs. Do not use any account credentials.
