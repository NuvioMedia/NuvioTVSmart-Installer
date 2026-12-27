const test = require("node:test");
const assert = require("node:assert/strict");
const { parseLgDevModeToken, parseLgFullHd, isLgFullHdTv, releaseAssetForPlatform, findLgInspectorTarget, lgInspectorWsUrl } = require("../src/main.js");

const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

test("reads the token after the ares-novacom target banner", () => {
  assert.equal(parseLgDevModeToken(`[Info] Set target device : nuvio-lg\n${TOKEN}\n`), TOKEN);
});

test("ignores output that is not a session token", () => {
  assert.equal(parseLgDevModeToken(""), "");
  assert.equal(parseLgDevModeToken("[Info] Set target device : nuvio-lg\n"), "");
  assert.equal(parseLgDevModeToken("[Info] Set target device : nuvio-lg\nCheck user session\n"), "");
});

test("only a TV that reports UHD false takes the Full HD package", () => {
  assert.equal(parseLgFullHd('[Info] Set target device : tv\n{\n  "UHD": "false",\n  "returnValue": true\n}'), true);
  assert.equal(parseLgFullHd('{"UHD":false}'), true);
  assert.equal(parseLgFullHd('{"UHD": "true"}'), false);
  assert.equal(parseLgFullHd(""), null);

  const uhd = { name: "NuvioTV-webOS-1.9.0.ipk" };
  const fullHd = { name: "NuvioTV-webOS-FullHD-1.9.0.ipk" };
  assert.equal(releaseAssetForPlatform({ assets: [fullHd, uhd] }, "webos"), uhd);
  assert.equal(releaseAssetForPlatform({ assets: [uhd, fullHd] }, "webos", true), fullHd);
  assert.equal(releaseAssetForPlatform({ assets: [uhd] }, "webos", true), null);
  assert.equal(releaseAssetForPlatform({ assets: [fullHd] }, "webos"), null);
  assert.equal(releaseAssetForPlatform({ assets: [{ name: "test.ipk" }] }, "webos"), null);
  assert.equal(parseLgFullHd('{"UHD":null}'), null);
  assert.equal(parseLgFullHd('{"UHD":"falsehood"}'), null);
});

test("manual LG resolution skips device detection", async () => {
  assert.equal(await isLgFullHdTv(null, null, "720"), true);
  assert.equal(await isLgFullHdTv(null, null, "1080"), false);
  await assert.rejects(isLgFullHdTv(null, null, "4k"), /Invalid LG resolution/);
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
