const { chromium } = require("playwright-core");
const lab = require("../src/vidaa-lab");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch(process.env.VIDAA_CHROMIUM_PATH ? { executablePath: process.env.VIDAA_CHROMIUM_PATH } : {});
  try {
    const events = [];
    const port = await lab.start("127.0.0.1", (code) => events.push(code));
    const origin = "http://127.0.0.1:" + port;
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 },
      locale: "en-US",
    });
    page.setDefaultTimeout(7500);
    async function until(predicate) {
      const end = Date.now() + 7500;
      do {
        if (await page.evaluate(predicate)) return;
        await page.waitForTimeout(100);
      } while (Date.now() < end);
      throw new Error("Missing preview state: " + predicate);
    }
    const errors = [];
    page.on("pageerror", (error) => {
      errors.push(error.message);
      console.log(error.message);
    });
    page.on("response", (response) => {
      if (response.status() >= 400)
        console.log(response.status(), response.url().split("?")[0]);
    });
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort(),
    );
    await page.goto(origin);
    await page.waitForSelector("#smart");
    assert.ok(lab.remote(2));
    assert.ok(lab.remote(5));
    await page.waitForSelector(".profile-card.focused");
    await page.waitForSelector("#nuvio-startup-splash", { state: "detached" });
    assert.ok(lab.remote(5));
    await page.waitForSelector(".experience-mode-card.focused[data-mode]");
    if (!(await page.locator('[data-mode="ADVANCED"].focused').count()))
      assert.ok(lab.remote(3));
    await page.waitForSelector('[data-mode="ADVANCED"].focused');
    assert.ok(lab.remote(5));
    await page.waitForSelector(".experience-mode-card.focused[data-layout]");
    assert.ok(lab.remote(5));
    await page.waitForSelector(".home-content-card.focused");
    assert.equal((await page.locator(".home-content-card").count()) >= 6, true);
    assert.ok(lab.remote(5));
    await until(() => document.body.innerText.includes("No cast information"));
    await page.waitForTimeout(500);
    assert.ok(lab.remote(5));
    await until(
      () =>
        document.body.innerText.includes("All") &&
        !document.body.innerText.includes("No cast information"),
    );
    await page.waitForTimeout(500);
    assert.ok(lab.remote(5));
    await until(() =>
      Array.from(document.querySelectorAll("video")).some(
        (v) => v.currentTime > 0.6 && !v.error && v.videoWidth === 640,
      ),
    );
    assert.ok(lab.remote(7));
    await until(() =>
      Array.from(document.querySelectorAll("video")).some(
        (v) => v.paused && v.currentTime > 0,
      ),
    );
    const result = await page.evaluate(async () => {
      const video = Array.from(document.querySelectorAll("video")).find(
        (v) => v.currentTime > 0,
      );

      const seeked = new Promise((resolve) =>
        video.addEventListener("seeked", resolve, { once: true }),
      );
      video.currentTime = 20;
      await Promise.race([
        seeked,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Seek timeout")), 4000),
        ),
      ]);
      const time = video.currentTime;

      return time;
    });
    assert.ok(lab.remote(7));
    assert.ok(Math.abs(result - 20) < 0.6);
    await until(() =>
      Array.from(document.querySelectorAll("video")).some(
        (v) => v.currentTime > 20.3,
      ),
    );
    for (const code of ["80", "81", "82", "83", "90", "84", "85", "86", "96"])
      assert.ok(events.includes(code), "Missing event " + code);
    assert.ok(!events.includes("99"));
    console.log(
      "Guest navigation, six titles, VP9 playback, pause, 20 s seek, resume and log events OK",
    );
    assert.deepEqual(errors, []);
  } finally {
    lab.stop();
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
