const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const JSZip = require("jszip");
const { pathToFileURL } = require("node:url");
const { createSession } = require("../src/vidaa-install");
const tvModule = require("../src/vidaa-install/tv.js");

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
async function makeZip(file, version) {
  const files = {
    "service.cjs": "service",
    "engine.cjs": "engine",
    "engine-worker.cjs": "worker",
    "usenet-worker.cjs": "usenet-worker",
    "usenet-provider-tune.cjs": "tune",
    "web/index.html": "<!doctype html><html><head></head><body>Nuvio</body></html>",
    "web/nuvio.env.js": "window.__NUVIO_ENV__={};",
    "web/app.bundle.js": "console.log(1);"
  };
  const hashes = {};
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) {
    hashes[name] = sha256(Buffer.from(content));
    zip.file(name, content);
  }
  zip.file(
    "vidaa.json",
    JSON.stringify({
      application: "com.nuvio.tv",
      platform: "vidaa",
      format: 1,
      version,
      entry: "service.cjs",
      files: hashes
    })
  );
  await fsp.writeFile(file, await zip.generateAsync({ type: "nodebuffer" }));
}

(async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-ui-"));
  const tvRoot = path.join(dir, "tv");
  fs.mkdirSync(path.join(tvRoot, "APPS", "pkgs"), { recursive: true });
  fs.mkdirSync(path.join(tvRoot, "APPS", "websdk"), { recursive: true });
  fs.writeFileSync(
    path.join(tvRoot, "APPS", "pkgs", "serviceinfo.json"),
    JSON.stringify({ format: 1, other: { type: "ExtJSService", subType: "normal", main: "/APPS/other.js" }, autoStart: ["other"] })
  );
  fs.writeFileSync(
    path.join(tvRoot, "APPS", "websdk", "Appinfo.json"),
    JSON.stringify({ AppInfo: [{ Id: "other", Title: "Other", URL: "http://127.0.0.1:1/" }] })
  );
  const zip = path.join(dir, "pkg.zip");
  await makeZip(zip, "1.8.3");
  process.env.NUVIO_VIDAA_TEST = "1";

  let session = null;
  const logs = [];
  const browser = await chromium.launch(process.env.VIDAA_CHROMIUM_PATH ? { executablePath: process.env.VIDAA_CHROMIUM_PATH } : {});
  try {
    const installer = await browser.newPage({ viewport: { width: 1200, height: 800 }, locale: "it-IT" });
    installer.setDefaultTimeout(10000);
    await installer.exposeFunction("startSession", async (options) => {
      session?.stop();
      session = createSession({
        ip: "127.0.0.1",
        action: options.action,
        packagePath: options.action === "install" ? zip : undefined,
        emit: (type, text) => logs.push({ type, text })
      });
      const started = await session.start();
      return { ok: true, ...started };
    });
    await installer.exposeFunction("sessionState", async () => (session ? { ...session.state } : null));
    await installer.exposeFunction("stopSession", async () => {
      session?.stop();
      session = null;
      return true;
    });
    await installer.addInitScript(() => {
      window.installer = {
        getConfig: async () => ({ localIps: ["192.168.1.10"] }),
        getRecentReleases: async (platform) => {
          if (platform !== "vidaa") return [];
          return [{ id: 7, tagName: "1.8.3", name: "1.8.3", prerelease: false }];
        },
        discoverDevices: async () => [
          { brand: "vidaa", name: "TV Test", model: "55U7KQ", ip: "192.168.1.55", devMode: true }
        ],
        vidaaStart: (options) => window.startSession(options),
        vidaaState: () => window.sessionState(),
        vidaaStop: () => window.stopSession(),
        selectFile: async () => "/tmp/vidaa.zip",
        copyText: async () => true,
        getLgDevices: async () => [],
        onLog: (cb) => { window.__emitLog = cb; }
      };
    });
    await installer.goto(pathToFileURL(path.resolve(__dirname, "../src/renderer/index.html")).href);
    await installer.setViewportSize({ width: 390, height: 844 });
    await installer.addStyleTag({ path: path.resolve(__dirname, "../ios/web/ios.css") });
    assert.equal(await installer.locator("#view-os #vidaa-open").count(), 0);
    await installer.click('.select-card[data-os="vidaa"]');
    await installer.click('[data-mode="simple"]');
    await installer.waitForSelector("#view-vidaa.active");
    await installer.waitForFunction(() => document.querySelector("#vidaa-install-ip").value === "192.168.1.10");
    await installer.waitForFunction(() => document.querySelector("#vidaa-install-tvs").textContent.includes("TV Test"));
    assert.equal(await installer.locator("#vidaa-install-browse").isHidden(), true);
    assert.ok(await installer.locator("#view-vidaa").evaluate(view => view.scrollWidth <= view.clientWidth));
    await installer.click("#vidaa-install-run");
    await installer.waitForFunction(() => !document.querySelector("#vidaa-install-url-box").hidden);
    assert.ok(await installer.isDisabled("#vidaa-logs"));
    const sessionUrl = await installer.textContent("#vidaa-install-url");
    assert.match(sessionUrl, /^http:\/\/127\.0\.0\.1:\d+\/n\/[a-f0-9]{6}\/$/);

    async function wireTvPage(page) {
      await page.addInitScript(() => {
        window.vowOS = {
          service: {
            execute: (_path, options) => {
              setTimeout(() => options.onComplete && options.onComplete("started"), 5);
              return true;
            },
            syncExecute: (_service, payload) =>
              payload && payload.api === "fetchFile" ? { ret: true, msg: "download finished" } : { ret: false }
          }
        };
      });
      await page.route(/^http:\/\/(localhost|127\.0\.0\.1):9009\/function\//, async (route) => {
        const request = route.request();
        const headers = {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "Content-Type, identifier",
          "Access-Control-Allow-Methods": "POST, OPTIONS"
        };
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
        const body = request.postDataJSON();
        const result = await tvModule({ base: body.base, testRoot: tvRoot });
        assert.equal(result.ok, true, result.error);
        return route.fulfill({ status: 200, contentType: "application/json", headers, body: JSON.stringify(result) });
      });
    }
    const tv = await browser.newPage({ viewport: { width: 1280, height: 720 }, locale: "it-IT" });
    tv.setDefaultTimeout(10000);
    await wireTvPage(tv);
    await tv.goto(sessionUrl);
    await tv.waitForFunction(() => !document.querySelector("#go").disabled);
    await tv.click("#go");
    await tv.waitForFunction(() => document.body.innerText.includes("Restart the TV"), null, { timeout: 10000 });
    await installer.waitForFunction(() => document.querySelector("#vidaa-install-steps").textContent.includes("Riavvia la TV"), null, { timeout: 10000 });
    assert.match(await installer.textContent("#vidaa-log"), /1\.8\.3 installed/);
    assert.ok(await installer.isEnabled("#vidaa-logs"));
    assert.equal(session.state.phase, "done");
    assert.equal(session.state.version, "1.8.3");
    let serviceinfo = JSON.parse(fs.readFileSync(path.join(tvRoot, "APPS", "pkgs", "serviceinfo.json"), "utf8"));
    assert.match(serviceinfo["nuvio-tv"].main, /^\/APPS\/nuvio-app\/versions\/1\.8\.3-[a-f0-9]{12}\/service\.cjs$/);
    assert.deepEqual(serviceinfo.autoStart, ["other", "nuvio-tv"]);
    let appinfo = JSON.parse(fs.readFileSync(path.join(tvRoot, "APPS", "websdk", "Appinfo.json"), "utf8"));
    assert.equal(appinfo.AppInfo.length, 2);
    assert.equal(appinfo.AppInfo[1].Title, "Nuvio");
    assert.ok(logs.some((line) => line.text.includes("Nuvio TV 1.8.3 installed")));
    await tv.close();

    await installer.click("#nav-back");
    await installer.waitForSelector("#view-mode.active");
    await installer.click('[data-mode="custom"]');
    await installer.waitForSelector("#vidaa-install-browse");
    assert.equal(await installer.locator("#vidaa-install-release").isHidden(), true);
    await installer.waitForSelector("#view-vidaa.active");
    await installer.waitForFunction(() => !document.querySelector("#vidaa-install-remove").disabled);
    assert.ok(await installer.isDisabled("#vidaa-install-run"));
    await installer.click("#vidaa-install-browse");
    assert.equal(await installer.textContent("#vidaa-install-file"), "vidaa.zip");
    assert.ok(await installer.isEnabled("#vidaa-install-run"));
    await installer.click("#vidaa-install-remove");
    await installer.waitForFunction(() => document.querySelector("#vidaa-install-remove").textContent.includes("Conferma"));
    await installer.click("#vidaa-install-remove");
    await installer.waitForFunction(() => !document.querySelector("#vidaa-install-url-box").hidden);
    const removeUrl = await installer.textContent("#vidaa-install-url");
    assert.notEqual(removeUrl, sessionUrl);
    const tvRemove = await browser.newPage({ viewport: { width: 1280, height: 720 }, locale: "it-IT" });
    tvRemove.setDefaultTimeout(10000);
    await wireTvPage(tvRemove);
    await tvRemove.goto(removeUrl);
    await tvRemove.waitForFunction(() => !document.querySelector("#go").disabled);
    await tvRemove.click("#go");
    await tvRemove.waitForFunction(() => document.body.innerText.includes("Restart the TV"), null, { timeout: 10000 });
    await installer.waitForFunction(() => document.querySelector("#vidaa-install-steps").textContent.includes("Riavvia la TV"), null, { timeout: 10000 });
    assert.match(await installer.textContent("#vidaa-install-steps"), /Rimozione completata/);
    assert.equal(fs.existsSync(path.join(tvRoot, "APPS", "nuvio-app")), false);
    serviceinfo = JSON.parse(fs.readFileSync(path.join(tvRoot, "APPS", "pkgs", "serviceinfo.json"), "utf8"));
    assert.equal(serviceinfo["nuvio-tv"], undefined);
    assert.deepEqual(serviceinfo.autoStart, ["other"]);
    appinfo = JSON.parse(fs.readFileSync(path.join(tvRoot, "APPS", "websdk", "Appinfo.json"), "utf8"));
    assert.deepEqual(appinfo.AppInfo.map((entry) => entry.Id), ["other"]);
    await installer.click("#nav-back");
    await installer.waitForSelector("#view-mode.active");
    await installer.click("#nav-back");
    await installer.click("#btn-multi-os");
    await installer.selectOption("#multi-platform", "vidaa");
    assert.equal(await installer.locator("#btn-launch").isHidden(), true);
    assert.equal(await installer.locator("#btn-uninstall").isHidden(), true);
    assert.equal(await installer.locator("#ip").isHidden(), true);
    await installer.click("#btn-install");
    await installer.waitForSelector("#view-vidaa.active");
    await installer.click("#nav-back");
    console.log("VIDAA installer view, discovery hint, multi-OS entry, TV page, staged module, progress, install and removal state OK");
  } finally {
    session?.stop();
    await browser.close();
    delete process.env.NUVIO_VIDAA_TEST;
    await fsp.rm(dir, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
