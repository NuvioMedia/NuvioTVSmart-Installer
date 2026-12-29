"use strict";
// Local Node deployments only. This never edits a TV launcher or vendor service registry.
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const digest = (data) => crypto.createHash("sha256").update(data).digest("hex");
const idPattern = /^[a-f0-9]{64}$/;
async function verify(dir, expected) {
  const bytes = await fs.readFile(path.join(dir, "vidaa.json"));
  const id = digest(bytes);
  if (expected && expected !== id) throw Error("Manifest changed");
  const m = JSON.parse(bytes);
  if (
    m.platform !== "vidaa" ||
    m.application !== "com.nuvio.tv" ||
    m.format !== 1 ||
    m.entry !== "service.cjs" ||
    !/^\d+\.\d+\.\d+$/.test(m.version)
  )
    throw Error("Invalid VIDAA package");
  const files = m.files;
  for (const name of [
    "service.cjs",
    "engine.cjs",
    "engine-worker.cjs",
    "usenet-worker.cjs",
    "usenet-provider-tune.cjs",
    "runtime.cjs",
    "web/index.html",
    "web/nuvio.env.js",
    "web/app.bundle.js",
  ]) {
    if (!Object.hasOwn(files, name)) throw Error("Missing VIDAA runtime file");
  }
  if (Object.hasOwn(files, "web/preview.js"))
    throw Error("Guest preview cannot be installed");
  const seen = new Set();
  async function visit(relative) {
    for (const entry of await fs.readdir(path.join(dir, relative), {
      withFileTypes: true,
    })) {
      const name = relative + entry.name;
      if (entry.isDirectory()) {
        await visit(name + "/");
        continue;
      }
      if (!entry.isFile()) throw Error("Unsupported package entry");
      if (name === "vidaa.json") continue;
      if (
        !Object.hasOwn(files, name) ||
        digest(await fs.readFile(path.join(dir, name))) !== files[name]
      )
        throw Error("Unexpected or changed file: " + name);
      seen.add(name);
    }
  }
  await visit("");
  if (seen.size !== Object.keys(files).length)
    throw Error("Incomplete package");
  return { id, version: m.version };
}
function storeLocation() {
  return path.join(
    process.env.NUVIO_INSTALLER_DATA_DIR ||
      path.join(os.homedir(), ".nuvio-installer"),
    "vidaa-local",
  );
}
async function run(
  action,
  { directory = storeLocation(), file, log = () => {} } = {},
) {
  const pointer = path.join(directory, "active.json");
  const journal = path.join(directory, "runtime.ndjson");
  if (action === "logs") {
    const rows = (
      await fs.readFile(journal, "utf8").catch((e) => {
        if (e.code === "ENOENT") return "";
        throw e;
      })
    )
      .split("\n")
      .filter(Boolean);
    return { events: rows.slice(-512).map((row) => JSON.parse(row)) };
  }
  const slot = (id) => {
    if (!idPattern.test(id)) throw Error("Invalid local version");
    return path.join(directory, id);
  };
  if (action === "verify" && file) return verify(file);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const lock = path.join(directory, "operation.lock");
  if (action === "status" || action === "verify") {
    let state;
    try {
      state = JSON.parse(await fs.readFile(pointer, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT" && action === "status")
        return { installed: false };
      throw error;
    }
    const info = await verify(slot(state.current), state.current);
    return { ...info, installed: true, rollbackAvailable: !!state.previous };
  }
  // An unclean shutdown can leave a stale lock behind. Never terminate another process.
  const owner = path.join(directory, "owner-" + crypto.randomUUID());
  await fs.writeFile(owner, String(process.pid), { mode: 0o600, flag: "wx" });
  try {
    try {
      await fs.link(owner, lock);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const pid = Number(await fs.readFile(lock, "utf8"));
      if (!Number.isSafeInteger(pid) || pid <= 0)
        throw Error("Invalid operation lock");
      try {
        process.kill(pid, 0);
        throw Error("VIDAA runtime or installer is already running");
      } catch (e) {
        if (e.code !== "ESRCH") throw e;
      }
      const recovery = path.join(directory, "recovery-" + pid);
      await fs.link(lock, recovery);
      try {
        if (Number(await fs.readFile(lock, "utf8")) !== pid)
          throw Error("Installer state changed");
        await fs.unlink(lock);
        await fs.link(owner, lock);
      } finally {
        await fs.unlink(recovery);
      }
    }
  } finally {
    await fs.unlink(owner);
  }
  try {
    let state = {};
    try {
      state = JSON.parse(await fs.readFile(pointer, "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    async function activate(current, previous) {
      const temp = pointer + "." + crypto.randomUUID();
      await fs.writeFile(temp, JSON.stringify({ current, previous }), {
        mode: 0o600,
      });
      await fs.rename(temp, pointer);
    }
    const active = state.current;
    if (action === "install" || action === "update") {
      if (!file) throw Error("A trusted local runtime directory is required");
      const next = await verify(file);
      if (active === next.id)
        return { ...(await verify(slot(active), active)), changed: false };
      if (action === "update" && active) {
        const old = await verify(slot(active), active);
        if (
          next.version.localeCompare(old.version, "en", { numeric: true }) < 0
        )
          throw Error("Use rollback or an explicit install to downgrade");
      }
      const temp = await fs.mkdtemp(path.join(directory, "staging-"));
      const staged = path.join(temp, "runtime");
      try {
        await fs.cp(file, staged, {
          recursive: true,
          errorOnExist: true,
          force: false,
        });
        await verify(staged, next.id);
        try {
          await fs.rename(staged, slot(next.id));
        } catch (e) {
          if (!["EEXIST", "ENOTEMPTY"].includes(e.code)) throw e;
          await verify(slot(next.id), next.id);
        }
        await activate(next.id, active);
      } finally {
        await fs.rm(temp, { recursive: true, force: true });
      }
      return { ...next, changed: true };
    }
    if (!active) throw Error("No VIDAA runtime installed");
    if (action === "rollback") {
      if (!state.previous) throw Error("No previous version");
      const previous = await verify(slot(state.previous), state.previous);
      await activate(previous.id, active);
      return previous;
    }
    if (action === "uninstall") {
      const ids = (await fs.readdir(directory)).filter((id) =>
        idPattern.test(id),
      );
      for (const id of ids) await verify(slot(id), id);
      await fs.unlink(pointer);
      await fs.rm(journal, { force: true });
      for (const id of ids) await fs.rm(slot(id), { recursive: true });
      return { installed: false };
    }
    await verify(slot(active), active);
    if (action !== "launch") throw Error("Unsupported local action");
    const child = spawn(
      process.execPath,
      [path.join(slot(active), "service.cjs")],
      {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, NUVIO_VIDAA_LOG: "1" },
      },
    );
    const stop = () => child.kill("SIGTERM");
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    try {
      const output = createInterface({ input: child.stdout });
      let queued = Promise.resolve(),
        count = 0;
      output.on("line", (line) => {
        if (line === "http://127.0.0.1:8810/") {
          log(line);
          return;
        }
        let data;
        try {
          data = JSON.parse(line);
        } catch {
          return;
        }
        if (
          !["media", "rpc", "stream"].includes(data?.route) ||
          !Number.isInteger(data.status) ||
          !Number.isSafeInteger(data.durationMs)
        )
          return;
        const entry = JSON.stringify({
          time: new Date().toISOString(),
          route: data.route,
          status: data.status,
          durationMs: data.durationMs,
        });
        const truncate = count++ % 1024 === 0;
        queued = queued
          .then(() =>
            fs.writeFile(journal, entry + "\n", {
              flag: truncate ? "w" : "a",
              mode: 0o600,
            }),
          )
          .catch(() => {});
      });
      child.stderr.resume();
      await new Promise((ok, fail) => {
        child.once("error", fail);
        child.once("exit", (code, signal) =>
          code === 0 || signal === "SIGINT"
            ? ok()
            : fail(Error("VIDAA runtime exited with code " + code)),
        );
      });
      await queued;
      return { stopped: true };
    } finally {
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
    }
  } finally {
    await fs.unlink(lock);
  }
}
module.exports = { run, verify };
