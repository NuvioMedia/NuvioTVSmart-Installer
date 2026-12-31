# VIDAA installation, updates and diagnostics

Nuvio TV Installer supports Hisense VIDAA TVs without root, DNS or router changes. The installer
verifies the package, serves it through a short-lived page in the TV's built-in browser, and the
TV page writes `/APPS/nuvio-app/`, registers the local service and adds the **Nuvio** tile. No
computer or phone is needed after installation.

## Install

1. Put the TV and this device on the same trusted home network.
2. Open **Nuvio TV Installer**, choose **VIDAA**, then **Simple Installation** for GitHub releases
   or **Custom Installation** for a local `NuvioTV-VIDAA-<version>.zip`. Pick this device's network
   address and press **Install Nuvio TV**.
3. Open the displayed address in the TV's built-in browser and press the single **Install Nuvio
   TV** button. Keep both screens open until the progress completes.
4. Restart the TV (power button → Restart, or unplug briefly) and open the **Nuvio** tile.

## Updates

VIDAA has no in-app self-update. The app and its local service are updated together with Nuvio TV
Installer, and a TV restart is always required because the TV starts the service from
`/APPS/nuvio-app` at boot.

1. Open **Nuvio TV Installer → VIDAA** and choose the newer release (or a local
   `NuvioTV-VIDAA-<version>.zip`).
2. Press **Install Nuvio TV**, open the TV Browser address and press **Install Nuvio TV** again.
3. Wait for completion, restart the TV, open **Nuvio** and check the version in **Settings → About**.

The update keeps app data and settings: the local origin stays `http://127.0.0.1:8810`. The TV-side
module stages the new package under `/APPS/nuvio-app/versions/`, switches the `current` link,
updates `Appinfo.json` and `serviceinfo.json` in place preserving their owner and group and restoring
the stock `0664` mode (repairing files left at `0640` by Installer 2.3.0/2.3.1), and restores the
previous version if the install fails. Older version directories are kept.

Some stock firmwares rewrite `serviceinfo.json` to its format-only content at boot when the
Sidee-style `checkId` marker is absent. The Installer writes `"checkId": -1` when the key is
missing, and also adds a small `nuvio-tv-boot` module to the basic package's
`CHA/services/serviceList.json`, a system list the firmware keeps, when that list is writable. It
starts the same launcher only if `serviceinfo.json` did not already open port 8810 (after waiting
for the standard service entry when present). Uninstall removes that entry and module.

On the TV, **Settings → About → Check for updates** checks GitHub and, when a newer release has a
published VIDAA package, shows release notes with a notice to update with Nuvio TV Installer and
restart. It has no download or install action; automatic updates are not offered on VIDAA. The
Installer's own updates are separate and follow the Installer release flow.

The full design, rationale and limits are in the
[Nuvio TV VIDAA updates guide](https://nuviomedia.github.io/NuvioTVSmart/vidaa-updates.html).

## Diagnostics and logs

Nuvio TV keeps a debug console for the installed app and its local service. Open **Nuvio →
Settings → About → Console debug** on the TV:

- the current app session, including warnings, errors and uncaught errors;
- the previous app session when the TV was closed or the app was killed;
- the VIDAA service log ring and previous service session;
- **Share logs with Installer** on VIDAA.

### Live logs in the Installer

1. On the TV press **Share logs with Installer**. The TV shows a 6-digit code and starts a
   temporary stream on the home network (ports 8812-8815, five-minute expiry, at most two clients).
2. In the Installer open **VIDAA**, select either installation mode, enter the TV IP and the
   6-digit code under **TV log code**, then press **Logs**.
3. The log panel receives the existing sessions and then streams new app and service entries live.
   **Copy log** copies the current text; **Stop & save** stops sharing and saves a
   `nuvio-vidaa-log-<timestamp>.txt` file with URLs stripped of query strings and secret fields
   redacted. **Clear** clears the panel.

If the Installer cannot reach the TV (some TVs drop incoming connections), let the TV send the log:

1. In the Installer press **Receive from the TV** and open the shown address in TV Browser.
2. Open Nuvio, press **Share logs with Installer** and note the code.
3. Go back to the TV Browser page, type the code and press **Send logs** within five minutes.
   Up to 500 entries arrive in the Installer log, with URLs reduced to their host. Nothing is
   installed, and the same address can be used again for ten minutes.

The TV only listens while sharing is active and closes the port on stop, expiry, app close or the
first rejected connection attempts. No root, TV credentials, Developer Mode, DevKit or MQTT
pairing is required. The Installer never asks for or stores a TV PIN or certificate for VIDAA.

## Troubleshooting

- **Nuvio shows error 102, or `http://127.0.0.1:8810/` refuses the connection after a restart:** the local service
  did not start. Install the latest package with Installer 2.3.5 or newer (the service entry now points directly at
  `/APPS/nuvio-app/versions/<version>-<hash>/service.cjs`), restart the TV and check the Installer log, which now
  includes the actual package-preparation error. If it still fails, open the TV page in the TV browser, press
  **Run TV diagnostics** in Installer 2.3.9 or newer and report model, firmware and the Installer log in issue #2715.
- **The Nuvio tile does not appear after a cold reboot:** install again with Installer 2.3.10 or newer, which
  restores `Appinfo.json` and `serviceinfo.json` to mode `0664` (early 2.3.0/2.3.1 installs replaced them with
  `0640`, unreadable to the launcher). If another sideloaded test tile also never appears on that firmware, the
  launcher is likely ignoring manually added tiles.

## Tests

The desktop and mobile renderer tests exercise the log panel; the Node checks cover the temporary
LAN server in `NuvioTVSmart` (`vidaa/log-share.cjs`) and the Installer client (`src/vidaa-logs.js`).
Run `npm test` in both repositories. Physical TV verification is still tracked in issue #790.
