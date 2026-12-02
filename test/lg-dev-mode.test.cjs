const test = require("node:test");
const assert = require("node:assert/strict");
const { parseLgDevModeToken, findLgInspectorTarget, lgInspectorWsUrl } = require("../src/main.js");

const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

test("reads the token after the ares-novacom target banner", () => {
  assert.equal(parseLgDevModeToken(`[Info] Set target device : nuvio-lg\n${TOKEN}\n`), TOKEN);
});

test("ignores output that is not a session token", () => {
  assert.equal(parseLgDevModeToken(""), "");
  assert.equal(parseLgDevModeToken("[Info] Set target device : nuvio-lg\n"), "");
  assert.equal(parseLgDevModeToken("[Info] Set target device : nuvio-lg\nCheck user session\n"), "");
});

test("finds the Nuvio page and points the websocket at the TV", () => {
  const targets = [
    { url: "https://example.com/", webSocketDebuggerUrl: "ws://localhost:9998/devtools/page/OTHER" },
    { url: "file:///media/developer/apps/usr/palm/applications/space.nuvio.webos/index.html", webSocketDebuggerUrl: "ws://localhost:9998/devtools/page/ABC" }
  ];
  const target = findLgInspectorTarget(targets, "space.nuvio.webos");
  assert.equal(lgInspectorWsUrl(target, "192.168.0.13"), "ws://192.168.0.13:9998/devtools/page/ABC");
  assert.equal(findLgInspectorTarget(targets, "missing.app"), null);
});

test("reads the websocket address from the devtools frontend url", () => {
  const target = { devtoolsFrontendUrl: "/devtools/inspector.html?ws=localhost:9998/devtools/page/XYZ" };
  assert.equal(lgInspectorWsUrl(target, "192.168.0.13"), "ws://192.168.0.13:9998/devtools/page/XYZ");
});
