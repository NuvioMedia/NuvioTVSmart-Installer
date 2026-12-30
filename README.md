<div align="center">

  <img src="logo/nuvio_wordmark.png" alt="Nuvio" width="300" />

  <p>
    The desktop and mobile companion for installing Nuvio TV on Samsung Tizen, LG webOS, Amazon Vega OS and Hisense VIDAA.
    <br />
    Download, sign, install, update, launch, and remove the TV app from one place.
  </p>

[Website](https://nuvio.tv) · [Nuvio TV](https://github.com/NuvioMedia/NuvioTVSmart) · [Android TV](https://github.com/NuvioMedia/NuvioTV) · [Releases](https://github.com/NuvioMedia/NuvioTVSmart-Installer/releases) · [Support Nuvio](https://nuvio.tv/support)

</div>

## Get the installer

Download a packaged build from the [installer releases](https://github.com/NuvioMedia/NuvioTVSmart-Installer/releases):

- Windows installer (`NuvioTVSmart-Installer-Windows-<version>.exe`)
- macOS application
- Linux AppImage
- iOS/iPadOS app (`NuvioTVSmart-Installer-iOS-<version>.ipa`, unsigned)
- Android app (`NuvioTVSmart-Installer-Android-<version>.apk`)

Every [Nuvio TV release](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest) also carries the latest installer.

### Versions and updates

The installer has its own version, the `version` in `package.json`, independent of Nuvio TV. Raising it on `main` publishes that version: the `Release Installer` workflow builds every platform and creates the release with notes from the commits and pull requests since the previous version, as Nuvio TV does. Within the hour the files also replace the installer of the latest Nuvio TV release. A version is never rebuilt under the same number.

At start the installer checks the latest installer release and shows a banner when it is newer:

- Windows and Linux download it in the background and install it on restart, or at once with `Update`.
- Android opens the APK of the new version in the browser; open the download to install it over the current one.
- macOS and iOS open the release page. On iOS, AltStore and SideStore also offer the update from the source below.

### iPhone and iPad

The iOS app has the same screens and actions as the desktop installer. The phone must be on the same network as the TV. For Samsung, enter the phone IP as `Host PC IP`.

Add this source to AltStore or SideStore to install it and get updates:

```
https://github.com/NuvioMedia/NuvioTVSmart/releases/latest/download/NuvioTVSmart-Installer-AltStore.json
```

The IPA can also be sideloaded with any tool that signs it with your Apple ID. To build it on a Mac with Xcode and `xcodegen`, run `npm ci` and then `ios/build-ipa.sh <version> dist/NuvioTVSmart-Installer-iOS-<version>.ipa`.

#### Shortcuts and automatic Samsung updates

The iOS app adds three Shortcuts actions that run in the background without opening the app:

- `Check Samsung TV Connection` — reports whether the TV accepts the Developer Mode connection, its DUID, the installed Nuvio version and the saved certificate;
- `Check Nuvio Update` — compares the installed version with the latest stable release and installs nothing;
- `Update Nuvio TV` — installs the latest stable release with the saved certificate only when it is newer, using the same validation, signing and verification as `Install / Update`. Data and settings stay because it updates in place.

Each action takes an optional TV IP, saved once the TV answers. Without one, it uses the TV of the last successful Samsung action, from the app or from Shortcuts. Before the first automation:

1. The TV's `Host PC IP` must be the iPhone IP. Give the iPhone a fixed address: turn off rotating Private Wi-Fi Address for the network and reserve the IP in the router.
2. Run any Samsung action in the app once so iOS asks for Local Network access. Background actions cannot show that prompt.
3. An update must be signed with the author certificate the installed app was signed with. If Nuvio was installed from the desktop installer, copy its `samsung-certificates/duid-*.json` file into the app's folder in the Files app or Finder. It is imported on the next Samsung action.

For a Personal Automation, for example a daily Time of Day trigger, add `Update Nuvio TV` and choose `Run Immediately` (or `Allow Running When Locked`). Certificates stay readable while the iPhone is locked once it has been unlocked after a restart. Background actions normally get about 30 seconds; on iOS 27 and later the update asks for extended time and shows its progress. Only one installation runs at a time. A failed or interrupted update leaves the installed app in place and can simply run again.

Run the iOS tests with `xcodebuild test -project ios/NuvioTVInstaller.xcodeproj -scheme NuvioTVInstaller -destination 'platform=iOS Simulator,name=iPhone 17'` after `ios/sync-web.sh` and `xcodegen generate` in `ios/`. Set `TEST_RUNNER_NUVIO_TV_IP=<TV IP>` to also run the read-only checks against a real TV.

### Android

The Android app has the same screens and actions as the desktop installer. Install the APK on a phone or tablet on the same network as the TV. For Samsung, enter the phone IP as `Host PC IP`.

To build it, run `npm ci` and then `android/build-apk.sh <version> dist/NuvioTVSmart-Installer-Android-<version>.apk` (JDK 17 and the Android SDK). Release builds are signed with the key given in `NUVIO_ANDROID_KEYSTORE`, `NUVIO_ANDROID_KEYSTORE_PASSWORD`, `NUVIO_ANDROID_KEY_ALIAS` and `NUVIO_ANDROID_KEY_PASSWORD`; set `NUVIO_ANDROID_DEBUG_SIGNING=1` for a local test build.

The installer reads the release configuration from `installer.config.json`, downloads the matching `.wgt`, `.ipk`, `.vpkg` or VIDAA `.zip` asset from the Nuvio TV repository, and provides these actions (VIDAA uses the guided **Install Nuvio TV / Remove from TV** page):

- `Install / Update`
- `Launch`
- `Uninstall`

## Supported TVs

- **Hisense VIDAA** — stock VIDAA TVs with the TV Browser and the local installer interfaces described below. No root, DNS or router changes, and no developer partner access.
- **Amazon Fire TV Stick with Vega OS 2.0** — Fire TV Stick 4K Select (2025), Fire TV Stick HD (2nd Gen, 2026) and Fire TV Stick 4K (3rd Gen, 2026). Check **Settings → My Fire TV → About** and [Amazon's device list](https://developer.amazon.com/docs/vega/2.0/vega-release-notes). For Fire OS devices, including earlier Android-based Sticks, use [Nuvio for Android TV](https://github.com/NuvioMedia/NuvioTV).
- **Samsung Tizen 3+** — 2017 and newer; standalone WGT installation through Developer Mode. EngineFS/P2P and plugins start at Tizen 5.
- **LG webOS 3+** — 2016 and newer; installation through the official webOS Developer Mode tools. P2P and plugins start at webOS 5.

The Nuvio TV package uses the bundled local companion service where the TV platform supports it. No external torrent or streaming server is configured or required. The installer never permits a Samsung installation or update when the WGT does not contain the required local service.

## Languages

The interface follows the device language automatically on Windows, macOS, Linux, Android, iOS and iPadOS. The same 38 locales as Nuvio TV are included: English, Arabic, Bulgarian, Bengali, Bosnian, Czech, Danish, German, Greek, Spanish, Latin American Spanish, French, Hebrew, Hindi, Croatian, Hungarian, Indonesian, Italian, Japanese, Lithuanian, Dutch, Norwegian, Polish, Brazilian Portuguese, European Portuguese, Romanian, Russian, Slovak, Slovenian, Latin Serbian, Albanian, Swedish, Tamil, Turkish, Ukrainian, Vietnamese, Simplified Chinese and Traditional Chinese. Translators can edit `src/renderer/locales/*.json` and run `npm run build:locales`; `npm test` fails if a locale is missing a key or a placeholder.

## Use it

### Find the TV on the network

The magnifier next to `TV IP Address` searches the local network and lists the Samsung Tizen, LG webOS, Vega OS and VIDAA devices it finds. Pick one to fill the IP, then continue as usual (a VIDAA row opens its guided page, where the TV is also shown automatically after the UDP `36671` / TCP `36669` search).

- Windows, macOS and Android apps use SSDP and show each TV's name and model. A Samsung row also shows the TV's `Host PC IP`, so a mismatch with this device is visible before starting an install.
- The iOS app cannot send SSDP without Apple's multicast entitlement, which sideloaded builds do not carry, so it scans the phone's `/24` over TCP instead. The scan takes a few seconds, needs Local Network access (allow it when iOS asks), and can only list TVs in the same address block as the phone.
- The TV must be on and on the same network. Routers or access points that block multicast or isolate Wi-Fi clients can hide a TV; typing its IP manually always works.

### Hisense VIDAA

VIDAA has no supported LAN install API. The installer therefore guides one short page on the TV
itself while keeping everything else automatic:

1. Choose **VIDAA**, then **Simple Installation** for GitHub releases or **Custom Installation** for a local `.zip`.
   Pick this device’s network address and the package, then press **Install Nuvio TV**. The Installer
   verifies the package manifest and SHA-256 before serving it.
2. Open the displayed address in the TV's built-in browser. The TV page is in English. Press the
   single **Install Nuvio TV** button. The TV downloads the package from the Installer over the
   local network, verifies every file, writes it under `/APPS/nuvio-app/`, registers the local
   service for automatic start and adds the Nuvio tile. The Installer shows live progress. Existing
   `Appinfo.json` and `serviceinfo.json` keep their owner and group and are restored to mode `0664`
   so the stock launcher
   can still update the app list.
3. Restart the TV (power button → Restart, or unplug briefly). Open the **Nuvio** tile on the TV
   home screen. After this step the TV runs the app and its local service by itself; no computer,
   phone or external host is needed. Keep the TV connected to the network as the stock launcher
   requires an active network link.

VIDAA also appears in the multi-OS selector and in device discovery: the Installer sends the
VIDAA UDP discovery request to port 36671 and probes TCP 36669 on the local `/24`. A discovered
TV is shown in the VIDAA page, while installation still uses the Installer device's LAN address.
The Android emulator and iOS simulator builds exercise the native VIDAA package verifier and
local HTTP server with a real package.

The same page handles updates and **Remove from TV**. For an update, choose a newer release or a
local `NuvioTV-VIDAA-<version>.zip` in either installation mode, press **Install Nuvio TV**, then
complete the same TV Browser step and restart the TV. The app and its local service are replaced
together while app data and settings stay on `http://127.0.0.1:8810`; older versions remain under
`/APPS/nuvio-app/versions/` and a failed TV-side install restores the previous version. VIDAA has
no in-app self-update: **Settings → About → Check for updates** only checks GitHub and shows the
release notes with these instructions, without download or install controls. Removal restores the
TV registries to the entries that were not Nuvio's and deletes `/APPS/nuvio-app`. A restart is
required after every install, update or removal. See the
[Nuvio TV VIDAA updates guide](https://nuviomedia.github.io/NuvioTVSmart/vidaa-updates.html).

Remote launch is not exposed by VIDAA without the proprietary RemoteNow MQTT pairing (client
certificate plus PIN/token on port 36669); the Installer therefore stores no TV credentials and
adds no pairing step. After the restart the user opens the Nuvio tile on the TV. Installed-app logs
use a short-lived channel started from Nuvio's debug console: open **Nuvio → Settings → About →
Console debug → Share logs with Installer**, enter the TV IP and the 6-digit code shown on the TV
under **TV log code** in the VIDAA page, then press **Logs**. App warnings/errors, service logs and
the previous session stream live; **Stop & save** writes a redacted `.txt` file. In-app updates are
disabled on VIDAA because the TV loads the local service from `/APPS` at boot and VIDAA has no
supported self-update API: updates go through the Installer and take effect after a TV restart
(see [VIDAA updates](https://nuviomedia.github.io/NuvioTVSmart/vidaa-updates.html)).

The page and TV module stay on the selected home network for at most ten minutes and stop when
the dialog closes. Backups of the two TV registries are written under `/APPS/nuvio-app/backups`
before any change. These VIDAA interfaces are undocumented and may change with a firmware update;
the path is covered by local tests and has been tested on physical Hisense M2SE Pro and U7Q TVs in
issue #790; reports from more firmware versions remain welcome.

### Amazon Fire TV Stick · Vega OS

1. Update to Vega OS 2.0. On the same trusted network, open Nuvio TV Installer on Windows, macOS, Linux, Android, iPhone or iPad, select **Vega OS** and choose a GitHub version or a local ARMv7 `.vpkg`. The IP address is optional. If the release has no Vega package, use a local build.
2. Choose **Install**. If the Stick is ready, the installation starts at once. Otherwise a guided setup opens, without the Vega SDK:
   - sign in on Amazon's page with a free [Amazon developer account](https://developer.amazon.com/dashboard) whose registration is complete, and allow the request, which Amazon calls "Vega Authentication Test". The installer asks only for the Developer Mode permission and keeps the session in memory until the setup closes;
   - open the Developer Mode menu on the TV and type the six characters it shows. The installer turns on Developer Mode and the TV restarts;
   - set **Connection Mode** to TCP/IP on port 5555 on the TV. The installer finds the Stick on the `/24` of this device, installs Nuvio TV and opens it.

   Amazon limits each developer account to 20 devices. The sign-in uses Amazon's Vega CLI service, which is not a documented API and may change. If it stops working, follow Amazon's [Developer Mode setup](https://developer.amazon.com/docs/vega/latest/developer-mode.html) and [TCP/IP instructions](https://developer.amazon.com/docs/vega/2.0/vda-over-tcpip), then choose **Install** again. **Logs** exports the last 128 KiB of available Nuvio logs using Amazon loggingctl. Review the file before sharing it.
3. For updates, install the newer package over the existing app. Uninstalling first can erase local data. Disable network debugging after use. Never forward port 5555 to the internet.

In multi-OS mode, select **Vega OS**, choose a discovered Fire TV or open a local `.vpkg`, or select **VIDAA** to open its guided page. Check the platform and IP before launching or uninstalling.

After the first installation, enable **Install updates automatically** in Nuvio TV under **Settings → About** to download compatible interface updates while idle and apply them at the next launch. The app checks the GitHub digest and rolls back a failed startup. A change to the native player, engine or update loader requires a new ARMv7 `.vpkg`. Install it over the existing app. The UI ZIP is for the in-app updater only. Installing an older native version pauses automatic updates on builds with this protection. See [Vega updates](https://github.com/NuvioMedia/NuvioTVSmart/blob/main/docs/vega-updates.md).

The Installer connects directly to VDA without a desktop SDK, checks the GitHub asset digest, transfers the package to a temporary path and uses the system package manager. Local files must come from a trusted source. The transport requires a VDA endpoint accepting direct connections. If authorization is required, use [Amazon's SDK](https://developer.amazon.com/docs/vega/2.0/run-apps).

For unattended native package updates on a trusted LAN, schedule this command on a computer that can reach the Stick when it is idle. It compares the installed package version with the GitHub release and skips equal or newer versions. The computer and VDA must be available at the scheduled time.

```sh
node src/cli.js vega update --ip 192.168.1.50
```

### Samsung Tizen

Before using the installer:

1. Open `Apps` on the TV.
2. Press `12345` on the remote.
3. Enable `Developer Mode`.
4. Enter the computer IP as `Host PC IP`.
5. Restart the TV.

The installer first attempts the direct Samsung Developer Mode connection. If that is unavailable, it uses `sdb` when it is installed on the computer; the `tizen` CLI can be used as a later fallback for compatible setups.

`sdb` and the `tizen` CLI come with Tizen Studio. The installer finds them on `PATH` or in the default SDK location `~/tizen-studio`, so no `PATH` change is needed. On macOS the Tizen Studio download is a `.bin` file that Finder opens in TextEdit instead of running it; start it from the terminal:

```bash
cd ~/Downloads
chmod +x web-*Tizen_Studio_*macos-64.bin
xattr -d com.apple.quarantine web-*Tizen_Studio_*macos-64.bin  # "No such xattr" only means the file was not quarantined
./web-*Tizen_Studio_*macos-64.bin
```

Installers: [download.tizen.org/sdk/Installer](https://download.tizen.org/sdk/Installer/). On Apple silicon, `sdb` is an Intel binary, so run `softwareupdate --install-rosetta` once.

For every Samsung install or update, the installer:

1. downloads the selected WGT;
2. verifies `config.xml`, the declared Tizen version, and the local EngineFS and Plugin Web Services;
3. reads or creates the Samsung certificate for the TV DUID;
4. registers that certificate on the TV, which Tizen 4.0 and older sets require before an install (the same step as *Permit to install applications* in Tizen Studio);
5. signs the WGT locally;
6. uploads and installs it with `vd_appinstall`.

Signing uses Samsung's certificate authorities, cached from the Samsung Tizen certificate extension and refreshed when Samsung publishes a new one. If that download is blocked or arrives damaged (antivirus web scanning, proxies), the installer signs with the same authorities bundled in the app instead of failing the install.

The package is rejected before signing if any of these service requirements is missing:

- `http://tizen.org/feature/web.service` in `config.xml`;
- `main.js`, containing the service enablement flags;
- `services/tizen/enginefs-service.js`;
- `services/tizen/runtime/media-http.cjs`;
- `services/tizen/runtime/tx3g-subtitle-parser.cjs`;
- `services/tizen/runtime/tx3g-subtitle-service.cjs`;
- `services/tizen/runtime/embedded-text-subtitle-parser.cjs`;
- a `tizen:service` entry pointing to `services/tizen/enginefs-service.js`;
- when PluginService is enabled, `services/tizen/plugin-service.js` and its declared `tizen:service` entry;
- `services/plugin-http.cjs`, loaded by `services/tizen/plugin-service.js` through its canonical relative path;
- the inline `wrt:service` module bridge in `index.html`.

The installer also verifies that EngineFS listens on port `2710` and PluginService on port `2711`. Alternate or fallback service ports are rejected.

EngineFS and PluginService are independent Web Services packaged in the same WGT. The installer accepts the single current Tizen package layout: the external `services/plugin-http.cjs` helper and the inline Samsung `wrt:service` import. Older bundled or external-bridge layouts are rejected so they cannot be installed accidentally.

#### Automatic updates and downgrades

Tizen packages with the new updater (`update.json` `minShell` 2) show the Android TV update banner and can install updates from the TV. If the TV still has the current version, installing this package manually with Nuvio TV Installer is required once to activate in-app updates. Future ordinary releases install from the TV banner; automatic installs stay optional and off by default in `Settings > About`. The installer is needed again only for structural updates or downgrades.

Before installing an older version, turn off automatic updates in Nuvio TV (`Settings > About > Install updates automatically`) and tick the downgrade confirmation in the installer. The installer blocks unconfirmed downgrades. On packages with the new updater, the first start after installing an older package also pauses automatic updates automatically.

The installer does not bypass Samsung certificate or platform checks. A Samsung certificate error such as `118012` means that the TV rejected the signed package; the installer can retry identities previously saved for that TV DUID, but it does not replace the certificate with an unrelated identity or use an unsupported wrapper. Identities saved by earlier installer builds carry no TV device profile, so on a set up to Tizen 4.0 the installer replaces them with a new certificate and registers it before the install.

### LG webOS

Before using the installer:

1. Install and open the `Developer Mode` app on the TV.
2. Enable `Developer Mode`.
3. Enable `Key Server`.
4. Copy the passphrase shown by the Developer Mode app.
5. Select `LG TV` in the installer, enter the TV IP and passphrase, then press `Install / Update`.

Leave **LG webOS · UI** on **Auto** to select the graphics resolution from the TV's UHD capability. HD and Full HD sets use **1280 × 720** and UHD sets use **1920 × 1080**. This changes the app interface only. If detection fails, select the resolution manually or pass `--lg-resolution 720` or `--lg-resolution 1080` on the command line. The installer stops if the release lacks the matching package. A local IPK uses the resolution built into that file.

The device name is optional. The installer creates or updates a local webOS device profile and uses the official commands provided by `@webos-tools/cli`:

```text
ares-setup-device
ares-novacom --getkey
ares-install
ares-launch
```

If a usable profile already exists, the installer can reuse it. Entering a new IP for an existing device name updates that profile before installation.

LG Developer Mode sessions last 1000 hours (about 41 days). When a session expires, the TV removes the apps installed through Developer Mode. The installer therefore refreshes the session whenever it installs or updates Nuvio TV, without opening the Developer Mode app: it reads the session token from the TV and resets the timer on LG's session endpoint. Saved LG devices show the remaining time next to the device name, and each one has a `Reset timer` button. The reset also works while the TV is off, because it uses the saved token and LG's server instead of connecting to the TV. The token is stored next to the webOS device profiles; keep it private and keep the TV connected to the network so it can sync its Developer Mode state.

Developer Mode is still temporary: no supported method makes it permanent without rooting the TV. For permanent installation, the TV must be rooted and apps installed through the Homebrew Channel.

### App logs

The `Logs` button records Nuvio's console messages and JavaScript exceptions from the TV into the installer log, saves them to a `.txt` file, and the log panel can copy everything to the clipboard on desktop and mobile.

- On Samsung, it starts Nuvio in debug mode and attaches to the remote inspector port.
- On LG, it attaches to the running app through the TV's Web Inspector on port 9998, starting Nuvio first if needed. Developer Mode must be active and the phone or computer must be on the same network as the TV.
- On VIDAA, it connects to the temporary log-sharing channel opened in Nuvio under **Settings → About → Console debug**. Enter the TV IP and the 6-digit code shown on the TV; app, service and previous-session logs stream live without root, DevKit, MQTT pairing or TV credentials.

## Command line

The same install logic is available as a headless, script-friendly CLI on Windows, macOS and Linux (including servers without a display). It needs Node.js 18.17 or newer. Every Nuvio TV release ships it as `NuvioTVSmart-Installer-CLI.tgz`:

```bash
npx --yes --package=https://github.com/NuvioMedia/NuvioTVSmart/releases/latest/download/NuvioTVSmart-Installer-CLI.tgz nuvio-tv-installer samsung install --ip 192.168.0.15
npx --yes --package=https://github.com/NuvioMedia/NuvioTVSmart/releases/latest/download/NuvioTVSmart-Installer-CLI.tgz nuvio-tv-installer lg install --ip 192.168.0.13 --device-name lg --passphrase ABC123
```

To install it once instead: `npm install -g <that .tgz URL or file>`, then run `nuvio-tv-installer ...`. The latest source also works directly: `npx github:NuvioMedia/NuvioTVSmart-Installer ...`.

Commands:

```text
nuvio-tv-installer <samsung|lg> <install|update|launch|uninstall> --ip <TV IP> [options]
nuvio-tv-installer <samsung|lg> releases
```

`install` always (re)installs. `update` checks the version on the TV first and installs only when the selected release is newer or the app is missing, so it is safe to run on a schedule. Useful options: `--release <tag>` (default: latest), `--file <path>` for a local `.wgt`/`.ipk`/`.vpkg` (`install` only), `--json` for one JSON object per log line. Run with `--help` for the full list. The exit code is `0` on success and `1` on failure.

From a clone: `npm ci --omit=dev`, then `npm run cli -- samsung install --ip ...`. The packaged desktop app on macOS and Linux can run it too, for example `ELECTRON_RUN_AS_NODE=1 "Nuvio TV Installer.app/Contents/MacOS/Nuvio TV Installer" "Nuvio TV Installer.app/Contents/Resources/app.asar/src/cli.js" --help`.

The CLI uses the same data folder as the desktop app (downloaded packages, Samsung certificates), so a TV already set up in the app works straight away. Set `NUVIO_INSTALLER_DATA_DIR` to use another folder.

Samsung certificate: the first install on a new TV creates a certificate through a Samsung account sign-in. The CLI prints the sign-in URL; open it in a browser on the same computer, because Samsung redirects to `http://localhost:4794`. On a headless machine, forward the port first (for example `ssh -L 4794:localhost:4794 <server>`) and open the URL on your own computer. After that, the saved certificate is reused and installs and updates run without any interaction. To skip the sign-in, pass an existing certificate with `--author-cert`, `--distributor-cert` and `--cert-password` (or `NUVIO_CERT_PASSWORD`), or a Tizen Studio profile with `--cert-profile`.

## TV package contract

The GitHub release workflow publishes the installer input packages together:

- `package:tizen` creates the unsigned WGT used by development and this installer;
- `package:vega` creates `NuvioTV-Vega-armv7-<version>.vpkg` for Fire TV when Vega packaging is enabled;
- `package:webos` creates the installable LG IPK;
- `package:vidaa:zip` creates `NuvioTV-VIDAA-<version>.zip` for VIDAA;
- `package:tizen:store` is a separate Samsung Seller Office build that requires an official Tizen security profile.

The unsigned Samsung WGT is intentional: the installer must sign it locally with the author certificate associated with the target TV DUID. Do not replace it with a Store-signed package. Keeping the installer WGT separate preserves both local Developer Mode installation and the Store publication flow.

There is one direct-install WGT contract for Samsung: the unsigned output of `package:tizen`. The separate `package:tizen:store` output is only for Seller Office and is not an installer input.

For Samsung P2P playback, the WGT generated by the Nuvio TV repository must be built with the local EngineFS service included. The installer validates this contract before it creates a certificate or attempts installation.

## Build from source

```bash
git clone https://github.com/NuvioMedia/NuvioTVSmart-Installer.git
cd NuvioTVSmart-Installer
npm install
npm start
```

Run the available checks with:

```bash
npm test
```

Build standalone desktop packages with:

```bash
npm run dist:win
npm run dist:mac
npm run dist:linux
```

The TV packages themselves are built in the [Nuvio TV repository](https://github.com/NuvioMedia/NuvioTVSmart):

```bash
npm install
npm run build
npm run package:tizen
npm run package:webos
```

The Nuvio TV build reads runtime values from its local `local.properties`; credentials and private runtime configuration must not be committed. Store packaging uses the separate `package:tizen:store` command and does not change the WGT contract consumed by this installer.

## Configuration

The default `installer.config.json` points to the Nuvio TV release assets:

```json
{
  "githubRepo": "NuvioMedia/NuvioTVSmart",
  "installerRepo": "NuvioMedia/NuvioTVSmart-Installer",
  "webos": {
    "appId": "space.nuvio.webos",
    "assetPattern": "^NuvioTV-webOS-v?[0-9]+[.][0-9]+[.][0-9]+\\.ipk$",
    "fullHdAssetPattern": "^NuvioTV-webOS-FullHD-v?[0-9]+[.][0-9]+[.][0-9]+\\.ipk$"
  },
  "tizen": {
    "appId": "NuvioTV001.NuvioTV",
    "packageId": "NuvioTV001",
    "appIds": [
      "NuvioTV001.NuvioTV",
      "NuvioTV001",
      "NuvioTV001.Nuvio",
      "Nuvio",
      "NuvioTV.NuvioTV",
      "NuvioTV"
    ],
    "assetPattern": "\\.wgt$"
  },
  "vega": {
    "appId": "com.nuvio.tv",
    "assetPattern": "^NuvioTV-Vega-armv7-v?\\d+\\.\\d+\\.\\d+\\.vpkg$"
  }
}
```

## Security and distribution

Samsung certificates are stored in the application data directory and are keyed by TV DUID. Back up that directory: losing the author certificate used by an installed app can prevent in-place updates.

For public desktop distribution, code-signing the Windows executable and macOS application is recommended. Electron and the bundled webOS CLI contain transitive dependencies, so clean reproducible builds and dependency updates also help reduce antivirus false positives.

## License

[GNU General Public License v3.0](./LICENSE)
