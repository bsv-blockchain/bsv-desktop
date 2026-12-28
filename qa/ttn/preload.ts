// Appended to the isolated preload entry only.
contextBridge.exposeInMainWorld('ttnPost', (route: string, data: string | Uint8Array, topics?: string) =>
  ipcRenderer.invoke('ttn:post', route, data, topics)
);
