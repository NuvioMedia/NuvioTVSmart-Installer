const test = require("node:test");
const assert = require("node:assert/strict");
const discovery = require("../src/device-discovery.js");

test("builds a valid SSDP M-SEARCH", () => {
  const message = discovery.buildSearchMessage("urn:lge-com:service:webos-second-screen:1");
  assert.match(message, /^M-SEARCH \* HTTP\/1\.1\r\n/);
  assert.match(message, /HOST: 239\.255\.255\.250:1900\r\n/);
  assert.match(message, /MAN: "ssdp:discover"\r\n/);
  assert.match(message, /ST: urn:lge-com:service:webos-second-screen:1\r\n/);
  assert.ok(message.endsWith("\r\n\r\n"));
});

test("parses an SSDP response and ignores non-IPv4 locations", () => {
  const entry = discovery.parseSsdpMessage([
    "HTTP/1.1 200 OK",
    "CACHE-CONTROL: max-age=1800",
    "LOCATION: http://192.168.1.50:9197/dmr",
    "SERVER: Linux/4.1 UPnP/1.0 Samsung_UPnP_SDK/1.0",
    'ST: urn:samsung.com:device:RemoteControlReceiver:1',
    "USN: uuid:abc::urn:samsung.com:device:RemoteControlReceiver:1",
    ""
  ].join("\r\n"));
  assert.equal(entry.ip, "192.168.1.50");
  assert.equal(entry.location, "http://192.168.1.50:9197/dmr");
  assert.match(entry.st, /RemoteControlReceiver/);

  assert.equal(discovery.parseSsdpMessage("HTTP/1.1 200 OK\r\nLOCATION: http://example.com/x\r\n"), null);
  assert.equal(discovery.parseSsdpMessage("NOTIFY * HTTP/1.1\r\nLOCATION: http://192.168.1.2/x\r\n"), null);
});

test("reads the LG description and rejects other brands", () => {
  const xml = "<root><device><friendlyName>[LG] webOS TV OLED55C1</friendlyName>"
    + "<modelName>OLED55C1PUB</modelName><manufacturer>LG Electronics</manufacturer></device></root>";
  const description = discovery.parseDescription(xml);
  assert.equal(description.name, "[LG] webOS TV OLED55C1");
  assert.equal(description.model, "OLED55C1PUB");
  assert.equal(discovery.isLgResponse({ st: "", usn: "", server: "" }, description), true);

  const Samsung = { name: "[TV] Samsung Q70", model: "QE55Q70", manufacturer: "Samsung Electronics" };
  assert.equal(discovery.isLgResponse({ st: "upnp:rootdevice", usn: "uuid:x", server: "" }, Samsung), false);
});

test("reads Samsung device info from the api/v2 payload", () => {
  const device = discovery.samsungDevice("192.168.1.50", {
    device: { name: "[TV] Samsung Q70 Series", modelName: "QE55Q70BATXXH", developerIP: "192.168.1.42" }
  });
  assert.deepEqual(device, {
    brand: "samsung",
    name: "[TV] Samsung Q70 Series",
    model: "QE55Q70BATXXH",
    ip: "192.168.1.50",
    developerIp: "192.168.1.42"
  });
  assert.equal(discovery.samsungDevice("192.168.1.50", { device: {} }), null);
  assert.equal(discovery.samsungDevice("192.168.1.50", {}), null);
});

test("sorts Samsung first, then by address", () => {
  const devices = discovery.sortDevices([
    { brand: "lg", ip: "192.168.1.20" },
    { brand: "samsung", ip: "192.168.1.90" },
    { brand: "samsung", ip: "192.168.1.9" },
    { brand: "lg", ip: "192.168.1.10" }
  ]);
  assert.deepEqual(devices.map((device) => device.ip), ["192.168.1.9", "192.168.1.90", "192.168.1.10", "192.168.1.20"]);
});
