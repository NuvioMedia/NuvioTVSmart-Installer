#!/usr/bin/env node
// Headless, script-friendly entry point. Same install logic as the desktop app (src/main.js).
const path = require("node:path");
const { parseArgs } = require("node:util");

const usage = `Nuvio TV Installer CLI

Usage:
  nuvio-tv-installer <samsung|lg|vega> <install|update|launch|uninstall> --ip <TV IP> [options]
  nuvio-tv-installer <samsung|lg|vega> releases
  nuvio-tv-installer vidaa-local <install|update|verify> --file <trusted runtime directory>
  nuvio-tv-installer vidaa-local <launch|status|logs|rollback|uninstall>

VIDAA local actions run on the current Node host only. Launch runs in the foreground until Ctrl+C.

Options:
  --ip <address>             TV IP address (required for install/update/launch/uninstall)
  --release <tag|id>         Release to install (default: latest)
  --file <path>              Install a local .wgt/.ipk/.vpkg instead of downloading (install only)
  --device-name <name>       LG: webOS device name
  --lg-resolution <value>    LG: auto, 720 (HD/Full HD) or 1080 (UHD)
  --passphrase <code>        LG: Developer Mode passphrase (first install only)
  --cert-profile <name>      Samsung: use an existing Tizen Studio security profile
  --author-cert <path>       Samsung: author certificate (.p12)
  --distributor-cert <path>  Samsung: distributor certificate (.p12)
  --cert-password <pass>     Samsung: certificate password (or NUVIO_CERT_PASSWORD)
  --downgrade-acknowledged   Confirm automatic updates are off before installing an older version
  --json                     Print one JSON object per log line
  -h, --help                 Show this help

"install" always reinstalls; "update" installs only when the TV has an older version or none.
Exit code is 0 on success and 1 on failure.
Data (packages, Samsung certificates) is shared with the desktop app; override with NUVIO_INSTALLER_DATA_DIR.`;

function fail(message) {
  process.stderr.write(`Error: ${message}\n\n${usage}\n`);
  process.exit(1);
}

function parse(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      ip: { type: "string" },
      release: { type: "string" },
      file: { type: "string" },
      "device-name": { type: "string" },
      "lg-resolution": { type: "string" },
      passphrase: { type: "string" },
      "cert-profile": { type: "string" },
      "author-cert": { type: "string" },
      "distributor-cert": { type: "string" },
      "cert-password": { type: "string" },
      "downgrade-acknowledged": { type: "boolean" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" }
    }
  });
  return { values, positionals };
}

function createLogger(json) {
  return {
    sender: {
      send(_channel, payload) {
        const line = json ? JSON.stringify(payload) : `[${payload.type || "info"}] ${payload.text ?? ""}`;
        (payload.type === "error" ? process.stderr : process.stdout).write(`${line}\n`);
      }
    }
  };
}

async function resolveReleaseId(installer, platform, release) {
  if (!release || /^\d+$/.test(release)) return release || "";
  const releases = await installer.getRecentReleases(platform, 20);
  const bare = (tag) => String(tag).replace(/^v/i, "");
  const match = releases.find((entry) => bare(entry.tagName) === bare(release));
  if (!match) throw new Error(`Release ${release} not found among the latest ${platform} releases.`);
  return String(match.id);
}

async function main(argv) {
  let parsed;
  try {
    parsed = parse(argv);
  } catch (error) {
    fail(error.message);
  }
  const { values, positionals } = parsed;
  if (values.help || positionals.length === 0) {
    process.stdout.write(`${usage}\n`);
    return 0;
  }

  const [platform, action] = positionals;
  if (platform === "vidaa-local") {
    if (values.ip || values.release || positionals.length !== 2) fail("VIDAA local actions accept no remote target.");
    const print = data => process.stdout.write((values.json ? JSON.stringify(data) : Object.entries(data).map(([k,v])=>k+"="+v).join(" "))+"\n");
    const result = await require("./vidaa-local").run(action,{file:values.file && path.resolve(values.file),log:url=>print({url})});
    if (action === "logs") result.events.forEach(print);
    else print(result);
    return 0;
  }
  if (!["samsung", "lg", "vega"].includes(platform)) fail(`Unknown platform "${platform}".`);
  if (!["install", "update", "launch", "uninstall", "releases"].includes(action)) fail(`Unknown action "${action}".`);

  const installer = require("./main.js");

  if (action === "releases") {
    for (const release of await installer.getRecentReleases(platform, 20)) {
      process.stdout.write(values.json ? `${JSON.stringify(release)}\n` : `${release.tagName}\t${release.publishedAt}${release.prerelease ? "\tprerelease" : ""}\n`);
    }
    return 0;
  }

  if (!values.ip) fail("--ip is required.");
  if (action === "update" && values.file) fail("--file works with install only; update compares against GitHub releases.");

  const certPassword = values["cert-password"] || process.env.NUVIO_CERT_PASSWORD || "";
  const manualCert = Boolean(values["cert-profile"] || values["author-cert"] || values["distributor-cert"]);
  const options = {
    ip: values.ip,
    mode: values.file ? "advanced" : "simple",
    deviceName: values["device-name"] || "",
    lgResolution: values["lg-resolution"] || "auto",
    lgPassphrase: values.passphrase || "",
    packagePath: values.file ? path.resolve(values.file) : "",
    releaseId: await resolveReleaseId(installer, platform, values.release),
    downgradeAcknowledged: Boolean(values["downgrade-acknowledged"]),
    samsungCert: {
      auto: !manualCert,
      authorPath: values["author-cert"] ? path.resolve(values["author-cert"]) : "",
      distributorPath: values["distributor-cert"] ? path.resolve(values["distributor-cert"]) : "",
      password: certPassword,
      profileName: values["cert-profile"] || ""
    }
  };

  const event = createLogger(values.json);
  const send = (type, text) => event.sender.send("installer:log", { type, text });
  send("info", `Starting ${action} on ${platform}.`);
  await installer.migrateLegacySamsungCertificateStore();
  if (platform === "vega") {
    await installer.runVega(event, action, options);
  } else if (platform === "samsung") {
    await installer.runSamsung(event, action, options);
  } else {
    await installer.runLg(event, action, options);
  }
  send("success", "Operation completed.");
  return 0;
}

module.exports = { parse, resolveReleaseId };

if (require.main === module) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      process.stderr.write(`[error] ${error.message || String(error)}\n`);
      process.exit(1);
    });
}
