const { test } = require("node:test");
const assert = require("node:assert/strict");
const lab = require("../src/vidaa-lab");
test("VIDAA test server exposes only fixtures and stops on demand", async (t) => {
  t.after(lab.stop);
  for (let i = 0; i < 2; i++) {
    const port = await lab.start("127.0.0.1");
    const url = "http://127.0.0.1:" + port;
    const page = await fetch(url);
    assert.match(await page.text(), /VIDAA LAB/);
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
