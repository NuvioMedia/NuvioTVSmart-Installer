const assert = require("node:assert/strict");
const test = require("node:test");
const { classifySamsungTransition, assessSamsungInstall, requireTvIp, samsungSigningRejectedAdvice } = require("../src/install-guidance");

test("classifies new installs, upgrades, downgrades and reinstalls", () => {
  assert.equal(classifySamsungTransition("", "1.7.0"), "new");
  assert.equal(classifySamsungTransition("1.6.1", "1.7.0"), "upgrade");
  assert.equal(classifySamsungTransition("1.7.0", "1.6.1"), "downgrade");
  assert.equal(classifySamsungTransition("1.7.0", "1.7.0"), "same");
  assert.equal(classifySamsungTransition("unknown", "1.7.0"), "unknown");
});

test("a downgrade is blocked until the installer confirmation is acknowledged", () => {
  const blocked = assessSamsungInstall({
    installedVersion: "1.7.0",
    metadata: { version: "1.6.1", selfUpdateMinShell: 2 }
  });
  assert.equal(blocked.transition, "downgrade");
  assert.match(blocked.error, /turn off automatic updates/i);
  assert.equal(blocked.warning, undefined);
});

test("an acknowledged downgrade warns that automatic updates must stay off and pause on start", () => {
  const allowed = assessSamsungInstall({
    installedVersion: "1.7.0",
    metadata: { version: "1.6.1", selfUpdateMinShell: 2 },
    downgradeAcknowledged: true
  });
  assert.equal(allowed.error, undefined);
  assert.match(allowed.warning, /automatic updates must remain off/i);
  assert.match(allowed.warning, /pauses automatic updates/i);
});

test("the installer highlights the one-time manual update that activates automatic TV updates", () => {
  const upgrade = assessSamsungInstall({
    installedVersion: "1.6.1",
    metadata: { version: "1.7.0", selfUpdateMinShell: 2 }
  });
  assert.match(upgrade.info, /required once/i);
  assert.match(upgrade.info, /automatic TV updates/i);
  const fresh = assessSamsungInstall({
    installedVersion: "",
    metadata: { version: "1.7.0", selfUpdateMinShell: 2 }
  });
  assert.match(fresh.info, /includes automatic TV updates/i);
  const legacy = assessSamsungInstall({
    installedVersion: "1.6.0",
    metadata: { version: "1.6.1", selfUpdateMinShell: 1 }
  });
  assert.equal(legacy.info, undefined);
});

test("the IP of this device is refused as TV IP", () => {
  assert.throws(() => requireTvIp(" 192.168.4.52 ", ["192.168.4.52"]), /IP of this device, not of the TV/);
  assert.equal(requireTvIp("192.168.4.60", ["192.168.4.52"]), "192.168.4.60");
});

test("a rejected signature asks to delete Nuvio TV only when it is installed", () => {
  assert.match(samsungSigningRejectedAdvice(true), /delete Nuvio TV from the TV/);
  assert.doesNotMatch(samsungSigningRejectedAdvice(false), /delete Nuvio TV/);
});
