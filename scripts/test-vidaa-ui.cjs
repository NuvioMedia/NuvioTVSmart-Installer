const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const lab = require("../src/vidaa-lab");
(async () => {
  const browser = await chromium.launch(process.env.VIDAA_CHROMIUM_PATH ? { executablePath: process.env.VIDAA_CHROMIUM_PATH } : {});
  try {
    for (const [width, height] of [
      [1200, 800],
      [390, 844],
      [844, 390],
    ]) {
      const page = await browser.newPage({
        viewport: { width, height },
        locale: "it-IT",
      });
      page.setDefaultTimeout(6000);
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.exposeFunction("lab", (ip) =>
        ip
          ? lab.start("127.0.0.1", (code) => {
              page
                .evaluate(
                  (text) => window.emitResult({ type: "vidaa", text }),
                  code,
                )
                .catch(() => {});
            })
          : lab.stop(),
      );
      await page.exposeFunction("remote", (code) => lab.remote(code));
      await page.addInitScript(() => {
        window.installer = {
          vidaaLab: window.lab,
          vidaaKey: window.remote,
          getConfig: async () => ({ localIps: ["192.168.1.10"] }),
          getLgDevices: async () => [],
          onLog: (cb) => {
            window.emitResult = cb;
          },
          copyText: async (text) => {
            window.copied = text;
            return true;
          },
          saveText: async (text, name) => {
            window.saved = text;
            return name;
          },
        };
      });
      await page.goto(
        pathToFileURL(path.resolve(__dirname, "../src/renderer/index.html"))
          .href,
      );
      if (width < 1000)
        await page.addStyleTag({
          path: path.resolve(__dirname, "../ios/web/ios.css"),
        });
      await page.click('[data-os="vidaa"]');
      assert.equal(await page.locator("#vidaa-open, #vidaa-dialog").count(), 0);
      await page.click('[data-mode="simple"]');
      await page.click("#vidaa-start");
      await page.waitForFunction(() =>
        document.querySelector("#vidaa-status").textContent.startsWith("http"),
      );
      const addr = (await page.textContent("#vidaa-status")).replace(
        "192.168.1.10",
        "127.0.0.1",
      );
      const tv = await browser.newPage();
      await tv.goto(addr);
      await page.waitForFunction(() =>
        document
          .querySelector("#vidaa-log")
          .textContent.includes("HTTP Range 206 OK"),
      );
      await page.click('#vidaa-remote button[data-key="3"]');
      await page.click('#vidaa-remote button[data-key="3"]');
      await page.click('#vidaa-remote button[data-key="5"]');
      await page.waitForFunction(() =>
        document
          .querySelector("#vidaa-log")
          .textContent.includes("VP9 timeline advanced"),
      );
      await page.click('#vidaa-remote button[data-key="3"]');
      await page.click('#vidaa-remote button[data-key="5"]');
      await page.waitForFunction(() =>
        document
          .querySelector("#vidaa-log")
          .textContent.includes("VP9 seek reached"),
      );
      await page.click("#vidaa-copy");
      await page.click("#vidaa-save");
      await page.waitForFunction(() => window.saved);
      const [copy, saved] = await page.evaluate(() => [
        window.copied,
        window.saved,
      ]);
      assert.match(copy, /VP9 timeline advanced/);
      assert.match(saved, /Stopped/);
      assert.doesNotMatch(saved, /192\.168|127\.0|http:\/\/|Mozilla/);
      await assert.rejects(fetch(addr));
      await page.click("#vidaa-clear");
      assert.equal(await page.textContent("#vidaa-log"), "");
      await page.click("#vidaa-start");
      await page.waitForSelector("#vidaa-remote");
      assert.ok(await page.isDisabled("#vidaa-install-remove"));
      await page.click("#nav-back");
      await page.waitForSelector("#view-mode.active");
      assert.deepEqual(errors, []);
      console.log(width, "OK");
      await tv.close();
      await page.close();
    }
  } finally {
    lab.stop();
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
