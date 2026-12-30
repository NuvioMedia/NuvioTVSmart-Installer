(() => {
  const el = (id) => document.getElementById("vidaa-" + id);
  const select = el("install-ip"),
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
    busy = false,
    locked = true;
  let pending;
  function record(message) {
    const safe = String(message).replace(/https?:\/\/\S+|\b(?:\d{1,3}\.){3}\d{1,3}\b/gi, "[…]");
    if (lines.length && lines[lines.length - 1].slice(25) === safe) return;
    lines.push(new Date().toISOString() + " " + safe);
    if (lines.length > 200) lines.shift();
    log.textContent = lines
      .map((line) => line.slice(11, 19) + " " + line.slice(25))
      .join("\n");
    log.scrollTop = log.scrollHeight;
    render();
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
    el("test").hidden = !running;
    remote.hidden = !running;
    el("package").disabled = running || busy;
    start.textContent = running
      ? tr("Stop test", "Ferma test")
      : tr("Diagnostics", "Diagnostica");
    save.textContent = running
      ? t("logs.stopSave")
      : tr("Save log", "Salva log");
    start.disabled = locked || busy || !select.value;
    select.disabled = locked || busy || running;
    el("clear").disabled = copy.disabled = save.disabled = busy || !lines.length;
  }
  el("help").textContent = tr(
    "Open this address in the TV browser. Use the controls below if the TV intercepts the arrows. The test lasts up to 10 minutes. Do not enter credentials.",
    "Apri questo indirizzo nel browser della TV. Se le frecce non rispondono, usa i comandi qui sotto. Il test dura fino a 10 minuti. Non inserire credenziali.",
  );
  function action(fn) {
    if (!busy) pending = run(fn);
    return pending;
  }
  async function run(fn) {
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
  function clear() {
    lines.length = 0;
    log.textContent = notice.textContent = "";
    render();
  }
  el("clear").onclick = clear;
  window.VidaaDiagnostics = {
    record,
    reset: clear,
    setLocked(value) {
      locked = value;
      render();
    },
    async close() {
      await pending;
      await action(() => stop());
      return !running;
    },
  };
  start.onclick = () =>
    action(async () => {
      if (running) return stop();
      const port = await window.installer.vidaaLab(select.value);
      running = true;
      record(tr("Browser diagnostics started", "Diagnostica browser avviata"));
      deadline = Date.now() + 600000;
      const url = "http://" + select.value + ":" + port + "/";
      status.textContent = url;
      render();
      el("test").scrollIntoView({ block: "nearest" });
      timer = setInterval(() => {
        if (Date.now() >= deadline) action(() => stop("Session expired"));
      }, 1000);
    });
  const report = () =>
    "Nuvio TV · VIDAA\n" + lines.join("\n") + "\n";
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
  render();
})();
