const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const lab = require("../src/vidaa-lab");
const staged = fs.existsSync(
  path.resolve(__dirname, "../src/vidaa-probe/smart/files.json"),
);
test(
  "VIDAA preview serves only generated resources, codecs and byte ranges",
  { skip: !staged },
  async (t) => {
    const port = await lab.start("127.0.0.1");
    t.after(lab.stop);
    const base = "http://127.0.0.1:" + port + "/smart/";
    assert.match(
      await (await fetch(base + "index.html")).text(),
      /preview\.js/,
    );
    assert.match(
      await (await fetch(base + "nuvio.env.js")).text(),
      /offline\.invalid/,
    );
    for (const name of [
      "files.json",
      "%2e%2e%2fmain.js",
      "local.properties",
      "missing.js",
    ]) {
      assert.equal((await fetch(base + name)).status, 404);
    }
    for (const [name, type] of Object.entries({
      "avc.mp4": "video/mp4",
      "hevc.mp4": "video/mp4",
      "vp9.webm": "video/webm",
      "tracks.mkv": "video/x-matroska",
      "captions.vtt": "text/vtt",
      "stream.m3u8": "application/vnd.apple.mpegurl",
      "stream.mpd": "application/dash+xml",
      "part0.ts": "video/mp2t",
      "chunk-stream0-00001.m4s": "video/iso.segment",
    })) {
      const response = await fetch(base + "media/" + name + "?test=1", {
        headers: { range: "bytes=0-31" },
      });
      assert.equal(response.status, 206, name);
      assert.equal(response.headers.get("content-type"), type);
      assert.equal((await response.arrayBuffer()).byteLength, 32);
    }
  },
);
