// Bridge for the ports screen only. The app window itself gets no preload and no Node.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('launcher', {
  load: () => ipcRenderer.invoke('ports:load'),
  probe: (port) => ipcRenderer.invoke('ports:probe', port),
  start: (ports) => ipcRenderer.invoke('ports:start', ports),
  cancel: () => ipcRenderer.invoke('ports:cancel'),
})
