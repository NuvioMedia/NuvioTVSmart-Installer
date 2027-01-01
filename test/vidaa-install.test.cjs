const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const JSZip = require("jszip");
const { createSession, verifyPackageZip } = require("../src/vidaa-install");

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
const REQUIRED = {
  "service.cjs": "service",
  "engine.cjs": "engine",
  "engine-worker.cjs": "worker",
  "usenet-worker.cjs": "usenet-worker",
  "usenet-provider-tune.cjs": "tune",
  "web/index.html": "<!doctype html><html><head></head><body>Nuvio</body></html>",
  "web/nuvio.env.js": "window.__NUVIO_ENV__ = {};",
  "web/app.bundle.js": "console.log('nuvio')",
  "web/assets/images/tizenIcon.png": "png"
};

async function makeZip(file, version, extra = {}) {
  const files = { ...REQUIRED, ...extra };
  const hashes = {};
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) {
    if (name === "web/preview.js") continue;
    const data = Buffer.from(content);
    hashes[name] = sha256(data);
    zip.file(name, data);
  }
  if (extra["web/preview.js"]) {
    zip.file("web/preview.js", Buffer.from(extra["web/preview.js"]));
  }
  const manifest = {
    application: "com.nuvio.tv",
    platform: "vidaa",
    format: 1,
    version,
    entry: "service.cjs",
    files: hashes
  };
  zip.file("vidaa.json", JSON.stringify(manifest, null, 2));
  await fsp.writeFile(file, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
  return file;
}

async function makeTv(t, tag) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-tv-" + tag + "-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "APPS", "pkgs"), { recursive: true });
  fs.mkdirSync(path.join(dir, "APPS", "websdk"), { recursive: true });
  const serviceinfo = {
    format: 1,
    other: { type: "ExtJSService", subType: "normal", main: "/APPS/pkgs/other.js" },
    autoStart: ["other"]
  };
  const appinfo = {
    AppInfo: [{ Id: "other-app", AppName: "Other", Title: "Other", URL: "http://127.0.0.1:1/" }]
  };
  fs.writeFileSync(
    path.join(dir, "APPS", "pkgs", "serviceinfo.json"),
    JSON.stringify(serviceinfo, null, 2)
  );
  fs.writeFileSync(
    path.join(dir, "APPS", "websdk", "Appinfo.json"),
    JSON.stringify(appinfo, null, 2)
  );
  const basicServices = path.join(
    dir,
    "APPS",
    "pkgs",
    "tv.vidaa.jsservice.basic",
    "current",
    "services"
  );
  fs.mkdirSync(basicServices, { recursive: true });
  fs.writeFileSync(
    path.join(basicServices, "serviceList.json"),
    JSON.stringify(
      [
        { id: "ipchandler", autoStart: true, isKeepAlive: true },
        { id: "tvinfo", autoStart: true, isKeepAlive: true }
      ],
      null,
      4
    ) + "\n"
  );
  return dir;
}

test("VIDAA installer package verifier accepts the runtime and rejects previews and corruption", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-pkg-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const good = await makeZip(path.join(dir, "good.zip"), "1.8.3");
  const verified = await verifyPackageZip(good);
  assert.equal(verified.version, "1.8.3");
  assert.equal(verified.sha256, sha256(await fsp.readFile(good)));
  const preview = await makeZip(path.join(dir, "preview.zip"), "1.8.3", {
    "web/preview.js": "preview"
  });
  await assert.rejects(verifyPackageZip(preview), /preview/i);
  const bad = path.join(dir, "bad.zip");
  await fsp.writeFile(bad, "not a zip");
  await assert.rejects(verifyPackageZip(bad), /Invalid package archive/);
});

test("VIDAA LAN session serves a token URL, package and live state; wrong token is refused", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-session-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const zip = await makeZip(path.join(dir, "pkg.zip"), "1.8.3");
  const logs = [];
  const session = createSession({
    ip: "127.0.0.1",
    packagePath: zip,
    emit: (type, text) => logs.push({ type, text })
  });
  const started = await session.start();
  t.after(() => session.stop());
  assert.match(started.url, /^http:\/\/127\.0\.0\.1:\d+\/n\/[a-f0-9]{6}\/$/);
  const base = started.url;
  const config = await (await fetch(base + "api/config")).json();
  assert.equal(config.action, "install");
  assert.equal(config.version, "1.8.3");
  assert.equal(config.packageSha256, sha256(await fsp.readFile(zip)));
  assert.match(await (await fetch(base)).text(), /Nuvio TV/);
  assert.match(await (await fetch(base + "tv.js")).text(), /module\.exports/);
  assert.equal(
    (await fetch(base.replace(/[a-f0-9]{6}/, "000000") + "api/config")).status,
    404
  );
  const pkg = Buffer.from(await (await fetch(base + "package.zip")).arrayBuffer());
  assert.deepEqual(pkg, await fsp.readFile(zip));
  const event = await fetch(base + "api/event", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stage: "downloading", message: "Download 50%", percent: 50 })
  });
  assert.equal(event.status, 200);
  let state = await (await fetch(base + "api/state")).json();
  assert.equal(state.phase, "working");
  assert.equal(state.percent, 50);
  assert.equal(state.message, "Download 50%");
  assert.ok(logs.some((line) => line.text.includes("50%")));
  await fetch(base + "api/event", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stage: "done", done: true, version: "1.8.3", message: "Fatto", needsRestart: true })
  });
  state = await (await fetch(base + "api/state")).json();
  assert.equal(state.phase, "done");
  assert.equal(state.done, true);
  assert.equal(state.needsRestart, true);
});

test("TV module installs, updates, preserves unrelated registries and removes cleanly", async (t) => {
  process.env.NUVIO_VIDAA_TEST = "1";
  t.after(() => delete process.env.NUVIO_VIDAA_TEST);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-module-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const tv = await makeTv(t, "install");
  const zip1 = await makeZip(path.join(dir, "1.8.3.zip"), "1.8.3");
  const zip2 = await makeZip(path.join(dir, "1.8.4.zip"), "1.8.4");
  const tvModule = require("../src/vidaa-install/tv.js");

  const session1 = createSession({ ip: "127.0.0.1", packagePath: zip1 });
  const start1 = await session1.start();
  const result1 = await tvModule({ base: start1.url, testRoot: tv });
  session1.stop();
  assert.equal(result1.ok, true, result1.error);
  assert.equal(result1.version, "1.8.3");
  const root = path.join(tv, "APPS", "nuvio-app");
  assert.equal(fs.lstatSync(path.join(root, "current")).isSymbolicLink(), true);
  assert.ok(fs.existsSync(path.join(root, "current", "web", "index.html")));
  assert.equal(fs.readFileSync(path.join(root, "current", "service.cjs"), "utf8"), "service");
  const active1 = JSON.parse(fs.readFileSync(path.join(root, "active.json"), "utf8"));
  assert.equal(active1.version, "1.8.3");
  let serviceinfo = JSON.parse(fs.readFileSync(path.join(tv, "APPS", "pkgs", "serviceinfo.json"), "utf8"));
  assert.deepEqual(serviceinfo.other, { type: "ExtJSService", subType: "normal", main: "/APPS/pkgs/other.js" });
  assert.deepEqual(serviceinfo["nuvio-tv"], {
    type: "ExtJSService",
    subType: "normal",
    main: "/APPS/pkgs/nuvio-tv-service.js"
  });
  assert.match(
    fs.readFileSync(path.join(tv, "APPS", "pkgs", "nuvio-tv-service.js"), "utf8"),
    /active\.json/
  );
  assert.deepEqual(serviceinfo.autoStart, ["other", "nuvio-tv"]);
  assert.equal(serviceinfo.checkId, -1);
  let appinfo = JSON.parse(fs.readFileSync(path.join(tv, "APPS", "websdk", "Appinfo.json"), "utf8"));
  assert.equal(appinfo.AppInfo.length, 2);
  assert.deepEqual(appinfo.AppInfo[0], {
    Id: "other-app",
    AppName: "Other",
    Title: "Other",
    URL: "http://127.0.0.1:1/"
  });
  const tile = appinfo.AppInfo[1];
  assert.equal(tile.Id, "nuvio-tv");
  assert.equal(tile.AppName, "Nuvio");
  assert.equal(tile.Title, "Nuvio");
  assert.equal(tile.URL, "http://127.0.0.1:8810/");
  assert.equal(tile.IconURL, "http://127.0.0.1:8810/assets/images/tizenIcon.png");
  assert.ok(fs.readdirSync(path.join(root, "backups")).length >= 2);
  const bootServices = path.join(tv, "APPS", "pkgs", "tv.vidaa.jsservice.basic", "current", "services");
  const bootListFile = path.join(bootServices, "serviceList.json");
  const bootDir = path.join(bootServices, "nuvio-tv-boot");
  let bootList = JSON.parse(fs.readFileSync(bootListFile, "utf8"));
  assert.deepEqual(bootList.map((entry) => entry.id), ["ipchandler", "tvinfo", "nuvio-tv-boot"]);
  assert.deepEqual(bootList[2], { id: "nuvio-tv-boot", autoStart: true, isKeepAlive: false });
  assert.match(fs.readFileSync(path.join(bootDir, "index.js"), "utf8"), /nuvio-tv-boot/);
  assert.match(fs.readFileSync(path.join(bootDir, "package.json"), "utf8"), /"nuvio-tv-boot"/);
  assert.ok(fs.readdirSync(path.join(root, "backups")).some((name) => name.startsWith("serviceList.")));

  const session2 = createSession({ ip: "127.0.0.1", packagePath: zip2 });
  const start2 = await session2.start();
  const result2 = await tvModule({ base: start2.url, testRoot: tv });
  session2.stop();
  assert.equal(result2.ok, true, result2.error);
  assert.equal(result2.version, "1.8.4");
  const active2 = JSON.parse(fs.readFileSync(path.join(root, "active.json"), "utf8"));
  assert.equal(active2.version, "1.8.4");
  assert.equal(active2.previous, active1.id);
  assert.ok(fs.existsSync(path.join(root, "versions", active1.id, "service.cjs")));
  serviceinfo = JSON.parse(fs.readFileSync(path.join(tv, "APPS", "pkgs", "serviceinfo.json"), "utf8"));
  assert.equal(serviceinfo["nuvio-tv"].main, "/APPS/pkgs/nuvio-tv-service.js");
  assert.deepEqual(serviceinfo.autoStart, ["other", "nuvio-tv"]);
  appinfo = JSON.parse(fs.readFileSync(path.join(tv, "APPS", "websdk", "Appinfo.json"), "utf8"));
  assert.equal(appinfo.AppInfo.length, 2);
  bootList = JSON.parse(fs.readFileSync(bootListFile, "utf8"));
  assert.deepEqual(bootList.map((entry) => entry.id), ["ipchandler", "tvinfo", "nuvio-tv-boot"]);

  const session3 = createSession({ ip: "127.0.0.1", action: "uninstall" });
  const start3 = await session3.start();
  const result3 = await tvModule({ base: start3.url, testRoot: tv });
  session3.stop();
  assert.equal(result3.ok, true, result3.error);
  assert.equal(fs.existsSync(root), false);
  assert.equal(fs.existsSync(path.join(tv, "APPS", "pkgs", "nuvio-tv-service.js")), false);
  serviceinfo = JSON.parse(fs.readFileSync(path.join(tv, "APPS", "pkgs", "serviceinfo.json"), "utf8"));
  assert.equal(serviceinfo["nuvio-tv"], undefined);
  assert.deepEqual(serviceinfo.other, { type: "ExtJSService", subType: "normal", main: "/APPS/pkgs/other.js" });
  assert.deepEqual(serviceinfo.autoStart, ["other"]);
  appinfo = JSON.parse(fs.readFileSync(path.join(tv, "APPS", "websdk", "Appinfo.json"), "utf8"));
  assert.deepEqual(appinfo.AppInfo, [
    { Id: "other-app", AppName: "Other", Title: "Other", URL: "http://127.0.0.1:1/" }
  ]);
  bootList = JSON.parse(fs.readFileSync(bootListFile, "utf8"));
  assert.deepEqual(bootList.map((entry) => entry.id), ["ipchandler", "tvinfo"]);
  assert.equal(fs.existsSync(bootDir), false);
});

test("TV module rolls back current and registries when a registry write fails", async (t) => {
  process.env.NUVIO_VIDAA_TEST = "1";
  t.after(() => delete process.env.NUVIO_VIDAA_TEST);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-rollback-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const tv = await makeTv(t, "rollback");
  const zip1 = await makeZip(path.join(dir, "1.8.3.zip"), "1.8.3");
  const zip2 = await makeZip(path.join(dir, "1.8.4.zip"), "1.8.4");
  const tvModule = require("../src/vidaa-install/tv.js");
  const s1 = createSession({ ip: "127.0.0.1", packagePath: zip1 });
  const u1 = await s1.start();
  assert.equal((await tvModule({ base: u1.url, testRoot: tv })).ok, true);
  s1.stop();
  const root = path.join(tv, "APPS", "nuvio-app");
  const activeBefore = fs.readFileSync(path.join(root, "active.json"), "utf8");
  const linkBefore = fs.readlinkSync(path.join(root, "current"));
  const serviceBefore = fs.readFileSync(path.join(tv, "APPS", "pkgs", "serviceinfo.json"), "utf8");
  const appBefore = fs.readFileSync(path.join(tv, "APPS", "websdk", "Appinfo.json"), "utf8");
  const appFile = path.join(tv, "APPS", "websdk", "Appinfo.json");
  fs.chmodSync(appFile, 0o444);
  let result;
  const s2 = createSession({ ip: "127.0.0.1", packagePath: zip2 });
  const u2 = await s2.start();
  try {
    result = await tvModule({ base: u2.url, testRoot: tv });
  } finally {
    s2.stop();
    fs.chmodSync(appFile, 0o644);
  }
  assert.equal(result.ok, false);
  assert.equal(fs.readFileSync(path.join(root, "active.json"), "utf8"), activeBefore);
  assert.equal(fs.readlinkSync(path.join(root, "current")), linkBefore);
  assert.equal(fs.readFileSync(path.join(tv, "APPS", "pkgs", "serviceinfo.json"), "utf8"), serviceBefore);
  assert.equal(fs.readFileSync(path.join(tv, "APPS", "websdk", "Appinfo.json"), "utf8"), appBefore);
  assert.equal(
    fs.readdirSync(root).some((name) => name.startsWith(".staging-") || name.startsWith(".incoming-")),
    false
  );
});

test("TV module reports errors without changing the installed version", async (t) => {
  process.env.NUVIO_VIDAA_TEST = "1";
  t.after(() => delete process.env.NUVIO_VIDAA_TEST);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-fail-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const tv = await makeTv(t, "fail");
  const zip1 = await makeZip(path.join(dir, "1.8.3.zip"), "1.8.3");
  const zip2 = await makeZip(path.join(dir, "1.8.4.zip"), "1.8.4");
  const tvModule = require("../src/vidaa-install/tv.js");
  const session = createSession({ ip: "127.0.0.1", packagePath: zip1 });
  const started = await session.start();
  assert.equal((await tvModule({ base: started.url, testRoot: tv })).ok, true);
  session.stop();
  const root = path.join(tv, "APPS", "nuvio-app");
  const activeBefore = fs.readFileSync(path.join(root, "active.json"), "utf8");
  const linkBefore = fs.readlinkSync(path.join(root, "current"));
  const servicesBefore = fs.readFileSync(path.join(tv, "APPS", "pkgs", "serviceinfo.json"), "utf8");
  const appsBefore = fs.readFileSync(path.join(tv, "APPS", "websdk", "Appinfo.json"), "utf8");

  const http = require("node:http");
  const zipBytes = await fsp.readFile(zip2);
  const server = http.createServer((req, res) => {
    if (req.url === "/n/x/api/config") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({
          action: "install",
          version: "1.8.4",
          packageSha256: "0".repeat(64),
          packageSize: zipBytes.length
        })
      );
    }
    if (req.url === "/n/x/package.zip") {
      res.writeHead(200, { "Content-Type": "application/zip" });
      return res.end(zipBytes);
    }
    if (req.url === "/n/x/api/event") {
      req.resume();
      res.writeHead(200);
      return res.end("{}");
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const bad = await tvModule({
    base: "http://127.0.0.1:" + server.address().port + "/n/x/",
    testRoot: tv
  });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /hash/i);
  assert.equal(fs.readFileSync(path.join(root, "active.json"), "utf8"), activeBefore);
  assert.equal(fs.readlinkSync(path.join(root, "current")), linkBefore);
  assert.equal(fs.readFileSync(path.join(tv, "APPS", "pkgs", "serviceinfo.json"), "utf8"), servicesBefore);
  assert.equal(fs.readFileSync(path.join(tv, "APPS", "websdk", "Appinfo.json"), "utf8"), appsBefore);
  const serviceinfo = JSON.parse(fs.readFileSync(path.join(tv, "APPS", "pkgs", "serviceinfo.json"), "utf8"));
  const active = JSON.parse(fs.readFileSync(path.join(root, "active.json"), "utf8"));
  assert.equal(serviceinfo["nuvio-tv"].main, "/APPS/pkgs/nuvio-tv-service.js");
  assert.deepEqual(serviceinfo.autoStart, ["other", "nuvio-tv"]);
});

test("TV module creates a missing Appinfo.json registry on install", async (t) => {
  process.env.NUVIO_VIDAA_TEST = "1";
  t.after(() => delete process.env.NUVIO_VIDAA_TEST);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-no-appinfo-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const tv = await makeTv(t, "no-appinfo");
  const appFile = path.join(tv, "APPS", "websdk", "Appinfo.json");
  fs.rmSync(appFile);
  const zip = await makeZip(path.join(dir, "2.0.0.zip"), "2.0.0");
  const tvModule = require("../src/vidaa-install/tv.js");
  const session = createSession({ ip: "127.0.0.1", packagePath: zip });
  const started = await session.start();
  const result = await tvModule({ base: started.url, testRoot: tv });
  session.stop();
  assert.equal(result.ok, true, result.error);
  assert.equal(result.version, "2.0.0");
  assert.equal(fs.statSync(appFile).mode & 0o777, 0o664);
  const appinfo = JSON.parse(fs.readFileSync(appFile, "utf8"));
  assert.equal(appinfo.AppInfo.length, 1);
  assert.equal(appinfo.AppInfo[0].Id, "nuvio-tv");
  assert.equal(appinfo.AppInfo[0].URL, "http://127.0.0.1:8810/");
  const active = JSON.parse(fs.readFileSync(path.join(tv, "APPS", "nuvio-app", "active.json"), "utf8"));
  assert.equal(active.version, "2.0.0");
});

test("VIDAA generated launcher sources are valid JavaScript", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/vidaa-install/tv.js"), "utf8");
  for (const name of ["LAUNCHER_SOURCE", "BOOT_LAUNCHER_SOURCE"]) {
    const match = new RegExp("const " + name + " = `([\\s\\S]*?)`;").exec(source);
    assert.ok(match, name);
    const generated = new Function("return `" + match[1] + "`;")();
    assert.doesNotThrow(() => new Function(generated), name);
  }
});

test("TV module reports read-only VIDAA diagnostics to the Installer log", async (t) => {
  process.env.NUVIO_VIDAA_TEST = "1";
  t.after(() => delete process.env.NUVIO_VIDAA_TEST);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-diag-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const tv = await makeTv(t, "diag");
  const zip = await makeZip(path.join(dir, "1.9.6.zip"), "1.9.6");
  const tvModule = require("../src/vidaa-install/tv.js");
  const logs = [];
  const session = createSession({
    ip: "127.0.0.1",
    packagePath: zip,
    emit: (_type, text) => logs.push({ type: _type, text })
  });
  t.after(() => session.stop());
  const started = await session.start();
  assert.equal((await tvModule({ base: started.url, testRoot: tv })).ok, true);
  const manager = path.join(tv, "APPS", "pkgs", "tv.vidaa.jsservice.basic", "current");
  fs.mkdirSync(path.join(manager, "lib"), { recursive: true });
  fs.mkdirSync(path.join(manager, "services"), { recursive: true });
  fs.writeFileSync(path.join(manager, "lib", "serviceManager.js"), "x".repeat(500) + ' start("basic", "serviceList.json");');
  fs.writeFileSync(path.join(manager, "services", "serviceList.json"), '[{"id":"tvinfo","autoStart":true}]');
  const result = await tvModule({ base: started.url, testRoot: tv, diagnose: true });
  assert.equal(result.ok, true);
  assert.match(result.serviceManager["lib/serviceManager.js"].fragments[0], /serviceList\.json/);
  assert.deepEqual(result.serviceManager["lib/router/route.js"], { error: "ENOENT" });
  assert.deepEqual(result.serviceManager.serviceList, [{ id: "tvinfo", autoStart: true }]);
  assert.match(logs.map((entry) => entry.text).join("\n"), /VIDAA diagnostics: \{"serviceManager"/);
  assert.equal(result.report.serviceinfoCurrent.entry.type, "ExtJSService");
  assert.equal(result.report.launcher.exists, true);
  assert.equal(result.report.active.version, "1.9.6");
  assert.equal(result.report.active.fileCount, Object.keys(JSON.parse(fs.readFileSync(path.join(tv, "APPS", "nuvio-app", "active.json"), "utf8")).files).length);
  assert.equal(typeof result.report.loopback8810, "boolean");
  assert.equal(result.report.launchLog.exists, false);
  assert.equal(result.report.versions[0].service.exists, true);
  assert.match(
    logs.map((entry) => entry.text).join("\n"),
    /VIDAA diagnostics: .*"serviceinfoCurrent"/
  );
  assert.match(fs.readFileSync(path.join(__dirname, "../src/vidaa-install/index.html"), "utf8"), /Run TV diagnostics/);
  assert.match(
    fs.readFileSync(path.join(__dirname, "../src/renderer/renderer.js"), "utf8"),
    /payload\.text\?\.startsWith\("VIDAA diagnostics:"\)/
  );
});

test("TV module still installs when chmod of a registry is not permitted", async (t) => {
  process.env.NUVIO_VIDAA_TEST = "1";
  t.after(() => delete process.env.NUVIO_VIDAA_TEST);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-chmod-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const tv = await makeTv(t, "chmod");
  const zip = await makeZip(path.join(dir, "1.9.5.zip"), "1.9.5");
  const serviceFile = path.join(tv, "APPS", "pkgs", "serviceinfo.json");
  const appFile = path.join(tv, "APPS", "websdk", "Appinfo.json");
  fs.chmodSync(serviceFile, 0o660);
  fs.chmodSync(appFile, 0o660);
  const tvModule = require("../src/vidaa-install/tv.js");
  const originalChmod = fs.chmodSync;
  fs.chmodSync = () => {
    throw Object.assign(new Error("EPERM: operation not permitted, chmod"), { code: "EPERM" });
  };
  try {
    const session = createSession({ ip: "127.0.0.1", packagePath: zip });
    const started = await session.start();
    const result = await tvModule({ base: started.url, testRoot: tv });
    session.stop();
    assert.equal(result.ok, true, result.error);
  } finally {
    fs.chmodSync = originalChmod;
  }
  const serviceinfo = JSON.parse(fs.readFileSync(serviceFile, "utf8"));
  assert.equal(serviceinfo["nuvio-tv"].type, "ExtJSService");
});

test("TV module repairs registry permissions and reports English progress messages", async (t) => {
  process.env.NUVIO_VIDAA_TEST = "1";
  t.after(() => delete process.env.NUVIO_VIDAA_TEST);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-perms-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const tv = await makeTv(t, "perms");
  const zip = await makeZip(path.join(dir, "1.9.1.zip"), "1.9.1");
  const serviceFile = path.join(tv, "APPS", "pkgs", "serviceinfo.json");
  const appFile = path.join(tv, "APPS", "websdk", "Appinfo.json");
  fs.chmodSync(serviceFile, 0o640);
  fs.chmodSync(appFile, 0o640);
  const tvModule = require("../src/vidaa-install/tv.js");
  const logs = [];
  const session = createSession({
    ip: "127.0.0.1",
    packagePath: zip,
    emit: (_type, text) => logs.push(text)
  });
  const started = await session.start();
  const page = await (await fetch(started.url)).text();
  assert.match(page, /<html lang="en">/);
  assert.match(page, /Ready to install\./);
  assert.doesNotMatch(page, /Preparazione|Attendi|Installazione Nuvio TV|Verifica pacchetto/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "../src/vidaa-install/tv.js"), "utf8"), /Installazione|Verifica pacchetto|Rimozione Nuvio TV|installato/);
  assert.match(session.state.message, /ready to install/i);
  assert.equal((await tvModule({ base: started.url, testRoot: tv })).ok, true);
  session.stop();
  assert.equal(fs.statSync(serviceFile).mode & 0o777, 0o664);
  assert.equal(fs.statSync(appFile).mode & 0o777, 0o664);
  const allLogs = logs.join("\n");
  assert.match(allLogs, /Downloading Nuvio TV/);
  assert.match(allLogs, /Verifying package/);
  assert.match(allLogs, /Installing Nuvio TV 1\.9\.1/);
  assert.doesNotMatch(allLogs, /Installazione|Verifica pacchetto|Rimozione Nuvio TV|installato/);

  const removeSession = createSession({ ip: "127.0.0.1", action: "uninstall" });
  const removeStart = await removeSession.start();
  assert.equal((await tvModule({ base: removeStart.url, testRoot: tv })).ok, true);
  removeSession.stop();
  assert.equal(fs.statSync(serviceFile).mode & 0o777, 0o664);
  assert.equal(fs.statSync(appFile).mode & 0o777, 0o664);
});

test("VIDAA boot serviceList fallback survives a stock serviceinfo reset", async (t) => {
  process.env.NUVIO_VIDAA_TEST = "1";
  t.after(() => delete process.env.NUVIO_VIDAA_TEST);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-boot-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const tv = await makeTv(t, "boot");
  const zip = await makeZip(path.join(dir, "1.9.6.zip"), "1.9.6");
  const tvModule = require("../src/vidaa-install/tv.js");
  const session = createSession({ ip: "127.0.0.1", packagePath: zip });
  const started = await session.start();
  assert.equal((await tvModule({ base: started.url, testRoot: tv })).ok, true);
  const services = path.join(tv, "APPS", "pkgs", "tv.vidaa.jsservice.basic", "current", "services");
  const listFile = path.join(services, "serviceList.json");
  const bootDir = path.join(services, "nuvio-tv-boot");
  const serviceinfoFile = path.join(tv, "APPS", "pkgs", "serviceinfo.json");
  // The firmware resets serviceinfo.json at boot when checkId is absent.
  fs.writeFileSync(serviceinfoFile, JSON.stringify({ format: "1.0", checkId: -1 }));
  const diag = await tvModule({ base: started.url, testRoot: tv, diagnose: true });
  assert.equal(diag.ok, true);
  assert.equal(diag.report.serviceinfoCurrent.entry, null);
  assert.equal(diag.report.bootService.length, 1);
  assert.equal(diag.report.bootService[0].entry.id, "nuvio-tv-boot");
  assert.equal(diag.report.bootService[0].entry.autoStart, true);
  assert.equal(diag.report.bootService[0].module.exists, true);
  assert.equal(diag.report.bootService[0].package.exists, true);
  assert.ok(diag.serviceManager.serviceList.some((entry) => entry.id === "nuvio-tv-boot"));
  const removeSession = createSession({ ip: "127.0.0.1", action: "uninstall" });
  const removeStart = await removeSession.start();
  assert.equal((await tvModule({ base: removeStart.url, testRoot: tv })).ok, true);
  session.stop();
  removeSession.stop();
  const list = JSON.parse(fs.readFileSync(listFile, "utf8"));
  assert.deepEqual(list.map((entry) => entry.id), ["ipchandler", "tvinfo"]);
  assert.equal(fs.existsSync(bootDir), false);
});

test("VIDAA install still succeeds when the basic serviceList is read-only", async (t) => {
  process.env.NUVIO_VIDAA_TEST = "1";
  t.after(() => delete process.env.NUVIO_VIDAA_TEST);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "vidaa-bootro-"));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const tv = await makeTv(t, "bootro");
  const zip = await makeZip(path.join(dir, "1.9.6.zip"), "1.9.6");
  const tvModule = require("../src/vidaa-install/tv.js");
  const services = path.join(tv, "APPS", "pkgs", "tv.vidaa.jsservice.basic", "current", "services");
  const listFile = path.join(services, "serviceList.json");
  const before = fs.readFileSync(listFile, "utf8");
  fs.chmodSync(listFile, 0o444);
  const session = createSession({ ip: "127.0.0.1", packagePath: zip });
  const started = await session.start();
  try {
    const result = await tvModule({ base: started.url, testRoot: tv });
    assert.equal(result.ok, true, result.error);
  } finally {
    session.stop();
    fs.chmodSync(listFile, 0o644);
  }
  assert.equal(fs.readFileSync(listFile, "utf8"), before);
  assert.equal(fs.existsSync(path.join(services, "nuvio-tv-boot")), false);
  const serviceinfo = JSON.parse(fs.readFileSync(path.join(tv, "APPS", "pkgs", "serviceinfo.json"), "utf8"));
  assert.equal(serviceinfo["nuvio-tv"].type, "ExtJSService");
  const removeSession = createSession({ ip: "127.0.0.1", action: "uninstall" });
  const removeStart = await removeSession.start();
  assert.equal((await tvModule({ base: removeStart.url, testRoot: tv })).ok, true);
  removeSession.stop();
});

test("TV module sends the shared Nuvio log to the Installer over loopback", async (t) => {
  process.env.NUVIO_VIDAA_TEST = "1";
  t.after(() => delete process.env.NUVIO_VIDAA_TEST);
  const http = require("node:http");
  const tv = await makeTv(t, "logs");
  const tvModule = require("../src/vidaa-install/tv.js");
  const share = http.createServer((req, res) => {
    if (req.headers["x-nuvio-log-code"] !== "123456") return res.writeHead(403).end();
    assert.equal(req.url, "/logs?snapshot=1");
    res.writeHead(200);
    for (let i = 0; i < 300; i++) {
      res.write(JSON.stringify({ isoTime: "2026-12-31T10:00:00.000Z", source: "app", message: "[hero-trace] #" + i + " " + "x".repeat(200) }) + "\n");
    }
    res.end(JSON.stringify({ source: "app", message: "GET https://user:pw@addon.test/KEY123/stream?token=abc api_key=zzz" }) + "\n");
  });
  await new Promise((resolve) => share.listen(0, "127.0.0.1", resolve));
  t.after(() => share.close());
  const events = [];
  const session = createSession({ ip: "127.0.0.1", action: "logs", emit: (_type, text) => events.push(text) });
  t.after(() => session.stop());
  const { url } = await session.start();
  assert.equal((await (await fetch(url + "api/config")).json()).action, "logs");
  const logPorts = [share.address().port];

  const sent = await tvModule({ base: url, testRoot: tv, logCode: "123456", logPorts });
  assert.deepEqual(sent, { ok: true, lines: 301 });
  const lines = events
    .filter((text) => text.startsWith("VIDAA diagnostics: "))
    .map((text) => JSON.parse(text.replace("VIDAA diagnostics: ", "")))
    .flatMap((report) => report.log || []);
  assert.equal(lines.length, 301, "no batch is cut by the Installer");
  assert.match(lines[299], /#299 /);
  assert.match(lines[300], /https:\/\/addon\.test\/…/);
  assert.doesNotMatch(lines[300], /KEY123|abc|zzz|pw@/);
  assert.equal(session.state.phase, "done");
  assert.equal(session.state.needsRestart, false);

  const wrong = await tvModule({ base: url, testRoot: tv, logCode: "000000", logPorts });
  assert.match(wrong.error, /Invalid log code/);
  assert.match(session.state.error, /Invalid log code/);
  await new Promise((resolve) => share.close(resolve));
  const off = await tvModule({ base: url, testRoot: tv, logCode: "123456", logPorts });
  assert.match(off.error, /No active log sharing/);
  assert.equal(session.state.phase, "error");
  assert.equal(fs.existsSync(path.join(tv, "APPS", "nuvio-app", "versions")), false, "nothing is installed");
  assert.equal((await tvModule({ base: url, testRoot: tv })).ok, false, "a log session never installs");
});
