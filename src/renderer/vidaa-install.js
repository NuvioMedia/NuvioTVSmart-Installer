(() => {
  const tr = (en, it) =>
    document.documentElement.lang.startsWith("it") ? it : en;
  let panel = null;
  let generation = 0;
  let removing = false;
  let receiving = false;
  let pollTimer = null;
  let busy = false;
  let removeArmed = null;
  let localFile = "";
  let currentUrl = "";

  const el = (id) => panel.querySelector("#" + id);

  // The TV reports in English; show the step in the Installer language.
  function stateText(state) {
    const steps = {
      staging: tr("Starting on the TV…", "Avvio sulla TV…"),
      downloading: tr("The TV is downloading Nuvio TV…", "La TV sta scaricando Nuvio TV…"),
      verifying: tr("Verifying the package…", "Verifica del pacchetto…"),
      installing: tr("Installing Nuvio TV…", "Installazione di Nuvio TV…"),
      removing: tr("Removing Nuvio TV…", "Rimozione di Nuvio TV…"),
      sending: tr("Receiving the log…", "Ricezione del log…"),
      waiting: tr("Waiting for the TV…", "In attesa della TV…"),
      done: receiving
        ? tr("Log received from the TV.", "Log ricevuto dalla TV.")
        : removing
          ? tr("Nuvio TV removed.", "Nuvio TV rimosso.")
          : tr("Nuvio TV installed.", "Nuvio TV installato."),
    };
    return steps[state.stage] || state.message;
  }

  function errorText(text) {
    if (/^Invalid log code/.test(text)) return tr(text, "Codice non valido o condivisione scaduta.");
    if (/^No active log sharing/.test(text))
      return tr(text, "Nessuna condivisione attiva. In Nuvio apri Impostazioni → About → Console debug → Condividi log con Installer.");
    return text;
  }

  function setStatus(text, percent) {
    if (!panel) return;
    if (text && text !== el("vidaa-install-status").textContent) window.VidaaDiagnostics.record(text);
    el("vidaa-install-status").textContent = text || "";
    const bar = el("vidaa-install-bar");
    if (typeof percent === "number") {
      bar.hidden = false;
      el("vidaa-install-fill").style.width =
        Math.max(0, Math.min(100, percent)) + "%";
    } else {
      bar.hidden = true;
    }
  }

  function setBusy(value) {
    busy = value;
    el("vidaa-install-ip").disabled = value;
    window.VidaaDiagnostics.setLocked(value);
    if (!panel) return;
    el("vidaa-install-run").disabled =
      value || !el("vidaa-install-ip").value || (!localFile && !el("vidaa-install-release").value);
    el("vidaa-install-remove").disabled =
      value || !el("vidaa-install-ip").value;
    el("vidaa-logs-receive").disabled = value || !el("vidaa-install-ip").value;
    el("vidaa-install-browse").disabled = value;
    el("vidaa-install-release").disabled = value;
  }

  function reset() {
    clearInterval(pollTimer);
    pollTimer = null;
    clearTimeout(removeArmed?.timer);
    removeArmed = null;
    busy = false;
    receiving = false;
    localFile = "";
    currentUrl = "";
    if (!panel) return;
    el("vidaa-install-url-box").hidden = true;
    el("vidaa-install-steps").hidden = true;
    el("vidaa-install-file").textContent = "";
    el("vidaa-install-tvs").textContent = "";
    updateRemoveButton();
    el("vidaa-install-error").textContent = "";
    setStatus("");
    setBusy(false);
  }

  function updateRemoveButton() {
    if (!panel) return;
    el("vidaa-install-remove").textContent = removeArmed
      ? tr("Confirm removal", "Conferma rimozione")
      : window.NuvioI18n.t("btn.uninstall");
  }

  function stopPolling() {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  async function pollState() {
    if (!window.installer?.vidaaState) return;
    try {
      const request = generation;
      const state = await window.installer.vidaaState();
      if (request !== generation || !state || !(busy || receiving)) return;
      if (receiving) {
        // The page stays open, so more logs can follow the first one.
        const failed = state.phase === "error";
        setStatus(failed ? tr("Log not received.", "Log non ricevuto.") : stateText(state));
        el("vidaa-install-error").textContent = failed ? errorText(state.error || state.message) : "";
        return;
      }
      if (state.phase === "error" || state.error) {
        busy = false;
        stopPolling();
        setStatus(state.error || state.message || "Errore", 0);
        el("vidaa-install-error").textContent =
          state.error || state.message || "";
        setBusy(false);
        return;
      }
      if (state.message) setStatus(stateText(state), state.percent);
      if (state.phase === "done") {
        busy = false;
        stopPolling();
        setBusy(false);
        el("vidaa-install-run").disabled = true;
        el("vidaa-install-remove").disabled = true;
        el("vidaa-install-url-box").hidden = true;
        el("vidaa-install-steps").hidden = false;
        el("vidaa-install-steps").textContent = removing
          ? tr("Removed. Restart the TV to refresh the home screen.", "Rimozione completata. Riavvia la TV per aggiornare la schermata iniziale.")
          : tr(
          "Done. Restart the TV (power button → Restart, or unplug it briefly), then open the Nuvio tile on the TV home screen.",
          "Fatto. Riavvia la TV (tasto accensione → Riavvia, oppure stacca e riattacca la corrente), poi apri la tile Nuvio dalla schermata iniziale della TV.",
        );
      }
    } catch {
      // Keep polling while the server is still up; a closed panel stops it.
    }
  }

  async function start(action) {
    const request = generation;
    if (busy) return;
    removing = action === "uninstall";
    receiving = false;
    stopPolling();
    const ip = el("vidaa-install-ip").value;
    const releaseId = el("vidaa-install-release").value;
    if (!ip) {
      el("vidaa-install-error").textContent = tr(
        "Connect this device to the same Wi-Fi as the TV.",
        "Collega questo dispositivo alla stessa rete Wi-Fi della TV.",
      );
      return;
    }
    if (action === "install" && !localFile && !releaseId) {
      el("vidaa-install-error").textContent = tr(
        "Choose a release or a local .zip package.",
        "Scegli una versione o un pacchetto .zip locale.",
      );
      return;
    }
    el("vidaa-install-error").textContent = "";
    el("vidaa-install-url-box").hidden = true;
    el("vidaa-install-steps").hidden = true;
    busy = true;
    setBusy(true);
    setStatus(
      action === "logs"
        ? tr("Preparing to receive the log…", "Preparazione alla ricezione del log…")
        : action === "uninstall"
        ? tr("Preparing removal…", "Preparazione rimozione…")
        : tr("Preparing the package…", "Preparazione del pacchetto…"),
    );
    try {
      const started = await window.installer.vidaaStart({
        action,
        ip,
        releaseId: localFile ? "" : releaseId,
        packagePath: localFile || "",
      });
      if (request !== generation) return;
      if (!started?.url) throw new Error("Installer did not return an address");
      currentUrl = started.url;
      setStatus(tr("Waiting for the TV…", "In attesa della TV…"));
      el("vidaa-install-url").textContent = started.url;
      el("vidaa-install-url-box").hidden = false;
      el("vidaa-install-steps").hidden = false;
      el("vidaa-install-steps").textContent = action === "logs" ? tr(
        "On the TV open TV Browser and type this exact address, then enter the code shown in Nuvio. Nothing is installed. The address works for 10 minutes.",
        "Sulla TV apri TV Browser e digita esattamente questo indirizzo, poi inserisci il codice mostrato in Nuvio. Non viene installato nulla. L’indirizzo vale 10 minuti.",
      ) : tr(
        "On the TV open the TV Browser and type this exact address. The TV page shows one big button: press it and keep both screens open. No DNS, router, root or account changes are needed.",
        "Sulla TV apri TV Browser e digita esattamente questo indirizzo. La pagina sulla TV mostra un solo grande pulsante: premilo e tieni aperti entrambi gli schermi. Non servono modifiche a DNS, router, root o account.",
      );
      el("vidaa-install-url-box").scrollIntoView({ block: "nearest" });
      if (action === "logs") {
        receiving = true;
        busy = false;
        setBusy(false);
      }
      pollTimer = setInterval(pollState, 600);
      pollState();
    } catch (error) {
      if (request !== generation) return;
      busy = false;
      setBusy(false);
      setStatus("");
      const message = String(error?.message || error || "Errore");
      window.VidaaDiagnostics.record(
        tr("Operation failed", "Operazione non riuscita") + ": " + message,
      );
      el("vidaa-install-error").textContent = message;
    }
  }

  function initPanel() {
    const node = document.getElementById("vidaa-sidebar");
    node.querySelector("#vidaa-install-help").textContent = tr(
      "Connect this device and your TV to the same network. After installation, Nuvio TV runs directly on the TV.",
      "Collega questo dispositivo e la TV alla stessa rete. Dopo l’installazione Nuvio TV funziona direttamente sulla TV.",
    );
    node.querySelector('[data-vidaa-label="ip"]').textContent = tr(
      "This device’s network address",
      "Indirizzo di rete di questo dispositivo",
    );
    node.querySelector('[data-vidaa-label="release"]').textContent = tr(
      "Nuvio TV version",
      "Versione di Nuvio TV",
    );
    node.querySelector('[data-vidaa-label="url"]').textContent = tr(
      "Open this address in TV Browser on the TV",
      "Apri questo indirizzo in TV Browser sulla TV",
    );
    node.querySelector("#vidaa-install-browse").textContent = tr(
      "Local .zip…",
      "File .zip locale…",
    );
    node.querySelector("#vidaa-install-copy").textContent = tr(
      "Copy address",
      "Copia indirizzo",
    );
    node.querySelector("#vidaa-install-run").textContent = window.NuvioI18n.t("btn.install");
    node.querySelector("#vidaa-logs-receive").textContent = tr("Receive from the TV", "Ricevi dalla TV");
    updateRemoveButton();
    return node;
  }

  async function open(mode) {
    const request = ++generation;
    if (!panel) {
      panel = initPanel();
      init();
    }
    reset();
    window.VidaaDiagnostics.refreshTexts();
    el("vidaa-mode").textContent = mode === "multi" ? "" : window.NuvioI18n.t("mode." + mode);
    panel.scrollTop = 0;
    window.VidaaDiagnostics.reset();
    el("vidaa-install-browse").hidden = mode === "simple";
    el("vidaa-install-release").hidden = mode === "custom";
    panel.querySelector('[data-vidaa-label="release"]').hidden = mode === "custom";
    setBusy(true);
    const ipSelect = el("vidaa-install-ip");
    const releaseSelect = el("vidaa-install-release");
    ipSelect.replaceChildren();
    releaseSelect.replaceChildren();
    if (mode !== "custom") releaseSelect.add(new Option(window.NuvioI18n.t("field.versionLoading"), ""));
    try {
      const config = await window.installer.getConfig();
      if (request !== generation) return;
      for (const ip of new Set(config.localIps || [])) {
        if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))
          ipSelect.add(new Option(ip, ip));
      }
    } catch {}
    if (request !== generation) return;
    if (!ipSelect.options.length) {
      ipSelect.add(
        new Option(tr("Connect to Wi-Fi", "Connetti al Wi-Fi"), ""),
      );
    }
    if (mode !== "custom") {
      try {
        const releases = (await window.installer.getRecentReleases?.("vidaa")) || [];
        if (request !== generation) return;
        releaseSelect.replaceChildren();
        const stable = releases.find((r) => !r.prerelease);
        for (const release of releases) {
          const label = release.name && release.name !== release.tagName
            ? `${release.tagName} — ${release.name}`
            : release.tagName;
          const option = new Option(label, String(release.id));
          option.selected = release === stable;
          releaseSelect.add(option);
        }
        if (!releases.length) {
          releaseSelect.add(
            new Option(
              tr("No release published yet", "Nessuna release pubblicata"),
              "",
            ),
          );
        }
      } catch (error) {
        if (request !== generation) return;
        releaseSelect.replaceChildren();
        releaseSelect.add(
          new Option(
            tr("Releases unavailable", "Release non disponibili"),
            "",
          ),
        );
        el("vidaa-install-error").textContent = String(
          error?.message || error,
        );
      }
    }
    setBusy(false);
    window.VidaaDiagnostics.record(window.NuvioI18n.t("logs.ready"));
    if (window.installer?.discoverDevices) {
      const tvs = el("vidaa-install-tvs");
      tvs.textContent = tr(
        "Searching for VIDAA TVs on the network…",
        "Ricerca TV VIDAA sulla rete…",
      );
      window.installer
        .discoverDevices()
        .then((devices) => {
          if (request !== generation) return;
          const found = (devices || []).filter((device) => device?.brand === "vidaa");
          if (found.length) {
            tvs.textContent =
              tr("VIDAA TV detected: ", "TV VIDAA rilevata: ") +
              found
                .map((device) =>
                  [device.name || "VIDAA TV", device.model, "(" + device.ip + ")"]
                    .filter(Boolean)
                    .join(" · "),
                )
                .join(", ");
            const logIp = el("vidaa-log-ip");
            if (logIp && !logIp.value) logIp.value = found[0].ip || "";
          } else {
            tvs.textContent = tr(
              "No VIDAA TV found. You can still continue using the TV browser.",
              "Nessuna TV VIDAA rilevata. Puoi comunque proseguire dal browser della TV.",
            );
          }
        })
        .catch(() => {
          if (request === generation) tvs.textContent = "";
        });
    }
  }

  function init() {
    if (!panel) return;
    el("vidaa-install-run").onclick = () => start("install");
    el("vidaa-logs-receive").onclick = () => start("logs");
    el("vidaa-install-remove").onclick = () => {
      if (busy) return;
      if (!removeArmed) {
        removeArmed = {
          timer: setTimeout(() => {
            removeArmed = null;
            updateRemoveButton();
          }, 4000),
        };
        updateRemoveButton();
        return;
      }
      clearTimeout(removeArmed.timer);
      removeArmed = null;
      updateRemoveButton();
      start("uninstall");
    };
    el("vidaa-install-browse").onclick = async () => {
      if (busy) return;
      const request = generation;
      const file = await window.installer.selectFile?.();
      if (!file || request !== generation) return;
      localFile = file;
      setBusy(false);
      el("vidaa-install-file").textContent =
        String(file).split(/[\\/]/).pop() || file;
      el("vidaa-install-error").textContent = "";
    };
    el("vidaa-install-release").onchange = () => {
      if (localFile) {
        localFile = "";
        el("vidaa-install-file").textContent = "";
      }
      setBusy(false);
    };
    el("vidaa-install-copy").onclick = async () => {
      if (currentUrl && window.installer.copyText)
        await window.installer.copyText(currentUrl).catch(() => {});
    };
  }

  async function close() {
    if (!await window.VidaaDiagnostics.close()) return false;
    generation++;
    reset();
    if (window.installer?.vidaaStop)
      await window.installer.vidaaStop().catch(() => {});
    return true;
  }

  window.NuvioVidaaInstall = { open, close };
})();
