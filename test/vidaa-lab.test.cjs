const { test } = require("node:test");
const assert = require("node:assert/strict");
const lab = require("../src/vidaa-lab");
test("VIDAA test server exposes only fixtures and stops on demand", async (t) => {
  t.after(lab.stop);
  for (let i = 0; i < 2; i++) {
    const port = await lab.start("127.0.0.1");
    const url = "http://127.0.0.1:" + port;
    const page = await fetch(url);
    assert.match(await page.text(), /VIDAA DIAGNOSTICS/);
    const sample = await fetch(url + "/test264.mp4", {
      headers: { range: "bytes=32-47" },
    });
    assert.equal(sample.status, 206);
    assert.equal((await sample.arrayBuffer()).byteLength, 16);
    assert.equal(
      (
        await fetch(url + "/test.webm", {
          headers: { range: "bytes=99999999-" },
        })
      ).status,
      416,
    );
    assert.equal((await fetch(url + "/main.js")).status, 404);
    assert.equal((await fetch(url, { method: "POST" })).status, 405);
    lab.stop();
    await assert.rejects(fetch(url));
  }
});

test("Only numeric VIDAA events reach the current log session", async (t) => {
  t.after(lab.stop);
  const seen = [];
  const port = await lab.start("127.0.0.1", (code) => seen.push(code));
  const send = (code) =>
    fetch("http://127.0.0.1:" + port + "/event", {
      headers: { "X-Vidaa-Event": code },
    });
  assert.equal((await send("18")).status, 204);
  assert.equal((await send("not-a-result")).status, 400);
  assert.deepEqual(seen, ["18"]);
});

test("Only a running installer session can enqueue short-lived remote actions", async (t) => {
  t.after(lab.stop);
  assert.equal(lab.remote(5), false);
  const poll = async (port) => {
    const response = await fetch("http://127.0.0.1:" + port + "/remote", {
      headers: { "X-Vidaa-Poll": "1" },
    });
    assert.equal(response.status, 204);
    return response.headers.get("X-Vidaa-Key");
  };
  const port = await lab.start("127.0.0.1");
  for (const bad of [0, 10, "5", 1.5]) assert.equal(lab.remote(bad), false);
  assert.equal(lab.remote(3), true);
  assert.equal(lab.remote(5), true);
  assert.equal(await poll(port), "3");
  assert.equal(await poll(port), "5");
  assert.equal(await poll(port), "0");
  assert.equal(lab.remote(8), true);
  lab.stop();
  assert.equal(await poll(await lab.start("127.0.0.1")), "0");
});
