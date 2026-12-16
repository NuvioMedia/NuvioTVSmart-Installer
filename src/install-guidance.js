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

module.exports = { classifySamsungTransition, assessSamsungInstall };
