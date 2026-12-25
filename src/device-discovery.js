// Finds Samsung Tizen and LG webOS TVs on the local network over SSDP, then verifies every
// candidate before it reaches the picker, so unrelated UPnP devices (routers, printers, NAS)
// are never listed. Only the desktop build uses this module: Android has its own SSDP port and
// iOS cannot send multicast without Apple's restricted entitlement, so it scans TCP ports.

const dgram = require("node:dgram");
const net = require("node:net");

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

async function discoverDevices({ timeoutMs = 3500 } = {}) {
  const responses = await ssdpSearch(timeoutMs);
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
  return sortDevices(devices.filter(Boolean));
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
  buildSearchMessage,
  parseSsdpMessage,
  parseDescription,
  isLgResponse,
  samsungDevice,
  sortDevices,
  discoverDevices
};
