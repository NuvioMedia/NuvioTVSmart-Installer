(() => {
  const el = (id) => document.getElementById("vidaa-" + id);
  const dialog = el("dialog"),
    select = el("ip"),
    start = el("start"),
    status = el("status");
  const log = el("log"),
    save = el("save"),
    copy = el("copy"),
    notice = el("notice");
  const tr = (en, it) =>
    document.documentElement.lang.startsWith("it") ? it : en;
  const messages = {
    10: "Browser connected",
    11: "WebAssembly instance OK",
    12: "WebAssembly unavailable",
    13: "Worker message OK",
    14: "Worker unavailable",
    15: "Storage first launch",
    16: "Storage retained on reload",
    17: "IndexedDB open OK",
    18: "HTTP Range 206 OK",
    19: "HTTP Range failed",
    50: "Secure context",
    51: "Non-secure context",
    52: "Hisense exit API present",
    53: "Hisense exit API absent",
    54: "HLS MIME advertised",
    55: "HLS MIME not advertised",
    72: "audioTracks present",
    73: "audioTracks absent",
    74: "textTracks present",
    75: "textTracks absent",
    76: "Node marker present",
    77: "Node marker absent",
    78: "Storage unavailable",
    79: "IndexedDB unavailable",
    80: "Smart preview opened",
    81: "Demo catalog requested",
    82: "Demo details requested",
    83: "Demo streams requested",
    84: "Player playing",
    85: "Player paused",
    86: "Player seeked",
    87: "Player ended",
    88: "Player error",
    89: "Smart storage unavailable",
    90: "VP9 WebM stream requested",
    91: "H.264 MP4 stream requested",
    92: "HEVC MP4 stream requested",
    93: "HLS stream requested",
    94: "DASH stream requested",
    95: "MKV stream requested",
    96: "Smart video timeline advanced",
    97: "Smart session hidden",
    98: "Smart session visible",
    99: "Smart runtime error",
  };
  ["H.264", "HEVC", "VP9"].forEach((codec, index) => {
    [
      "HTML video advertised",
      "HTML video not advertised",
      "MSE advertised",
      "MSE not advertised",
    ].forEach((event, offset) => {
      messages[60 + 4 * index + offset] = codec + " " + event;
    });
    [
      "selected",
      "timeline advanced",
      "playback failed",
      "seek requested",
      "seek reached 5s",
      "seek inaccurate",
    ].forEach((event, offset) => {
      messages[20 + 10 * index + offset] = codec + " " + event;
    });
  });
  const lines = [];
  let timer,
    deadline,
    running = false,
    busy = false;
  function record(message) {
    lines.push(new Date().toISOString() + " " + message);
    if (lines.length > 200) lines.shift();
    log.textContent = lines
      .map((line) => line.slice(11, 19) + " " + line.slice(25))
      .join("\n");
    log.scrollTop = log.scrollHeight;
  }
  window.addEventListener("vidaa-result", (e) => {
    if (running && Object.prototype.hasOwnProperty.call(messages, e.detail))
      record(messages[e.detail]);
  });
  const remote = el("remote");
  remote.addEventListener("click", async (event) => {
    const code = Number(event.target.dataset.key);
    if (!running || busy || !code) return;
    try {
      if (!(await window.installer.vidaaKey(code))) {
        notice.textContent = tr(
          "Wait for the TV and retry.",
          "Attendi la TV e riprova.",
        );
      } else notice.textContent = "";
    } catch (error) {
      notice.textContent = t("logs.failed", { error: error.message });
    }
  });
  function render() {
    remote.hidden = !running;
    start.textContent = running
      ? tr("Stop test", "Ferma test")
      : tr("Start test", "Avvia test");
    save.textContent = running
      ? t("logs.stopSave")
      : tr("Save log", "Salva log");
    start.disabled = busy || !select.length;
    select.disabled = busy || running;
    copy.disabled = save.disabled = busy || !lines.length;
  }
  el("help").textContent = tr(
    "Browser diagnostics and optional guest demo. Do not enter credentials. Select this device’s home network IP and open the address on your TV. Keep this window open for up to 10 minutes. Use these buttons if the TV intercepts arrows. Results stay on your LAN.",
    "Diagnostica browser e demo ospite opzionale. Non inserire credenziali. Scegli l’IP di questo dispositivo sulla rete di casa e apri l’indirizzo sulla TV. Tieni aperta la finestra per massimo 10 minuti. Se la TV intercetta le frecce usa questi pulsanti. I risultati restano in rete locale.",
  );
  el("close").textContent = tr("Close", "Chiudi");
  async function action(fn) {
    if (busy) return;
    busy = true;
    notice.textContent = "";
    render();
    try {
      await fn();
    } catch (e) {
      notice.textContent = t("logs.failed", { error: e.message || String(e) });
      record("Installer action failed");
    } finally {
      busy = false;
      render();
    }
  }
  async function stop(reason = "Stopped") {
    if (!running) return;
    await window.installer.vidaaLab("");
    clearInterval(timer);
    running = false;
    status.textContent = "";
    record(reason);
  }
  el("open").onclick = () => {
    dialog.showModal();
    action(async () => {
      if (running) return;
      select.replaceChildren();
      const { localIps } = await window.installer.getConfig();
      for (const ip of new Set(localIps)) {
        if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))
          select.add(new Option(ip, ip));
      }
      status.textContent = select.length
        ? ""
        : tr("Connect to your home Wi-Fi.", "Connettiti al Wi-Fi di casa.");
    });
  };
  start.onclick = () =>
    action(async () => {
      if (running) return stop();
      const port = await window.installer.vidaaLab(select.value);
      running = true;
      lines.length = 0;
      record("VIDAA browser lab started");
      deadline = Date.now() + 600000;
      const url = "http://" + select.value + ":" + port + "/";
      status.textContent = url;
      timer = setInterval(() => {
        if (Date.now() >= deadline) action(() => stop("Session expired"));
      }, 1000);
    });
  const report = () =>
    "Nuvio VIDAA Lab · LAN browser diagnostics\n" + lines.join("\n") + "\n";
  copy.onclick = () =>
    action(async () => {
      if (await window.installer.copyText(report()))
        notice.textContent = t("btn.copyLogDone");
    });
  save.onclick = () =>
    action(async () => {
      await stop();
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const saved = await window.installer.saveText(
        report(),
        "nuvio-vidaa-log-" + stamp + ".txt",
      );
      notice.textContent = saved
        ? t("logs.debugSaved", { path: saved })
        : t("logs.debugNotSaved");
    });
  dialog.oncancel = (e) => {
    e.preventDefault();
    el("close").click();
  };
  el("close").onclick = () =>
    action(async () => {
      await stop();
      dialog.close();
    });
  render();
})();
