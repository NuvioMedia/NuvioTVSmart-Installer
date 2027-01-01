"use strict";
// Runs inside the TV's Node service process after the TV Browser page stages it.
// All writes stay under /APPS/nuvio-app and the two VIDAA registries, with backups.
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const { URL } = require("url");

const APP_ID = "nuvio-tv";
const TILE_ID = "nuvio-tv";
const ORIGIN = "http://127.0.0.1:8810";
const ICON = ORIGIN + "/assets/images/tizenIcon.png";
const LAUNCHER_NAME = "nuvio-tv-service.js";
const LAUNCHER_MAIN = "/APPS/pkgs/" + LAUNCHER_NAME;
const LAUNCHER_SOURCE = `"use strict";
// Loaded by the TV service manager from /APPS/pkgs; reads the active version at boot.
const fs = require("fs");
const path = require("path");
const Module = require("module");
const root = "/APPS/nuvio-app";
function note(text) {
  try {
    fs.appendFileSync(
      path.join(root, "service-launch.log"),
      new Date().toISOString() + " " + text + "\\n"
    );
  } catch (_) {}
}
let file = path.join(root, "current", "service.cjs");
try {
  const active = JSON.parse(fs.readFileSync(path.join(root, "active.json"), "utf8"));
  const id = String((active && active.id) || "");
  if (/^[0-9A-Za-z._-]+$/.test(id)) {
    const candidate = path.join(root, "versions", id, "service.cjs");
    if (fs.existsSync(candidate)) file = candidate;
  }
} catch (_) {}
let Service;
try {
  const target = { exports: {} };
  new Function("require", "module", "exports", "__filename", "__dirname", fs.readFileSync(file, "utf8"))(
    Module.createRequire(file),
    target,
    target.exports,
    file,
    path.dirname(file)
  );
  Service = target.exports;
  note("loaded " + file);
} catch (error) {
  note("load failed: " + ((error && error.stack) || error));
  throw error;
}
class VidaaLauncherService extends Service {
  constructor(entry, options) {
    try {
      super(entry, options);
      note("constructed");
    } catch (error) {
      note("constructor failed: " + ((error && error.stack) || error));
      throw error;
    }
  }
  async start() {
    note("start called");
    try {
      await super.start();
      note("started");
    } catch (error) {
      note("start failed: " + ((error && error.stack) || error));
      throw error;
    }
  }
  async stop() {
    try {
      await super.stop();
    } finally {
      note("stopped");
    }
  }
}
module.exports = VidaaLauncherService;
`;
const BOOT_SERVICE_ID = "nuvio-tv-boot";
const BOOT_SERVICE_DIRS = [
  "/APPS/pkgs/tv.vidaa.jsservice.basic/CHA/services",
  "/APPS/pkgs/tv.vidaa.jsservice.basic/current/services"
];
const BOOT_LAUNCHER_SOURCE = `"use strict";
// Loaded by the VIDAA basic serviceList at boot; starts Nuvio TV when
// serviceinfo.json did not keep its entry across the restart.
const { EventEmitter } = require("events");
const fs = require("fs");
const net = require("net");
const LOG = "/APPS/nuvio-app/service-launch.log";
function note(text) {
  try {
    fs.appendFileSync(LOG, new Date().toISOString() + " boot: " + text + "\\n");
  } catch (_) {}
}
function portOpen(port) {
  return new Promise((resolve) => {
    let done = false;
    const socket = net.connect(port, "127.0.0.1");
    const finish = (value) => {
      if (done) return;
      done = true;
      try {
        socket.destroy();
      } catch (_) {}
      resolve(value);
    };
    socket.on("connect", () => finish(true));
    socket.on("error", () => finish(false));
    socket.setTimeout(1000, () => finish(false));
  });
}
class NuvioTvBootService extends EventEmitter {
  constructor(entry) {
    super();
    this.entry = entry || {};
    this.id = "nuvio-tv-boot";
    this.sid = this.id;
    this.background = true;
    this.permission = null;
    this.inner = null;
    this.started = false;
    this.supportedAPI = [];
  }
  isWorking() {
    try {
      return !!(this.inner && this.inner.isWorking && this.inner.isWorking());
    } catch (_) {
      return false;
    }
  }
  hasListener() {
    return false;
  }
  register() {
    return true;
  }
  unregister() {}
  callAPI() {}
  start() {
    if (!this.started) {
      this.started = true;
      let serviceinfoExpected = false;
      try {
        const info = JSON.parse(fs.readFileSync("/APPS/pkgs/serviceinfo.json", "utf8"));
        serviceinfoExpected = !!(
          info &&
          info["nuvio-tv"] &&
          Array.isArray(info.autoStart) &&
          info.autoStart.includes("nuvio-tv")
        );
      } catch (_) {}
      const wait = serviceinfoExpected ? 4500 : 1200;
      note(
        "start called uid=" +
          (typeof process.getuid === "function" ? process.getuid() : -1) +
          " wait=" +
          wait +
          " serviceinfo=" +
          serviceinfoExpected
      );
      setTimeout(async () => {
        try {
          if (await portOpen(8810)) {
            note("port 8810 already open, skipping");
            return;
          }
          let Service;
          try {
            Service = require("/APPS/pkgs/nuvio-tv-service.js");
          } catch (error) {
            note("launcher require failed, using current: " + ((error && error.message) || error));
            Service = require("/APPS/nuvio-app/current/service.cjs");
          }
          note("launcher loaded");
          const instance = new Service(this.entry);
          this.inner = instance;
          await instance.start();
          note("started");
        } catch (error) {
          note("start failed: " + ((error && error.stack) || error));
        }
      }, wait);
      try {
        this.emit("started", this.id);
      } catch (error) {
        note("emit started failed: " + ((error && error.stack) || error));
      }
    }
    return Promise.resolve();
  }
  stop() {
    const instance = this.inner;
    this.inner = null;
    this.started = false;
    try {
      if (instance && instance.stop) Promise.resolve(instance.stop()).catch(() => {});
    } catch (_) {}
    try {
      this.emit("stopped", this.id);
    } catch (_) {}
    return Promise.resolve();
  }
}
module.exports = NuvioTvBootService;
`;
const REQUIRED = [
  "service.cjs",
  "engine.cjs",
  "engine-worker.cjs",
  "usenet-worker.cjs",
  "usenet-provider-tune.cjs",
  "web/index.html",
  "web/nuvio.env.js",
  "web/app.bundle.js"
];
const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function locations(args) {
  if (args && args.testRoot && process.env.NUVIO_VIDAA_TEST === "1") {
    const base = args.testRoot;
    return {
      apps: path.join(base, "APPS"),
      root: path.join(base, "APPS", "nuvio-app"),
      serviceinfo: path.join(base, "APPS", "pkgs", "serviceinfo.json"),
      appinfo: path.join(base, "APPS", "websdk", "Appinfo.json"),
      launcher: path.join(base, "APPS", "pkgs", LAUNCHER_NAME),
      bootServices: [
        path.join(base, "APPS", "pkgs", "tv.vidaa.jsservice.basic", "current", "services")
      ]
    };
  }
  return {
    apps: "/APPS",
    root: "/APPS/nuvio-app",
    serviceinfo: "/APPS/pkgs/serviceinfo.json",
    appinfo: "/APPS/websdk/Appinfo.json",
    launcher: LAUNCHER_MAIN,
    bootServices: BOOT_SERVICE_DIRS
  };
}

function request(url, options = {}) {
  return new Promise((resolve, reject) => {
    let target;
    try {
      target = new URL(url);
    } catch {
      reject(new Error("Invalid URL"));
      return;
    }
    if (!["http:", "https:"].includes(target.protocol)) {
      reject(new Error("Unsupported URL"));
      return;
    }
    const lib = target.protocol === "https:" ? https : http;
    const req = lib.request(
      target,
      {
        method: options.method || "GET",
        headers: options.headers || {},
        timeout: options.timeout || 30000
      },
      (res) => resolve(res)
    );
    req.on("timeout", () => req.destroy(new Error("Request timeout")));
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function readJson(url, timeout = 10000) {
  const res = await request(url, { timeout });
  if (res.statusCode !== 200) {
    res.resume();
    throw new Error("HTTP " + res.statusCode);
  }
  const chunks = [];
  for await (const chunk of res) {
    chunks.push(chunk);
    if (chunks.reduce((n, c) => n + c.length, 0) > 1024 * 1024) throw new Error("Response too large");
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function postEvent(base, event, wait = false) {
  const body = Buffer.from(JSON.stringify(event));
  const send = async () => {
    const res = await request(base + "api/event", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": body.length },
      body,
      timeout: 4000
    });
    await new Promise((resolve) => {
      res.once("end", resolve);
      res.once("error", resolve);
      res.resume();
    });
  };
  if (!wait) {
    send().catch(() => {});
    return;
  }
  try {
    await send();
  } catch {
    await sleep(300);
    await send().catch(() => {});
  }
}

async function download(url, target, onProgress) {
  let res = await request(url, { timeout: 30000 });
  for (let redirects = 0; res.statusCode >= 300 && res.statusCode < 400 && redirects < 5; redirects++) {
    const location = res.headers.location;
    res.resume();
    if (!location) throw new Error("Invalid redirect");
    res = await request(new URL(location, url).href, { timeout: 30000 });
  }
  if (res.statusCode !== 200) {
    res.resume();
    throw new Error("Download failed: HTTP " + res.statusCode);
  }
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  const out = fs.createWriteStream(target, { mode: 0o644 });
  let received = 0;
  let lastReport = 0;
  await new Promise((resolve, reject) => {
    res.on("data", (chunk) => {
      received += chunk.length;
      const now = Date.now();
      if (now - lastReport >= 300) {
        lastReport = now;
        onProgress?.(received, Number(res.headers["content-length"]) || 0);
      }
    });
    res.on("error", reject);
    out.on("error", reject);
    out.on("finish", resolve);
    res.pipe(out);
  });
  onProgress?.(received, received);
  return received;
}

function validPath(name) {
  if (typeof name !== "string" || !name || name.includes("\\") || name.startsWith("/")) return false;
  return name.split("/").every((part) => part && part !== "." && part !== "..");
}

function readZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw new Error("Invalid archive");
  let eocd = -1;
  const start = Math.max(0, buffer.length - 22 - 65535);
  for (let i = buffer.length - 22; i >= start; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Invalid archive: no end record");
  if (buffer.readUInt16LE(eocd + 4) !== 0 || buffer.readUInt16LE(eocd + 6) !== 0) {
    throw new Error("Multi-disk archives are not supported");
  }
  const count = buffer.readUInt16LE(eocd + 10);
  const size = buffer.readUInt32LE(eocd + 12);
  const offset = buffer.readUInt32LE(eocd + 16);
  if (offset + size > buffer.length || count > 10000) throw new Error("Invalid archive directory");
  const entries = [];
  const seen = new Set();
  let p = offset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== 0x02014b50) throw new Error("Invalid archive entry");
    const flags = buffer.readUInt16LE(p + 8);
    if (flags & 1) throw new Error("Encrypted archive entries are not supported");
    const method = buffer.readUInt16LE(p + 10);
    const compressedSize = buffer.readUInt32LE(p + 20);
    const uncompressedSize = buffer.readUInt32LE(p + 24);
    const nameLength = buffer.readUInt16LE(p + 28);
    const extraLength = buffer.readUInt16LE(p + 30);
    const commentLength = buffer.readUInt16LE(p + 32);
    const localOffset = buffer.readUInt32LE(p + 42);
    const end = p + 46 + nameLength + extraLength + commentLength;
    if (end > buffer.length) throw new Error("Invalid archive entry");
    const name = buffer.toString("utf8", p + 46, p + 46 + nameLength);
    p = end;
    if (name.endsWith("/")) continue;
    if (!validPath(name)) throw new Error("Unsafe archive path: " + name);
    if (seen.has(name)) throw new Error("Duplicate archive path: " + name);
    seen.add(name);
    if (compressedSize > 128 * 1024 * 1024 || uncompressedSize > 128 * 1024 * 1024) {
      throw new Error("Archive entry too large: " + name);
    }
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error("Invalid archive entry header");
    }
    const localName = buffer.readUInt16LE(localOffset + 26);
    const localExtra = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localName + localExtra;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) throw new Error("Truncated archive entry: " + name);
    const compressed = buffer.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) data = zlib.inflateRawSync(compressed);
    else throw new Error("Unsupported archive compression for " + name);
    if (data.length !== uncompressedSize) throw new Error("Archive entry size mismatch: " + name);
    entries.push({ name, data });
  }
  return entries;
}

function validatePackage(entries) {
  const byName = new Map(entries.map((entry) => [entry.name, entry.data]));
  if (byName.has("web/preview.js")) throw new Error("Guest preview cannot be installed");
  const manifestBytes = byName.get("vidaa.json");
  if (!manifestBytes) throw new Error("Missing vidaa.json");
  let manifest;
  try {
    manifest = JSON.parse(manifestBytes.toString("utf8"));
  } catch {
    throw new Error("Invalid vidaa.json");
  }
  if (
    manifest.platform !== "vidaa" ||
    manifest.application !== "com.nuvio.tv" ||
    manifest.format !== 1 ||
    manifest.entry !== "service.cjs" ||
    !/^\d+\.\d+\.\d+$/.test(String(manifest.version || "")) ||
    !manifest.files ||
    typeof manifest.files !== "object"
  ) {
    throw new Error("Invalid VIDAA package manifest");
  }
  for (const name of REQUIRED) {
    if (!Object.prototype.hasOwnProperty.call(manifest.files, name)) {
      throw new Error("Missing VIDAA runtime file: " + name);
    }
  }
  for (const name of Object.keys(manifest.files)) {
    if (!validPath(name) || name === "vidaa.json") throw new Error("Invalid manifest path");
    const data = byName.get(name);
    if (!data) throw new Error("Missing package file: " + name);
    if (sha256(data) !== manifest.files[name]) throw new Error("File hash mismatch: " + name);
  }
  for (const entry of entries) {
    if (entry.name !== "vidaa.json" && !Object.prototype.hasOwnProperty.call(manifest.files, entry.name)) {
      throw new Error("Unexpected package file: " + entry.name);
    }
  }
  return { manifest, manifestBytes, byName };
}

function syncFile(file) {
  try {
    const fd = fs.openSync(file, "r+");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {}
}

function syncDir(dir) {
  try {
    const fd = fs.openSync(dir, "r");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {}
}

function writeRegistry(file, text) {
  let stat = null;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (stat) {
    if (!stat.isFile()) throw new Error("Registry is not a regular file: " + file);
    // Overwrite the existing inode: the TV launcher reads this file with a
    // different uid/gid, so keep its owner/group and restore the stock 0664
    // mode if an older Installer left it at 0640.
    fs.writeFileSync(file, text);
    const repaired = (stat.mode & 0o777) | 0o664;
    if (repaired !== (stat.mode & 0o777)) {
      try {
        fs.chmodSync(file, repaired);
      } catch {
        // Some firmwares keep Appinfo.json owned by another service user;
        // the in-place write already worked, so do not fail the install.
      }
    }
  } else {
    const temp = file + ".nuvio-" + crypto.randomBytes(4).toString("hex");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temp, text, { mode: 0o664 });
    try {
      fs.chmodSync(temp, 0o664);
    } catch {}
    fs.renameSync(temp, file);
  }
  if (fs.readFileSync(file, "utf8") !== text) throw new Error("Readback failed for " + file);
  syncFile(file);
}

function readRegistry(file, fallback = null) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile()) throw new Error("Registry is not a regular file: " + file);
  return fs.readFileSync(file, "utf8");
}

function backup(backups, name, original) {
  if (original === null) return;
  fs.mkdirSync(backups, { recursive: true, mode: 0o755 });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = path.join(backups, name + "." + stamp + "." + crypto.randomBytes(3).toString("hex") + ".json");
  fs.writeFileSync(target, original, { mode: 0o644, flag: "wx" });
}

function updateServiceInfo(original, mainPath) {
  const data = original === null ? { format: 1 } : JSON.parse(original);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid serviceinfo.json");
  if (data.format === undefined) data.format = 1;
  // Some firmwares rewrite serviceinfo.json to its stock format-only content
  // at boot unless the Sidee-style checkId marker is present.
  if (data.checkId === undefined) data.checkId = -1;
  data[APP_ID] = { type: "ExtJSService", subType: "normal", main: mainPath };
  const auto = Array.isArray(data.autoStart) ? data.autoStart.filter((id) => typeof id === "string") : [];
  if (!auto.includes(APP_ID)) auto.push(APP_ID);
  data.autoStart = auto;
  return JSON.stringify(data);
}

function updateAppInfo(original) {
  const data = original === null ? { AppInfo: [] } : JSON.parse(original);
  if (!data || !Array.isArray(data.AppInfo)) throw new Error("Invalid Appinfo.json");
  data.AppInfo = data.AppInfo.filter((entry) => !entry || entry.Id !== TILE_ID);
  data.AppInfo.push({
    Id: TILE_ID,
    AppName: "Nuvio",
    Title: "Nuvio",
    URL: ORIGIN + "/",
    StartCommand: ORIGIN + "/",
    IconURL: ICON,
    Icon_96: ICON,
    Image: ICON,
    Thumb: ICON,
    Type: "Browser",
    StoreType: "custom",
    InstallTime: new Date().toISOString().slice(0, 10),
    RunTimes: 0,
    PreInstall: false
  });
  return JSON.stringify(data);
}

function writeLauncher(loc) {
  try {
    fs.mkdirSync(path.dirname(loc.launcher), { recursive: true });
    fs.writeFileSync(loc.launcher, LAUNCHER_SOURCE, { mode: 0o644 });
    const valid = fs.readFileSync(loc.launcher, "utf8") === LAUNCHER_SOURCE;
    if (valid) syncFile(loc.launcher);
    return valid;
  } catch {
    return false;
  }
}

function bootServiceDirs(loc) {
  const dirs = [];
  const seen = new Set();
  for (const dir of loc.bootServices || []) {
    try {
      if (!fs.existsSync(path.join(dir, "serviceList.json"))) continue;
      const real = fs.realpathSync(dir);
      if (seen.has(real)) continue;
      seen.add(real);
      dirs.push(dir);
    } catch {}
  }
  return dirs;
}

function addBootServiceEntry(original) {
  let list;
  try {
    list = JSON.parse(original);
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  if (list.some((entry) => entry && entry.id === BOOT_SERVICE_ID)) return original;
  list.push({ id: BOOT_SERVICE_ID, autoStart: true, isKeepAlive: false });
  return JSON.stringify(list, null, 4) + "\n";
}

function removeBootServiceEntry(original) {
  let list;
  try {
    list = JSON.parse(original);
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  const next = list.filter((entry) => !entry || entry.id !== BOOT_SERVICE_ID);
  if (next.length === list.length) return original;
  return JSON.stringify(next, null, 4) + "\n";
}

function writeBootList(file, text) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile()) throw new Error("Boot service list is not a regular file: " + file);
  // Keep the stock owner, group and mode of the system package.
  fs.writeFileSync(file, text);
  if (fs.readFileSync(file, "utf8") !== text) throw new Error("Readback failed for " + file);
  syncFile(file);
}

function installBootService(loc) {
  const result = { installed: [], skipped: [], errors: [] };
  const backups = path.join(loc.root, "backups");
  for (const dir of bootServiceDirs(loc)) {
    const listFile = path.join(dir, "serviceList.json");
    const serviceDir = path.join(dir, BOOT_SERVICE_ID);
    const created = !fs.existsSync(serviceDir);
    let listUpdated = false;
    try {
      const original = fs.readFileSync(listFile, "utf8");
      const next = addBootServiceEntry(original);
      if (next === null) {
        result.skipped.push(dir);
        continue;
      }
      fs.mkdirSync(serviceDir, { recursive: true, mode: 0o755 });
      const indexFile = path.join(serviceDir, "index.js");
      const packageFile = path.join(serviceDir, "package.json");
      const packageText =
        JSON.stringify(
          { name: BOOT_SERVICE_ID, version: "1.0.0", main: "index.js", selfStart: true },
          null,
          2
        ) + "\n";
      fs.writeFileSync(indexFile, BOOT_LAUNCHER_SOURCE, { mode: 0o644 });
      fs.writeFileSync(packageFile, packageText, { mode: 0o644 });
      if (fs.readFileSync(indexFile, "utf8") !== BOOT_LAUNCHER_SOURCE) {
        throw new Error("Readback failed for " + indexFile);
      }
      if (fs.readFileSync(packageFile, "utf8") !== packageText) {
        throw new Error("Readback failed for " + packageFile);
      }
      syncFile(indexFile);
      syncFile(packageFile);
      if (next !== original) {
        backup(backups, "serviceList", original);
        writeBootList(listFile, next);
        listUpdated = true;
      }
      syncDir(serviceDir);
      syncDir(dir);
      result.installed.push({ dir, list: listFile, changed: next !== original });
    } catch (error) {
      result.errors.push({ dir, error: String((error && error.message) || error) });
      if (created && !listUpdated) {
        try {
          fs.rmSync(serviceDir, { recursive: true, force: true });
        } catch {}
      }
    }
  }
  return result;
}

function removeBootService(loc) {
  const result = { removed: [], errors: [] };
  for (const dir of bootServiceDirs(loc)) {
    const listFile = path.join(dir, "serviceList.json");
    const serviceDir = path.join(dir, BOOT_SERVICE_ID);
    try {
      const original = fs.readFileSync(listFile, "utf8");
      const next = removeBootServiceEntry(original);
      if (next !== null && next !== original) writeBootList(listFile, next);
      fs.rmSync(serviceDir, { recursive: true, force: true });
      syncDir(dir);
      result.removed.push(dir);
    } catch (error) {
      result.errors.push({ dir, error: String((error && error.message) || error) });
    }
  }
  return result;
}

function summarizeBootService(loc) {
  return bootServiceDirs(loc).map((dir) => {
    const listFile = path.join(dir, "serviceList.json");
    let entry = null;
    let listError = null;
    try {
      const list = JSON.parse(fs.readFileSync(listFile, "utf8"));
      entry = Array.isArray(list) ? list.find((item) => item && item.id === BOOT_SERVICE_ID) || null : null;
    } catch (error) {
      listError = error.code || String(error);
    }
    return {
      dir,
      list: fileMetadata(listFile),
      entry,
      listError,
      module: fileMetadata(path.join(dir, BOOT_SERVICE_ID, "index.js")),
      package: fileMetadata(path.join(dir, BOOT_SERVICE_ID, "package.json"))
    };
  });
}

function removeServiceInfo(original) {
  if (original === null) return null;
  const data = JSON.parse(original);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid serviceinfo.json");
  delete data[APP_ID];
  if (Array.isArray(data.autoStart)) {
    data.autoStart = data.autoStart.filter((id) => id !== APP_ID);
    if (!data.autoStart.length) delete data.autoStart;
  }
  return JSON.stringify(data);
}

function removeAppInfo(original) {
  if (original === null) return null;
  const data = JSON.parse(original);
  if (!data || !Array.isArray(data.AppInfo)) throw new Error("Invalid Appinfo.json");
  data.AppInfo = data.AppInfo.filter((entry) => !entry || entry.Id !== TILE_ID);
  return JSON.stringify(data);
}

function applyRegistries(loc, next) {
  const originals = {};
  for (const [key, file, fallback] of [
    ["serviceinfo", loc.serviceinfo, null],
    ["appinfo", loc.appinfo, null]
  ]) {
    try {
      originals[key] = readRegistry(file);
    } catch (error) {
      if (error.code === "ENOENT") originals[key] = fallback;
      else throw error;
    }
  }
  const backups = path.join(loc.root, "backups");
  backup(backups, "serviceinfo", originals.serviceinfo);
  backup(backups, "Appinfo", originals.appinfo);
  try {
    if (next.serviceinfo !== undefined) {
      if (next.serviceinfo === null) fs.rmSync(loc.serviceinfo, { force: true });
      else writeRegistry(loc.serviceinfo, next.serviceinfo);
    }
    if (next.appinfo !== undefined) {
      if (next.appinfo === null) fs.rmSync(loc.appinfo, { force: true });
      else writeRegistry(loc.appinfo, next.appinfo);
    }
    syncDir(path.dirname(loc.serviceinfo));
    syncDir(path.dirname(loc.appinfo));
  } catch (error) {
    restoreRegistries(loc, originals);
    throw error;
  }
  return originals;
}

function restoreRegistries(loc, originals) {
  if (!originals) return;
  for (const [key, file] of [
    ["serviceinfo", loc.serviceinfo],
    ["appinfo", loc.appinfo]
  ]) {
    try {
      if (originals[key] === null) fs.rmSync(file, { force: true });
      else if (fs.existsSync(file)) fs.writeFileSync(file, originals[key]);
      else fs.writeFileSync(file, originals[key], { mode: 0o644 });
    } catch {}
  }
}

async function install(loc, base, config, args) {
  const rand = crypto.randomBytes(6).toString("hex");
  await fs.promises.mkdir(loc.root, { recursive: true, mode: 0o755 });
  const incoming = path.join(loc.root, ".incoming-" + rand + ".zip");
  const staging = path.join(loc.root, ".staging-" + rand);
  let linkTemp = null;
  let registryOriginals = null;
  let previousLink = null;
  let previousActive = null;
  let switched = false;
  let activeTouched = false;
  const current = path.join(loc.root, "current");
  const activeFile = path.join(loc.root, "active.json");
  try {
    await postEvent(base, {
      stage: "downloading",
      message: "Downloading Nuvio TV" + (config.version ? " " + config.version : ""),
      percent: 0
    });
    await download(base + "package.zip", incoming, (received, total) => {
      const percent = total ? Math.min(100, Math.floor((received / total) * 100)) : 0;
      postEvent(base, {
        stage: "downloading",
        message: "Downloading Nuvio TV" + (config.version ? " " + config.version : ""),
        percent
      });
    });
    if (config.packageSha256 && sha256(await fs.promises.readFile(incoming)) !== config.packageSha256) {
      throw new Error("Downloaded package hash does not match");
    }
    await postEvent(base, { stage: "verifying", message: "Verifying package", percent: 100 });
    const entries = readZip(await fs.promises.readFile(incoming));
    const { manifest, manifestBytes } = validatePackage(entries);
    await postEvent(base, { stage: "installing", message: "Installing Nuvio TV " + manifest.version });
    await fs.promises.mkdir(staging, { recursive: true, mode: 0o755 });
    for (const entry of entries) {
      const target = path.join(staging, entry.name);
      await fs.promises.mkdir(path.dirname(target), { recursive: true, mode: 0o755 });
      await fs.promises.writeFile(target, entry.data, { mode: 0o644 });
      syncFile(target);
    }
    const id = manifest.version + "-" + sha256(manifestBytes).slice(0, 12);
    // Register a small launcher under /APPS/pkgs, the same directory as
    // serviceinfo.json: the TV service manager does not resolve relative
    // requires or __dirname the same way on every firmware. The launcher reads
    // active.json and loads the version from a plain Node require context.
    const serviceMain = writeLauncher(loc)
      ? LAUNCHER_MAIN
      : "/APPS/nuvio-app/versions/" + id + "/service.cjs";
    const versions = path.join(loc.root, "versions");
    await fs.promises.mkdir(versions, { recursive: true, mode: 0o755 });
    const destination = path.join(versions, id);
    fs.rmSync(destination, { recursive: true, force: true });
    fs.renameSync(staging, destination);
    syncDir(versions);
    syncDir(loc.root);
    try {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) previousLink = fs.readlinkSync(current);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    try {
      previousActive = fs.readFileSync(activeFile, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    switched = true;
    try {
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink() || stat.isFile()) fs.unlinkSync(current);
      else fs.rmSync(current, { recursive: true, force: true });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    linkTemp = path.join(loc.root, ".current-" + rand);
    fs.symlinkSync(path.join("versions", id), linkTemp, "dir");
    fs.renameSync(linkTemp, current);
    linkTemp = null;
    const previous = (() => {
      try {
        return JSON.parse(previousActive || "{}").id || null;
      } catch {
        return null;
      }
    })();
    const serviceOriginal = (() => {
      try {
        return readRegistry(loc.serviceinfo);
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    })();
    // Some TVs ship without Appinfo.json until the first web app is registered.
    const appOriginal = (() => {
      try {
        return readRegistry(loc.appinfo);
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    })();
    const serviceNext = updateServiceInfo(serviceOriginal, serviceMain);
    const appNext = updateAppInfo(appOriginal);
    registryOriginals = applyRegistries(loc, { serviceinfo: serviceNext, appinfo: appNext });
    activeTouched = true;
    fs.writeFileSync(
      activeFile,
      JSON.stringify({ version: manifest.version, id, installedAt: new Date().toISOString(), previous, files: manifest.files }, null, 2),
      { mode: 0o644 }
    );
    syncFile(activeFile);
    syncDir(loc.root);
    // Some firmwares rewrite serviceinfo.json to its stock format-only content
    // at boot. The basic serviceList is a system package, so keep a second boot
    // path there; it starts the launcher only when serviceinfo.json did not.
    installBootService(loc);
    fs.rmSync(incoming, { force: true });
    await postEvent(
      base,
      {
        stage: "done",
        done: true,
        version: manifest.version,
        needsRestart: true,
        message: "Nuvio TV " + manifest.version + " installed. Restart the TV to activate the service and the tile."
      },
      true
    );
    return { ok: true, version: manifest.version, needsRestart: true };
  } catch (error) {
    if (linkTemp) fs.rmSync(linkTemp, { force: true });
    if (registryOriginals) restoreRegistries(loc, registryOriginals);
    if (switched) {
      try {
        if (previousLink) {
          fs.rmSync(current, { force: true });
          fs.symlinkSync(previousLink, current, "dir");
        } else if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) {
          fs.unlinkSync(current);
        }
      } catch {}
    }
    if (activeTouched) {
      try {
        if (previousActive !== null) fs.writeFileSync(activeFile, previousActive, { mode: 0o644 });
        else fs.rmSync(activeFile, { force: true });
      } catch {}
    }
    fs.rmSync(staging, { recursive: true, force: true });
    fs.rmSync(incoming, { force: true });
    throw error;
  }
}

async function uninstall(loc, base) {
  const serviceOriginal = (() => {
    try {
      return readRegistry(loc.serviceinfo);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  })();
  const appOriginal = (() => {
    try {
      return readRegistry(loc.appinfo);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  })();
  await postEvent(base, { stage: "removing", message: "Removing Nuvio TV" });
  const originals = applyRegistries(loc, {
    serviceinfo: removeServiceInfo(serviceOriginal),
    appinfo: removeAppInfo(appOriginal)
  });
  try {
    removeBootService(loc);
    fs.rmSync(loc.root, { recursive: true, force: true });
    fs.rmSync(loc.launcher, { force: true });
  } catch (error) {
    restoreRegistries(loc, originals);
    throw error;
  }
  await postEvent(
    base,
    {
      stage: "done",
      done: true,
      version: null,
      needsRestart: true,
      message: "Nuvio TV removed. Restart the TV to update the home screen."
    },
    true
  );
  return { ok: true, needsRestart: true };
}

function fileMetadata(file) {
  try {
    const stat = fs.statSync(file);
    return {
      exists: true,
      size: stat.size,
      mode: (stat.mode & 0o777).toString(8),
      uid: stat.uid,
      gid: stat.gid
    };
  } catch (error) {
    return { exists: false, error: error.code || String(error) };
  }
}

function summarizeServiceInfo(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return {
      format: data.format,
      keys: Object.keys(data),
      autoStart: Array.isArray(data.autoStart)
        ? data.autoStart
        : data.autoStart === undefined
          ? null
          : typeof data.autoStart,
      entry: data[APP_ID] || null
    };
  } catch (error) {
    return { error: String((error && error.message) || error) };
  }
}

function summarizeAppInfo(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const list = Array.isArray(data.AppInfo) ? data.AppInfo : [];
    return {
      count: list.length,
      tile: list.find((entry) => entry && entry.Id === TILE_ID) || null
    };
  } catch (error) {
    return { error: String((error && error.message) || error) };
  }
}

// Shows how this firmware starts services: which registry its service manager
// reads and the few code fragments around it. Nothing is loaded or written.
function summarizeServiceManager(loc) {
  const root = path.join(loc.apps, "pkgs", "tv.vidaa.jsservice.basic", "current");
  const report = {};
  for (const name of ["lib/serviceManager.js", "lib/router/route.js"]) {
    const file = path.join(root, name);
    try {
      const text = fs.readFileSync(file, "utf8");
      const fragments = [];
      const pattern = /serviceinfo|serviceList|autoStart|ExtJSService|checkId\b/gi;
      let end = 0;
      let match;
      while (fragments.length < 10 && (match = pattern.exec(text))) {
        if (match.index < end) continue;
        end = match.index + 200;
        fragments.push(text.slice(Math.max(0, match.index - 60), end).replace(/\s+/g, " "));
      }
      report[name] = { size: text.length, fragments };
    } catch (error) {
      report[name] = { error: error.code || String(error) };
    }
  }
  try {
    const list = JSON.parse(fs.readFileSync(path.join(root, "services", "serviceList.json"), "utf8"));
    report.serviceList = list.map((entry) => ({ id: entry.id, autoStart: entry.autoStart }));
  } catch (error) {
    report.serviceList = { error: error.code || String(error) };
  }
  return report;
}

function probeLoopback() {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    const req = http.get({ host: "127.0.0.1", port: 8810, path: "/", timeout: 2000 }, (res) => {
      res.resume();
      finish(true);
    });
    req.on("timeout", () => {
      req.destroy();
      finish(false);
    });
    req.on("error", () => finish(false));
  });
}

// Installer logs can be shared in public issues: add-on URLs may carry keys.
function redactLog(text) {
  return String(text ?? "")
    .replace(/(https?:\/\/)(?:[^\s"'<>/@]*@)?([^\s"'<>/?#]+)[^\s"'<>]*/gi, "$1$2/…")
    .replace(
      /\b(authorization|cookie|password|passwd|secret|token|access_token|refresh_token|api[_-]?key|client_secret)\b(["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s,;"'&]+/gi,
      "$1$2[redacted]"
    );
}

// Reads the log Nuvio shares on this TV. Some TVs drop connections coming from
// the phone, so the TV reads it over loopback and sends it to the Installer.
async function readSharedLog(code, ports = [8812, 8813, 8814, 8815]) {
  for (const port of ports) {
    let res;
    try {
      res = await request("http://127.0.0.1:" + port + "/logs?snapshot=1", {
        headers: { "x-nuvio-log-code": code },
        timeout: 5000
      });
    } catch {
      continue;
    }
    if (res.statusCode !== 200) {
      res.resume();
      throw new Error(
        res.statusCode === 403 ? "Invalid log code or sharing expired." : "Nuvio refused log sharing."
      );
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of res) {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) throw new Error("Shared log too large");
      chunks.push(chunk);
    }
    const lines = [];
    for (const line of Buffer.concat(chunks).toString("utf8").split("\n")) {
      try {
        const entry = JSON.parse(line);
        if (typeof entry.message !== "string") continue;
        const time = String(entry.isoTime || "").slice(11, 23);
        lines.push(redactLog(time + " " + entry.source + " " + entry.message).slice(0, 2000));
      } catch {}
    }
    return lines;
  }
  throw new Error("No active log sharing. In Nuvio open Settings → About → Console debug → Share logs with Installer.");
}

async function sendSharedLog(base, code, ports) {
  try {
    await postEvent(base, { stage: "sending", message: "Sending the Nuvio log" }, true);
    const lines = await readSharedLog(code, ports);
    // The Installer cuts each report at 8000 characters.
    let batch = [];
    let size = 0;
    const flush = async () => {
      if (batch.length) await postEvent(base, { stage: "diagnose", report: { log: batch } }, true);
      batch = [];
      size = 0;
    };
    for (const line of lines.slice(-500)) {
      const length = JSON.stringify(line).length + 1;
      if (size + length > 6000) await flush();
      batch.push(line);
      size += length;
    }
    await flush();
    await postEvent(base, { stage: "done", done: true, needsRestart: false, message: "Nuvio log received" }, true);
    return { ok: true, lines: lines.length };
  } catch (error) {
    const message = String((error && error.message) || error);
    await postEvent(base, { stage: "error", error: message, done: false, message }, true);
    return { ok: false, error: message };
  }
}

async function diagnose(loc, base) {
  const report = {
    node: process.versions.node,
    uid: typeof process.getuid === "function" ? process.getuid() : null,
    serviceinfo: fileMetadata(loc.serviceinfo),
    serviceinfoCurrent: summarizeServiceInfo(loc.serviceinfo),
    appinfo: fileMetadata(loc.appinfo),
    appinfoCurrent: summarizeAppInfo(loc.appinfo),
    launcher: fileMetadata(loc.launcher),
    active: null,
    current: null,
    versions: []
  };
  const activeFile = path.join(loc.root, "active.json");
  try {
    const active = JSON.parse(fs.readFileSync(activeFile, "utf8"));
    report.active = active && typeof active === "object"
      ? {
          version: active.version,
          id: active.id,
          installedAt: active.installedAt,
          previous: active.previous,
          fileCount: active.files && typeof active.files === "object" ? Object.keys(active.files).length : null
        }
      : active;
  } catch (error) {
    report.active = { error: error.code || String(error) };
  }
  try {
    report.current = fs.readlinkSync(path.join(loc.root, "current"));
  } catch (error) {
    report.current = error.code || String(error);
  }
  try {
    const versionsDir = path.join(loc.root, "versions");
    report.versions = fs.readdirSync(versionsDir).slice(0, 12).map((name) => ({
      name,
      service: fileMetadata(path.join(versionsDir, name, "service.cjs"))
    }));
  } catch (error) {
    report.versions = [error.code || String(error)];
  }
  try {
    const backupsDir = path.join(loc.root, "backups");
    const backups = fs
      .readdirSync(backupsDir)
      .filter((name) => name.startsWith("serviceinfo."))
      .sort();
    if (backups.length) {
      const original = summarizeServiceInfo(path.join(backupsDir, backups[0]));
      report.serviceinfoBackup = { file: backups[0], ...original };
    }
  } catch {}
  const launchLog = path.join(loc.root, "service-launch.log");
  try {
    report.launchLog = {
      ...fileMetadata(launchLog),
      text: fs.readFileSync(launchLog, "utf8").slice(-4000)
    };
  } catch (error) {
    report.launchLog = { exists: false, error: error.code || String(error) };
  }
  report.bootService = summarizeBootService(loc);
  report.loopback8810 = await probeLoopback();
  await postEvent(base, { stage: "diagnose", report }, true);
  // Sent as its own log line so neither report is cut.
  const serviceManager = summarizeServiceManager(loc);
  await postEvent(base, { stage: "diagnose", report: { serviceManager } }, true);
  return { ok: true, report, serviceManager };
}

function acquireLock(loc) {
  fs.mkdirSync(loc.root, { recursive: true, mode: 0o755 });
  const lock = path.join(loc.root, ".install.lock");
  try {
    const stat = fs.statSync(lock);
    if (Date.now() - stat.mtimeMs > 10 * 60 * 1000) fs.rmSync(lock, { force: true });
    else return null;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  try {
    fs.writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o644 });
    return lock;
  } catch (error) {
    if (error.code === "EEXIST") return null;
    throw error;
  }
}

module.exports = async function tvInstall(args = {}) {
  const loc = locations(args);
  const base = String(args.base || "");
  if (!/^https?:\/\/[^/]+\//.test(base)) return { ok: false, error: "Invalid installer URL" };
  if (!args.testRoot) {
    try {
      fs.unlinkSync(__filename);
    } catch {}
  }
  let lock = null;
  try {
    lock = acquireLock(loc);
    if (!lock) return { ok: false, skipped: true, error: "Installer already running" };
    if (args.logCode) return await sendSharedLog(base, String(args.logCode), args.testRoot ? args.logPorts : undefined);
    if (args.diagnose) return await diagnose(loc, base);
    const config = await readJson(base + "api/config");
    if (config.action === "uninstall") return await uninstall(loc, base);
    if (config.action !== "install") throw new Error("Unsupported action");
    return await install(loc, base, config, args);
  } catch (error) {
    const message = String((error && error.message) || error);
    await postEvent(base, { stage: "error", error: message, done: false, message }, true).catch(() => {});
    return { ok: false, error: message };
  } finally {
    if (lock) {
      try {
        fs.rmSync(lock, { force: true });
      } catch {}
    }
  }
};
