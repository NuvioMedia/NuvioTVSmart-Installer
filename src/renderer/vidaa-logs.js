(() => {
  const tr = (en, it) =>
    document.documentElement.lang.startsWith("it") ? it : en;
  const t = (key, params) =>
    window.NuvioI18n ? window.NuvioI18n.t(key, params) : key;
  const log = document.getElementById("vidaa-log");
  const notice = document.getElementById("vidaa-notice");
  const copy = document.getElementById("vidaa-copy");
  const save = document.getElementById("vidaa-save");
  const clear = document.getElementById("vidaa-clear");
  const logButton = document.getElementById("vidaa-logs");
  const logIp = document.getElementById("vidaa-log-ip");
  const logCode = document.getElementById("vidaa-log-code");

  let lines = [];
  let recording = false;
  let stopping = false;
  let finishing = false;
  let locked = false;
  let busy = false;

  function sanitize(value) {
    return String(value ?? "")
      .replace(/https?:\/\/[^\s"'<>]+/gi, (match) => {
        try {
          const url = new URL(match);
          return url.origin + url.pathname;
        } catch (_) {
          return "[URL]";
        }
      })
      .replace(
        /\b(authorization|cookie|set-cookie|password|passwd|secret|token|access_token|refresh_token|api[_-]?key|client_secret)\b(["']?\s*[:=]\s*["']?)[^\s,;"'&]+/gi,
        "$1$2[redacted]"
      );
  }

  function renderLines() {
    log.textContent = lines
      .map((line) => `${line.slice(11, 23)} ${line.slice(25)}`)
      .join("\n");
    log.scrollTop = log.scrollHeight;
  }

  function render() {
    const empty = !lines.length;
    copy.disabled = empty || busy;
    save.disabled = empty || busy;
    clear.disabled = empty || busy;
    logButton.disabled = locked || busy;
    logIp.disabled = recording || locked || busy;
    logCode.disabled = recording || locked || busy;
    logButton.textContent = recording
      ? t("logs.stopSave")
      : t("btn.logs");
  }

  function record(message) {
    const text = sanitize(message).trim();
    if (!text) return;
    lines.push(new Date().toISOString() + " " + text);
    if (lines.length > 1000) lines.shift();
    renderLines();
    render();
  }

  function recordEntry(entry) {
    if (!entry || typeof entry.message !== "string") return;
    const timestamp =
      typeof entry.isoTime === "string" && entry.isoTime
        ? entry.isoTime
        : new Date(Number(entry.timestamp) || Date.now()).toISOString();
    const level =
      entry.level === "error" ? "ERROR" : entry.level === "info" ? "INFO" : "WARN";
    const source = entry.source === "service" ? "service" : "app";
    const labels = [source + (entry.previous ? " previous" : "")];
    if (entry.tag) labels.push(String(entry.tag));
    const message = sanitize(entry.message);
    lines.push(`${timestamp} ${level} [${labels.join(":")}] ${message}`);
    if (lines.length > 1000) lines.shift();
    renderLines();
    render();
  }

  // The TV sends its log inside diagnostics reports; show it line by line.
  function recordDiagnostics(text) {
    let shared = null;
    try {
      shared = JSON.parse(text.slice(text.indexOf("{"))).log;
    } catch (_) {}
    if (!Array.isArray(shared)) return record(text);
    shared.forEach((line) => record("[TV] " + line));
  }

  function report() {
    return "Nuvio TV · VIDAA\n" + lines.join("\n") + "\n";
  }

  async function saveReport() {
    if (!lines.length) return null;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const saved = await window.installer.saveText(
      report(),
      "nuvio-vidaa-log-" + stamp + ".txt"
    );
    notice.textContent = saved
      ? t("logs.debugSaved", { path: saved })
      : t("logs.debugNotSaved");
    return saved;
  }

  async function finishRecording() {
    if (finishing) return;
    finishing = true;
    record(t("logs.recordingStopped"));
    await saveReport();
    finishing = false;
    render();
  }

  async function stopRecording(save = true) {
    if (!recording) return;
    recording = false;
    stopping = true;
    render();
    try {
      await window.installer.stopVidaaLogs?.();
    } catch (_) {}
    stopping = false;
    if (save) await finishRecording();
    else render();
  }

  async function startRecording() {
    if (locked || busy || recording) return;
    const ip = String(logIp.value || "").trim();
    const code = String(logCode.value || "").trim();
    notice.textContent = "";
    if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) {
      notice.textContent = tr(
        "Enter the TV IP address.",
        "Inserisci l’indirizzo IP della TV."
      );
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      notice.textContent = tr(
        "Enter the 6-digit code shown on the TV.",
        "Inserisci il codice di 6 cifre mostrato sulla TV."
      );
      return;
    }
    busy = true;
    render();
    try {
      const started = await window.installer.startVidaaLogs(ip, code);
      if (!started?.ok) throw new Error("TV log connection failed");
      recording = true;
      record(t("logs.recordingStarted"));
    } catch (error) {
      notice.textContent = String(error?.message || error || "Log connection failed");
      record(tr("Recording failed: ", "Registrazione non riuscita: ") + notice.textContent);
    } finally {
      busy = false;
      render();
    }
  }

  function clearLog() {
    lines = [];
    notice.textContent = "";
    renderLines();
    render();
  }

  function refreshTexts() {
    const labelIp = document.querySelector('label[for="vidaa-log-ip"]');
    const labelCode = document.querySelector('label[for="vidaa-log-code"]');
    const help = document.getElementById("vidaa-log-share-help");
    if (labelIp) labelIp.textContent = tr("TV IP address", "Indirizzo IP della TV");
    if (labelCode) labelCode.textContent = tr("TV log code", "Codice log TV");
    if (help) {
      help.textContent = tr(
        "On the TV open Nuvio → Settings → About → Console debug → Share logs with Installer. Enter the TV IP and the 6-digit code shown there. If the TV cannot be reached, press Receive from the TV and open the address in TV Browser.",
        "Sul TV apri Nuvio → Impostazioni → About → Console debug → Condividi log con Installer. Inserisci l’IP della TV e il codice di 6 cifre mostrato. Se la TV non è raggiungibile, premi Ricevi dalla TV e apri l’indirizzo in TV Browser."
      );
    }
    save.textContent = tr("Save log", "Salva log");
    render();
  }

  logButton.addEventListener("click", () => {
    if (recording) {
      void stopRecording();
    } else {
      void startRecording();
    }
  });
  copy.addEventListener("click", async () => {
    if (!lines.length) return;
    try {
      const copied = await window.installer?.copyText?.(report());
      notice.textContent = copied ? t("btn.copyLogDone") : t("btn.copyFailed");
    } catch (error) {
      notice.textContent = t("logs.copyError", { error: error?.message || error });
    }
  });
  save.addEventListener("click", async () => {
    if (recording) {
      await stopRecording();
    } else {
      await saveReport();
    }
  });
  clear.addEventListener("click", clearLog);
  window.installer?.onVidaaLog?.((payload) => {
    if (payload?.kind === "entry") {
      recordEntry(payload.entry);
      return;
    }
    if (payload?.kind === "done") {
      if (stopping || !recording) return;
      recording = false;
      if (payload.error) record(tr("Recording stopped: ", "Registrazione interrotta: ") + payload.error);
      void finishRecording();
    }
  });

  refreshTexts();
  window.VidaaDiagnostics = {
    record,
    recordDiagnostics,
    reset() {
      clearLog();
    },
    refreshTexts,
    setLocked(value) {
      locked = Boolean(value);
      render();
    },
    async close() {
      if (recording) await stopRecording(false);
      return true;
    }
  };
})();
