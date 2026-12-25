const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const Packet = require("adbhost/lib/packet.js");
const { createClient, isIPv4 } = require("../src/renderer/vega-setup.js");
const vega = require("../src/vega.js");

const reply = (status, body) => ({ status, body: typeof body === "string" ? body : JSON.stringify(body) });
const pairing = { userCode: "ABC123", deviceCode: "device", intervalMs: 1000, expiresAt: Date.now() + 600000 };
const now = async () => {};

function client(...replies) {
  const calls = [];
  const api = createClient(async (request) => {
    calls.push(request);
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return next;
  });
  return { api, calls };
}

test("asks Amazon only for the Developer Mode permission", async () => {
  const { api, calls } = client(reply(200, { user_code: "ABC123", device_code: "d", interval: 30, expires_in: 600, verification_uri: "https://amazon.com/us/code" }));
  const pair = await api.pair();
  assert.equal(pair.userCode, "ABC123");
  assert.equal(pair.intervalMs, 30000);
  assert.equal(pair.url, "https://amazon.com/us/code");
  assert.equal(new URLSearchParams(calls[0].body).get("scope"), "appstore::vega_development");
  assert.equal(calls[0].headers["Content-Type"], "application/x-www-form-urlencoded");
});

test("waits for the approval through delays and network drops", async () => {
  const waits = [];
  const { api } = client(reply(400, { error: "authorization_pending" }), new Error("offline"), reply(400, { error: "slow_down" }),
    reply(503, "busy"), reply(200, { access_token: "token" }));
  assert.equal(await api.waitForToken(pairing, async (ms) => { waits.push(ms); }), "token");
  assert.deepEqual(waits, [1000, 1000, 1000, 6000, 6000]);
});

test("explains why the sign-in ended", async () => {
  await assert.rejects(client(reply(400, { error: "access_denied" })).api.waitForToken(pairing, now), { code: "denied" });
  await assert.rejects(client(reply(400, { error: "expired_token" })).api.waitForToken(pairing, now), { code: "expired" });
  await assert.rejects(client().api.waitForToken({ ...pairing, expiresAt: 0 }, now), { code: "expired" });
  await assert.rejects(client(reply(400, { error: "invalid_client" })).api.waitForToken(pairing, now), { code: "changed", detail: "invalid_client" });
  await assert.rejects(client(new Error("no network")).api.pair(), { code: "offline" });
  await assert.rejects(client(reply(400, { error: "InvalidValue", error_description: "bad scope" })).api.pair(), { code: "changed", detail: "bad scope" });
});

test("tells a missing developer registration from an expired session", async () => {
  const vendor = { companyName: "Acme", vendorId: "M1" };
  assert.deepEqual(await client(reply(200, { vendors: [vendor] })).api.vendors("t"), [vendor]);
  await assert.rejects(client(reply(200, { vendors: [] })).api.vendors("t"), { code: "register" });
  await assert.rejects(client(reply(401, { error: "invalid_token", error_description: "Authentication failed" })).api.vendors("t"), { code: "register" });
  await assert.rejects(client(reply(401, { error: "invalid_token", error_description: "Invalid access token" })).api.vendors("t"), { code: "session" });
  await assert.rejects(client(reply(200, "<html>")).api.vendors("t"), { code: "changed" });
});

test("sends the TV code in the headers and reads every refusal", async () => {
  const { api, calls } = client(reply(200, {}));
  await api.enable("t", "M1", "A1B2C3");
  assert.equal(calls[0].method, "PUT");
  assert.equal(calls[0].headers["X-Vendor-Id"], "M1");
  assert.equal(calls[0].headers["X-Validation-Code"], "A1B2C3");
  const refused = (status, body) => client(reply(status, body)).api.enable("t", "M1", "A1B2C3");
  await assert.rejects(refused(400, { message: "Invalid code: Invalid validation code" }), { code: "code" });
  await assert.rejects(refused(400, { message: "Too many devices" }), { code: "enable", detail: "Too many devices" });
  await assert.rejects(refused(403, { error: "access_denied", error_description: "Access denied" }), { code: "enable" });
  await assert.rejects(refused(401, { error: "invalid_token" }), { code: "session" });
  await assert.rejects(refused(429, ""), { code: "busy" });
  await assert.rejects(refused(502, ""), { code: "offline" });
  await assert.rejects(refused(404, "<html>"), { code: "changed" });
});

test("accepts only plain IPv4 addresses", () => {
  assert.ok(isIPv4("192.168.1.50"));
  for (const value of ["", "192.168.1", "192.168.1.256", "tv.local", "1.2.3.4:5555"]) assert.equal(isIPv4(value), false);
});

test("forwards only the Amazon requests of the setup", async () => {
  await assert.rejects(vega.amazonRequest({ method: "GET", url: "https://example.com/" }), /Unsupported/);
  await assert.rejects(vega.amazonRequest({ method: "POST", url: "https://developer.amazon.com/developer-mode/api/vendors" }), /Unsupported/);
  assert.ok(vega.isAmazonPage("https://amazon.com/us/code"));
  for (const url of ["http://amazon.com/", "https://amazon.com.evil.test/", "https://evilamazon.com/", "file:///etc/passwd", ""]) assert.equal(vega.isAmazonPage(url), false);
});

test("reads the state of the device on port 5555", async (t) => {
  let answer;
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", () => socket.write(answer.toBuffer()));
  });
  try {
    await new Promise((resolve, reject) => server.once("error", reject).listen(5555, "127.0.0.1", resolve));
  } catch {
    return t.skip("port 5555 is in use");
  }
  try {
    answer = new Packet("CNXN", 0x01000000, 4096, "device::vda.version=1;");
    assert.equal(await vega.status("127.0.0.1"), "ready");
    answer = new Packet("CNXN", 0x01000000, 4096, "device::ro.product.name=firetv;");
    assert.equal(await vega.status("127.0.0.1"), "other");
    answer = new Packet("AUTH", 1, 0, "token");
    assert.equal(await vega.status("127.0.0.1"), "other");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  assert.equal(await vega.status("127.0.0.1"), "closed");
});
