const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "i18n.js"), "utf8");
const english = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "locales", "en.json"), "utf8"));

function load(languages) {
  const context = {
    window: { NUVIO_LOCALES: { en: english } },
    navigator: { languages, language: languages[0] },
    document: { documentElement: {}, title: "" }
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return context.window.NuvioI18n;
}

test("matches the device language to a bundled locale", () => {
  assert.equal(load(["it-IT"]).locale, "it");
  assert.equal(load(["pt-BR"]).locale, "pt-br");
  assert.equal(load(["zh-Hant-TW"]).locale, "zh-tw");
  assert.equal(load(["zh-Hans-CN"]).locale, "zh-cn");
  assert.equal(load(["nb-NO"]).locale, "no");
  assert.equal(load(["es-419"]).locale, "es-419");
  assert.equal(load(["xx-YY", "it-IT"]).locale, "it");
});

test("falls back to English and translates through the loaded data", () => {
  const i18n = load(["xx-YY"]);
  assert.equal(i18n.locale, "en");
  assert.equal(i18n.t("nav.back"), "Back");
  assert.equal(i18n.t("logs.starting", { action: "install", platform: "LG" }), "Starting install on LG...");
});
