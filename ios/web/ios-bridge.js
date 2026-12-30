// Same window.installer API as the desktop preload.js, routed to the native iOS host.
(function () {
  const call = (method, ...args) => window.webkit.messageHandlers.installer.postMessage({ method, args });
  let logCallback = null;
  let vidaaLogCallback = null;
  window.__nuvioEmitLog = (payload) => { if (logCallback) logCallback(payload); };
  window.__nuvioEmitVidaaLog = (payload) => { if (vidaaLogCallback) vidaaLogCallback(payload); };
  window.installer = {
    run: (platform, action, options) => call("run", { platform, action, options }),
    vidaaStart: (options) => call("vidaaStart", options),
    vidaaState: () => call("vidaaState"),
    vidaaStop: () => call("vidaaStop"),
    startVidaaLogs: (ip, code) => call("startVidaaLogs", ip, code),
    stopVidaaLogs: () => call("stopVidaaLogs"),
    onVidaaLog: (callback) => { vidaaLogCallback = callback; },
    getConfig: () => call("getConfig"),
    getRecentReleases: (platform) => call("getRecentReleases", platform),
    discoverDevices: () => call("discoverDevices"),
    getLgDevices: () => call("getLgDevices"),
    getLgDevMode: (deviceName) => call("getLgDevMode", deviceName),
    renewLgDevMode: (deviceName) => call("renewLgDevMode", deviceName),
    deleteLgDevice: (deviceName) => call("deleteLgDevice", deviceName),
    onLog: (callback) => { logCallback = callback; },
    vegaLogs: (ip) => call("vegaLogs", ip),
    vegaStatus: (ip) => call("vegaStatus", ip),
    findVega: () => call("findVega"),
    keepAwake: (on) => call("keepAwake", on),
    amazonRequest: (request) => call("amazonRequest", request),
    openAmazon: (url) => call("openAmazon", url),
    startSamsungLogs: (ip) => call("startSamsungLogs", ip),
    startLgLogs: (ip, deviceName) => call("startLgLogs", ip, deviceName),
    saveText: (text, defaultName) => call("saveText", text, defaultName),
    copyText: (text) => call("copyText", text),
    selectFile: () => call("selectFile"),
    updateSelf: (release) => call("updateSelf", release)
  };
})();
