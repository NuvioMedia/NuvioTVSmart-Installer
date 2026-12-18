const { compareTizenVersions } = require("./tizen-version");

function classifySamsungTransition(installedVersion, targetVersion) {
  const installed = String(installedVersion || "").trim();
  const target = String(targetVersion || "").trim();
  if (!installed) return "new";
  if (!target) return "unknown";
  const comparison = compareTizenVersions(installed, target);
  if (comparison === null) return "unknown";
  if (comparison > 0) return "downgrade";
  if (comparison === 0) return "same";
  return "upgrade";
}

// Downgrades are allowed only after the user confirms automatic updates are off.
// The installer cannot read the TV app's localStorage on every platform.
function assessSamsungInstall({ installedVersion = "", metadata = {}, downgradeAcknowledged = false } = {}) {
  const installed = String(installedVersion || "").trim();
  const target = String(metadata?.version || "").trim();
  const transition = classifySamsungTransition(installed, target);
  const minShell = Number(metadata?.selfUpdateMinShell) || 0;

  if (transition === "downgrade") {
    if (!downgradeAcknowledged) {
      return {
        transition,
        error:
          `Installing Nuvio TV ${target} over the installed ${installed} is a downgrade. ` +
          "Turn off automatic updates in Nuvio TV (Settings > About > Install updates automatically), " +
          "tick the downgrade confirmation in the installer, then retry."
      };
    }
    const pauses = minShell >= 2
      ? " Nuvio TV pauses automatic updates on the first start after an older package is installed."
      : "";
    return {
      transition,
      warning:
        `Downgrade confirmed: Nuvio TV ${target} will replace ${installed}. ` +
        `Automatic updates must remain off.${pauses}`
    };
  }

  if (minShell >= 2 && transition === "new") {
    return {
      transition,
      info: `Nuvio TV ${target} includes automatic TV updates.`
    };
  }

  if (minShell >= 2 && transition === "upgrade") {
    return {
      transition,
      info:
        `Nuvio TV ${target} includes automatic TV updates: this manual installer update is required once, ` +
        "and future ordinary updates will install directly on the TV."
    };
  }

  return { transition };
}

// Users often type the Host PC IP, which is the IP of this device, as the TV IP.
function requireTvIp(value, localIps) {
  const ip = String(value || "").trim();
  if (localIps.includes(ip)) {
    throw new Error(
      `${ip} is the IP of this device, not of the TV. Enter the IP of the TV (use the search button or the network settings of the TV); the IP of this device goes in Host PC IP in the Developer Mode of the TV.`
    );
  }
  return ip;
}

function samsungSigningRejectedAdvice(alreadyInstalled) {
  return alreadyInstalled
    ? "Nuvio TV is already installed on this TV, most likely with a different Samsung certificate, and Samsung only updates an app signed with the same one. Sign in to your Nuvio account on the TV first (settings saved only on the TV are lost), delete Nuvio TV from the TV, then press Install again."
    : "The TV did not accept any available signing identity. Keep the working author certificate for future updates and, if this is a new installation, verify the Samsung certificate/profile and TV DUID.";
}

module.exports = { classifySamsungTransition, assessSamsungInstall, requireTvIp, samsungSigningRejectedAdvice };
