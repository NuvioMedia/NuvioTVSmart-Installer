const { compareTizenVersions } = require("./tizen-version");

// Samsung TVs up to Tizen 4.0 accept an install only after the distributor device profile has been
// pushed (Tizen Studio's "Permit to install applications"); newer sets carry that authorization in
// the signed package. An unreadable version is treated like an old set: a pushed profile does no harm.
function needsDeviceProfilePermit(platformVersion) {
  const comparison = compareTizenVersions(platformVersion, "4.0");
  return comparison === null || comparison <= 0;
}

// Only a known old set may drop a saved identity: replacing the author certificate on a newer TV
// would break its updates, so an unreadable version keeps the identity and skips the push instead.
function isTizenNeedingDeviceProfile(platformVersion) {
  const comparison = compareTizenVersions(platformVersion, "4.0");
  return comparison !== null && comparison <= 0;
}

// The v3 distributor response is a certificate; only the v1 device profile is XML.
function isDeviceProfileXml(value) {
  return String(value || "").trimStart().startsWith("<");
}

module.exports = { needsDeviceProfilePermit, isTizenNeedingDeviceProfile, isDeviceProfileXml };
