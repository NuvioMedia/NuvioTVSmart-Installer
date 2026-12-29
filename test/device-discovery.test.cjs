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

test("Fire TV discovery validates VDA without opening a shell, logs use the Nuvio package", async (t) => {
  const net = require("node:net");
  const Packet = require("adbhost/lib/packet.js");
  const { Duplex } = require("node:stream");
  const vega = require("../src/vega");
  const commands = [];
  let banner = "device::ro.product.model=Fire TV;";
  t.mock.method(net, "createConnection", ({port}) => {
    assert.equal(port,5555);
    const socket = new Duplex({
      read() {},
      write(data, encoding, done) {
        const command = data.toString("ascii",0,4);
        if (command === "CNXN") this.push(new Packet("CNXN",0x01000000,4096,banner).toBuffer());
        if (command === "OPEN") {
          commands.push(data.subarray(24,-1).toString());
          this.push(Buffer.concat([
            new Packet("OKAY",2,1).toBuffer(),
            new Packet("WRTE",2,1,Buffer.from("Nuvio test")).toBuffer(),
            new Packet("CLSE",2,1).toBuffer()
          ]));
        }
        done();
      }
    });
    socket.setTimeout = () => {};
    return socket;
  });
  const ip = "192.0.2.10";
  assert.equal(await vega.discover(ip),null);
  banner += "vda.version=2.13;";
  assert.equal((await vega.discover(ip)).brand,"vega");
  assert.deepEqual(commands,[]);
  assert.equal(await vega.logs(ip),"Nuvio test");
  assert.deepEqual(commands,["shell:loggingctl log -v com.nuvio.tv | tail -c 131072"]);
});

test("VIDAA UDP discovery parses broadcast answers and ignores unrelated payloads", async (t) => {
  const dgram = require("node:dgram");
  const { EventEmitter } = require("node:events");
  const parsed = discovery.parseVidaaUdpMessage(
    JSON.stringify({ devicename: "Salotto", model: "55U7KQ", mac: "aa:bb:cc:dd:ee:ff" }),
    "192.168.1.77"
  );
  assert.deepEqual(parsed, {
    brand: "vidaa",
    name: "Salotto",
    model: "55U7KQ",
    mac: "aa:bb:cc:dd:ee:ff",
    ip: "192.168.1.77",
    devMode: true
  });
  assert.equal(discovery.parseVidaaUdpMessage("not json", "192.168.1.77"), null);
  assert.equal(discovery.parseVidaaUdpMessage(JSON.stringify({ model: "x" }), "127.0.0.1"), null);
  assert.equal(discovery.parseVidaaUdpMessage(JSON.stringify({}), "192.168.1.77"), null);

  const fake = new EventEmitter();
  fake.bound = null;
  fake.closed = false;
  fake.bind = (port, address, callback) => {
    fake.bound = { port, address };
    setImmediate(callback);
  };
  fake.setBroadcast = () => {};
  fake.send = (message, port, address, callback) => {
    if (!fake.sent) {
      fake.sent = message.toString();
      setImmediate(() => fake.emit("message", Buffer.from(JSON.stringify({ name: "TV VIDAA", model: "M2SE" })), { address: "192.168.1.77" }));
    }
    callback?.();
  };
  fake.close = () => { fake.closed = true; };
  t.mock.method(dgram, "createSocket", () => fake);
  const found = await discovery.vidaaUdpSearch(120);
  assert.equal(fake.bound.port, 36671);
  assert.equal(fake.closed, true);
  assert.deepEqual(found, [
    { brand: "vidaa", name: "TV VIDAA", model: "M2SE", mac: "", ip: "192.168.1.77", devMode: true }
  ]);
});
