"use strict";
// Short-lived LAN server for verifying and serving a VIDAA package to the TV Browser page.
const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const JSZip = require("jszip");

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
const validPath = (name) =>
  typeof name === "string" &&
  name.length > 0 &&
  !name.includes("\\") &&
  !name.startsWith("/") &&
  name.split("/").every((part) => part && part !== "." && part !== "..");

async function verifyPackageZip(zipPath) {
  const bytes = await fsp.readFile(zipPath);
  if (bytes.length > 256 * 1024 * 1024) throw new Error("Package is too large");
  let zip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error("Invalid package archive");
  }
  if (zip.file("web/preview.js")) throw new Error("Guest preview cannot be installed");
  const manifestFile = zip.file("vidaa.json");
  if (!manifestFile) throw new Error("Missing vidaa.json");
  let manifest;
  try {
    manifest = JSON.parse(await manifestFile.async("string"));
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
  const files = new Map();
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    if (!validPath(name)) throw new Error("Unsafe package path: " + name);
    if (name === "vidaa.json") continue;
    if (!Object.prototype.hasOwnProperty.call(manifest.files, name)) {
      throw new Error("Unexpected package file: " + name);
    }
    files.set(name, await entry.async("nodebuffer"));
  }
  for (const [name, expected] of Object.entries(manifest.files)) {
    if (!validPath(name) || name === "vidaa.json") throw new Error("Invalid manifest path");
    const data = files.get(name);
    if (!data) throw new Error("Missing package file: " + name);
    if (sha256(data) !== expected) throw new Error("File hash mismatch: " + name);
  }
  return { version: manifest.version, sha256: sha256(bytes), size: bytes.length, manifest };
}

function createSession({ ip, packagePath, action = "install", emit = () => {}, timeoutMs = 600000, directory = __dirname }) {
  const baseDir = path.join(directory, "vidaa-install");
  const page = fs.readFileSync(path.join(baseDir, "index.html"));
  const tvModule = fs.readFileSync(path.join(baseDir, "tv.js"));
  const token = crypto.randomBytes(3).toString("hex");
  let server;
  let timer;
  let stopped = false;
  let lastLog = "";
  let packageStat = null;
  let packageHash = "";
  let version = null;
  const state = {
    action,
    version: null,
    phase: "waiting",
    stage: "waiting",
    message:
      action === "logs"
        ? "Ready to receive the Nuvio log"
        : action === "uninstall"
          ? "Ready to remove Nuvio TV"
          : "Ready to install Nuvio TV",
    percent: 0,
    done: false,
    error: null,
    needsRestart: false
  };

  function log(text, type = "info") {
    if (text && text !== lastLog) {
      lastLog = text;
      emit(type, text);
    }
  }

  async function start() {
    if (action === "install") {
      if (!packagePath) throw new Error("A VIDAA package is required");
      packageStat = await fsp.stat(packagePath);
      if (!packageStat.isFile()) throw new Error("VIDAA package not found");
      const verified = await verifyPackageZip(packagePath);
      version = verified.version;
      packageHash = verified.sha256;
      state.version = version;
      state.message = "Nuvio TV " + version + " is ready to install on the TV.";
    } else if (!["uninstall", "logs"].includes(action)) {
      throw new Error("Unsupported VIDAA action");
    }

    server = http.createServer((req, res) => {
      handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500, { "Cache-Control": "no-store" }).end();
        else res.destroy();
      });
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, ip, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    const port = server.address().port;
    state.url = `http://${ip}:${port}/n/${token}/`;
    timer = setTimeout(() => stop(), timeoutMs);
    timer.unref?.();
    return { url: state.url, port, token, action, version };
  }

  function reply(res, status, body, type = "application/json; charset=utf-8", head = false) {
    const data = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    res.writeHead(status, {
      "Content-Type": type,
      "Content-Length": data.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer"
    });
    res.end(head ? undefined : data);
  }

  async function readBody(req, limit = 65536) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw new Error("Body too large");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString("utf8");
  }

  async function handle(req, res) {
    const url = new URL(req.url, "http://127.0.0.1");
    const prefix = "/n/" + token + "/";
    if (!url.pathname.startsWith(prefix)) return reply(res, 404, "");
    const route = url.pathname.slice(prefix.length);
    const head = req.method === "HEAD";
    if (route === "" || route === "index.html") {
      if (!["GET", "HEAD"].includes(req.method)) return reply(res, 405, "");
      return reply(res, 200, page, "text/html; charset=utf-8", head);
    }
    if (route === "tv.js") {
      if (!["GET", "HEAD"].includes(req.method)) return reply(res, 405, "");
      return reply(res, 200, tvModule, "text/javascript; charset=utf-8", head);
    }
    if (route === "package.zip") {
      if (!["GET", "HEAD"].includes(req.method)) return reply(res, 405, "");
      if (!packagePath) return reply(res, 404, "");
      const stat = await fsp.stat(packagePath);
      res.writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Length": stat.size,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      });
      if (head) return res.end();
      const stream = fs.createReadStream(packagePath);
      stream.on("error", () => res.destroy());
      stream.pipe(res);
      return;
    }
    if (route === "api/config") {
      if (req.method !== "GET") return reply(res, 405, "");
      return reply(res, 200, JSON.stringify({
        action,
        version,
        packageSha256: action === "install" ? packageHash : null,
        packageSize: action === "install" ? packageStat?.size || 0 : 0
      }));
    }
    if (route === "api/state") {
      if (req.method !== "GET") return reply(res, 405, "");
      return reply(res, 200, JSON.stringify(state));
    }
    if (route === "api/event") {
      if (req.method !== "POST") return reply(res, 405, "");
      let event;
      try {
        event = JSON.parse(await readBody(req));
      } catch {
        return reply(res, 400, JSON.stringify({ ok: false }));
      }
      const stage = String(event?.stage || "");
      if (
        !["staging", "downloading", "verifying", "installing", "removing", "sending", "done", "error", "diagnose"].includes(
          stage
        )
      ) {
        return reply(res, 400, JSON.stringify({ ok: false }));
      }
      if (stage === "diagnose") {
        const report = event.report && typeof event.report === "object" ? event.report : {};
        log("VIDAA diagnostics: " + JSON.stringify(report).slice(0, 8000));
        return reply(res, 200, JSON.stringify({ ok: true }));
      }
      if (stage === "error" || event.error) {
        state.phase = "error";
        state.stage = "error";
        state.error = String(event.error || event.message || "Installation failed").slice(0, 500);
        state.message = state.error;
        state.done = false;
        log("VIDAA: " + state.error, "error");
      } else if (stage === "done" || event.done) {
        state.phase = "done";
        state.stage = "done";
        state.done = true;
        state.error = null;
        state.needsRestart = event.needsRestart !== false;
        if (event.version) state.version = String(event.version);
        state.message = String(event.message || "Done").slice(0, 500);
        state.percent = 100;
        log("VIDAA: " + state.message, "success");
      } else {
        state.phase = "working";
        state.stage = stage;
        state.error = null;
        if (Number.isFinite(event.percent)) state.percent = Math.max(0, Math.min(100, Math.round(event.percent)));
        state.message = String(event.message || state.message).slice(0, 500);
        log("VIDAA: " + state.message);
      }
      return reply(res, 200, JSON.stringify({ ok: true }));
    }
    return reply(res, 404, "");
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    if (server) {
      server.close();
      server.closeAllConnections?.();
    }
  }

  return { start, stop, state, get url() { return state.url; } };
}

module.exports = { createSession, verifyPackageZip };
