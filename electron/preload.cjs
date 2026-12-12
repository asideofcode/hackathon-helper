const { contextBridge, ipcRenderer } = require('electron');

// Inside the embedded Excalidraw canvas we only capture its WebSocket, so the main process can
// later deliver a viewport message to THIS window alone (the canvas server's own set_viewport
// broadcasts to every participant).
if (location.port === '3737') {
  contextBridge.executeInMainWorld({
    func: () => {
      const Native = window.WebSocket;
      window.__hhSockets = [];
      function Tracked(...args) {
        const ws = new Native(...args);
        window.__hhSockets.push(ws);
        return ws;
      }
      Tracked.prototype = Native.prototype;
      Object.assign(Tracked, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
      window.WebSocket = Tracked;
    },
  });
  window.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = '.app > .header { display: none !important; }';
    document.head.appendChild(style);
  });
} else {
  contextBridge.exposeInMainWorld('helper', {
    getConfig: () => ipcRenderer.invoke('config:get'),
    startHost: (opts) => ipcRenderer.invoke('host:start', opts),
    setSession: (session) => ipcRenderer.invoke('session:set', session),
    getSession: () => ipcRenderer.invoke('session:get'),
    setPillSize: (height) => ipcRenderer.send('pill:size', height),
    showMain: () => ipcRenderer.send('main:show'),
    toggleMic: () => ipcRenderer.send('mic:toggle'),
    locate: (ids) => ipcRenderer.invoke('canvas:locate', ids),
    sendMicLevel: (level) => ipcRenderer.send('mic:level', level),
    onMicLevel: (fn) => {
      const handler = (_e, level) => fn(level);
      ipcRenderer.on('mic:level', handler);
      return () => ipcRenderer.off('mic:level', handler);
    },
    onSession: (fn) => {
      const handler = (_e, s) => fn(s);
      ipcRenderer.on('session', handler);
      return () => ipcRenderer.off('session', handler);
    },
    onShortcut: (fn) => {
      const handler = (_e, action) => fn(action);
      ipcRenderer.on('shortcut', handler);
      return () => ipcRenderer.off('shortcut', handler);
    },
  });
}
