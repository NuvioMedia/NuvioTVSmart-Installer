"use strict";
// Connects to the short-lived LAN log stream started by the Nuvio app on the TV.
const http = require("node:http");

const PORTS = [8812, 8813, 8814, 8815];
const CONNECT_TIMEOUT_MS = 5000;
let active = null;

function connect(port, ip, code) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = http.get(
      {
        host: ip,
        port,
        path: "/logs",
        headers: {
          "x-nuvio-log-code": code,
          accept: "application/x-ndjson",
          "cache-control": "no-store"
        }
      },
      (res) => {
        if (settled) {
          res.resume();
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          settled = true;
          const error = new Error(
            res.statusCode === 403
              ? "Invalid log code or sharing expired."
              : res.statusCode === 429
                ? "Too many log connections to the TV."
                : "The TV refused log sharing."
          );
          error.status = res.statusCode;
          reject(error);
          return;
        }
        settled = true;
        req.setTimeout(30000);
        resolve({ req, res });
      }
    );
    req.setTimeout(CONNECT_TIMEOUT_MS, () => req.destroy(Object.assign(new Error("TV log timeout"), { code: "ETIMEDOUT" })));
    req.on("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function streamController({ req, res }, { onEntry, onDone }) {
  let buffer = "";
  let finished = false;
  let stopped = false;
  const finish = (error) => {
    if (finished) return;
    finished = true;
    if (active?.req === req) active = null;
    onDone?.({
      cancelled: stopped,
      error: error ? String(error.message || error) : ""
    });
  };
  const emitLine = (line) => {
    const text = String(line || "").trim();
    if (!text) return;
    let entry;
    try {
      entry = JSON.parse(text);
    } catch (_) {
      return;
    }
    if (!entry || entry.type === "heartbeat" || typeof entry.message !== "string") return;
    onEntry?.(entry);
  };
  res.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      emitLine(line);
    }
    if (buffer.length > 1024 * 1024) {
      finish(new Error("TV log stream too large"));
      req.destroy();
    }
  });
  res.on("end", () => {
    if (buffer.trim()) emitLine(buffer);
    finish();
  });
  res.on("error", (error) => finish(stopped ? null : error));
  res.on("aborted", () => finish(stopped ? null : new Error("TV log stream interrupted")));
  req.on("error", (error) => finish(stopped ? null : error));
  req.on("close", () => finish(stopped ? null : new Error("TV log stream closed")));
  return {
    port: active?.port,
    req,
    res,
    close() {
      if (finished) return;
      stopped = true;
      req.destroy();
      res.destroy();
      finish();
    }
  };
}

function stop() {
  const current = active;
  active = null;
  current?.close();
}

async function start({ ip, code, ports = PORTS, onEntry, onDone } = {}) {
  const host = String(ip || "").trim();
  const pin = String(code || "").trim();
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) throw new Error("Enter the TV IP address.");
  if (!/^\d{6}$/.test(pin)) throw new Error("Enter the 6-digit code shown on the TV.");
  stop();
  let lastError = null;
  let reachable = false;
  for (const port of ports) {
    try {
      const { req, res } = await connect(port, host, pin);
      const controller = streamController({ req, res }, { onEntry, onDone });
      active = { ...controller, req, port };
      return { ok: true, port };
    } catch (error) {
      if (error.status) throw error;
      if (["ECONNREFUSED", "ETIMEDOUT", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND"].includes(error.code)) {
        lastError = error;
        // A refused port means the TV answered: only the sharing is missing.
        if (error.code === "ECONNREFUSED") reachable = true;
        continue;
      }
      throw error;
    }
  }
  const error = new Error(
    reachable
      ? "No active log sharing on the TV. Open Nuvio → Settings → About → Console debug → Share logs with Installer."
      : `Could not reach the TV at ${host}. Check the TV IP address and that both devices are on the same network.`
  );
  error.cause = lastError;
  throw error;
}

module.exports = { start, stop, PORTS };
