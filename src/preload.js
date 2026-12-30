const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("installer", {
  run: (platform, action, options) => ipcRenderer.invoke("installer:run", { platform, action, options }),
  vidaaStart: (options) => ipcRenderer.invoke("installer:vidaaStart", options),
  vidaaState: () => ipcRenderer.invoke("installer:vidaaState"),
  vidaaStop: () => ipcRenderer.invoke("installer:vidaaStop"),
  startVidaaLogs: (ip, code) => ipcRenderer.invoke("installer:startVidaaLogs", { ip, code }),
  stopVidaaLogs: () => ipcRenderer.invoke("installer:stopVidaaLogs"),
  onVidaaLog: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("installer:vidaa-log", listener);
    return () => ipcRenderer.removeListener("installer:vidaa-log", listener);
  },
  getConfig: () => ipcRenderer.invoke("installer:getConfig"),
  getRecentReleases: (platform) => ipcRenderer.invoke("installer:getRecentReleases", platform),
  discoverDevices: () => ipcRenderer.invoke("installer:discoverDevices"),
  getLgDevices: () => ipcRenderer.invoke("installer:getLgDevices"),
  getLgDevMode: (deviceName) => ipcRenderer.invoke("installer:getLgDevMode", deviceName),
  renewLgDevMode: (deviceName) => ipcRenderer.invoke("installer:renewLgDevMode", deviceName),
  deleteLgDevice: (deviceName) => ipcRenderer.invoke("installer:deleteLgDevice", deviceName),
  onLog: (callback) => ipcRenderer.on("installer:log", (event, payload) => callback(payload)),
  vegaLogs: (ip) => ipcRenderer.invoke("installer:vegaLogs", ip),
  vegaStatus: (ip) => ipcRenderer.invoke("installer:vegaStatus", ip),
  findVega: () => ipcRenderer.invoke("installer:findVega"),
  amazonRequest: (request) => ipcRenderer.invoke("installer:amazonRequest", request),
  openAmazon: (url) => ipcRenderer.invoke("installer:openAmazon", url),
  startSamsungLogs: (ip) => ipcRenderer.invoke("installer:startSamsungLogs", ip),
  startLgLogs: (ip, deviceName) => ipcRenderer.invoke("installer:startLgLogs", ip, deviceName),
  saveText: (text, defaultName) => ipcRenderer.invoke("installer:saveText", text, defaultName),
  copyText: (text) => ipcRenderer.invoke("installer:copyText", text),
  selectFile: () => ipcRenderer.invoke("installer:selectFile"),
  updateSelf: (release) => ipcRenderer.invoke("installer:updateSelf", release)
});
