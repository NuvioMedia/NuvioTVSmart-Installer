const test = require("node:test");
const assert = require("node:assert/strict");
const { parseLgDevModeToken } = require("../src/main.js");

const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

test("reads the token after the ares-novacom target banner", () => {
  assert.equal(parseLgDevModeToken(`[Info] Set target device : nuvio-lg\n${TOKEN}\n`), TOKEN);
});

test("ignores output that is not a session token", () => {
  assert.equal(parseLgDevModeToken(""), "");
  assert.equal(parseLgDevModeToken("[Info] Set target device : nuvio-lg\n"), "");
  assert.equal(parseLgDevModeToken("[Info] Set target device : nuvio-lg\nCheck user session\n"), "");
});
