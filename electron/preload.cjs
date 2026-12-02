const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("chordplannerAI", {
  startServer: () => ipcRenderer.invoke("ai:start-server"),
  stopServer: () => ipcRenderer.invoke("ai:stop-server"),
  getServerStatus: () => ipcRenderer.invoke("ai:server-status"),
});

contextBridge.exposeInMainWorld("chordplannerSF2", {
  search: (query, page) => ipcRenderer.invoke("sf2:search", query, page),
  download: (artifactId) => ipcRenderer.invoke("sf2:download", artifactId),
  list: () => ipcRenderer.invoke("sf2:list"),
  read: (bankId) => ipcRenderer.invoke("sf2:read", bankId),
  saveLocal: (meta, buffer) => ipcRenderer.invoke("sf2:save-local", { meta, buffer }),
  remove: (bankId) => ipcRenderer.invoke("sf2:remove", bankId),
});
