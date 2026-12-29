import {
  readFile,
  readdir,
  mkdir,
  writeFile,
  copyFile,
  rm,
} from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const destination = fileURLToPath(
  new URL("../src/vidaa-probe/smart/", import.meta.url),
);
const source = resolve(
  process.argv[2] || "../NuvioTVSmart-vidaa/vidaa/dist/web",
);
const mime = {
  ".js": "text/javascript",
  ".json": "application/json",
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".wasm": "application/wasm",
  ".ttf": "font/ttf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".vtt": "text/vtt",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
  ".mpd": "application/dash+xml",
  ".m4s": "video/iso.segment",
  ".xml": "application/xml",
  ".txt": "text/plain",
  ".LICENSE": "text/plain",
  ".md": "text/plain",
};
const html = await readFile(source + "/index.html", "utf8");
if (!html.includes('src="preview.js"') || !html.includes("connect-src 'self'"))
  throw Error("Expected an isolated VIDAA preview build");
const env = await readFile(source + "/nuvio.env.js", "utf8");
if (!env.includes('"NUVIO_SUPABASE_URL": "https://offline.invalid"'))
  throw Error("A configured environment cannot be shared");
const files = {};
async function stage(dir) {
  for (const entry of await readdir(resolve(source, dir), {
    withFileTypes: true,
  })) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(entry.name))
      throw Error("Unexpected preview path");
    const name = dir + entry.name;
    if (entry.isDirectory()) await stage(name + "/");
    else {
      const type = mime[extname(name)];
      if (!type || !entry.isFile())
        throw Error("Unexpected preview file: " + name);
      await mkdir(dirname(destination + name), { recursive: true });
      await copyFile(source + "/" + name, destination + name);
      files["smart/" + name] = type;
    }
  }
}
await rm(destination, { recursive: true, force: true });
await stage("");
await writeFile(
  destination + "index.html",
  html.replace("</body>", '<script src="/remote.js"></script></body>'),
);
await writeFile(destination + "files.json", JSON.stringify(files));
console.log("Staged", Object.keys(files).length, "Smart preview files");
