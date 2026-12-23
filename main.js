// 刘海待办：Electron 主进程
// 负责：贴在刘海位置的透明窗口、点击穿透、全局快捷键、菜单栏图标、数据读写、开机启动
const { app, BrowserWindow, screen, ipcMain, globalShortcut, Tray, Menu, shell, nativeImage, safeStorage } = require('electron');
const reportAI = require('./ai-client');
const agents = require('./agents');
const { FALLBACK, readGeometry, triggerBounds, alertBounds, panelLayout } = require('./notch-geometry');
const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');

const WIN_W = 900;   // 窗口宽度（展开面板 820 + 光晕余量）
const WIN_H = 500;   // 窗口高度（展开面板 420 + 提示气泡）
const SHORTCUT = 'Alt+Space';

let win = null;
let trigger = null;
let panelOpen = false;
let panelHideTimer = null;
let tray = null;
let notchGeometry = { ...FALLBACK };
let geometryRevision = 0;

if (!app.requestSingleInstanceLock()) { app.quit(); }

const dataFile = () => path.join(app.getPath('userData'), 'data.json');

function readData() {
  try { return JSON.parse(fs.readFileSync(dataFile(), 'utf8')); } catch (e) { return null; }
}
function writeData(obj) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const tmp = dataFile() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj));
    fs.renameSync(tmp, dataFile());
    // 每天留一份备份，最多 7 份
    const bakDir = path.join(app.getPath('userData'), 'backup');
    fs.mkdirSync(bakDir, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    const bak = path.join(bakDir, `data-${day}.json`);
    if (!fs.existsSync(bak)) {
      fs.copyFileSync(dataFile(), bak);
      fs.readdirSync(bakDir).filter(f => f.startsWith('data-')).sort().slice(0, -7)
        .forEach(f => fs.unlinkSync(path.join(bakDir, f)));
    }
  } catch (e) { console.error('保存失败', e); }
}

// Page notch and trigger window share one source of truth, so they cover the same pixels.
function layout() {
  return panelLayout(screen.getPrimaryDisplay(), notchGeometry, menuBarHeight(), WIN_W);
}

function placeWindow() {
  if (!win) return;
  const d = screen.getPrimaryDisplay();
  win.setBounds({ x: layout().x, y: d.bounds.y, width: WIN_W, height: WIN_H });
  if (trigger) trigger.setBounds(agentAlert ? alertBounds(d, notchGeometry, menuBarHeight()) : triggerBounds(d, notchGeometry, menuBarHeight()));
}

/* ---------- AI 助手完成提醒：从刘海往下长出一张卡片 ----------
   窗口横向固定 380 宽、只增高，黑块用 clip-path 从「刘海形状」长成「刘海 + 卡片」。
   提醒常驻不自动消失，必须由用户手动点击；多条叠加排队，卡片上显示「+N」。
   点卡片 = 把那个 AI 工具切到前台，并立刻无缝切换展示下一条排队提醒（队列空了才收起）。 */
const AGENT_UI = {
  claude: { name: 'Claude', color: '#E8875B' },
  codex: { name: 'Codex', color: '#9FC3FF' },
  gemini: { name: 'Gemini', color: '#8AB4F8' },
  antigravity: { name: 'Antigravity', color: '#5FD4B8' }
};
const ALERT_MAX_QUEUE = 20;
let agentAlert = null, agentQueue = [];
let agentShrinkTimer = null;
let agentServer = null;

const firstLine = s => String(s || '').replace(/[#*`>]/g, '').split('\n').map(x => x.trim()).filter(Boolean)[0] || '';
const alertBaseWidth = () => triggerBounds(screen.getPrimaryDisplay(), notchGeometry, menuBarHeight()).width;
const alertKey = e => (e && e.session && e.session !== 'test') ? `${e.tool}|${e.session}` : '';

function sendAlert() {
  if (!trigger || trigger.isDestroyed() || !agentAlert) return;
  const e = agentAlert, ui = AGENT_UI[e.tool] || { name: e.tool, color: '#FFCB45' };
  trigger.webContents.send('trigger:alert', {
    ...ui,
    kind: e.ev,
    status: e.ev === 'wait' ? '等你确认' : '✓ 完成了',
    detail: firstLine(e.title || e.ask || ''),
    where: e.cwd ? path.basename(e.cwd) : '',
    queue: agentQueue.length,
    nw: alertBaseWidth(),
    mb: menuBarHeight(),
    native: !!notchGeometry.native,
    body: 64
  });
}
function showAgentAlert(e) {
  agentAlert = e;
  if (!trigger || trigger.isDestroyed() || panelOpen) return;
  clearTimeout(agentShrinkTimer);
  trigger.setBounds(alertBounds(screen.getPrimaryDisplay(), notchGeometry, menuBarHeight()));
  sendAlert();
}
function restorePendingAlert() {
  if (panelOpen || !trigger || trigger.isDestroyed()) return;
  if (!agentAlert && agentQueue.length) agentAlert = agentQueue.shift();
  if (!agentAlert) return;
  showAgentAlert(agentAlert);
}
function clearAgentAlert(animate) {
  clearTimeout(agentShrinkTimer);
  if (!agentAlert) { restorePendingAlert(); return; }
  // 队列里还有下一条：直接原地切换展示下一条，不缩回刘海再弹，零闪烁
  if (agentQueue.length) {
    showAgentAlert(agentQueue.shift());
    return;
  }
  agentAlert = null;
  if (!trigger || trigger.isDestroyed()) return;
  trigger.webContents.send('trigger:alert', null);
  const restore = () => {
    if (agentAlert || !trigger || trigger.isDestroyed()) return;
    trigger.setBounds(triggerBounds(screen.getPrimaryDisplay(), notchGeometry, menuBarHeight()));
    restorePendingAlert();
  };
  if (animate) agentShrinkTimer = setTimeout(restore, 340); else restore();
}
function onAgentEvent(e) {
  if (win && !win.isDestroyed()) win.webContents.send('notch:agent', e);
  if (e.ev !== 'done' && e.ev !== 'wait') return;
  const k = alertKey(e);
  if (agentAlert) {
    // 同一会话的新状态直接原地更新，避免叠出重复卡片
    if (k && alertKey(agentAlert) === k) {
      agentAlert = e;
      if (!panelOpen) sendAlert();
      return;
    }
    const idx = k ? agentQueue.findIndex(x => alertKey(x) === k) : -1;
    if (idx >= 0) agentQueue[idx] = e;
    else {
      agentQueue.push(e);
      while (agentQueue.length > ALERT_MAX_QUEUE) agentQueue.shift();
    }
    if (!panelOpen) sendAlert();
    return;
  }
  showAgentAlert(e);
}

/* 点提醒：直接把那个 AI 工具切到前台，绝不弹下整个刘海面板。
   用 ps 找正在运行的顶层 .app 路径，再用 /usr/bin/open -a 激活（不需要 AppleScript 自动化权限，也不会漏掉内置在 ChatGPT.app 里的 Codex）。 */
const TOOL_APPS = {
  claude: ['Claude'],
  codex: ['Codex', 'ChatGPT'],
  antigravity: ['Antigravity'],
  gemini: []
};
const TERMINALS = ['iTerm', 'iTerm2', 'Warp', 'Ghostty', 'WezTerm', 'Terminal', 'Cursor', 'Visual Studio Code', 'Windsurf', 'Zed'];
const APP_DIRS = ['/Applications', '/System/Applications', '/System/Applications/Utilities', path.join(require('os').homedir(), 'Applications')];
const findAppPath = n => {
  for (const d of APP_DIRS) {
    const p = path.join(d, n + '.app');
    try { if (fs.existsSync(p)) return p; } catch {}
  }
  return '';
};
function runningTopApps() {
  return new Promise(resolve => {
    execFile('/bin/ps', ['-axww', '-o', 'comm='], { timeout: 2000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
      const map = new Map();
      if (!err && out) {
        for (const line of String(out).split('\n')) {
          const m = line.trim().match(/^(\/[^:]+\.app)\/Contents\/MacOS\/[^/]+$/);
          if (!m) continue;
          const appPath = m[1];
          if (/\/Contents\/(Frameworks|Helpers|Resources)\/|\/Library\/Application Support\//.test(appPath)) continue;
          const name = path.basename(appPath, '.app').toLowerCase();
          const prev = map.get(name);
          if (!prev || (!/^\/Applications\//.test(prev) && /^\/Applications\//.test(appPath))) map.set(name, appPath);
        }
      }
      resolve(map);
    });
  });
}
async function activateTool(tool) {
  const own = TOOL_APPS[tool] || [];
  const running = await runningTopApps();
  let target = '';
  for (const n of [...own, ...TERMINALS]) {
    const hit = running.get(n.toLowerCase());
    if (hit) { target = hit; break; }
  }
  if (!target) {
    for (const n of own) {
      const p = findAppPath(n);
      if (p) { target = p; break; }
    }
  }
  if (!target) return false;
  return new Promise(resolve => {
    execFile('/usr/bin/open', ['-a', target], { timeout: 2500 }, (error) => resolve(!error));
  });
}

let triggerHideTimer = null;
function setPanelOpen(open, closeDelay = 560) {
  open = !!open;
  if (panelOpen === open) return;
  clearTimeout(panelHideTimer);
  clearTimeout(triggerHideTimer);
  panelOpen = open;
  if (!win) return;
  if (panelOpen) {
    placeWindow();
    win.show();
    win.setIgnoreMouseEvents(false);
    app.focus({ steal: true });
    win.focus();
    // Hide the trigger only after the panel has had time to present its black notch,
    // so there is never a frame with neither surface on screen. Keep unclicked alerts intact.
    triggerHideTimer = setTimeout(() => { if (panelOpen) trigger?.hide(); }, 120);
  } else {
    // Keep the surface alive until the renderer finishes shrinking the notch.
    win.setIgnoreMouseEvents(true, { forward: true });
    panelHideTimer = setTimeout(() => {
      if (panelOpen || !win || win.isDestroyed()) return;
      // Put the identical trigger notch on screen first, then remove the panel.
      trigger?.showInactive();
      win.hide();
      restorePendingAlert();
    }, closeDelay);
  }
}

function createTrigger() {
  const bounds = triggerBounds(screen.getPrimaryDisplay(), notchGeometry, menuBarHeight());
  trigger = new BrowserWindow({
    ...bounds, show: false, acceptFirstMouse: true, enableLargerThanScreen: true,
    frame: false, transparent: true, backgroundColor: '#00000000',
    hasShadow: false, resizable: false, movable: false, focusable: false,
    skipTaskbar: true, roundedCorners: false,
    webPreferences: { preload: path.join(__dirname, 'trigger-preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  trigger.setAlwaysOnTop(true, 'pop-up-menu');
  trigger.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  trigger.loadFile(path.join(__dirname, 'trigger.html'));
  trigger.once('ready-to-show', () => {
    placeWindow();
    trigger.webContents.send('trigger:geometry', { nw: alertBaseWidth(), mb: menuBarHeight(), native: !!notchGeometry.native });
    if (!panelOpen) trigger.showInactive();
  });
}

async function refreshGeometry() {
  const revision = ++geometryRevision;
  const geometry = await readGeometry(screen.getPrimaryDisplay().id);
  if (revision !== geometryRevision) return;
  notchGeometry = geometry;
  if (win && !win.isDestroyed()) {
    placeWindow();
    const l = layout();
    win.webContents.send('notch:geometry', { width: l.width, height: l.height, dx: l.dx });
  }
  if (trigger && !trigger.isDestroyed()) {
    trigger.webContents.send('trigger:geometry', { nw: alertBaseWidth(), mb: menuBarHeight(), native: !!notchGeometry.native });
  }
}

function menuBarHeight() {
  const d = screen.getPrimaryDisplay();
  const h = d.workArea.y - d.bounds.y;
  return h >= 20 && h <= 60 ? h : 32;
}

function createWindow() {
  win = new BrowserWindow({
    width: WIN_W, height: WIN_H,
    frame: false, transparent: true, backgroundColor: '#00000000',
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    hasShadow: false, skipTaskbar: true, alwaysOnTop: true, show: false,
    enableLargerThanScreen: true, acceptFirstMouse: true, roundedCorners: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, spellcheck: false }
  });
  win.setAlwaysOnTop(true, 'pop-up-menu');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setIgnoreMouseEvents(true, { forward: true });
  const l = layout();
  win.loadFile(path.join(__dirname, 'index.html'), { query: {
    mb: String(l.height), nw: String(l.width), ndx: String(l.dx)
  } });
  win.once('ready-to-show', () => { placeWindow(); if (panelOpen) win.show(); });
  // 页面里的链接一律用系统浏览器打开
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); shell.openExternal(url); } });
  win.on('blur', () => { if (win && panelOpen) win.webContents.send('notch:blur'); });
}

function toggleFromOutside() {
  if (!win) return;
  win.webContents.send('notch:toggle');
}

/* ---------- 使用说明：打包在 App 里的 docs/*.html ----------
   App 里的文件在 app.asar 里面，系统打不开，先复制到 userData/docs 再用默认浏览器打开 */
const DOCS = { guide: '使用说明.html', 'other-ai': '其他AI工具怎么接入.html' };
function openDoc(name) {
  const f = DOCS[name] || DOCS.guide;
  try {
    const out = path.join(app.getPath('userData'), 'docs');
    fs.mkdirSync(out, { recursive: true });
    // 两份都复制，说明里互相有链接
    for (const x of Object.values(DOCS)) fs.writeFileSync(path.join(out, x), fs.readFileSync(path.join(__dirname, 'docs', x)));
    shell.openPath(path.join(out, f));
  } catch (err) { console.error('打开说明失败', err); }
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'build', 'trayTemplate.png'));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip('刘海待办');
  const rebuild = () => {
    const login = app.getLoginItemSettings().openAtLogin;
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '展开 / 收起（⌥ 空格）', click: toggleFromOutside },
      { type: 'separator' },
      { label: '开机自动启动', type: 'checkbox', checked: login, click: (m) => { app.setLoginItemSettings({ openAtLogin: m.checked }); } },
      { label: '使用说明', click: () => openDoc('guide') },
      { label: '打开数据文件夹', click: () => shell.openPath(app.getPath('userData')) },
      { type: 'separator' },
      { label: '退出刘海待办', click: () => app.quit() }
    ]));
  };
  rebuild();
  tray.on('mouse-down', rebuild);
}

ipcMain.handle('notch:load', () => readData());

/* ---------- 待办里粘贴的图片：存成文件，data.json 里只记文件名 ---------- */
const picsDir = () => path.join(app.getPath('userData'), 'pictures');
ipcMain.on('notch:pictures', (e) => { e.returnValue = picsDir(); });
ipcMain.handle('notch:save-pic', (e, { data }) => {
  try {
    const m = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
    if (!m) throw new Error('这个格式的图片不支持');
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) throw new Error('图片是空的');
    if (buf.length > 8 * 1024 * 1024) throw new Error('图片超过 8MB，换一张小点的');
    fs.mkdirSync(picsDir(), { recursive: true });
    const name = Date.now().toString(36) + Math.random().toString(36).slice(2, 7) + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
    fs.writeFileSync(path.join(picsDir(), name), buf);
    return { ok: true, name };
  } catch (error) { return { ok: false, error: error.message }; }
});
// Keys are encrypted separately from data.json and bound to the configured endpoint.
const aiKeyFile = () => path.join(app.getPath('userData'), 'ai-keys.enc');
function aiKeys() {
  if (!fs.existsSync(aiKeyFile())) return {};
  return JSON.parse(safeStorage.decryptString(fs.readFileSync(aiKeyFile())));
}
ipcMain.handle('notch:ai-key', (e, { baseURL, key }) => {
  try {
    const endpoint = reportAI.endpoint(baseURL);
    if (typeof key !== 'string' || !key.trim()) throw new Error('请填写 API Key');
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密存储不可用，未保存 Key');
    const keys = aiKeys(); keys[endpoint] = key.trim();
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(aiKeyFile() + '.tmp', safeStorage.encryptString(JSON.stringify(keys)), { mode: 0o600 });
    fs.renameSync(aiKeyFile() + '.tmp', aiKeyFile());
    return { ok: true };
  } catch { return { ok: false, error: 'API Key 保存失败，请检查地址或系统加密存储' }; }
});
ipcMain.handle('notch:ai-status', (e, baseURL) => {
  try { return !!aiKeys()[reportAI.endpoint(baseURL)]; } catch { return false; }
});
ipcMain.handle('notch:ai-polish', async (e, options) => {
  try {
    const key = aiKeys()[reportAI.endpoint(options.baseURL)];
    let last = 0;
    const r = await reportAI.polishStream({ ...options, key, onDelta: (piece, whole) => {
      const now = Date.now();
      if (now - last > 60 && !e.sender.isDestroyed()) { last = now; e.sender.send('notch:ai-delta', whole); }
    } });
    return { ok: true, text: r.text, format: r.format };
  } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('notch:ai-test', async (e, { baseURL, model, key }) => {
  try {
    const k = (typeof key === 'string' && key.trim()) || aiKeys()[reportAI.endpoint(baseURL)];
    if (!k) return { ok: false, error: '请先填写或保存 API Key' };
    return { ok: true, ...(await reportAI.diagnose({ baseURL, model, key: k })) };
  } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('notch:ai-models', async (e, { baseURL, key }) => {
  try {
    const k = (typeof key === 'string' && key.trim()) || aiKeys()[reportAI.endpoint(baseURL)];
    return { ok: true, models: await reportAI.listModels({ baseURL, key: k }) };
  } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.on('notch:save', (e, obj) => writeData(obj));
ipcMain.handle('notch:prepare-open', (e) => { if (e.sender === win?.webContents) setPanelOpen(true); });
ipcMain.on('notch:panel-open', (e, open, closeDelay) => {
  if (e.sender === win?.webContents) setPanelOpen(open, closeDelay === 0 ? 0 : 560);
});
ipcMain.on('trigger:alert-hover', () => {});
async function handleAlertClick() {
  const a = agentAlert;
  if (!a) return;
  clearAgentAlert(true);
  await activateTool(a.tool);
}
ipcMain.on('trigger:alert-click', (e) => {
  if (e.sender !== trigger?.webContents) return;
  void handleAlertClick();
});
ipcMain.on('notch:trigger', (e) => {
  if (e.sender !== trigger?.webContents || panelOpen) return;
  // 提醒期间点刘海/卡片：直接切到对应的 AI 工具，绝不把整个刘海大面板弹下来
  if (agentAlert) void handleAlertClick();
  else toggleFromOutside();
});
ipcMain.handle('notch:agent-status', () => {
  try { return { ok: true, hooks: agents.hookStatus(), server: agentServer ? agentServer.state : { ok: false, error: '未启动' }, port: agents.PORT }; }
  catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('notch:agent-hook', (e, { tool, on }) => {
  try { const backup = agents.setHook(tool, !!on); return { ok: true, backup, hooks: agents.hookStatus() }; }
  catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('notch:agent-scan', async () => { try { return await agents.scan(); } catch { return []; } });
ipcMain.on('notch:agent-test', () => onAgentEvent({ tool: 'claude', ev: 'done', at: Date.now(), session: 'test', cwd: '', title: '这是一条测试提醒' }));
ipcMain.on('notch:interactive', (e, on) => { if (win && panelOpen) win.setIgnoreMouseEvents(!on, { forward: true }); });
ipcMain.on('notch:open-data', () => shell.openPath(app.getPath('userData')));
ipcMain.on('notch:open-doc', (e, name) => openDoc(name));
// 自动检查脚本用：跳过第一次打开的「选用法」，直接进默认页面
ipcMain.on('notch:skip-onboard', (e) => { e.returnValue = process.env.NOTCHTODO_SKIP_ONBOARD === '1'; });
ipcMain.handle('notch:get-login', () => app.getLoginItemSettings().openAtLogin);
ipcMain.on('notch:set-login', (e, on) => app.setLoginItemSettings({ openAtLogin: !!on }));
ipcMain.on('notch:quit', () => app.quit());

app.on('second-instance', toggleFromOutside);

app.whenReady().then(async () => {
  if (process.platform === 'darwin' && app.dock) app.dock.hide();
  await refreshGeometry();
  createWindow();
  createTrigger();
  createTray();
  agentServer = agents.startServer(onAgentEvent);
  if (!globalShortcut.register(SHORTCUT, toggleFromOutside)) {
    console.warn('快捷键 ⌥ 空格 被其他软件占用了');
  }
  screen.on('display-metrics-changed', refreshGeometry);
  screen.on('display-added', refreshGeometry);
  screen.on('display-removed', refreshGeometry);
});

app.on('will-quit', () => { try { agentServer?.server.close(); } catch {} clearTimeout(panelHideTimer); clearTimeout(triggerHideTimer); globalShortcut.unregisterAll(); });
app.on('window-all-closed', () => app.quit());
