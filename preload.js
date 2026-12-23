'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('batteryAPI', {
  getState: () => ipcRenderer.invoke('get-state'),
  refresh: () => ipcRenderer.invoke('refresh-now'),
  setStyle: (style) => ipcRenderer.invoke('set-style', style),
  setIconInk: (ink) => ipcRenderer.invoke('set-icon-ink', ink),
  setFlyoutView: (view) => ipcRenderer.invoke('set-flyout-view', view),
  setCapsuleEnabled: (enabled) => ipcRenderer.invoke('set-capsule-enabled', enabled),
  setAutostart: (enabled) => ipcRenderer.invoke('set-autostart', enabled),
  setGlass: (on) => ipcRenderer.invoke('set-glass', on),
  setLowAlert: (enabled) => ipcRenderer.invoke('set-low-alert', enabled),
  resetCapsulePos: () => ipcRenderer.invoke('reset-capsule-pos'),
  openFlyout: (anchor) => ipcRenderer.invoke('open-flyout', anchor),
  hideFlyout: () => ipcRenderer.invoke('hide-flyout'),
  showCapsuleMenu: () => ipcRenderer.invoke('show-capsule-menu'),
  quitApp: () => ipcRenderer.invoke('quit-app'),
  moveCapsule: (dx, dy) => ipcRenderer.send('move-capsule', { dx, dy }),
  endMoveCapsule: () => ipcRenderer.send('end-move-capsule'),
  onStateUpdate: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('state-update', handler);
    return () => ipcRenderer.removeListener('state-update', handler);
  },
  onResetView: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('reset-view', handler);
    return () => ipcRenderer.removeListener('reset-view', handler);
  },
  onBackdropUpdate: (cb) => {
    const handler = (_e, dataUrl) => cb(dataUrl);
    ipcRenderer.on('backdrop-update', handler);
    return () => ipcRenderer.removeListener('backdrop-update', handler);
  },
  onRenderIcons: (cb) => {
    const handler = (_e, req) => {
      const results = cb(req);
      ipcRenderer.send('render-icons-result', { id: req.id, results });
    };
    ipcRenderer.on('render-icons', handler);
    return () => ipcRenderer.removeListener('render-icons', handler);
  },
  notifyRendererReady: () => ipcRenderer.send('icon-renderer-ready'),
});
