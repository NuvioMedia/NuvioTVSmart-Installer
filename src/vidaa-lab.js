const http = require("node:http");

const fs = require("node:fs");
const types = {
  "/": "text/html; charset=utf-8",
  "/remote.js": "text/javascript",
  "/probe.js": "text/javascript",
  "/test264.mp4": "video/mp4",
  "/test265.mp4": "video/mp4",
  "/test.webm": "video/webm",
};
const files = new Map(
  Object.entries(types).map(([url, type]) => [
    url,
    {
      type,
      data: fs.readFileSync(
        __dirname +
          "/vidaa-probe/" +
          (url === "/" ? "index.html" : url.slice(1)),
      ),
    },
  ]),
);
const bundle = __dirname + "/vidaa-probe/";
const list = bundle + "smart/files.json";
if (fs.existsSync(list)) {
  for (const [name, type] of Object.entries(
    JSON.parse(fs.readFileSync(list, "utf8")),
  )) {
    files.set("/" + name, {
      type,
      get data() {
        return fs.readFileSync(bundle + name);
      },
    });
  }
}
// Only the installer UI can enqueue keys. A browser can read one short-lived
// action at a time, never submit commands to other clients or the TV OS.
const keys = [];
function remote(code) {
  if (!server.listening || !Number.isInteger(code) || code < 1 || code > 9)
    return false;
  while (keys.length && keys[0].expires < Date.now()) keys.shift();
  if (keys.length >= 8) return false;
  keys.push({ code, expires: Date.now() + 1800 });
  return true;
}
let report;
const server = http.createServer((req, res) => {
  if (
    req.method === "GET" &&
    req.url === "/remote" &&
    req.headers["x-vidaa-poll"] === "1"
  ) {
    while (keys.length && keys[0].expires < Date.now()) keys.shift();
    return res
      .writeHead(204, {
        "Cache-Control": "no-store",
        "X-Vidaa-Key": String(keys.shift()?.code || 0),
      })
      .end();
  }
  if (req.method === "GET" && req.url === "/event") {
    const code = req.headers["x-vidaa-event"];
    if (!/^[0-9]{2}$/.test(code)) return res.writeHead(400).end();
    report?.(code);
    return res.writeHead(204, { "Cache-Control": "no-store" }).end();
  }
  const item = files.get(req.url.split("?")[0]);
  if (!item) return res.writeHead(404).end();
  if (!["GET", "HEAD"].includes(req.method)) return res.writeHead(405).end();
  const { type, data } = item,
    size = data.length;
  const headers = {
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
  };
  let start = 0,
    end = size - 1;
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    const invalid = () =>
      res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
    if (!m || (!m[1] && !m[2])) return invalid();
    if (!m[1]) start = Math.max(0, size - Number(m[2]));
    else {
      start = Number(m[1]);
      if (m[2]) end = Math.min(end, Number(m[2]));
    }
    if (start > end) return invalid();
    headers["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
  }
  headers["Content-Length"] = end - start + 1;
  res.writeHead(range ? 206 : 200, headers);
  res.end(req.method === "HEAD" ? undefined : data.subarray(start, end + 1));
});

let expiry;
function stop() {
  keys.length = 0;
  report = null;
  clearTimeout(expiry);
  if (server.listening) {
    server.close();
    server.closeAllConnections();
  }
}
async function start(ip, onEvent) {
  stop();
  report = onEvent;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, ip, () => {
      server.off("error", reject);
      resolve();
    });
  });
  expiry = setTimeout(stop, 600000);
  expiry.unref();
  return server.address().port;
}
module.exports = { start, stop, remote };
