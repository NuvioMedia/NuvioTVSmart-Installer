(() => {
  const tr = (en, it) =>
    document.documentElement.lang.startsWith("it") ? it : en;
  let dialog = null;
  let pollTimer = null;
  let busy = false;
  let removeArmed = null;
  let localFile = "";
  let currentUrl = "";

  const el = (id) => dialog.querySelector("#" + id);

  function setStatus(text, percent) {
    if (!dialog) return;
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
    if (!dialog) return;
    el("vidaa-install-run").disabled =
      value || !el("vidaa-install-ip").value;
    el("vidaa-install-remove").disabled =
      value || !el("vidaa-install-ip").value;
    el("vidaa-install-browse").disabled = value;
    el("vidaa-install-release").disabled = value;
  }

  function reset() {
    clearInterval(pollTimer);
    pollTimer = null;
    clearTimeout(removeArmed?.timer);
    removeArmed = null;
    busy = false;
    localFile = "";
    currentUrl = "";
    if (!dialog) return;
    el("vidaa-install-url-box").hidden = true;
    el("vidaa-install-steps").hidden = true;
    el("vidaa-install-file").textContent = "";
    el("vidaa-install-tvs").textContent = "";
    el("vidaa-install-remove").textContent = tr(
      "Remove from TV",
      "Rimuovi dalla TV",
    );
    el("vidaa-install-error").textContent = "";
    setStatus("");
    setBusy(false);
  }

  function updateRemoveButton() {
    if (!dialog) return;
    el("vidaa-install-remove").textContent = removeArmed
      ? tr("Confirm removal", "Conferma rimozione")
      : tr("Remove from TV", "Rimuovi dalla TV");
  }

  function stopPolling() {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  async function pollState() {
    if (!window.installer?.vidaaState) return;
    try {
      const state = await window.installer.vidaaState();
      if (!state || !busy) return;
      if (state.phase === "error" || state.error) {
        busy = false;
        stopPolling();
        setStatus(state.error || state.message || "Errore", 0);
        el("vidaa-install-error").textContent =
          state.error || state.message || "";
        setBusy(false);
        return;
      }
      if (state.message) setStatus(state.message, state.percent);
      if (state.phase === "done") {
        busy = false;
        stopPolling();
        setBusy(false);
        el("vidaa-install-run").disabled = true;
        el("vidaa-install-remove").disabled = true;
        el("vidaa-install-url-box").hidden = true;
        el("vidaa-install-steps").hidden = false;
        el("vidaa-install-steps").textContent = tr(
          "Done. Restart the TV (power button → Restart, or unplug it briefly), then open the Nuvio tile on the TV home screen.",
          "Fatto. Riavvia la TV (tasto accensione → Riavvia, oppure stacca e riattacca la corrente), poi apri la tile Nuvio dalla schermata iniziale della TV.",
        );
      }
    } catch {
      // Keep polling while the server is still up; a closed dialog stops it.
    }
  }

  async function start(action) {
    if (busy) return;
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
      action === "uninstall"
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
      if (!started?.url) throw new Error("Installer did not return an address");
      currentUrl = started.url;
      setStatus(
        action === "uninstall"
          ? tr("Waiting for the TV…", "In attesa della TV…")
          : tr("Waiting for the TV…", "In attesa della TV…"),
      );
      el("vidaa-install-url").textContent = started.url;
      el("vidaa-install-url-box").hidden = false;
      el("vidaa-install-steps").hidden = false;
      el("vidaa-install-steps").textContent = tr(
        "On the TV open the TV Browser and type this exact address. The TV page shows one big button: press it and keep both screens open. No DNS, router, root or account changes are needed.",
        "Sulla TV apri TV Browser e digita esattamente questo indirizzo. La pagina sulla TV mostra un solo grande pulsante: premilo e tieni aperti entrambi gli schermi. Non servono modifiche a DNS, router, root o account.",
      );
      pollTimer = setInterval(pollState, 600);
      pollState();
    } catch (error) {
      busy = false;
      setBusy(false);
      setStatus("");
      el("vidaa-install-error").textContent =
        String(error?.message || error || "Errore");
    }
  }

  function createDialog() {
    const node = document.createElement("dialog");
    node.id = "vidaa-install-dialog";
    node.className = "vidaa-install-dialog";
    node.innerHTML = `
      <div class="vidaa-install-head">
        <h2>Nuvio TV · VIDAA</h2>
        <button type="button" id="vidaa-install-close" class="secondary"></button>
      </div>
      <p id="vidaa-install-help" class="vidaa-install-help"></p>
      <div class="vidaa-install-row">
        <label for="vidaa-install-ip" data-vidaa-label="ip"></label>
        <select id="vidaa-install-ip"></select>
      </div>
      <p id="vidaa-install-tvs" class="vidaa-install-tvs"></p>
      <div class="vidaa-install-row">
        <label for="vidaa-install-release" data-vidaa-label="release"></label>
        <div class="vidaa-install-package">
          <select id="vidaa-install-release"></select>
          <button type="button" id="vidaa-install-browse" class="secondary"></button>
        </div>
        <span id="vidaa-install-file"></span>
      </div>
      <div id="vidaa-install-url-box" hidden>
        <div class="vidaa-install-url-label" data-vidaa-label="url"></div>
        <div id="vidaa-install-url" class="vidaa-install-url"></div>
        <button type="button" id="vidaa-install-copy" class="secondary"></button>
      </div>
      <div id="vidaa-install-bar" class="vidaa-install-bar" hidden><i id="vidaa-install-fill"></i></div>
      <p id="vidaa-install-status" class="vidaa-install-status" role="status"></p>
      <p id="vidaa-install-steps" class="vidaa-install-steps" hidden></p>
      <p id="vidaa-install-error" class="vidaa-install-error" role="alert"></p>
      <div class="vidaa-install-actions">
        <button type="button" id="vidaa-install-run" class="primary"></button>
        <button type="button" id="vidaa-install-remove" class="danger"></button>
      </div>
    `;
    document.body.appendChild(node);

    node.querySelector("#vidaa-install-help").textContent = tr(
      "Nuvio TV stays on the TV: after this one-time step it needs no computer, phone, root, DNS or router change. Keep the TV on the same home network as this device.",
      "Nuvio TV resta dentro la TV: dopo questo passaggio una tantum non serve più computer, telefono, root, DNS o router. Tieni la TV sulla stessa rete di casa di questo dispositivo.",
    );
    node.querySelector("#vidaa-install-close").textContent = tr(
      "Close",
      "Chiudi",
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
    node.querySelector("#vidaa-install-run").textContent = tr(
      "Install Nuvio TV",
      "Installa Nuvio TV",
    );
    updateRemoveButton();
    return node;
  }

  async function open() {
    if (!dialog) {
      dialog = createDialog();
      init();
    }
    reset();
    dialog.showModal();
    const ipSelect = el("vidaa-install-ip");
    const releaseSelect = el("vidaa-install-release");
    ipSelect.replaceChildren();
    releaseSelect.replaceChildren();
    try {
      const config = await window.installer.getConfig();
      for (const ip of new Set(config.localIps || [])) {
        if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))
          ipSelect.add(new Option(ip, ip));
      }
    } catch {}
    if (!ipSelect.options.length) {
      ipSelect.add(
        new Option(tr("Connect to Wi-Fi", "Connetti al Wi-Fi"), ""),
      );
    }
    try {
      const releases = (await window.installer.getRecentReleases?.("vidaa")) || [];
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
    setStatus(tr("Ready.", "Pronto."));
    setBusy(false);
    if (window.installer?.discoverDevices) {
      const tvs = el("vidaa-install-tvs");
      tvs.textContent = tr(
        "Searching for VIDAA TVs on the network…",
        "Ricerca TV VIDAA sulla rete…",
      );
      window.installer
        .discoverDevices()
        .then((devices) => {
          if (!dialog || !dialog.open) return;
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
          } else {
            tvs.textContent = tr(
              "No VIDAA TV answered the network search. Turn the TV on or continue anyway: installation starts from the TV Browser address below.",
              "Nessuna TV VIDAA ha risposto alla ricerca in rete. Accendi la TV oppure continua comunque: l'installazione parte dall'indirizzo per TV Browser qui sotto.",
            );
          }
        })
        .catch(() => {
          if (dialog?.open) tvs.textContent = "";
        });
    }
  }

  function init() {
    if (!dialog) return;
    el("vidaa-install-run").onclick = () => start("install");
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
      const file = await window.installer.selectFile?.();
      if (!file) return;
      localFile = file;
      el("vidaa-install-file").textContent =
        String(file).split(/[\\/]/).pop() || file;
      el("vidaa-install-error").textContent = "";
    };
    el("vidaa-install-release").onchange = () => {
      if (localFile) {
        localFile = "";
        el("vidaa-install-file").textContent = "";
      }
    };
    el("vidaa-install-copy").onclick = async () => {
      if (currentUrl && window.installer.copyText)
        await window.installer.copyText(currentUrl).catch(() => {});
    };
    const close = async () => {
      stopPolling();
      clearTimeout(removeArmed?.timer);
      removeArmed = null;
      busy = false;
      if (window.installer?.vidaaStop)
        await window.installer.vidaaStop().catch(() => {});
      dialog.close();
    };
    el("vidaa-install-close").onclick = close;
    dialog.oncancel = (event) => {
      event.preventDefault();
      close();
    };
  }

  window.NuvioVidaaInstall = { open };
})();
