const assert = require("node:assert/strict");
const test = require("node:test");
const { needsDeviceProfilePermit, isTizenNeedingDeviceProfile, isDeviceProfileXml } = require("../src/samsung-device-profile");

test("Tizen 4.0 and older sets need the device profile before the install", () => {
  assert.equal(needsDeviceProfilePermit("4.0"), true);
  assert.equal(needsDeviceProfilePermit("4.0.0"), true);
  assert.equal(needsDeviceProfilePermit("3.0"), true);
  assert.equal(needsDeviceProfilePermit("2.4"), true);
});

test("newer sets carry the authorization in the package and skip the push", () => {
  assert.equal(needsDeviceProfilePermit("5.0"), false);
  assert.equal(needsDeviceProfilePermit("5.5"), false);
  assert.equal(needsDeviceProfilePermit("6.0"), false);
});

test("an unreadable version is treated like an old set when pushing the profile", () => {
  assert.equal(needsDeviceProfilePermit(""), true);
  assert.equal(needsDeviceProfilePermit(undefined), true);
});

test("only a known old set may drop a saved identity", () => {
  assert.equal(isTizenNeedingDeviceProfile("4.0"), true);
  assert.equal(isTizenNeedingDeviceProfile("5.0"), false);
  assert.equal(isTizenNeedingDeviceProfile(""), false);
  assert.equal(isTizenNeedingDeviceProfile(undefined), false);
});

test("only the XML device profile is pushed, not the distributor certificate", () => {
  assert.equal(isDeviceProfileXml('<?xml version="1.0" encoding="UTF-8"?><DeviceProfile/>'), true);
  assert.equal(isDeviceProfileXml("\n  <device-profile/>"), true);
  assert.equal(isDeviceProfileXml("-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----"), false);
  assert.equal(isDeviceProfileXml(""), false);
});
