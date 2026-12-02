// UI translation runtime. The locale data is loaded synchronously from i18n-data.js
// (plain script, so the same page works from file://, the iOS bundle and the Android asset loader).
(function () {
  const DEFAULT_LOCALE = "en";
  const RTL_LOCALES = new Set(["ar", "he"]);
  const SUPPORTED_LOCALES = [
    "en", "ar", "bg", "bn", "bs", "cs", "da", "de", "el", "es", "es-419", "fr",
    "he", "hi", "hr", "hu", "id", "it", "ja", "lt", "nl", "no", "pl", "pt-br",
    "pt-pt", "ro", "ru", "sk", "sl", "sr-latn", "sq", "sv", "ta", "tr", "uk",
    "vi", "zh-cn", "zh-tw"
  ];

  // Same resolution as the Nuvio TV app, so a device language picks the same locale.
  function normalizeLocale(value) {
    const raw = String(value || "").trim().toLowerCase().replace(/_/g, "-");
    if (!raw) return "";
    if (raw === "iw") return "he";
    if (raw === "in") return "id";
    if (raw === "pt") return "pt-br";
    if (raw === "zh") return "zh-cn";
    if (raw === "es-419" || raw.startsWith("es-419-")) return "es-419";
    if (raw === "zh-cn" || raw.startsWith("zh-cn-")) return "zh-cn";
    if (raw.startsWith("zh-hans")) return "zh-cn";
    if (raw.startsWith("zh-hant") || raw.startsWith("zh-hk") || raw.startsWith("zh-mo")) return "zh-tw";
    if (raw === "pt-br" || raw.startsWith("pt-br-")) return "pt-br";
    if (raw === "pt-pt" || raw.startsWith("pt-pt-")) return "pt-pt";
    if (SUPPORTED_LOCALES.includes(raw)) return raw;
    const [language] = raw.split("-");
    if (language === "nb" || language === "nn") return "no";
    return language || raw;
  }

  function detectLocale() {
    const candidates = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : [navigator.language];
    for (const candidate of candidates) {
      const normalized = normalizeLocale(candidate);
      if (SUPPORTED_LOCALES.includes(normalized)) return normalized;
    }
    return DEFAULT_LOCALE;
  }

  const locale = detectLocale();
  const messages = (window.NUVIO_LOCALES && window.NUVIO_LOCALES[locale]) || {};
  const fallback = (window.NUVIO_LOCALES && window.NUVIO_LOCALES[DEFAULT_LOCALE]) || {};

  function interpolate(template, params = {}) {
    return String(template || "").replace(/\{\{(\w+)\}\}/g, (_, key) => String(params[key] ?? ""));
  }

  function t(key, params) {
    return interpolate(messages[key] ?? fallback[key] ?? key, params);
  }

  function translateElement(element) {
    const textKey = element.getAttribute("data-i18n");
    if (textKey) element.textContent = t(textKey);
    const placeholderKey = element.getAttribute("data-i18n-placeholder");
    if (placeholderKey) element.setAttribute("placeholder", t(placeholderKey));
    const titleKey = element.getAttribute("data-i18n-title");
    if (titleKey) element.setAttribute("title", t(titleKey));
    const ariaKey = element.getAttribute("data-i18n-aria-label");
    if (ariaKey) element.setAttribute("aria-label", t(ariaKey));
  }

  function apply(root = document) {
    if (root.querySelectorAll) {
      root.querySelectorAll("[data-i18n],[data-i18n-placeholder],[data-i18n-title],[data-i18n-aria-label]")
        .forEach(translateElement);
    }
    if (root.getAttribute && root.hasAttribute("data-i18n")) translateElement(root);
  }

  function localizeDocument() {
    document.documentElement.lang = locale;
    document.documentElement.dir = RTL_LOCALES.has(locale) ? "rtl" : "ltr";
    document.title = t("app.title");
    apply(document);
  }

  window.NuvioI18n = { locale, supported: SUPPORTED_LOCALES, normalizeLocale, t, apply, localizeDocument };
  window.t = t;
})();
