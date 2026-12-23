const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('notchTrigger', {
  open: () => ipcRenderer.send('notch:trigger'),
  alertClick: () => ipcRenderer.send('trigger:alert-click'),
  alertHover: (on) => ipcRenderer.send('trigger:alert-hover', !!on),
  onAlert: (fn) => ipcRenderer.on('trigger:alert', (e, a) => fn(a)),
  onGeometry: (fn) => ipcRenderer.on('trigger:geometry', (e, g) => fn(g))
});
