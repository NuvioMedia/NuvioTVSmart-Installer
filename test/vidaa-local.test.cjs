const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const crypto = require("node:crypto");
const path = require("node:path");
const { run } = require("../src/vidaa-local");

async function makePackage(root, version) {
  const file = path.join(root, version);
  await fs.mkdir(path.join(file, "web"), { recursive: true });
  const files = {};
  for (const name of [
    "service.cjs",
    "runtime.cjs",
    "engine.cjs",
    "engine-worker.cjs",
    "usenet-worker.cjs",
    "usenet-provider-tune.cjs",
    "web/index.html",
    "web/nuvio.env.js",
    "web/app.bundle.js",
  ]) {
    await fs.writeFile(path.join(file, name), version);
    files[name] = crypto.createHash("sha256").update(version).digest("hex");
  }
  await fs.writeFile(
    path.join(file, "vidaa.json"),
    JSON.stringify({
      platform: "vidaa",
      application: "com.nuvio.tv",
      format: 1,
      version,
      entry: "service.cjs",
      files,
    }),
  );
  return file;
}
test("VIDAA installer validates updates before activating, retains rollback and preserves unrelated data", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vidaa-local-"));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const directory = path.join(root, "versions");
  const v1 = await makePackage(root, "1.8.3"),
    v2 = await makePackage(root, "1.8.4");
  const command = (action, file) => run(action, { directory, file });
  assert.equal((await command("status")).installed, false);
  await fs.writeFile(path.join(directory, "profile"), "retained");
  assert.equal((await command("install", v1)).changed, true);
  assert.equal((await command("install", v1)).changed, false);
  await fs.writeFile(path.join(v2, "web/app.bundle.js"), "truncated");
  await assert.rejects(command("update", v2), /changed/);
  assert.equal((await command("status")).version, "1.8.3");
  await makePackage(root, "1.8.4");
  assert.equal((await command("update", v2)).version, "1.8.4");
  await assert.rejects(command("update", v1), /downgrade/);
  assert.equal((await command("rollback")).version, "1.8.3");
  assert.equal((await command("status")).rollbackAvailable, true);
  assert.equal((await command("uninstall")).installed, false);
  assert.equal(
    await fs.readFile(path.join(directory, "profile"), "utf8"),
    "retained",
  );
  assert.deepEqual(await fs.readdir(directory), ["profile"]);
});
test("VIDAA installer rejects an unexpected file or preview bundle", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vidaa-local-"));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const file = await makePackage(root, "1.8.3");
  await fs.writeFile(path.join(file, "web/preview.js"), "");
  await assert.rejects(run("verify", { file }), /Unexpected/);
});

test("VIDAA operations respect a live owner and recover a lock after an abrupt exit", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vidaa-recovery-"));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const directory = path.join(root, "versions");
  const file = await makePackage(root, "1.8.3");
  await fs.mkdir(directory);
  const lock = path.join(directory, "operation.lock");
  await fs.writeFile(lock, String(process.pid));
  await assert.rejects(run("install", { directory, file }), /already running/);
  const child = require("node:child_process").spawnSync(process.execPath, [
    "-e",
    "process.exit(0)",
  ]);
  await fs.writeFile(lock, String(child.pid));
  const result = await run("install", { directory, file });
  assert.equal(result.changed, true);
  assert.deepEqual((await run("logs", { directory })).events, []);
});
