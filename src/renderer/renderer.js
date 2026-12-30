const state = {
  os: null, // 'samsung' | 'lg' | 'vega' | 'multi'
  mode: null, // 'simple' | 'custom'
  view: 'os' // 'os' | 'mode' | 'installer'
};

const t = (key, params) => window.NuvioI18n ? window.NuvioI18n.t(key, params) : key;
window.NuvioI18n?.localizeDocument();

// Elements
const views = {
  os: document.getElementById('view-os'),
  mode: document.getElementById('view-mode'),
  vidaa: document.getElementById('view-vidaa'),
  installer: document.getElementById('view-installer')
};

const navBack = document.getElementById('nav-back');
const osCards = document.querySelectorAll('#view-os .select-card');
const btnMultiOs = document.getElementById('btn-multi-os');
const modeCards = document.querySelectorAll('#view-mode .select-card');

// Installer Elements
const instTitle = document.getElementById('inst-title');
const instSubtitle = document.getElementById('inst-subtitle');
const instBadge = document.getElementById('inst-badge');
const releaseFields = document.getElementById('release-fields');
const releaseVersionInput = document.getElementById('releaseVersion');
const releaseStatus = document.getElementById('release-status');
const lgFields = document.getElementById('lg-fields');
const lgDevicePicker = document.getElementById('lgDevicePicker');
const btnDeleteLgDevice = document.getElementById('btn-delete-lg-device');
const lgDevModeRow = document.getElementById('lg-devmode-row');
const lgDevModeStatus = document.getElementById('lg-devmode-status');
const lgDevModeHelp = document.getElementById('lg-devmode-help');
const btnResetLgDevMode = document.getElementById('btn-reset-lg-devmode');
const customFields = document.getElementById('custom-fields');
const samsungCertOptions = document.getElementById('samsung-cert-options');
const autoGenerateCert = document.getElementById('autoGenerateCert');
const downgradeFields = document.getElementById('downgrade-fields');
const downgradeAck = document.getElementById('downgradeAck');
const manualCertFields = document.getElementById('manual-cert-fields');
const osNotice = document.getElementById('os-notice');
const osNoticeText = document.getElementById('os-notice-text');
const btnBrowse = document.getElementById('btn-browse');
const btnDiscover = document.getElementById('btn-discover');
const btnLogs = document.getElementById('btn-logs');
const discoverStatus = document.getElementById('discover-status');
const discoverResults = document.getElementById('discover-results');
const btnBrowseAuthor = document.getElementById('btn-browse-author');
const btnBrowseDistributor = document.getElementById('btn-browse-distributor');
const btnInstall = document.getElementById('btn-install');
const btnCopyLog = document.getElementById('btn-copy-log');
const btnClearLog = document.getElementById('btn-clear-log');
const packagePathInput = document.getElementById('packagePath');
const authorCertPathInput = document.getElementById('authorCertPath');
const distributorCertPathInput = document.getElementById('distributorCertPath');
const certPasswordInput = document.getElementById('certPassword');
const certProfileNameInput = document.getElementById('certProfileName');
const logOutput = document.getElementById('log-output');
let localIps = [];
let showHostPcIp = false;
let actionInProgress = false;
let lgDevices = [];
let releaseRequestId = 0;
let lgDeviceDeleteInProgress = false;
let lgDevModeInProgress = false;
let lgDevModeRequestId = 0;
let lastLgDevModeRefresh = 0;

async function loadInstallerData() {
  const config = await window.installer?.getConfig?.();
  localIps = config?.localIps || [];
  await refreshLgDevices();
  setupInstallerUI();
  checkInstallerUpdate(config);
}

function compareVersions(left, right) {
  const a = String(left).split('.').map(Number);
  const b = String(right).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff) return diff;
  }
  return 0;
}

// The installer has its own releases; every host updates itself from the latest one.
async function checkInstallerUpdate(config) {
  if (!config?.appVersion || !config.installerRepo || !window.installer?.updateSelf) return;
  try {
    const response = await fetch(`https://api.github.com/repos/${config.installerRepo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (!response.ok) return;
    const release = await response.json();
    const version = String(release.tag_name || '').replace(/^v/, '');
    if (!/^\d+\.\d+\.\d+$/.test(version) || compareVersions(version, config.appVersion) <= 0) return;
    const apk = (release.assets || []).find((asset) => /-Android-[\d.]+\.apk$/.test(asset.name));
    showUpdateBanner({ version, page: release.html_url, apkUrl: apk?.browser_download_url || '' });
  } catch {
    // Offline or rate limited: try again on the next start.
  }
}

function showUpdateBanner(release) {
  const banner = document.getElementById('update-banner');
  const text = document.getElementById('update-banner-text');
  const button = document.getElementById('btn-update-self');
  text.textContent = t('update.available', { version: release.version });
  button.onclick = async () => {
    button.disabled = true;
    text.textContent = t('update.available', { version: release.version });
    try {
      const result = await window.installer.updateSelf(release);
      if (result?.downloading) text.textContent = t('update.downloading');
      if (result?.restarting) return;
    } catch {
      text.textContent = t('update.failed');
    }
    button.disabled = false;
  };
  banner.classList.remove('hidden');
}

loadInstallerData();

function formatDevModeRemaining(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
  if (!match) return text;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours >= 48) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours >= 1) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  return `${minutes}m`;
}

function lgDeviceLabel(device) {
  const base = device.host ? `${device.name} (${device.host})` : device.name;
  const remaining = device.devMode?.ok ? formatDevModeRemaining(device.devMode.remaining) : "";
  const suffix = device.keyReady ? "" : ` — ${t("field.passphrasePlaceholder")}`;
  return `${base}${remaining ? ` — ${t("devmode.left", { value: remaining })}` : ""}${suffix}`;
}

function getSelectedLgDevice() {
  return lgDevices.find((device) => device.name === lgDevicePicker.value);
}

function renderLgDevices(selectedName = lgDevicePicker.value) {
  lgDevicePicker.innerHTML = `<option value="">${t("field.deviceNew")}</option>`;
  lgDevices.forEach((device) => {
    const option = document.createElement('option');
    option.value = device.name;
    option.textContent = lgDeviceLabel(device);
    lgDevicePicker.appendChild(option);
  });
  lgDevicePicker.value = lgDevices.some((device) => device.name === selectedName) ? selectedName : '';
  updateLgDeleteButton();
  updateLgDevModeRow();
}

function updateLgDeleteButton() {
  const selectedDevice = getSelectedLgDevice();
  btnDeleteLgDevice.disabled = lgDeviceDeleteInProgress || !selectedDevice?.removable;
}

function updateLgDeviceOption(device) {
  const option = Array.from(lgDevicePicker.options).find((item) => item.value === device.name);
  if (option) option.textContent = lgDeviceLabel(device);
}

function updateLgDevModeRow() {
  const device = getSelectedLgDevice();
  const visible = Boolean(device?.keyReady) && ['lg', 'multi'].includes(state.os);
  lgDevModeRow.classList.toggle('hidden', !visible);
  lgDevModeHelp.classList.toggle('hidden', !visible);
  btnResetLgDevMode.disabled = !visible || lgDevModeInProgress;
  if (!visible) return;

  const status = device.devMode;
  if (lgDevModeInProgress && !status) {
    lgDevModeStatus.textContent = t("devmode.status", { value: t("devmode.resetting") });
    return;
  }
  if (!status) {
    lgDevModeStatus.textContent = t("devmode.status", { value: t("devmode.checking") });
    lgDevModeStatus.title = "";
    return;
  }
  if (status.ok) {
    const remaining = formatDevModeRemaining(status.remaining);
    lgDevModeStatus.textContent = t("devmode.status", {
      value: remaining ? t("devmode.left", { value: remaining }) : t("devmode.active")
    });
    lgDevModeStatus.title = "";
  } else {
    lgDevModeStatus.textContent = t("devmode.status", { value: t("devmode.unavailable") });
    lgDevModeStatus.title = status.error || "";
  }
}

async function refreshLgDevModeStatus(device) {
  if (!device?.keyReady) return;
  let result = null;
  try {
    result = await window.installer?.getLgDevMode?.(device.name);
  } catch {}
  device.devMode = result || { ok: false, error: t("devmode.unavailable") };
  updateLgDeviceOption(device);
  if (device.name === lgDevicePicker.value) updateLgDevModeRow();
}

async function refreshLgDevModeStatuses({ force = false } = {}) {
  if (!['lg', 'multi'].includes(state.os) || !lgDevices.length) return;
  if (!force && Date.now() - lastLgDevModeRefresh < 30000) return;
  lastLgDevModeRefresh = Date.now();
  const generation = ++lgDevModeRequestId;
  await Promise.all(lgDevices.map(async (device) => {
    if (!device.keyReady) {
      device.devMode = { ok: false, error: t("devmode.unavailable") };
      updateLgDeviceOption(device);
      return;
    }
    let result = null;
    try {
      result = await window.installer?.getLgDevMode?.(device.name);
    } catch {}
    if (generation !== lgDevModeRequestId) return;
    device.devMode = result || { ok: false, error: t("devmode.unavailable") };
    updateLgDeviceOption(device);
    if (device.name === lgDevicePicker.value) updateLgDevModeRow();
  }));
}

async function refreshLgDevices(selectedName) {
  try {
    lgDevices = await window.installer?.getLgDevices?.() || [];
    renderLgDevices(selectedName);
    if (state.view === 'installer') await refreshLgDevModeStatuses({ force: true });
  } catch (error) {
    lgDevices = [];
    renderLgDevices();
    appendLog(t("logs.loadDevicesError", { error: error.message || error }), 'error');
  }
}

for (const input of [lgDevicePicker, document.getElementById('ip'), document.getElementById('deviceName')]) {
  input.addEventListener('input', () => { document.getElementById('lgResolution').value = 'auto'; });
}

lgDevicePicker.addEventListener('change', () => {
  document.getElementById('lgResolution').value = 'auto';
  const device = getSelectedLgDevice();
  document.getElementById('deviceName').value = device?.name || '';
  document.getElementById('ip').value = device?.host || '';
  document.getElementById('lgPassphrase').value = '';
  updateLgDeleteButton();
  updateLgDevModeRow();
  if (device && !device.devMode) refreshLgDevModeStatus(device);
});

btnDeleteLgDevice.addEventListener('click', async () => {
  const device = getSelectedLgDevice();
  if (!device?.removable || lgDeviceDeleteInProgress) return;

  lgDeviceDeleteInProgress = true;
  updateLgDeleteButton();
  try {
    const result = await window.installer?.deleteLgDevice?.(device.name);
    if (!result?.ok) return;

    document.getElementById('deviceName').value = '';
    document.getElementById('ip').value = '';
    document.getElementById('lgPassphrase').value = '';
    await refreshLgDevices();
  } catch (error) {
    appendLog(t("logs.deleteDeviceError", { error: error.message || error }), 'error');
  } finally {
    lgDeviceDeleteInProgress = false;
    updateLgDeleteButton();
  }
});

btnResetLgDevMode.addEventListener('click', async () => {
  const device = getSelectedLgDevice();
  if (!device?.keyReady || lgDevModeInProgress) return;

  lgDevModeInProgress = true;
  updateLgDevModeRow();
  lgDevModeStatus.textContent = t("devmode.status", { value: t("devmode.resetting") });
  try {
    const result = await window.installer?.renewLgDevMode?.(device.name);
    device.devMode = result || { ok: false, error: t("devmode.unavailable") };
    const remaining = result?.ok ? formatDevModeRemaining(result.remaining) : "";
    if (result?.ok) {
      appendLog(remaining ? t("devmode.resetDone", { value: remaining }) : t("devmode.refreshed"), 'success');
    } else {
      appendLog(t("devmode.resetFailed", { error: result?.error || t("devmode.unavailable") }), 'error');
    }
  } catch (error) {
    appendLog(t("devmode.resetFailed", { error: error.message || error }), 'error');
  } finally {
    lgDevModeInProgress = false;
    updateLgDeviceOption(device);
    updateLgDevModeRow();
  }
});

// Refresh the remaining Dev Mode time when the app comes back to the foreground.
function refreshDevModeOnResume() {
  if (document.visibilityState === 'visible' && state.view === 'installer' && ['lg', 'multi'].includes(state.os)) {
    refreshLgDevModeStatuses();
  }
}
document.addEventListener('visibilitychange', refreshDevModeOnResume);
window.addEventListener('focus', refreshDevModeOnResume);

async function loadRecentReleases(platform) {
  const requestId = ++releaseRequestId;
  releaseVersionInput.disabled = true;
  releaseVersionInput.innerHTML = `<option value="">${t("field.versionLoading")}</option>`;
  releaseStatus.textContent = t("logs.loadReleases");

  try {
    const releases = await window.installer?.getRecentReleases?.(platform) || [];
    if (requestId !== releaseRequestId) return;

    releaseVersionInput.innerHTML = '';
    const stable = releases.find(release => !release.prerelease);
    releases.forEach(release => {
      const option = document.createElement('option');
      option.value = String(release.id);
      const label = release.name && release.name !== release.tagName
        ? `${release.tagName} — ${release.name}`
        : release.tagName;
      option.textContent = `${release === stable ? t("logs.latest") : ''}${label}${release.prerelease ? t("logs.prerelease") : ''}`;
      option.selected = release === stable;
      releaseVersionInput.appendChild(option);
    });

    releaseVersionInput.disabled = releases.length === 0;
    releaseStatus.textContent = releases.length
      ? t("logs.chooseRelease")
      : t("logs.noRelease", { kind: platform === 'vega' ? 'VPKG' : platform === 'samsung' || platform === 'tizen' ? 'WGT' : 'IPK' });
  } catch (error) {
    if (requestId !== releaseRequestId) return;
    releaseVersionInput.innerHTML = `<option value="">${t("logs.releasesUnavailable")}</option>`;
    releaseStatus.textContent = error.message || String(error);
    appendLog(t("logs.loadReleasesError", { error: error.message || error }), 'error');
  }
}

// Navigation
let vidaaReturnView;
function showVidaa(mode) {
  vidaaReturnView = state.view;
  setView('vidaa');
  views.vidaa.scrollTop = 0;
  window.NuvioVidaaInstall.open(mode);
}

function setView(newView) {
  if (newView === 'mode') {
    const vidaa = state.os === 'vidaa';
    const it = document.documentElement.lang.startsWith('it');
    const descriptions = {
      simple: it ? 'Scegli una versione di Nuvio TV per VIDAA da GitHub.' : 'Choose a Nuvio TV release for VIDAA from GitHub.',
      custom: it ? 'Usa un pacchetto ZIP per VIDAA salvato su questo dispositivo.' : 'Use a VIDAA ZIP package saved on this device.'
    };
    modeCards.forEach(card => {
      const description = card.querySelector('p');
      description.textContent = vidaa ? descriptions[card.dataset.mode] : t(description.dataset.i18n);
    });
  }
  Object.values(views).forEach(view => {
    view.inert = view !== views[newView];
    view.classList.remove('active');
  });
  views[newView].classList.add('active');
  state.view = newView;
  
  if (newView === 'os') {
    navBack.classList.add('hidden');
  } else {
    navBack.classList.remove('hidden');
  }
}

navBack.addEventListener('click', async () => {
  if (state.view === 'vidaa') {
    if (!await window.NuvioVidaaInstall.close()) return;
    setView(vidaaReturnView);
    return;
  }
  if (state.view === 'installer') {
    if (state.os === 'multi') setView('os');
    else setView('mode');
  } else if (state.view === 'mode') {
    setView('os');
  }
});

// OS Selection
osCards.forEach(card => {
  card.addEventListener('click', () => {
    state.os = card.dataset.os;
    setView('mode');
  });
});

btnMultiOs.addEventListener('click', () => {
  state.os = 'multi';
  multiPlatform.value = 'multi';
  state.mode = 'custom';
  setupInstallerUI();
  setView('installer');
});

// Mode Selection
modeCards.forEach(card => {
  card.addEventListener('click', () => {
    state.mode = card.dataset.mode;
    if (state.os === 'vidaa') return showVidaa(state.mode);
    setupInstallerUI();
    setView('installer');
    if (state.mode === 'simple') {
      loadRecentReleases(state.os);
    }
  });
});

const multiPlatform = document.getElementById('multi-platform');
const currentPlatform = () => state.os === 'multi' ? multiPlatform.value : state.os;
const packagePlatform = file => ({ vpkg: 'vega', wgt: 'samsung', ipk: 'lg', zip: 'vidaa' })[file.split('.').pop().toLowerCase()];
function choosePlatform(platform) {
  if (state.os !== 'multi' || !platform) return;
  multiPlatform.value = platform;
  if (packagePlatform(packagePathInput.value) !== platform) packagePathInput.value = '';
  setupInstallerUI();
}
multiPlatform.addEventListener('change', () => choosePlatform(multiPlatform.value));

function setupInstallerUI() {
  const platform = currentPlatform();
  document.getElementById('multi-platform-fields').classList.toggle('hidden', state.os !== 'multi');
  const isLg = platform === 'lg';
  const isSamsung = platform === 'samsung';
  const isVidaa = platform === 'vidaa';
  const isMulti = platform === 'multi';
  const isSimple = state.mode === 'simple';
  
  // Title / Subtitle
  if (isMulti) {
    instTitle.innerText = t("title.multiOs");
    instBadge.innerText = t("badge.custom");
  } else {
    instTitle.innerText = t("os." + platform);
    instBadge.innerText = isSimple ? t("badge.github") : t("badge.local");
  }
  
  instSubtitle.innerText = isSimple 
    ? t("subtitle.simple")
    : t("subtitle.custom");

  // Notice
  osNotice.style.display = 'block';
  
  const requiresSamsungSignIn = isSimple || autoGenerateCert.checked;
  const samsungDevModeNote = t("notice.samsung") + renderHostPcIpToggle();
  
  const tizenUpdateNotice = `<br><br>${t("notice.tizenSelfUpdate")}<br><br><strong>${t("notice.label")}</strong> ${t("notice.tizenDowngrade")}`;
  if (platform === 'vega') {
    osNoticeText.textContent = t("notice.vega");
  } else if (isVidaa) {
    osNoticeText.textContent = t("notice.vidaa");
  } else if (isMulti) {
    if (requiresSamsungSignIn) {
      osNoticeText.innerHTML = `<strong>${t("notice.label")}</strong> ${t("notice.multiSamsung")} ${samsungDevModeNote}${tizenUpdateNotice}`;
    } else {
      osNoticeText.innerHTML = `<strong>${t("notice.label")}</strong> ${t("notice.multiLg")} ${samsungDevModeNote}${tizenUpdateNotice}`;
    }
  } else if (isSamsung) {
    if (requiresSamsungSignIn) {
      osNoticeText.innerHTML = `<strong>${t("notice.label")}</strong> ${samsungDevModeNote} ${t("notice.requiresAccount")}${tizenUpdateNotice}`;
    } else {
      osNoticeText.innerHTML = `<strong>${t("notice.label")}</strong> ${samsungDevModeNote}${tizenUpdateNotice}`;
    }
  } else {
    osNoticeText.innerHTML = `<strong>${t("notice.label")}</strong> ${t("notice.lg")}`;
  }

  // Fields
  btnDiscover.classList.toggle('hidden', isVidaa || !window.installer?.discoverDevices);
  if (platform === 'vega' || isVidaa) clearDiscoverResults();
  const ipGroup = document.getElementById('ip').closest('.form-group');
  if (ipGroup) ipGroup.classList.toggle('hidden', isVidaa);
  releaseFields.classList.toggle('hidden', !isSimple || isMulti || isVidaa);
  lgFields.classList.toggle('hidden', !isLg && !isMulti && !isVidaa);
  document.getElementById('lg-resolution-field').classList.toggle('hidden', !isSimple);
  customFields.classList.toggle('hidden', isSimple || isVidaa);
  document.getElementById('btn-launch').classList.toggle('hidden', isVidaa);
  document.getElementById('btn-uninstall').classList.toggle('hidden', isVidaa);
  
  // Custom Tizen options
  downgradeFields.style.display = (isSamsung || isMulti) ? 'flex' : 'none';
  samsungCertOptions.classList.toggle('hidden', isSimple || !(isSamsung || isMulti));
  btnLogs.classList.toggle('hidden', isMulti || isVidaa);
  btnLogs.title = platform === 'vega' ? 'Vega OS · loggingctl · 128 KiB (.txt)' : t('btn.logsTitle');
  if (isLg || isMulti) refreshLgDevModeStatuses();
}

function renderHostPcIpToggle() {
  const visibleIp = localIps.length ? localIps.join(' or ') : t("notice.ipUnknown");
  const hiddenIp = localIps.length ? '*****' : t("notice.ipUnknown");
  const eyeIcon = '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"></path><circle cx="12" cy="12" r="3"></circle></svg>';

  return `<span class="host-ip-card"><span class="host-ip-label">${t("notice.hostPcIp")}</span><span class="host-ip-value"><code>${showHostPcIp ? visibleIp : hiddenIp}</code><button type="button" class="ip-eye-button" id="btn-host-ip-eye" aria-label="${showHostPcIp ? t("notice.hideIp") : t("notice.showIp")}" aria-pressed="${showHostPcIp}">${eyeIcon}</button></span></span>`;
}

osNotice.addEventListener('click', (event) => {
  if (event.target?.id !== 'btn-host-ip-eye') return;
  showHostPcIp = !showHostPcIp;
  setupInstallerUI();
});

autoGenerateCert.addEventListener('change', (e) => {
  manualCertFields.classList.toggle('hidden', e.target.checked);
  setupInstallerUI();
});

btnBrowseAuthor.addEventListener('click', async () => {
  const file = await window.installer?.selectFile?.();
  if (file) authorCertPathInput.value = file;
});

btnBrowseDistributor.addEventListener('click', async () => {
  const file = await window.installer?.selectFile?.();
  if (file) distributorCertPathInput.value = file;
});

// Log formatting
function appendLog(text, type = 'info') {
  const div = document.createElement('div');
  div.className = `log-line log-${type}`;
  div.innerText = text;
  logOutput.appendChild(div);
  logOutput.scrollTop = logOutput.scrollHeight;
}

function setActionInProgress(inProgress, action = 'install') {
  actionInProgress = inProgress;
  btnInstall.disabled = inProgress;
  document.getElementById('btn-launch').disabled = inProgress;
  document.getElementById('btn-uninstall').disabled = inProgress;
  btnInstall.classList.toggle('is-loading', inProgress);
  btnInstall.setAttribute('aria-busy', String(inProgress));
  const loadingKey = action === 'uninstall' ? 'btn.uninstalling' : action === 'launch' ? 'btn.launching' : 'btn.installing';
  btnInstall.innerHTML = inProgress
    ? `<span class="button-spinner" aria-hidden="true"></span><span>${t(loadingKey)}</span>`
    : t("btn.install");
}

window.installer?.onLog((payload) => {
  if (payload.type === 'vidaa') {
    window.dispatchEvent(new CustomEvent('vidaa-result', { detail: payload.text }));
    return;
  }
  if (state.view === 'vidaa' && payload.text?.startsWith('VIDAA: ')) {
    window.VidaaDiagnostics.record(payload.text.slice(7));
    return;
  }
  let type = 'info';
  if (payload.type === 'error' || payload.type === 'stderr') type = 'error';
  if (payload.type === 'success') type = 'success';
  if (payload.type === 'command') type = 'command';
  if (payload.type === 'warning') type = 'warning';
  appendLog(payload.text, type);
});

btnCopyLog.addEventListener('click', async () => {
  const logText = Array.from(logOutput.querySelectorAll('.log-line'))
    .map((line) => line.innerText)
    .join('\n');
  if (!logText.trim()) return;

  const originalLabel = t("btn.copyLog");
  try {
    const copied = await window.installer?.copyText?.(logText);
    if (!copied) {
      throw new Error('Clipboard verification failed.');
    }
    btnCopyLog.classList.add('copied');
    btnCopyLog.setAttribute('aria-label', t("btn.copyLogDone"));
    btnCopyLog.setAttribute('title', t("btn.copyLogDone"));
  } catch (error) {
    btnCopyLog.setAttribute('aria-label', t("btn.copyFailed"));
    btnCopyLog.setAttribute('title', t("btn.copyFailed"));
    appendLog(t("logs.copyError", { error: error.message || error }), 'error');
  } finally {
    setTimeout(() => {
      btnCopyLog.classList.remove('copied');
      btnCopyLog.setAttribute('aria-label', originalLabel || t("btn.copyLog"));
      btnCopyLog.setAttribute('title', t("btn.copyLogShort"));
    }, 1400);
  }
});

btnClearLog.addEventListener('click', () => {
  logOutput.innerHTML = `<div class="log-line log-info">${t("logs.cleared")}</div>`;
});

// API interactions
btnBrowse?.addEventListener('click', async () => {
  if (window.installer?.selectFile) {
    const file = await window.installer.selectFile();
    if (file) {
      packagePathInput.value = file;
      choosePlatform(packagePlatform(file));
    }
  } else {
    // Mock for local dev
    packagePathInput.value = '/path/to/custom/app.wgt';
  }
});

async function runAction(action) {
  if (actionInProgress) {
    return;
  }

  const ip = document.getElementById('ip').value.trim();
  const deviceName = document.getElementById('deviceName').value.trim();
  const lgPassphrase = document.getElementById('lgPassphrase').value.trim();
  const packagePath = state.mode === 'custom' ? packagePathInput.value : '';
  const releaseId = releaseVersionInput.value;

  const targetOs = currentPlatform();
  if (targetOs === 'multi') {
    appendLog(t('os.title'), 'error');
    return;
  }
  if (targetOs === 'vidaa') {
    showVidaa('multi');
    return;
  }
  if (action === 'install' && packagePath && packagePlatform(packagePath) !== targetOs) {
    appendLog(t('error.package'), 'error');
    return;
  }

  const guidedVega = targetOs === 'vega' && action === 'install' && Boolean(window.installer?.findVega);
  if (targetOs === 'vega' && !(guidedVega && !ip) && !window.NuvioVegaSetup.isIPv4(ip)) {
    appendLog(t("vega.err.ip"), "error");
    return;
  }
  if (targetOs === 'samsung' && !ip) {
    appendLog(t("error.ipSamsung"), "error");
    return;
  }

  if (targetOs === 'lg' && lgPassphrase && !ip) {
    appendLog(t("error.ipLg"), "error");
    return;
  }

  if (state.mode === 'custom' && action === 'install' && !packagePath) {
    appendLog(t("error.package"), "error");
    return;
  }

  if (state.mode === 'simple' && action === 'install' && !releaseId) {
    appendLog(t("error.release"), "error");
    return;
  }

  const options = {
    ip,
    mode: state.mode,
    deviceName,
    lgPassphrase,
    lgResolution: state.mode === 'simple' ? document.getElementById('lgResolution').value : 'auto',
    packagePath,
    releaseId,
    downgradeAcknowledged: Boolean(downgradeAck?.checked),
    samsungCert: {
      auto: autoGenerateCert.checked,
      authorPath: authorCertPathInput.value,
      distributorPath: distributorCertPathInput.value,
      password: certPasswordInput.value,
      profileName: certProfileNameInput.value
    }
  };

  if (window.installer?.run) {
    const actionLabel = t(`action.${action}`) || t("action.install");
    const platformLabel = t(`platform.${targetOs}`);
    appendLog(t("logs.starting", { action: actionLabel, platform: platformLabel }), 'info');
    setActionInProgress(true, action);
    try {
      if (guidedVega) {
        const run = async (name, address) => {
          document.getElementById('ip').value = address;
          const res = await window.installer.run(targetOs, name, { ...options, ip: address });
          if (!res.ok) appendLog(t("logs.failed", { error: res.error }), 'error');
          return res;
        };
        await window.NuvioVegaSetup.installVega({
          installer: window.installer,
          ip,
          install: (address) => run('install', address),
          launch: (address) => run('launch', address)
        });
        return;
      }
      const res = await window.installer.run(targetOs, action, options);
      if (!res.ok) {
        appendLog(t("logs.failed", { error: res.error }), 'error');
      } else if (targetOs === 'lg' && action === 'install') {
        await refreshLgDevices(deviceName);
      }
    } finally {
      setActionInProgress(false);
    }
  } else {
    const actionLabel = t(`action.${action}`) || t("action.install");
    const platformLabel = t(`platform.${targetOs}`);
    appendLog(t("logs.mock", { action: actionLabel, platform: platformLabel, target: ip || t("field.deviceNew") }), 'command');
  }
}

btnInstall.addEventListener('click', () => runAction('install'));
document.getElementById('btn-launch').addEventListener('click', () => runAction('launch'));
document.getElementById('btn-uninstall').addEventListener('click', () => runAction('uninstall'));

// Samsung app log capture over the web inspector (CDP).
let logSocket = null;
let capturedLines = [];

function formatCdpValue(arg) {
  if (arg.value !== undefined) return typeof arg.value === 'string' ? arg.value : JSON.stringify(arg.value);
  return arg.description || arg.unserializableValue || arg.type;
}

function captureLine(text, type = 'info') {
  const line = `${new Date().toISOString()} ${text}`;
  capturedLines.push(line);
  appendLog(line, type);
}

async function finishLogCapture() {
  btnLogs.innerText = t("btn.logs");
  btnLogs.disabled = false;
  logSocket = null;
  if (!capturedLines.length) return;
  const text = capturedLines.join('\n') + '\n';
  capturedLines = [];
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const saved = await window.installer.saveText(text, `nuvio-${currentPlatform()}-log-${stamp}.txt`);
  appendLog(saved ? t("logs.debugSaved", { path: saved }) : t("logs.debugNotSaved"), saved ? 'success' : 'info');
}

btnLogs.addEventListener('click', async () => {
  if (logSocket) {
    logSocket.close();
    return;
  }
  const ip = document.getElementById('ip').value.trim();
  if (!ip) {
    appendLog(t(currentPlatform() === 'vega' ? 'vega.err.ip' : currentPlatform() === 'lg' ? 'error.ipLg' : 'error.ipSamsung'), "error");
    return;
  }
  btnLogs.disabled = true;
  if (currentPlatform() === "vega") {
    try {
      const logs = await window.installer.vegaLogs(ip);
      if (!logs?.trim()) throw new Error("No Nuvio logs available");
      capturedLines = logs.replace(/https?:\/\/\S+/gi, "[URL]")
        .replace(/(authorization|cookie|token|password)\s*[:=]\s*.+/gi, "$1=[redacted]")
        .split("\n");
      await finishLogCapture();
    } catch (error) {
      appendLog(t("logs.failed", { error: error.message || String(error) }), "error");
    } finally {
      btnLogs.disabled = false;
    }
    return;
  }
  appendLog(t("logs.debugStart"), 'info');
  const res = currentPlatform() === 'lg'
    ? await window.installer.startLgLogs(ip, document.getElementById('deviceName').value.trim())
    : await window.installer.startSamsungLogs(ip);
  if (!res?.ok) {
    btnLogs.disabled = false;
    appendLog(t("logs.failed", { error: res?.error || 'unknown error' }), 'error');
    return;
  }

  let id = 0;
  const socket = new WebSocket(res.wsUrl);
  logSocket = socket;
  socket.onopen = () => {
    ['Runtime.enable', 'Log.enable', 'Runtime.runIfWaitingForDebugger']
      .forEach((method) => socket.send(JSON.stringify({ id: ++id, method })));
    btnLogs.innerText = t("logs.stopSave");
    btnLogs.disabled = false;
    captureLine(t("logs.recordingStarted"), 'success');
  };
  socket.onmessage = (message) => {
    let data;
    try { data = JSON.parse(message.data); } catch { return; }
    const p = data.params || {};
    if (data.method === 'Runtime.consoleAPICalled') {
      captureLine(`[console.${p.type}] ${(p.args || []).map(formatCdpValue).join(' ')}`, p.type === 'error' ? 'error' : 'info');
    } else if (data.method === 'Runtime.exceptionThrown') {
      const d = p.exceptionDetails || {};
      captureLine(`[exception] ${d.exception?.description || d.text} (${d.url || ''}:${d.lineNumber ?? ''})`, 'error');
    } else if (data.method === 'Log.entryAdded') {
      const e = p.entry || {};
      captureLine(`[${e.source}.${e.level}] ${e.text}${e.url ? ` (${e.url})` : ''}`, e.level === 'error' ? 'error' : 'info');
    }
  };
  socket.onerror = () => captureLine(t("logs.inspectorError"), 'error');
  socket.onclose = () => {
    captureLine(t("logs.recordingStopped"), 'info');
    finishLogCapture();
  };
});

// TV discovery: fills the IP field from a TV found on the local network.
let discoverInProgress = false;

function ipSortValue(ip) {
  return String(ip).split('.').reduce((value, part) => value * 256 + (Number(part) || 0), 0);
}

function isHostPcMatch(developerIp) {
  if (!developerIp) return false;
  const reversed = developerIp.split('.').reverse().join('.');
  return localIps.includes(developerIp) || localIps.includes(reversed);
}

function clearDiscoverResults() {
  discoverResults.replaceChildren();
  discoverResults.classList.add('hidden');
  discoverStatus.classList.add('hidden');
  discoverStatus.textContent = '';
  btnDiscover.setAttribute('aria-expanded', 'false');
}

function discoverDeviceRow(device) {
  const name = device.name || (device.brand === 'vega' ? 'Fire TV' : device.brand === 'samsung' ? 'Samsung TV' : device.brand === 'vidaa' ? 'VIDAA TV' : 'LG TV');
  const ready = device.brand !== 'samsung' ? device.devMode === true : isHostPcMatch(device.developerIp);
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'discover-result';
  row.setAttribute('role', 'option');

  const top = document.createElement('span');
  top.className = 'discover-result-top';
  const nameElement = document.createElement('span');
  nameElement.className = 'discover-result-name';
  nameElement.textContent = name;
  const badge = document.createElement('span');
  badge.className = `discover-badge ${ready ? 'ready' : 'off'}`;
  badge.textContent = t(ready ? 'discover.ready' : 'discover.off');
  top.append(nameElement, badge);

  const meta = document.createElement('span');
  meta.className = 'discover-result-meta';
  meta.textContent = [device.brand === 'vega' ? 'Amazon' : device.brand === 'samsung' ? 'Samsung' : device.brand === 'vidaa' ? 'VIDAA' : 'LG', device.model, device.ip].filter(Boolean).join(' · ');

  row.append(top, meta);
  if (device.brand === 'samsung' && device.developerIp && !ready) {
    const warning = document.createElement('span');
    warning.className = 'discover-warning';
    warning.textContent = `Host PC IP: ${device.developerIp}`;
    row.append(warning);
  }

  row.addEventListener('click', () => {
    if (device.brand === 'vidaa') {
      showVidaa('multi');
      clearDiscoverResults();
      return;
    }
    choosePlatform(device.brand);
    document.getElementById('lgResolution').value = 'auto';
    document.getElementById('ip').value = device.ip;
    clearDiscoverResults();
  });
  return row;
}

async function discoverTvDevices() {
  if (discoverInProgress || !window.installer?.discoverDevices) return;
  discoverInProgress = true;
  btnDiscover.disabled = true;
  discoverResults.replaceChildren();
  discoverResults.classList.add('hidden');
  discoverStatus.textContent = t('discover.searching');
  discoverStatus.classList.remove('hidden');
  try {
    const devices = (await window.installer.discoverDevices() || [])
      .filter((device) => device?.ip && (state.os === 'multi' || !state.os || device.brand === state.os))
      .sort((a, b) => ipSortValue(a.ip) - ipSortValue(b.ip));
    discoverStatus.classList.add('hidden');
    if (!devices.length) {
      discoverStatus.textContent = t('discover.empty');
      discoverStatus.classList.remove('hidden');
      return;
    }
    devices.forEach((device) => discoverResults.append(discoverDeviceRow(device)));
    discoverResults.classList.remove('hidden');
    btnDiscover.setAttribute('aria-expanded', 'true');
  } catch (error) {
    discoverStatus.textContent = t('logs.failed', { error: error.message || error });
    discoverStatus.classList.remove('hidden');
  } finally {
    discoverInProgress = false;
    btnDiscover.disabled = false;
  }
}

btnDiscover.addEventListener('click', discoverTvDevices);
btnDiscover.classList.toggle('hidden', !window.installer?.discoverDevices);
document.addEventListener('click', (event) => {
  if (!discoverResults.classList.contains('hidden') && !event.target.closest('#discover-results, #btn-discover')) {
    clearDiscoverResults();
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') clearDiscoverResults();
});
