import dotenv from 'dotenv';
import { app, BrowserWindow, globalShortcut, ipcMain, screen, session, systemPreferences } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startHost } from './host/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.setName('Hackathon Helper');
// Keys come from the repo's .env in development and from ~/Library/Application Support/Hackathon Helper/.env
// in the packaged app (which has no repo next to it).
dotenv.config({ path: [path.join(__dirname, '../.env'), path.join(app.getPath('userData'), '.env')], override: true, quiet: true });

const envValue = (name) => {
  const v = (process.env[name] ?? '').trim();
  return /^(your[_-]|<|changeme|xxx)/i.test(v) ? '' : v;
};
const DEV_URL = process.env.VITE_DEV_SERVER_URL;

let mainWin = null;
let pillWin = null;
let host = null;
let currentSession = null;

function forwardDiagnostics(win, label) {
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') console.log(`[${label}:error] ${e.message} (${e.sourceId}:${e.lineNumber})`);
  });
  win.webContents.on('render-process-gone', (_e, d) => console.log(`[${label}] renderer gone: ${d.reason} (exit ${d.exitCode})`));
  win.webContents.on('did-fail-load', (_e, code, desc, url) => console.log(`[${label}] failed to load ${url}: ${desc} (${code})`));
}

app.on('child-process-gone', (_e, d) => console.log(`[app] child process gone: ${d.type} ${d.reason} (exit ${d.exitCode})`));

function loadRoute(win, route) {
  forwardDiagnostics(win, route === '/pill' ? 'pill' : 'main');
  if (DEV_URL) win.loadURL(`${DEV_URL}#${route}`);
  else win.loadFile(path.join(__dirname, '../dist/index.html'), { hash: route });
}

const webPreferences = {
  preload: path.join(__dirname, 'preload.cjs'),
  contextIsolation: true,
  nodeIntegration: false,
};

function createMainWindow() {
  mainWin = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    title: 'Hackathon Helper',
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#f5f4f0',
    webPreferences: { ...webPreferences, nodeIntegrationInSubFrames: true },
  });
  loadRoute(mainWin, '/');
  mainWin.on('closed', () => {
    mainWin = null;
    app.quit();
  });
}

// Wispr Flow-style floating pill: always on top, on every Space, over full-screen apps.
function createPillWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const width = 420;
  pillWin = new BrowserWindow({
    width,
    height: 64,
    x: Math.round(workArea.x + workArea.width / 2 - width / 2),
    y: workArea.y + workArea.height - 96,
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: true,
    show: false,
    webPreferences,
  });
  pillWin.setAlwaysOnTop(true, 'floating');
  pillWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  loadRoute(pillWin, '/pill');
  pillWin.on('closed', () => (pillWin = null));
}

function sendShortcut(action) {
  mainWin?.webContents.send('shortcut', action);
}

function registerShortcuts() {
  globalShortcut.register('CommandOrControl+Shift+L', () => sendShortcut('toggle-mic'));
  globalShortcut.register('CommandOrControl+Shift+Y', () => sendShortcut('approve-latest'));
  globalShortcut.register('CommandOrControl+Shift+N', () => sendShortcut('reject-latest'));
  globalShortcut.register('CommandOrControl+Shift+H', () => {
    if (!pillWin) return;
    pillWin.isVisible() ? pillWin.hide() : pillWin.showInactive();
  });
}

ipcMain.handle('config:get', () => ({
  anthropicKey: envValue('ANTHROPIC_API_KEY'),
  elevenlabsKey: envValue('ELEVENLABS_API_KEY'),
  model: envValue('ANTHROPIC_MODEL'),
  awsRegion: envValue('AWS_REGION') || 'eu-west-2',
}));

ipcMain.handle('host:start', async (_e, opts) => {
  if (host) return { ok: true, hostToken: host.hostToken, address: host.address };
  try {
    host = await startHost(opts);
    return { ok: true, hostToken: host.hostToken, address: host.address };
  } catch (err) {
    host = null;
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('session:set', (_e, s) => {
  currentSession = s;
  pillWin?.webContents.send('session', s);
  if (s && pillWin && !pillWin.isVisible()) pillWin.showInactive();
});
ipcMain.handle('session:get', () => currentSession);

ipcMain.on('pill:size', (_e, height) => {
  if (!pillWin) return;
  const [w] = pillWin.getSize();
  const [x, y] = pillWin.getPosition();
  const [, oldH] = pillWin.getSize();
  pillWin.setBounds({ x, y: y + oldH - height, width: w, height });
});
ipcMain.on('mic:toggle', () => sendShortcut('toggle-mic'));

// Zooms only this window's embedded canvas to the given elements by handing its page a
// set_viewport message as if it came from the canvas server.
ipcMain.handle('canvas:locate', async (_e, ids) => {
  const frame = mainWin?.webContents.mainFrame.framesInSubtree.find((f) => f.url.includes(':3737'));
  if (!frame || !ids?.length) return false;
  const message = JSON.stringify({
    type: 'set_viewport',
    requestId: `hh-local-${Date.now()}`,
    scrollToElementIds: ids,
    viewportZoomFactor: 0.8,
  });
  return frame.executeJavaScript(`(() => {
    const ws = (window.__hhSockets || []).filter((s) => s.readyState === 1).at(-1);
    if (!ws) return false;
    ws.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(message)} }));
    return true;
  })()`);
});
ipcMain.on('mic:level', (_e, level) => pillWin?.webContents.send('mic:level', level));
ipcMain.on('main:show', () => {
  if (!mainWin) createMainWindow();
  mainWin.show();
  mainWin.focus();
});

app.whenReady().then(async () => {
  if (!app.isPackaged && process.platform === 'darwin') app.dock.setIcon(path.join(__dirname, '../build/icon.png'));
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media'));
  if (process.platform === 'darwin') await systemPreferences.askForMediaAccess('microphone').catch(() => {});
  createMainWindow();
  createPillWindow();
  registerShortcuts();
  app.on('activate', () => {
    if (!mainWin) createMainWindow();
  });
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('before-quit', async () => {
  await host?.stop().catch(() => {});
  host = null;
});
app.on('window-all-closed', () => app.quit());
