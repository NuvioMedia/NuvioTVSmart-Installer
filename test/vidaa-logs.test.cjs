const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const http = require("node:http");
const logs = require("../src/vidaa-logs");

function listen(t, handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      t.after(() => {
        logs.stop();
        server.close();
        server.closeAllConnections?.();
      });
      resolve(server.address().port);
    });
  });
}

function waitFor(predicate, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > timeout) {
        clearInterval(timer);
        reject(new Error("Timed out waiting for log events"));
      }
    }, 10);
  });
}

test("VIDAA installer log channel validates input and rejects a wrong code", async (t) => {
  const requests = [];
  const port = await listen(t, (req, res) => {
    requests.push({ url: req.url, code: req.headers["x-nuvio-log-code"] });
    if (req.headers["x-nuvio-log-code"] !== "123456") {
      res.writeHead(403).end();
      return;
    }
    res.end();
  });
  await assert.rejects(logs.start({ ip: "not-an-ip", code: "123456" }), /IP/);
  await assert.rejects(logs.start({ ip: "127.0.0.1", code: "12345" }), /6-digit code/);
  await assert.rejects(
    logs.start({ ip: "127.0.0.1", code: "000000", ports: [port] }),
    (error) => error.status === 403 && /Invalid log code/.test(error.message)
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/logs");
});

test("VIDAA installer streams app and service entries, filters control lines and stops on demand", async (t) => {
  const entries = [];
  const done = [];
  const port = await listen(t, (req, res) => {
    assert.equal(req.headers["x-nuvio-log-code"], "654321");
    assert.equal(req.headers.accept, "application/x-ndjson");
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    res.write('{"type":"heartbeat","at":1}\n');
    res.write("not json\n");
    res.write(
      JSON.stringify({
        id: 1,
        timestamp: 1000,
        isoTime: new Date(1000).toISOString(),
        level: "info",
        source: "app",
        message: "app started"
      }) + "\n"
    );
    res.write(
      JSON.stringify({
        id: 2,
        timestamp: 1001,
        level: "warn",
        source: "service",
        tag: "console",
        previous: true,
        message: "service previous warning"
      }) + "\n"
    );
  });
  const started = await logs.start({
    ip: "127.0.0.1",
    code: "654321",
    ports: [port],
    onEntry: (entry) => entries.push(entry),
    onDone: (status) => done.push(status)
  });
  assert.deepEqual(started, { ok: true, port });
  await waitFor(() => entries.length === 2);
  assert.equal(entries[0].message, "app started");
  assert.equal(entries[0].source, "app");
  assert.equal(entries[1].source, "service");
  assert.equal(entries[1].previous, true);
  assert.equal(entries[1].tag, "console");

  logs.stop();
  await waitFor(() => done.length === 1);
  assert.equal(done[0].cancelled, true);
  assert.equal(done[0].error, "");
});

test("VIDAA installer reports when the TV stream ends or no sharing is active", async (t) => {
  const done = [];
  const port = await listen(t, (req, res) => {
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    res.end(
      JSON.stringify({
        timestamp: 2000,
        level: "error",
        source: "app",
        message: "last error before close"
      }) + "\n"
    );
  });
  const started = await logs.start({
    ip: "127.0.0.1",
    code: "111111",
    ports: [port],
    onEntry: () => {},
    onDone: (status) => done.push(status)
  });
  assert.equal(started.ok, true);
  await waitFor(() => done.length === 1);
  assert.equal(done[0].cancelled, false);
  assert.equal(done[0].error, "");

  const closed = http.createServer();
  await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
  const closedPort = closed.address().port;
  await new Promise((resolve) => closed.close(resolve));
  await assert.rejects(
    logs.start({
      ip: "127.0.0.1",
      code: "111111",
      ports: [closedPort]
    }),
    /No active log sharing/
  );
});

test("VIDAA installer tells an unreachable TV apart from sharing that is off", async (t) => {
  t.mock.method(http, "get", () => {
    const req = new EventEmitter();
    req.setTimeout = () => req;
    req.destroy = () => req;
    setImmediate(() => req.emit("error", Object.assign(new Error("no route"), { code: "EHOSTUNREACH" })));
    return req;
  });
  await assert.rejects(
    logs.start({ ip: "192.0.2.1", code: "111111" }),
    /Could not reach the TV at 192\.0\.2\.1/
  );
});
