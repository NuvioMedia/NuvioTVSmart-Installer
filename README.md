<div align="center">

  <img src="logo/nuvio_wordmark.png" alt="Nuvio" width="300" />

  <p>
    The desktop and mobile companion for installing Nuvio TV Smart on Samsung Tizen, LG webOS, Amazon Vega OS and Hisense VIDAA.
    <br />
    Download, sign, install, update, launch, and remove the TV app from one place.
  </p>

[Website](https://nuvio.tv) · [Nuvio TV Smart](https://github.com/NuvioMedia/NuvioTVSmart) · [Nuvio TV](https://github.com/NuvioMedia/NuvioTV) · [GitHub releases](https://github.com/NuvioMedia/NuvioTVSmart-Installer/releases/latest) · [Support Nuvio](https://nuvio.tv/support)

</div>

## Get Nuvio TV Installer

- [Windows installer](https://github.com/NuvioMedia/NuvioTVSmart-Installer/releases/latest)
- [macOS app](https://github.com/NuvioMedia/NuvioTVSmart-Installer/releases/latest) for Apple silicon and Intel
- [Linux AppImage](https://github.com/NuvioMedia/NuvioTVSmart-Installer/releases/latest)
- [Android APK](https://github.com/NuvioMedia/NuvioTVSmart-Installer/releases/latest) for phones and tablets
- iPhone and iPad: [unsigned IPA](https://github.com/NuvioMedia/NuvioTVSmart-Installer/releases/latest) or [AltStore/SideStore source](https://github.com/NuvioMedia/NuvioTVSmart/releases/latest/download/NuvioTVSmart-Installer-AltStore.json)

## Use it

Connect the computer or phone to the same network as the TV, open Nuvio TV Installer, and choose the TV. The magnifier next to **TV IP Address** searches the network. If a TV is not listed, type its IP address.

### Samsung Tizen

Works with Tizen 3 (2017) and later.

1. On the TV, open **Apps** and press `12345` on the remote.
2. Turn on **Developer Mode**, enter the IP address of your computer or phone as **Host PC IP**, and restart the TV.
3. Press **Install / Update**. The first time, sign in with a Samsung account to create the certificate that signs the app.

The certificate is saved for each TV. Back up the `samsung-certificates` folder: without the certificate that signed the installed app, it may not be possible to update it in place. Error `118012` means the TV rejected the signed package.

### LG webOS

Works with webOS 3 (2016) and later.

1. On the TV, install the **Developer Mode** app and sign in with an LG developer account.
2. Turn on **Developer Mode** and **Key Server**.
3. Choose **LG TV**, enter the IP address and passphrase, and press **Install / Update**.

Leave **LG webOS · UI** on **Auto** to get the package that matches the TV resolution. A Developer Mode session lasts 1000 hours, then the TV removes the app. The installer renews it at every install, and **Reset timer** renews it at any time.

### Amazon Vega OS

Works with Fire TV Stick 4K Select (2025), HD (2nd Gen, 2026), and 4K (3rd Gen, 2026) on Vega OS 2.0. Sticks with Fire OS use [Nuvio TV](https://github.com/NuvioMedia/NuvioTV).

1. Choose **Vega OS** and press **Install**.
2. If Developer Mode is off, follow the guided setup: sign in with a free [Amazon developer account](https://developer.amazon.com/dashboard), type the code shown on the TV, and set **Connection Mode** to TCP/IP on port 5555.

Update over the existing app, because uninstalling can erase its data. Turn off network debugging after use, and never forward port 5555 to the internet.

### Hisense VIDAA

No root, DNS, or router change is needed.

1. Choose **VIDAA**, then the release or a local `.zip`, and press **Install Nuvio TV**.
2. Open the address shown in the TV's browser and press **Install Nuvio TV** there.
3. Restart the TV and open the **Nuvio** tile.

Use the same page to repair, update, or remove the app. If Nuvio shows error 102 or its tile is missing after a restart, install again with the latest Nuvio TV Installer. If that does not help, press **Run TV diagnostics** on the TV page and open an issue with the TV model, firmware, and log.

VIDAA has no official install interface, so a firmware update can break this method.

### Logs

**Logs** records the app messages and saves them to a file. Check the file before you share it. On VIDAA, first open **Settings → About → Console debug → Share logs with Installer** in Nuvio and enter the code it shows. If the installer cannot reach the TV, press **Receive from the TV** instead.

### Updates

At startup the installer checks for a newer version of itself. Windows and Linux install it directly, Android downloads the APK, and macOS and iOS open the release page.

### Shortcuts on iPhone and iPad

The iOS app adds the actions `Check Samsung TV Connection`, `Check Nuvio Update`, and `Update Nuvio TV`, which can run in a Personal Automation. The TV must have the iPhone address as **Host PC IP**, so give the iPhone a fixed one. Run a Samsung action in the app once first, so that iOS asks for Local Network access.

## Command line

The same installer runs without a window on Windows, macOS, and Linux, with Node.js 18.17 or later:

```bash
npm install -g https://github.com/NuvioMedia/NuvioTVSmart/releases/latest/download/NuvioTVSmart-Installer-CLI.tgz
nuvio-tv-installer samsung install --ip 192.168.0.15
nuvio-tv-installer lg install --ip 192.168.0.13 --device-name lg --passphrase ABC123
nuvio-tv-installer vega update --ip 192.168.0.20
```

`update` installs only when the release is newer, so it is safe to schedule. Run `nuvio-tv-installer --help` for every command and option.

## Build from source

```bash
git clone https://github.com/NuvioMedia/NuvioTVSmart-Installer.git
cd NuvioTVSmart-Installer
npm install
npm start
```

Nuvio TV Installer is built with Electron and JavaScript, with native iOS and Android apps. Development requires Node.js and npm.

### Desktop packages

```bash
npm run dist:win
npm run dist:mac
npm run dist:linux
```

### Mobile apps

```bash
npm ci
ios/build-ipa.sh <version> dist/NuvioTVSmart-Installer-iOS-<version>.ipa          # Xcode and xcodegen
android/build-apk.sh <version> dist/NuvioTVSmart-Installer-Android-<version>.apk  # JDK 17 and the Android SDK
```

Set `NUVIO_ANDROID_DEBUG_SIGNING=1` for a local Android build.

### Checks

```bash
npm test
```

Translations are in `src/renderer/locales/`. Run `npm run build:locales` after you edit them. The TV packages are built in [Nuvio TV Smart](https://github.com/NuvioMedia/NuvioTVSmart), and `installer.config.json` sets which release files the installer uses. Raising the version in `package.json` on `main` publishes a new release.

## License

[GNU General Public License v3.0](./LICENSE)
