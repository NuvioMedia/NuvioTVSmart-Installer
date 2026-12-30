# VIDAA diagnostics

Nuvio TV keeps a debug console for the installed app and its local service. Open **Nuvio →
Settings → About → Console debug** on the TV:

- the current app session, including warnings, errors and uncaught errors;
- the previous app session when the TV was closed or the app was killed;
- the VIDAA service log ring and previous service session;
- **Share logs with Installer** on VIDAA.

## Live logs in the Installer

1. On the TV press **Share logs with Installer**. The TV shows a 6-digit code and starts a
   temporary stream on the home network (ports 8812-8815, five-minute expiry, at most two clients).
2. In the Installer open **VIDAA**, select either installation mode, enter the TV IP and the
   6-digit code under **TV log code**, then press **Logs**.
3. The log panel receives the existing sessions and then streams new app and service entries live.
   **Copy log** copies the current text; **Stop & save** stops sharing and saves a
   `nuvio-vidaa-log-<timestamp>.txt` file with URLs stripped of query strings and secret fields
   redacted. **Clear** clears the panel.

The TV only listens while sharing is active and closes the port on stop, expiry, app close or the
first rejected connection attempts. No root, TV credentials, Developer Mode, DevKit or MQTT
pairing is required. The Installer never asks for or stores a TV PIN or certificate for VIDAA.

## Tests

The desktop and mobile renderer tests exercise the log panel; the Node checks cover the temporary
LAN server in `NuvioTVSmart` (`vidaa/log-share.cjs`) and the Installer client (`src/vidaa-logs.js`).
Run `npm test` in both repositories. Physical TV verification is still tracked in issue #790.
