// Guided setup for Fire TV with Vega OS: turns on Developer Mode, finds the TV, installs and opens Nuvio.
// Shared by the desktop, Android and iOS installers; the host only provides window.installer.
(function (root) {
  const LWA = "https://api.amazon.com/auth/o2";
  const API = "https://developer.amazon.com/developer-mode/api";
  // Public client id of Amazon's Vega CLI: the Developer Mode API accepts no other sign-in.
  const CLIENT_ID = "amzn1.application-oa2-client.09855a1c08604e989297eaddf9a25b80";
  // Only Developer Mode. The CLI also asks to edit the account's apps, which is not needed here.
  const SCOPE = "appstore::vega_development";
  const CODE_PAGE = "https://www.amazon.com/code";
  const CONSOLE_PAGE = "https://developer.amazon.com/dashboard";
  const GUIDE_PAGE = "https://developer.amazon.com/docs/vega/latest/developer-mode.html";
  // Menu names as in Amazon's documentation.
  const MENU_ABOUT = "Settings → My Fire TV → About";
  const MENU_DEVELOPER = "Developer Options → Developer Mode";
  const MENU_CONNECTION = "Settings → My Fire TV → Developer Options → Connection Mode → TCP/IP → Use standard port 5555";
  const MENU_NETWORK = "Settings → My Fire TV → About → Network";

  class SetupError extends Error {
    constructor(code, detail = "") {
      super(detail ? `${code}: ${detail}` : code);
      this.code = code;
      this.detail = detail;
    }
  }

  function isIPv4(value) {
    const parts = String(value).split(".");
    return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
  }

  // request({ method, url, headers, body }) resolves to { status, body } and rejects when offline.
  function createClient(request) {
    async function send(method, url, headers, body) {
      let response;
      try {
        response = await request({ method, url, headers, body });
      } catch (error) {
        throw new SetupError("offline", error?.message || String(error));
      }
      let data = null;
      try { data = JSON.parse(response.body); } catch {}
      const json = data && typeof data === "object" ? data : null;
      return { status: response.status, ok: response.status >= 200 && response.status < 300, json,
        detail: String(json?.error_description || json?.message || json?.error || `HTTP ${response.status}`).slice(0, 200) };
    }

    function failure(response) {
      if (response.status === 429) return new SetupError("busy");
      if (response.status >= 500) return new SetupError("offline", response.detail);
      return new SetupError("changed", response.detail);
    }

    // Amazon rejects this content type when it carries a charset.
    const form = (path, fields) => send("POST", LWA + path, { "Content-Type": "application/x-www-form-urlencoded" },
      new URLSearchParams(fields).toString());

    return {
      async pair() {
        const response = await form("/create/codepair", { response_type: "device_code", client_id: CLIENT_ID, scope: SCOPE });
        const { user_code: userCode, device_code: deviceCode } = response.json || {};
        if (!response.ok || !userCode || !deviceCode) throw failure(response);
        return {
          userCode,
          deviceCode,
          url: response.json.verification_uri || CODE_PAGE,
          intervalMs: (Number(response.json.interval) || 30) * 1000,
          expiresAt: Date.now() + (Number(response.json.expires_in) || 600) * 1000
        };
      },

      async waitForToken(pair, pause) {
        let interval = pair.intervalMs;
        while (Date.now() < pair.expiresAt) {
          await pause(interval);
          let response;
          try {
            response = await form("/token", { grant_type: "device_code", device_code: pair.deviceCode, user_code: pair.userCode });
          } catch {
            continue; // offline for a moment: the code stays valid until it expires
          }
          if (response.ok && response.json?.access_token) return response.json.access_token;
          const reason = response.json?.error;
          if (reason === "slow_down") interval += 5000;
          else if (reason === "access_denied") throw new SetupError("denied");
          else if (reason === "expired_token" || reason === "invalid_grant") throw new SetupError("expired");
          else if (reason !== "authorization_pending" && response.status < 500 && response.status !== 429) throw failure(response);
        }
        throw new SetupError("expired");
      },

      async vendors(token) {
        const response = await send("GET", `${API}/vendors`, { Authorization: `Bearer ${token}` });
        // "Invalid access token" is an expired session; any other 401 is an account without a developer registration.
        if (response.status === 401) throw new SetupError(/invalid access token/i.test(response.detail) ? "session" : "register");
        if (!response.ok || !Array.isArray(response.json?.vendors)) throw failure(response);
        const vendors = response.json.vendors.filter((vendor) => vendor?.vendorId);
        if (!vendors.length) throw new SetupError("register");
        return vendors;
      },

      async enable(token, vendorId, code) {
        const response = await send("PUT", `${API}/devices/registration`, {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "X-Vendor-Id": vendorId,
          "X-Validation-Code": code
        }, "{}");
        if (response.ok) return;
        if (response.status === 401) throw new SetupError("session");
        if (response.status === 400 && /validation code|invalid code/i.test(response.detail)) throw new SetupError("code");
        if ([400, 403, 409, 422].includes(response.status)) throw new SetupError("enable", response.detail);
        throw failure(response);
      }
    };
  }

  // --- Dialog ---

  const t = (key, params) => root.NuvioI18n.t(`vega.${key}`, params);

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props)) {
      if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
      else if (name in node) node[name] = value;
      else node.setAttribute(name, value);
    }
    node.append(...children.filter((child) => child || child === 0));
    return node;
  }

  const errorText = (error) => error instanceof SetupError
    ? t(`err.${error.code}`, { detail: error.detail })
    : String(error?.message || error);
  const menu = (path) => `\u2068${path}\u2069`; // keeps the English path readable inside right-to-left text
  const waiting = (text) => el("p", { className: "vega-status", role: "status" }, el("span", { className: "button-spinner" }), el("span", {}, text));
  const problem = (text) => text && el("p", { className: "vega-error", role: "alert" }, text);
  const steps = (...items) => el("ol", { className: "vega-steps" }, ...items.map((item) => el("li", {}, item)));

  function openDialog({ installer, start, notice, install, launch }) {
    const heading = el("h2", { id: "vega-setup-title", tabIndex: -1 });
    const progress = el("p", { className: "vega-progress" });
    const content = el("div", { className: "vega-content" });
    const actions = el("div", { className: "btn-group" });
    const close = el("button", { type: "button", className: "vega-close", onclick: () => finish(null) }, t("close"));
    const dialog = el("dialog", { className: "vega-setup", "aria-labelledby": "vega-setup-title" },
      el("div", { className: "vega-top" }, progress, close), heading, content, actions);

    const client = createClient((request) => installer.amazonRequest(request));
    const openPage = (url) => installer.openAmazon(url).catch(() => {});
    let active = true;
    let locked = false; // true while a package is being installed
    let result = null;
    let finish;
    const closed = new Promise((resolve) => {
      finish = () => {
        if (locked || !active) return;
        active = false;
        wake();
        dialog.close();
        dialog.remove();
        installer.keepAwake?.(false);
        resolve(result);
      };
    });

    // Sleeps, but wakes when the user comes back from the browser or the dialog closes.
    let wake = () => {};
    function pause(ms) {
      return new Promise((resolve, reject) => {
        const started = Date.now();
        const end = () => {
          clearTimeout(timer);
          removeEventListener("focus", back);
          document.removeEventListener("visibilitychange", back);
          if (active) resolve(); else reject(new SetupError("closed"));
        };
        const back = () => { if (document.visibilityState === "visible" && Date.now() - started > 10000) end(); };
        const timer = setTimeout(end, ms);
        addEventListener("focus", back);
        document.addEventListener("visibilitychange", back);
        wake = end;
      });
    }

    function show(step, title, body, buttons = []) {
      if (!active) throw new SetupError("closed");
      progress.textContent = t("step", { current: step, total: 4 });
      heading.textContent = title;
      content.replaceChildren(...body.filter(Boolean));
      actions.replaceChildren(...buttons.filter(Boolean));
      close.classList.toggle("hidden", locked);
      // On a phone, focusing the field would open the keyboard over the instructions.
      const field = matchMedia("(pointer: fine)").matches && content.querySelector("input");
      (field || heading).focus();
    }
    const button = (label, onclick, className = "primary") => el("button", { type: "button", className, onclick }, label);

    // Shows a screen and waits for one of its buttons: build(choose) returns [title, body, buttons].
    const ask = (step, build) => new Promise((resolve, reject) => {
      try { show(step, ...build(resolve)); } catch (error) { reject(error); }
    });

    const askRetry = (step, title, error) => ask(step, (choose) => [title, [problem(errorText(error))], [
      button(t("retry"), () => choose("retry")),
      error.code === "changed" && button(t("guide"), () => openPage(GUIDE_PAGE), "secondary"),
      step < 3 && button(t("alreadyOn"), () => choose("skip"), "secondary")
    ]]);

    // Resolves to an access token, or null when Developer Mode is already on.
    async function signIn(message) {
      for (;;) {
        show(1, t("login.title"), [waiting(t("login.prepare"))]);
        let pair;
        try {
          pair = await client.pair();
        } catch (error) {
          if (await askRetry(1, t("login.title"), error) === "skip") return null;
          continue;
        }
        const code = el("output", { className: "vega-code" }, pair.userCode);
        let polling = true;
        const pauseLogin = (ms) => pause(ms).then(() => { if (!polling) throw new SetupError("closed"); });
        const token = await new Promise((resolve, reject) => {
          show(1, t("login.title"), [problem(message), el("p", {}, t("login.text")), code,
            el("p", { className: "field-help" }, t("login.consent")), waiting(t("login.wait"))], [
            button(t("login.open"), async () => {
              await installer.copyText(pair.userCode).catch(() => {});
              openPage(pair.url);
            }),
            button(t("alreadyOn"), () => { resolve(null); polling = false; wake(); }, "secondary")
          ]);
          client.waitForToken(pair, pauseLogin).then(resolve, reject);
        }).catch((error) => error);
        if (token === null) return null;
        openPage(""); // back to the installer
        if (typeof token === "string") return token;
        if (token.code === "closed") throw token;
        if (await askRetry(1, t("login.title"), token) === "skip") return null;
        message = "";
      }
    }

    const askRegistration = () => ask(1, (choose) => [t("register.title"), [el("p", {}, t("register.text"))], [
      button(t("register.open"), () => openPage(CONSOLE_PAGE)),
      button(t("register.done"), () => choose("retry"), "secondary")
    ]]);

    const askVendor = (vendors) => ask(1, (choose) => [t("vendor.title"), [el("div", { className: "vega-choices" },
      ...vendors.map((vendor) => button(vendor.companyName || vendor.vendorId, () => choose(vendor), "secondary")))]]);

    // Resolves to { token, vendorId }, or null when Developer Mode is already on.
    async function account(message) {
      let token = await signIn(message);
      let asked = false;
      while (token) {
        show(1, t("login.title"), [waiting(t("login.prepare"))]);
        try {
          const vendors = await client.vendors(token);
          const vendor = vendors.length === 1 ? vendors[0] : await askVendor(vendors);
          return { token, vendorId: vendor.vendorId };
        } catch (error) {
          if (error.code === "closed") throw error;
          if (error.code === "session" || (error.code === "register" && asked)) {
            // A session opened before the registration can stay rejected, so start a new one.
            asked = false;
            token = await signIn(t("err.session"));
          } else if (error.code === "register") {
            await askRegistration();
            asked = true;
          } else if (await askRetry(1, t("login.title"), error) === "skip") return null;
        }
      }
      return null;
    }

    // Resolves to the six characters shown by the TV, or null when Developer Mode is already on.
    const askTvCode = (message, value) => ask(2, (choose) => {
      const error = el("div", {}, problem(message));
      const input = el("input", { type: "text", id: "vega-tv-code", className: "vega-code", maxLength: 7, value,
        autocomplete: "off", autocapitalize: "characters", spellcheck: false, dir: "ltr" });
      const submit = () => {
        const code = input.value.replace(/[^a-z0-9]/gi, "");
        if (code.length === 6) choose(code);
        else { error.replaceChildren(problem(t("err.codeLength"))); input.focus(); }
      };
      input.addEventListener("input", () => {
        error.replaceChildren();
        if (input.value.replace(/[^a-z0-9]/gi, "").length === 6) submit();
      });
      input.addEventListener("keydown", (event) => { if (event.key === "Enter") submit(); });
      return [t("code.title"), [error, steps(t("code.step1", { path: menu(MENU_ABOUT) }), t("code.step2"), t("code.step3", { path: menu(MENU_DEVELOPER) })),
        el("p", { className: "field-help" }, t("menuNote")),
        el("label", { htmlFor: "vega-tv-code" }, t("code.label")), input], [
        button(t("code.send"), submit),
        button(t("alreadyOn"), () => choose(null), "secondary")
      ]];
    });

    async function turnOnDeveloperMode(message) {
      let session = await account(message);
      let error = "";
      let typed = "";
      while (session) {
        typed = await askTvCode(error, typed);
        if (!typed) return false;
        show(2, t("code.title"), [waiting(t("code.sending"))]);
        try {
          // The TV shows capital letters; the text as typed is tried only when that is refused.
          const upper = typed.toUpperCase();
          await client.enable(session.token, session.vendorId, upper).catch((refused) => {
            if (refused.code !== "code" || upper === typed) throw refused;
            return client.enable(session.token, session.vendorId, typed);
          });
          return true;
        } catch (failed) {
          if (failed.code === "session") {
            session = await account(t("err.session"));
            error = "";
          } else {
            error = errorText(failed);
            if (failed.code === "code") typed = "";
          }
        }
      }
      return false;
    }

    // Waits for the TV on the network. A TV that was already reachable before the setup is offered, never picked alone.
    // Resolves to its address, or null to set up another TV.
    async function findTv(turnedOn, known, message) {
      const list = el("div", { className: "vega-choices" });
      const help = el("div", { className: "vega-help hidden" });
      const error = el("div");
      const input = el("input", { type: "text", id: "vega-ip", inputMode: "decimal", placeholder: "192.168.1.50", autocomplete: "off", dir: "ltr" });
      let chosen = null;
      let other = false;
      const pick = (ip) => { chosen = ip; wake(); };
      const connect = async () => {
        const ip = input.value.trim();
        if (!isIPv4(ip)) { error.replaceChildren(problem(t("err.ip"))); return; }
        error.replaceChildren(waiting(t("net.connecting", { ip })));
        const state = await installer.vegaStatus(ip).catch(() => "closed");
        if (state === "ready") pick(ip);
        else error.replaceChildren(problem(t(state === "closed" ? "err.closed" : "err.notVega", { ip })));
      };
      input.addEventListener("keydown", (event) => { if (event.key === "Enter") connect(); });
      help.append(el("p", {}, t("net.help", { path: menu(MENU_NETWORK) })), el("label", { htmlFor: "vega-ip" }, root.NuvioI18n.t("field.ip")),
        el("div", { className: "device-picker-row" }, input, button(t("net.connect"), connect, "secondary")), error);
      show(3, t("net.title"), [problem(message), turnedOn && el("p", { className: "vega-success" }, t("net.on")),
        list, el("p", {}, t("net.step", { path: menu(MENU_CONNECTION) })), el("p", { className: "field-help" }, t("menuNote")),
        waiting(t("net.wait")), help],
      turnedOn ? [] : [button(t("net.other"), () => { other = true; wake(); }, "secondary")]);

      const started = Date.now();
      let previous = [];
      let offered = "";
      while (!chosen && !other) {
        const found = (await installer.findVega().catch(() => [])).map((device) => device.ip);
        if (!active) throw new SetupError("closed");
        // Seen twice in a row, so a TV about to restart is not used.
        const fresh = found.filter((ip) => !known.has(ip) && previous.includes(ip));
        if (!chosen && !other && fresh.length === 1 && (turnedOn || found.length === 1)) return fresh[0];
        previous = found;
        const offer = found.filter((ip) => known.has(ip) || fresh.length > 0);
        if (offer.join() !== offered) {
          offered = offer.join();
          list.replaceChildren(...(offer.length ? [el("p", {}, t("net.choose")), ...offer.map((ip) => button(`Fire TV · ${ip}`, () => pick(ip), "secondary"))] : []));
        }
        if (Date.now() - started > 60000 || !turnedOn) help.classList.remove("hidden");
        if (!chosen && !other) await pause(4000);
      }
      return chosen;
    }

    async function installOn(ip) {
      result = ip;
      for (;;) {
        locked = true;
        show(4, t("install.title"), [waiting(t("install.wait"))]);
        const outcome = await install(ip).catch((error) => ({ ok: false, error: error.message }));
        locked = false;
        if (outcome?.ok) break;
        await ask(4, (choose) => [t("install.title"), [problem(root.NuvioI18n.t("logs.failed", { error: outcome?.error || "" }))],
          [button(t("retry"), () => choose())]]);
      }
      const opened = await launch(ip).catch(() => null);
      show(4, t("done.title"), [el("p", { className: "vega-success" }, t(opened?.ok ? "done.text" : "done.manual"))], [button(t("close"), finish)]);
    }

    async function flow() {
      const known = new Set((await installer.findVega().catch(() => [])).map((device) => device.ip));
      let turnedOn = start === "network" ? false : await turnOnDeveloperMode(notice);
      let message = start === "network" ? notice : "";
      let ip;
      while (!(ip = await findTv(turnedOn, known, message))) {
        message = "";
        turnedOn = await turnOnDeveloperMode("");
      }
      await installOn(ip);
    }

    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(); });
    document.body.append(dialog);
    dialog.showModal();
    installer.keepAwake?.(true); // phones only: a locked screen would stop the search for the TV
    show(start === "network" ? 3 : 1, t(start === "network" ? "net.title" : "login.title"), [waiting(t("login.prepare"))]);
    flow().catch((error) => {
      if (error.code !== "closed") show(1, t("login.title"), [problem(errorText(error))], [button(t("close"), finish)]);
    });
    return closed;
  }

  // Runs install(ip) at once when a Fire TV is ready, otherwise opens the guided setup.
  // Resolves to the address used, or null when the user closed the setup.
  async function installVega({ installer, ip, install, launch }) {
    let notice = "";
    if (ip) {
      const state = await installer.vegaStatus(ip).catch(() => "closed");
      if (state === "ready") { await install(ip); return ip; }
      notice = t(state === "closed" ? "err.closed" : "err.notVega", { ip });
    }
    const found = await installer.findVega().catch(() => []);
    if (!ip && found.length === 1) { await install(found[0].ip); return found[0].ip; }
    // Another address answers: the router may have changed it, so offer it before asking for a sign-in.
    return openDialog({ installer, start: found.length ? "network" : "login", notice, install, launch });
  }

  const api = { createClient, installVega, isIPv4 };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.NuvioVegaSetup = api;
})(typeof window === "undefined" ? globalThis : window);
