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

1. Connect the computer or phone to the same network as the TV.
2. Open Nuvio TV Installer and choose Samsung Tizen, LG webOS, Vega OS, or VIDAA.
3. Follow the steps for your TV in the [installer guide](docs/guide.md).

The guide also covers TV requirements, certificates, updates, logs, and the [command line](docs/guide.md#command-line).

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

### Checks

```bash
npm test
```

The [development notes](docs/development.md) cover the mobile builds, translations, TV packages, configuration, and releases.

## License

[GNU General Public License v3.0](./LICENSE)
