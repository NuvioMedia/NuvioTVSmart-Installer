// Finds Samsung Tizen and LG webOS TVs over SSDP, Amazon Vega OS on port 5555 and VIDAA TVs
// with the UDP 36671 discovery reply plus a TCP 36669 probe, verifying candidates before they
// reach the picker. Android and iOS use their own native discovery with the same ports.

const dgram = require("node:dgram");
const net = require("node:net");
const os = require("node:os");

const SSDP_ADDRESS = "239.255.255.250";
const SSDP_PORT = 1900;
const SEARCH_TARGETS = [
  "urn:samsung.com:device:RemoteControlReceiver:1",
  "urn:lge-com:service:webos-second-screen:1",
  // Some Samsung firmwares answer only the generic search, so verification below does the filtering.
  "ssdp:all"
];

function buildSearchMessage(st, mx = 1) {
  return [
    "M-SEARCH * HTTP/1.1",
    `HOST: ${SSDP_ADDRESS}:${SSDP_PORT}`,
    'MAN: "ssdp:discover"',
    `MX: ${mx}`,
    `ST: ${st}`,
    "USER-AGENT: NuvioTVInstaller/1.0 UPnP/1.1",
    "",
    ""
  ].join("\r\n");
}

function parseSsdpMessage(text) {
  const lines = String(text || "").split(/\r?\n/);
  if (!/^HTTP\/1\.1 200/i.test(lines[0] || "")) return null;
  const headers = {};
  for (const line of lines.slice(1)) {
    const separator = line.indexOf(":");
    if (separator > 0) headers[line.slice(0, separator).trim().toLowerCase()] = line.slice(separator + 1).trim();
  }
  const location = headers.location;
  if (!location) return null;
  let ip = "";
  try {
    ip = new URL(location).hostname;
  } catch {
    return null;
  }
  if (!net.isIPv4(ip) || ip.startsWith("127.")) return null;
  return { ip, location, st: headers.st || "", usn: headers.usn || "", server: headers.server || "" };
}

function decodeXml(value) {
  return String(value)
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&amp;/g, "&");
}

function parseDescription(xml) {
  const read = (tag) => {
    const match = String(xml || "").match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i"));
    return match ? decodeXml(match[1].trim()) : "";
  };
  return { name: read("friendlyName"), model: read("modelName"), manufacturer: read("manufacturer") };
}

function isLgResponse(entry, description) {
  const text = `${entry.st} ${entry.usn} ${entry.server}`;
  if (/webos|lge-com|lg electronics/i.test(text)) return true;
  const device = `${description?.name || ""} ${description?.model || ""} ${description?.manufacturer || ""}`;
  return /webos|lg electronics/i.test(device);
}

function samsungDevice(ip, json) {
  const device = json?.device;
  if (!device || typeof device !== "object") return null;
  const name = String(device.name || "").trim();
  const model = String(device.modelName || "").trim();
  if (!name && !model) return null;
  return {
    brand: "samsung",
    name: name || "Samsung TV",
    model,
    ip,
    developerIp: String(device.developerIP || "").trim()
  };
}

function ipValue(ip) {
  return String(ip).split(".").reduce((value, part) => value * 256 + (Number(part) || 0), 0);
}

function sortDevices(devices) {
  return devices.sort((a, b) => {
    if (a.brand !== b.brand) return a.brand === "samsung" ? -1 : 1;
    return ipValue(a.ip) - ipValue(b.ip);
  });
}

function ssdpSearch(timeoutMs = 3000) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
    const found = [];
    const seen = new Set();
    const send = () => {
      for (const st of SEARCH_TARGETS) {
        try {
          socket.send(buildSearchMessage(st), SSDP_PORT, SSDP_ADDRESS);
        } catch {}
      }
    };
    socket.on("message", (message) => {
      const entry = parseSsdpMessage(message.toString());
      if (!entry || seen.has(entry.location)) return;
      seen.add(entry.location);
      found.push(entry);
    });
    socket.on("error", () => {});
    socket.bind(() => {
      send();
      setTimeout(send, Math.min(1200, Math.floor(timeoutMs / 2)));
      setTimeout(() => {
        try { socket.close(); } catch {}
        resolve(found);
      }, timeoutMs);
    });
  });
}

async function probeSamsung(ip, timeoutMs = 1500) {
  try {
    const response = await fetch(`http://${ip}:8001/api/v2/`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    return samsungDevice(ip, await response.json());
  } catch {
    return null;
  }
}

async function probeLg(entries, timeoutMs = 1500) {
  // A TV can answer several times with different descriptions; try the ones that already name
  // the webOS service first, then the rest.
  const ordered = [...entries].sort((a, b) => Number(isLgResponse(b, null)) - Number(isLgResponse(a, null)));
  for (const entry of ordered) {
    let description = null;
    try {
      const response = await fetch(entry.location, { signal: AbortSignal.timeout(timeoutMs) });
      if (response.ok) description = parseDescription(await response.text());
    } catch {}
    if (description && isLgResponse(entry, description)) {
      return {
        brand: "lg",
        name: description.name || "LG TV",
        model: description.model || "",
        ip: entry.ip,
        devMode: await tcpOpen(entry.ip, 9922, 800)
      };
    }
  }
  const named = ordered.find((entry) => isLgResponse(entry, null));
  if (!named) return null;
  return { brand: "lg", name: "LG TV", model: "", ip: named.ip, devMode: await tcpOpen(named.ip, 9922, 800) };
}

function tcpOpen(ip, port, timeoutMs = 800) {
  return new Promise((resolve) => {
    let settled = false;
    const socket = net.connect({ host: ip, port });
    const done = (open) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}


const VIDAA_DISCOVERY_PORT = 36671;
const VIDAA_MQTT_PORT = 36669;
const VIDAA_DISCOVERY_MESSAGES = [
  JSON.stringify({ request: "discover" }),
  JSON.stringify({ request: "discover", device: "phone", version: "1.0" }),
  "HiSmart:discover"
];

function parseVidaaUdpMessage(text, ip) {
  if (!net.isIPv4(ip) || ip.startsWith("127.")) return null;
  let value;
  try {
    value = JSON.parse(String(text || ""));
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const name = String(value.devicename || value.name || value.device_name || "").trim();
  const model = String(value.model || value.model_name || "").trim();
  const mac = String(value.mac || value.macaddress || "").trim();
  if (!name && !model) return null;
  return { brand: "vidaa", name: name || "VIDAA TV", model, mac, ip, devMode: true };
}

function vidaaUdpSearch(timeoutMs = 1800) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
    const found = new Map();
    let done = false;
    let interval = null;
    let timer = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (interval) clearInterval(interval);
      if (timer) clearTimeout(timer);
      try { socket.close(); } catch {}
      resolve([...found.values()]);
    };
    socket.on("message", (message, rinfo) => {
      const device = parseVidaaUdpMessage(message.toString("utf8"), rinfo?.address);
      if (device) found.set(device.ip, device);
    });
    const send = () => {
      if (done) return;
      for (const text of VIDAA_DISCOVERY_MESSAGES) {
        try {
          socket.send(Buffer.from(text), VIDAA_DISCOVERY_PORT, "255.255.255.255", () => {});
        } catch {}
      }
    };
    const ready = () => {
      try { socket.setBroadcast(true); } catch {}
      socket.on("error", finish);
      send();
      interval = setInterval(send, 600);
      timer = setTimeout(finish, timeoutMs);
    };
    const bind = (port) => {
      const onError = (error) => {
        if (port === VIDAA_DISCOVERY_PORT && (error.code === "EADDRINUSE" || error.code === "EACCES")) {
          try {
            socket.removeListener("error", onError);
            socket.bind(0, "0.0.0.0", ready);
            return;
          } catch {}
        }
        finish();
      };
      socket.once("error", onError);
      try { socket.bind(port, "0.0.0.0", () => {
        socket.removeListener("error", onError);
        ready();
      }); } catch { finish(); }
    };
    bind(VIDAA_DISCOVERY_PORT);
  });
}

async function findVidaa(addresses = null, timeoutMs = 1200) {
  const own = new Set(addresses || Object.values(os.networkInterfaces()).flat()
    .filter((entry) => entry && entry.family === "IPv4" && !entry.internal)
    .map((entry) => entry.address));
  const subnets = new Set([...own].map((address) => address.split(".").slice(0, 3).join(".")));
  const found = await Promise.all([...subnets].flatMap((subnet) => Array.from({ length: 254 }, async (_, index) => {
    const ip = `${subnet}.${index + 1}`;
    if (own.has(ip)) return null;
    return await tcpOpen(ip, VIDAA_MQTT_PORT, timeoutMs)
      ? { brand: "vidaa", name: "VIDAA TV", model: "", ip, devMode: true }
      : null;
  })));
  return found.filter(Boolean);
}

async function discoverVidaa({ timeoutMs = 2500 } = {}) {
  const [udp, tcp] = await Promise.all([
    vidaaUdpSearch(Math.min(timeoutMs, 2000)).catch(() => []),
    findVidaa(null, Math.min(timeoutMs, 900)).catch(() => [])
  ]);
  const merged = new Map();
  for (const device of [...tcp, ...udp]) {
    const existing = merged.get(device.ip);
    if (!existing) merged.set(device.ip, device);
    else merged.set(device.ip, { ...existing, ...device, name: device.name || existing.name, model: device.model || existing.model });
  }
  return [...merged.values()];
}

async function discoverDevices({ timeoutMs = 3500 } = {}) {
  const [responses, vidaa] = await Promise.all([
    ssdpSearch(timeoutMs),
    discoverVidaa({ timeoutMs: Math.min(timeoutMs, 2500) })
  ]);
  const candidates = new Map();
  for (const entry of responses) {
    const entries = candidates.get(entry.ip) || [];
    entries.push(entry);
    candidates.set(entry.ip, entries);
  }
  const devices = await Promise.all([...candidates.entries()].map(async ([ip, entries]) => {
    const samsung = await probeSamsung(ip);
    if (samsung) return samsung;
    const lg = await probeLg(entries);
    if (lg) return lg;
    return require("./vega").discover(ip);
  }));
  const merged = devices.filter(Boolean);
  for (const device of vidaa) {
    if (!merged.some((item) => item.ip === device.ip)) merged.push(device);
  }
  return sortDevices(merged);
}


// Fire TV devices ready for an install. Scans port 5555 because Vega OS may not answer SSDP.
// shortcut: only the /24 of each local address is scanned; wider subnets need a manual IP.
async function findVega(addresses) {
  const own = new Set(addresses);
  const subnets = new Set(addresses.map((address) => address.split(".").slice(0, 3).join(".")));
  const found = await Promise.all([...subnets].flatMap((subnet) => Array.from({ length: 254 }, async (_, index) => {
    const ip = `${subnet}.${index + 1}`;
    if (own.has(ip) || !await tcpOpen(ip, 5555, 1200)) return null;
    return await require("./vega").status(ip) === "ready" ? { ip } : null;
  })));
  return found.filter(Boolean);
}

module.exports = {
  findVega,
  findVidaa,
  discoverVidaa,
  vidaaUdpSearch,
  parseVidaaUdpMessage,
  buildSearchMessage,
  parseSsdpMessage,
  parseDescription,
  isLgResponse,
  samsungDevice,
  sortDevices,
  discoverDevices
};
