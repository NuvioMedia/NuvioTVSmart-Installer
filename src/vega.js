"use strict";

const net = require("node:net");
const Packet = require("adbhost/lib/packet.js");
const { randomUUID } = require("node:crypto");

// Use one VDA stream per connection. adbhost's Duplex does not wait for
// per-packet OKAY, which can overrun the device during a package transfer.
async function exchange(host, service, data, timeout = 30000) {
  const socket = net.createConnection({ host, port: 5555 });
  socket.setTimeout(timeout, () => socket.destroy(new Error("VDA timeout. Check Developer Mode and TCP/IP.")));
  const chunks = socket[Symbol.asyncIterator]();
  let pending = Buffer.alloc(0);
  async function take(size) {
    while (pending.length < size) {
      const next = await chunks.next();
      if (next.done) throw new Error("VDA disconnected");
      pending = Buffer.concat([pending, next.value]);
    }
    const result = pending.subarray(0, size);
    pending = pending.subarray(size);
    return result;
  }
  let peer = 0;
  function send(command, payload) {
    socket.write(new Packet(command, 1, peer, payload).toBuffer());
  }
  async function receive() {
    const header = await take(24);
    const length = header.readUInt32LE(12);
    if (length > 4096) throw new Error("Invalid VDA packet");
    const command = header.toString("ascii", 0, 4);
    if (command === "AUTH") throw Object.assign(new Error("VDA requires authorization. Connect with the Vega SDK."), { code: "NOT_VEGA" });
    const body = await take(length);
    if (command === "WRTE") send("OKAY");
    return { command, body, id: header.readUInt32LE(4) };
  }
  try {
    socket.write(new Packet("CNXN", 0x01000000, 4096, "host::").toBuffer());
    const hello = await receive();
    if (hello.command !== "CNXN" || !hello.body.includes("vda.version=")) throw Object.assign(new Error("Expected a Vega device"), { code: "NOT_VEGA" });
    if (!service) return;
    send("OPEN", service);
    const open = await receive();
    if (open.command !== "OKAY") throw new Error("VDA refused " + service);
    peer = open.id;
    let output = Buffer.alloc(0);
    async function readReply() {
      const packet = await receive();
      if (packet.command === "WRTE") {
        output = Buffer.concat([output, packet.body]);
        if (output.length > 1048576) throw new Error("VDA response too large");
      }
      return packet.command;
    }
    if (!data) {
      while (await readReply() !== "CLSE") { /* collect shell output */ }
      return output.toString().trim();
    }
    async function write(tag, bytes, value = bytes.length) {
      const header = Buffer.alloc(8);
      header.write(tag);
      header.writeUInt32LE(value, 4);
      send("WRTE", Buffer.concat([header, bytes]));
      for (;;) {
        const response = await readReply();
        if (response === "OKAY") break;
        if (response === "CLSE") throw new Error("VDA closed the package transfer");
        if (output.length) throw new Error("VDA transfer failed: " + output.toString());
      }
    }
    await write("SEND", Buffer.from(data.path + ",33152"));
    for (let i = 0; i < data.bytes.length; i += 4088) {
      await write("DATA", data.bytes.subarray(i, i + 4088));
    }
    await write("DONE", Buffer.alloc(0), Math.floor(Date.now() / 1000));
    while (output.length < 8 && await readReply() !== "CLSE") { /* wait for sync status */ }
    if (output.toString("ascii", 0, 4) !== "OKAY") throw new Error("VDA push failed: " + output.toString());
  } finally {
    socket.destroy();
  }
}

async function run(host, action, bytes, log) {
  if (!net.isIP(host)) throw new Error("Enter the Fire TV IP address");
  const shell = async command => {
    const result = await exchange(host, "shell:" + command + " && echo NUVIO_OK");
    if (!result.endsWith("NUVIO_OK")) throw new Error(result || "Vega command failed");
    log(result.slice(0, -8).trim() || command);
  };
  if (action === "launch") return shell("vmsgr send pkg://com.nuvio.tv.main");
  if (action === "uninstall") return shell("vpm uninstall com.nuvio.tv");
  if (!["install", "update"].includes(action) || !bytes?.length) throw new Error("Expected a Vega package");
  const path = "/tmp/nuvio-" + randomUUID() + ".vpkg";
  try {
    await exchange(host, "sync:", { path, bytes });
    await shell("vpm install " + path);
  } finally {
    await shell("rm -f " + path).catch(error => log(error.message));
  }
}

async function installedVersion(host) {
  if (!net.isIP(host)) throw new Error("Enter the Fire TV IP address");
  const info = await exchange(host, "shell:vpm info com.nuvio.tv --package");
  return info.match(/^version:\s*(\d+\.\d+\.\d+)\s*$/m)?.[1] || "";
}

async function discover(ip) {
  try {
    await exchange(ip, null, null, 1200);
    return { brand: "vega", name: "Fire TV", model: "Vega OS", ip, devMode: true };
  } catch {
    return null;
  }
}

// "ready", "other" (answers but is not a Vega device open to this installer) or "closed".
async function status(ip) {
  if (!net.isIPv4(ip)) return "closed";
  try {
    await exchange(ip, null, null, 3000);
    return "ready";
  } catch (error) {
    return error.code === "NOT_VEGA" ? "other" : "closed";
  }
}

const AMAZON_ENDPOINTS = new Set([
  "POST https://api.amazon.com/auth/o2/create/codepair",
  "POST https://api.amazon.com/auth/o2/token",
  "GET https://developer.amazon.com/developer-mode/api/vendors",
  "PUT https://developer.amazon.com/developer-mode/api/devices/registration"
]);

// The page cannot call Amazon itself (no CORS), so the host forwards these requests and nothing else.
async function amazonRequest({ method, url, headers, body } = {}) {
  if (!AMAZON_ENDPOINTS.has(`${method} ${url}`)) throw new Error("Unsupported Amazon request");
  const response = await fetch(url, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(30000) });
  return { status: response.status, body: await response.text() };
}

function isAmazonPage(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && /^(www\.|developer\.)?amazon\.com$/.test(hostname);
  } catch {
    return false;
  }
}

async function logs(ip) {
  if (!net.isIP(ip)) throw new Error("Enter the Fire TV IP address");
  return exchange(ip, "shell:loggingctl log -v com.nuvio.tv | tail -c 131072");
}

module.exports = { run, installedVersion, discover, status, amazonRequest, isAmazonPage, logs };
