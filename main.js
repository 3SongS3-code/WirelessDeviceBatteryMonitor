'use strict';
/**
 * 无线设备电量插件 v2.1（主进程）
 * - 高清矢量系统托盘图标（4 套风格实时切换）
 * - 左键弹出深色毛玻璃详情卡片
 * - 可选开启右下角毛玻璃悬浮胶囊条（自由拖拽、随时开关）
 * - 低电量系统提醒 + 开机自动启动
 */
const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, nativeImage, screen, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const { readAll, closeAll } = require('./lib/hid');

// Isolate portable settings from both the source version and previous releases.
if (app.isPackaged) {
  const data = path.join(path.dirname(process.execPath), 'Data');
  try {
    fs.mkdirSync(data, { recursive: true });
    fs.accessSync(data, fs.constants.W_OK);
    app.setPath('userData', data);
    app.setPath('sessionData', data);
  } catch {
    require('electron').dialog.showErrorBox('BatteryWidget', '请完整解压到有写入权限的文件夹后重试。');
    app.exit(1);
  }
}
const POLL_MS = 4000;
const STYLES = ['squircle_neg', 'squircle_num', 'iosring', 'iosbat'];
const INKS = ['dark', 'light'];
const FLYOUT_W = 348;
const FLYOUT_H_MAIN = 236;
const FLYOUT_H_SETTINGS = 424;
const CAPSULE_W = 216;
const CAPSULE_H = 46;

let trays = {};
let specs = [];
let flyoutWin = null;
let capsuleWin = null;
let iconRendererReady = false;
let readyResolvers = [];
let pendingRenderId = 1;
const pendingRenders = new Map();
let currentFlyoutView = 'main';
let lastFlyoutAnchor = null;

let lastData = {
  ts: 0,
  devices: [
    { id: 'mouse', icon: 'mouse', label: '雷蛇鼠标', shortLabel: '鼠标', model: 'Razer DeathAdder V3 Pro', online: false, present: true },
    { id: 'headset', icon: 'headset', label: '极度未知耳机', shortLabel: '耳机', model: 'HyperX Cloud III Wireless', online: false, present: true },
  ],
};
let lastGood = {};
let lastIconKey = {};
let lowNotified = {};
let pollTimer = null;
let polling = false;
let lastFlyoutBlurAt = 0;

/* ----------------------------- 配置读写 ----------------------------- */
const configPath = () => path.join(app.getPath('userData'), 'config-v2.json');

function defaultConfig() {
  return {
    style: 'squircle_neg',
    iconInk: 'dark',
    capsuleEnabled: false,
    capsuleX: null,
    capsuleY: null,
    lowAlert: true,
    autostart: false,
    desktopBlur: true,
  };
}

function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    const merged = { ...defaultConfig(), ...raw };
    if (!STYLES.includes(merged.style)) merged.style = 'squircle_neg';
    if (!INKS.includes(merged.iconInk)) merged.iconInk = 'dark';
    return merged;
  } catch {
    return defaultConfig();
  }
}

let cfg = null;
function getConfig() {
  if (!cfg) cfg = loadConfig();
  return cfg;
}

function saveConfig(patch) {
  cfg = { ...getConfig(), ...patch };
  try {
    fs.mkdirSync(path.dirname(configPath()), { recursive: true });
    fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2));
  } catch { /* ignore */ }
  return cfg;
}

/* ----------------------------- 开机自启 ----------------------------- */
function setAutostart(on) {
  try {
    app.setLoginItemSettings({
      openAtLogin: !!on,
      path: process.execPath,
      args: app.isPackaged ? [] : [path.join(__dirname)],
    });
  } catch (e) {
    console.error('设置开机自启失败:', e.message);
  }
  saveConfig({ autostart: !!on });
  broadcastState();
}

/* ------------------------- 离屏矢量图标渲染 ------------------------- */
function waitIconRenderer() {
  if (iconRendererReady) return Promise.resolve();
  return new Promise((resolve) => readyResolvers.push(resolve));
}

function renderIconsViaCanvas(jobs) {
  if (!flyoutWin || flyoutWin.isDestroyed() || !iconRendererReady) {
    return Promise.resolve({});
  }
  return new Promise((resolve) => {
    const id = pendingRenderId++;
    const timer = setTimeout(() => {
      pendingRenders.delete(id);
      resolve({});
    }, 3000);
    pendingRenders.set(id, (res) => {
      clearTimeout(timer);
      resolve(res || {});
    });
    flyoutWin.webContents.send('render-icons', { id, jobs });
  });
}

ipcMain.on('icon-renderer-ready', () => {
  iconRendererReady = true;
  while (readyResolvers.length) readyResolvers.shift()();
});

ipcMain.on('render-icons-result', (_e, { id, results }) => {
  const fn = pendingRenders.get(id);
  if (fn) {
    pendingRenders.delete(id);
    fn(results);
  }
});

/* ----------------------------- 状态同步 ----------------------------- */
function currentState() {
  return {
    ts: lastData.ts,
    devices: lastData.devices,
    config: getConfig(),
  };
}

function broadcastState() {
  const st = currentState();
  if (flyoutWin && !flyoutWin.isDestroyed()) {
    flyoutWin.webContents.send('state-update', st);
  }
  if (capsuleWin && !capsuleWin.isDestroyed()) {
    capsuleWin.webContents.send('state-update', st);
  }
}

/* ----------------------------- 托盘管理 ----------------------------- */
function currentScale() {
  return screen.getPrimaryDisplay().scaleFactor || 1;
}

function devById(id) {
  return lastData.devices.find((d) => d.id === id) || null;
}

function buildSpecs(style) {
  const ink = getConfig().iconInk;
  if (style === 'squircle_num') {
    return [
      { key: 'mouseSq', device: 'mouse', style, ink, kind: 'sq' },
      { key: 'mouseNum', device: 'mouse', style, ink, kind: 'num' },
      { key: 'headsetSq', device: 'headset', style, ink, kind: 'sq' },
      { key: 'headsetNum', device: 'headset', style, ink, kind: 'num' },
    ];
  }
  // squircle_neg / iosring / iosbat：每个设备仅占 1 格（总共 2 格）
  return [
    { key: 'mouse', device: 'mouse', style, ink, kind: 'both' },
    { key: 'headset', device: 'headset', style, ink, kind: 'both' },
  ];
}

function iconKeyFor(spec, dev, size) {
  const state = !dev ? 'none' : dev.stale ? 'stale' : !dev.online ? 'off' : dev.charging ? 'chg' : 'on';
  const pct = dev && (dev.online || dev.stale) ? dev.percent : '--';
  return `${spec.style}|${spec.ink}|${spec.kind}|${spec.device}|${state}|${pct}|${size}`;
}

function tooltipFor(spec, dev) {
  if (!dev) return '无线设备电量';
  const val = dev.online || dev.stale ? `${dev.percent}%` : '未连接';
  const st = dev.stale ? '休眠 · 上次读数' : !dev.online ? '未连接' : dev.charging ? '充电中 ⚡' : '使用中';
  return `${dev.label} ${val}（${st}）\n${dev.model}\n左键打开详情面板 · 右键菜单`;
}

function dataUrlToNativeImage(dataUrl, scale) {
  const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  const buf = Buffer.from(base64, 'base64');
  const img = nativeImage.createEmpty();
  img.addRepresentation({ scaleFactor: scale, buffer: buf });
  return img;
}

async function updateTrayIcons(force = false) {
  if (!specs.length) return;
  const scale = currentScale();
  const size = Math.round(16 * scale);
  const jobs = [];

  for (const spec of specs) {
    const dev = devById(spec.device);
    const k = iconKeyFor(spec, dev, size);
    if (force || lastIconKey[spec.key] !== k) {
      jobs.push({ key: spec.key, cacheKey: k, size, spec, dev });
    }
  }

  if (jobs.length) {
    const rendered = await renderIconsViaCanvas(jobs);
    for (const job of jobs) {
      const tray = trays[job.key];
      const url = rendered[job.key];
      if (tray && !tray.isDestroyed() && url) {
        lastIconKey[job.key] = job.cacheKey;
        tray.setImage(dataUrlToNativeImage(url, scale));
      }
    }
  }

  for (const spec of specs) {
    const tray = trays[spec.key];
    if (tray && !tray.isDestroyed()) {
      tray.setToolTip(tooltipFor(spec, devById(spec.device)));
    }
  }
}

function destroyTrays() {
  for (const k of Object.keys(trays)) {
    try { trays[k].destroy(); } catch { /* ignore */ }
  }
  trays = {};
  lastIconKey = {};
}

async function createTrays() {
  destroyTrays();
  specs = buildSpecs(getConfig().style);
  const scale = currentScale();
  const size = Math.round(16 * scale);

  // 先一次性把初始所有图标渲染好，避免创建时闪现空白
  const jobs = specs.map((spec) => ({
    key: spec.key,
    cacheKey: iconKeyFor(spec, devById(spec.device), size),
    size,
    spec,
    dev: devById(spec.device),
  }));
  const rendered = await renderIconsViaCanvas(jobs);

  // Windows 任务栏把新建的托盘插到最左，所以倒序创建，保证最终顺序为「鼠标 → 耳机」
  for (const spec of [...specs].reverse()) {
    const url = rendered[spec.key];
    const img = url ? dataUrlToNativeImage(url, scale) : nativeImage.createEmpty();
    const tray = new Tray(img);
    const dev = devById(spec.device);
    tray.setToolTip(tooltipFor(spec, dev));
    lastIconKey[spec.key] = iconKeyFor(spec, dev, size);

    tray.on('click', (_e, bounds) => {
      toggleFlyout(bounds);
    });
    tray.on('right-click', () => {
      hideFlyout();
      tray.popUpContextMenu(buildContextMenu());
    });

    trays[spec.key] = tray;
  }
}

/* ----------------------------- 右键菜单 ----------------------------- */
function buildContextMenu() {
  const c = getConfig();
  const items = [];
  for (const d of lastData.devices) {
    const val = d.online || d.stale ? `${d.percent}%` : '未连接';
    const extra = d.stale ? ' · 休眠' : d.charging ? ' · 充电中 ⚡' : '';
    items.push({ label: `${d.label}  ${val}${extra}`, enabled: false });
  }
  items.push({ type: 'separator' });
  items.push({ label: '打开电量详情面板', click: () => openFlyoutAtAnchor('tray') });
  items.push({ label: '立即刷新电量', click: () => poll() });
  items.push({ type: 'separator' });
  items.push({
    label: '托盘图标风格（苹果风）',
    submenu: [
      { label: '苹果方块液面 · 负型（仅 2 格，默认）', type: 'radio', checked: c.style === 'squircle_neg', click: () => applyStyle('squircle_neg') },
      { label: '苹果方块液面 + 纯白数字（双格）', type: 'radio', checked: c.style === 'squircle_num', click: () => applyStyle('squircle_num') },
      { label: '苹果电量圆环（仅 2 格）', type: 'radio', checked: c.style === 'iosring', click: () => applyStyle('iosring') },
      { label: 'iOS 电池数字（仅 2 格）', type: 'radio', checked: c.style === 'iosbat', click: () => applyStyle('iosbat') },
    ],
  });
  items.push({
    label: '图标配色（黑 / 白）',
    submenu: [
      { label: '黑色负型（默认）', type: 'radio', checked: c.iconInk !== 'light', click: () => applyIconInk('dark') },
      { label: '纯白图标', type: 'radio', checked: c.iconInk === 'light', click: () => applyIconInk('light') },
    ],
  });
  items.push({
    label: '右下角悬浮胶囊条',
    type: 'checkbox',
    checked: !!c.capsuleEnabled,
    click: (item) => setCapsuleEnabled(item.checked),
  });
  if (c.capsuleEnabled) {
    items.push({ label: '悬浮胶囊归位到右下角', click: () => resetCapsulePosition() });
  }
  items.push({
    label: '低电量弹窗提醒（≤15%）',
    type: 'checkbox',
    checked: c.lowAlert !== false,
    click: (item) => { saveConfig({ lowAlert: item.checked }); broadcastState(); },
  });
  items.push({
    label: '雾面玻璃（面板和胶囊 · 本地取景）',
    type: 'checkbox',
    checked: c.desktopBlur === true,
    click: (item) => setGlass(item.checked),
  });
  items.push({
    label: '开机自动启动',
    type: 'checkbox',
    checked: c.autostart !== false,
    click: (item) => setAutostart(item.checked),
  });
  items.push({ type: 'separator' });
  items.push({ label: '退出插件', click: () => app.quit() });
  return Menu.buildFromTemplate(items);
}

/* --------------------------- 苹果雾面毛玻璃详情面板 --------------------------- */
function flyoutHeightFor(view) {
  return view === 'settings' ? FLYOUT_H_SETTINGS : FLYOUT_H_MAIN;
}

function createFlyoutWindow() {
  flyoutWin = new BrowserWindow({
    width: FLYOUT_W,
    height: FLYOUT_H_MAIN,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  flyoutWin.setAlwaysOnTop(true, 'pop-up-menu');
  flyoutWin.loadFile(path.join(__dirname, 'ui', 'flyout.html'));

  flyoutWin.on('blur', () => {
    lastFlyoutBlurAt = Date.now();
    hideFlyout();
  });
}

function hideFlyout() {
  if (flyoutWin && !flyoutWin.isDestroyed() && flyoutWin.isVisible()) {
    flyoutWin.hide();
  }
  currentFlyoutView = 'main';
  if (flyoutWin && !flyoutWin.isDestroyed()) {
    flyoutWin.webContents.send('reset-view');
    flyoutWin.webContents.send('backdrop-update', '');
  }
}

function computeFlyoutBounds(anchorRect, view = currentFlyoutView) {
  const h = flyoutHeightFor(view);
  const disp = anchorRect
    ? screen.getDisplayNearestPoint({ x: Math.round(anchorRect.x), y: Math.round(anchorRect.y) })
    : screen.getPrimaryDisplay();
  const wa = disp.workArea;

  let x, y;
  if (anchorRect && anchorRect.width > 0) {
    x = Math.round(anchorRect.x + anchorRect.width / 2 - FLYOUT_W / 2);
    if (anchorRect.y - h >= wa.y) {
      y = Math.round(anchorRect.y - h + 6);
    } else {
      y = Math.round(anchorRect.y + anchorRect.height - 4);
    }
  } else {
    x = wa.x + wa.width - FLYOUT_W - 6;
    y = wa.y + wa.height - h + 6;
  }

  x = Math.max(wa.x + 2, Math.min(wa.x + wa.width - FLYOUT_W - 2, x));
  y = Math.max(wa.y + 2, Math.min(wa.y + wa.height - h + 6, y));
  return { x, y, width: FLYOUT_W, height: h };
}

function positionFlyout(anchorRect, view = currentFlyoutView) {
  const b = computeFlyoutBounds(anchorRect, view);
  flyoutWin.setBounds(b);
  return b;
}

async function captureBackdropFor(anchorRect, capsule = null) {
  if (isPreview || !getConfig().desktopBlur) return null;
  try {
    const b = capsule || computeFlyoutBounds(anchorRect, 'settings');
    const disp = screen.getDisplayNearestPoint({ x: b.x, y: b.y });
    const scale = disp.scaleFactor || 1;
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.round(disp.bounds.width * scale),
        height: Math.round(disp.bounds.height * scale),
      },
    });
    const src = sources.find((s) => String(s.display_id) === String(disp.id)) || sources[0];
    if (!src) return null;
    const full = src.thumbnail.getSize();
    const padX = capsule ? 6 : 14, padY = capsule ? 5 : 12;
    const rx = Math.max(0, Math.round((b.x + padX - disp.bounds.x) * scale));
    const ry = Math.max(0, Math.round((b.y + padY - disp.bounds.y) * scale));
    const rw = Math.max(1, Math.round((b.width - 2 * padX) * scale));
    const rh = Math.max(1, Math.round((b.height - (capsule ? 10 : 28)) * scale));
    const cx = Math.min(rx, Math.max(0, full.width - 1));
    const cy = Math.min(ry, Math.max(0, full.height - 1));
    const cw = Math.min(rw, full.width - cx);
    const ch = Math.min(rh, full.height - cy);
    if (cw < 4 || ch < 4) return null;
    return src.thumbnail.crop({ x: cx, y: cy, width: cw, height: ch }).toDataURL();
  } catch {
    return null;
  }
}

let glassEpoch = 0;
async function refreshCapsuleGlass() {
  const win = capsuleWin;
  const epoch = ++glassEpoch;
  if (!win || win.isDestroyed()) return;
  let url = '';
  if (getConfig().desktopBlur && !isPreview) {
    // Only sample on show, drop or explicit changes. Never poll the screen.
    if (win.isVisible()) {
      win.hide();
      await new Promise(resolve => setTimeout(resolve, 45));
    }
    if (epoch !== glassEpoch || win.isDestroyed()) return;
    url = await captureBackdropFor(null, win.getBounds());
  }
  if (epoch !== glassEpoch || win.isDestroyed()) return;
  win.webContents.send('backdrop-update', url || '');
  win.showInactive();
}

async function setGlass(enabled) {
  saveConfig({desktopBlur: !!enabled});
  broadcastState();
  const win = flyoutWin;
  if (win && !win.isDestroyed()) {
    win.webContents.send('backdrop-update', '');
    if (enabled && win.isVisible()) {
      // Re-sample without the settings panel in the captured area.
      win.setOpacity(0);
      try {
        await new Promise(resolve => setTimeout(resolve, 45));
        const url = await captureBackdropFor(lastFlyoutAnchor);
        if (!win.isDestroyed() && win.isVisible() && getConfig().desktopBlur)
          win.webContents.send('backdrop-update', url || '');
      } finally {
        if (!win.isDestroyed()) win.setOpacity(1);
      }
    }
  }
  await refreshCapsuleGlass();
}
ipcMain.handle('set-glass', (_event, on) => setGlass(on === true));

async function openFlyoutAtAnchor(anchor) {
  if (!flyoutWin || flyoutWin.isDestroyed()) return;
  let rect = null;
  if (anchor === 'capsule' && capsuleWin && !capsuleWin.isDestroyed()) {
    rect = capsuleWin.getBounds();
  } else if (typeof anchor === 'object' && anchor) {
    rect = anchor;
  } else {
    const firstTray = Object.values(trays)[0];
    if (firstTray && !firstTray.isDestroyed()) {
      try { rect = firstTray.getBounds(); } catch { /* ignore */ }
    }
  }
  lastFlyoutAnchor = rect;
  currentFlyoutView = 'main';
  flyoutWin.webContents.send('reset-view');

  // 弹出前先截取卡片正后方的真实桌面像素，交给前端做真高斯雾面虚化
  const backdrop = getConfig().desktopBlur === true ? await captureBackdropFor(rect) : null;
  if (!flyoutWin || flyoutWin.isDestroyed()) return;
  flyoutWin.webContents.send('backdrop-update', backdrop || '');

  positionFlyout(rect, 'main');
  broadcastState();
  flyoutWin.show();
  flyoutWin.focus();
}

function setFlyoutView(view) {
  const next = view === 'settings' ? 'settings' : 'main';
  currentFlyoutView = next;
  if (flyoutWin && !flyoutWin.isDestroyed()) {
    positionFlyout(lastFlyoutAnchor, next);
  }
}

function toggleFlyout(trayBounds) {
  if (!flyoutWin || flyoutWin.isDestroyed()) return;
  if (flyoutWin.isVisible()) {
    hideFlyout();
    return;
  }
  // 防止点击托盘时 blur 刚隐藏又被 click 立刻弹回
  if (Date.now() - lastFlyoutBlurAt < 220) return;
  openFlyoutAtAnchor(trayBounds);
}

/* --------------------------- 悬浮胶囊条窗口 --------------------------- */
function defaultCapsuleBounds() {
  const wa = screen.getPrimaryDisplay().workArea;
  return {
    x: wa.x + wa.width - CAPSULE_W - 14,
    y: wa.y + wa.height - CAPSULE_H - 8,
  };
}

function clampCapsulePos(x, y) {
  const disp = screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) });
  const b = disp.bounds;
  return {
    x: Math.max(b.x, Math.min(b.x + b.width - CAPSULE_W, Math.round(x))),
    y: Math.max(b.y, Math.min(b.y + b.height - CAPSULE_H, Math.round(y))),
  };
}

function createCapsuleWindow() {
  if (capsuleWin && !capsuleWin.isDestroyed()) {
    capsuleWin.showInactive();
    return;
  }
  const c = getConfig();
  const def = defaultCapsuleBounds();
  const pos = (Number.isFinite(c.capsuleX) && Number.isFinite(c.capsuleY))
    ? clampCapsulePos(c.capsuleX, c.capsuleY)
    : def;

  capsuleWin = new BrowserWindow({
    x: pos.x,
    y: pos.y,
    width: CAPSULE_W,
    height: CAPSULE_H,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  capsuleWin.setAlwaysOnTop(true, 'floating');
  capsuleWin.loadFile(path.join(__dirname, 'ui', 'capsule.html'));
  capsuleWin.once('ready-to-show', () => {
    if (capsuleWin && !capsuleWin.isDestroyed()) {
      refreshCapsuleGlass();
      broadcastState();
    }
  });
}

function destroyCapsuleWindow() {
  if (capsuleWin && !capsuleWin.isDestroyed()) {
    capsuleWin.destroy();
  }
  capsuleWin = null;
}

function setCapsuleEnabled(on) {
  saveConfig({ capsuleEnabled: !!on });
  if (on) createCapsuleWindow();
  else destroyCapsuleWindow();
  broadcastState();
}

function resetCapsulePosition() {
  const def = defaultCapsuleBounds();
  saveConfig({ capsuleX: def.x, capsuleY: def.y });
  if (capsuleWin && !capsuleWin.isDestroyed()) {
    capsuleWin.setBounds({ x: def.x, y: def.y, width: CAPSULE_W, height: CAPSULE_H });
    refreshCapsuleGlass();
  }
}

/* ----------------------------- 样式与配色切换 ----------------------------- */
async function applyStyle(style) {
  if (!STYLES.includes(style)) return;
  if (getConfig().style === style) return;
  saveConfig({ style });
  await createTrays();
  broadcastState();
}

async function applyIconInk(ink) {
  if (!INKS.includes(ink)) return;
  if (getConfig().iconInk === ink) return;
  saveConfig({ iconInk: ink });
  specs = buildSpecs(getConfig().style);
  lastIconKey = {};
  await updateTrayIcons(true);
  broadcastState();
}

/* ----------------------------- 电量轮询 ----------------------------- */
function maybeNotifyLow(dev) {
  if (getConfig().lowAlert === false) return;
  if (!dev.online || dev.stale) return;
  if (dev.charging || dev.percent >= 20) {
    lowNotified[dev.id] = false;
    return;
  }
  if (dev.percent <= 15 && dev.percent > 0 && !lowNotified[dev.id]) {
    lowNotified[dev.id] = true;
    try {
      if (Notification.isSupported()) {
        new Notification({
          title: `${dev.label}电量过低（${dev.percent}%）`,
          body: `${dev.model} 剩余电量不高于 15%，建议尽快充电。`,
          silent: false,
        }).show();
      }
    } catch { /* ignore */ }
  }
}

async function poll() {
  if (polling) return;
  polling = true;
  try {
    const data = await readAll();
    for (const dev of data.devices) {
      if (dev.present === false) delete lastGood[dev.id];
      if (dev.online) {
        lastGood[dev.id] = { percent: dev.percent, charging: dev.charging };
        maybeNotifyLow(dev);
      } else if (dev.present !== false) {
        const prev = lastGood[dev.id];
        if (prev) {
          dev.percent = prev.percent;
          dev.charging = false;
          dev.stale = true;
        }
      }
    }
    lastData = data;
    await updateTrayIcons();
    broadcastState();
  } catch (e) {
    console.error('电量轮询出错:', e.message);
  } finally {
    polling = false;
  }
}

/* ----------------------------- IPC 处理 ----------------------------- */
ipcMain.handle('get-state', () => currentState());
ipcMain.handle('refresh-now', async () => { await poll(); return currentState(); });
ipcMain.handle('set-style', async (_e, style) => { await applyStyle(style); return currentState(); });
ipcMain.handle('set-icon-ink', async (_e, ink) => { await applyIconInk(ink); return currentState(); });
ipcMain.handle('set-flyout-view', (_e, view) => { setFlyoutView(view); });
ipcMain.handle('set-capsule-enabled', (_e, on) => { setCapsuleEnabled(on); return currentState(); });
ipcMain.handle('set-autostart', (_e, on) => { setAutostart(on); return currentState(); });
ipcMain.handle('set-low-alert', (_e, on) => { saveConfig({ lowAlert: !!on }); broadcastState(); return currentState(); });
ipcMain.handle('reset-capsule-pos', () => { resetCapsulePosition(); });
ipcMain.handle('open-flyout', (_e, anchor) => { openFlyoutAtAnchor(anchor); });
ipcMain.handle('hide-flyout', () => { hideFlyout(); });
ipcMain.handle('show-capsule-menu', () => {
  if (capsuleWin && !capsuleWin.isDestroyed()) {
    buildContextMenu().popup({ window: capsuleWin });
  }
});
ipcMain.handle('quit-app', () => { app.quit(); });

ipcMain.on('move-capsule', (_e, { dx, dy }) => {
  if (!capsuleWin || capsuleWin.isDestroyed()) return;
  const b = capsuleWin.getBounds();
  const next = clampCapsulePos(b.x + dx, b.y + dy);
  capsuleWin.setBounds({ x: next.x, y: next.y, width: CAPSULE_W, height: CAPSULE_H });
});

ipcMain.on('end-move-capsule', () => {
  if (!capsuleWin || capsuleWin.isDestroyed()) return;
  const b = capsuleWin.getBounds();
  saveConfig({ capsuleX: b.x, capsuleY: b.y });
  refreshCapsuleGlass();
});

/* ----------------------------- 应用启动 ----------------------------- */
const isPreview = !app.isPackaged && process.argv.includes('--preview');
const isQuitOnly = process.argv.includes('--quit');

if (!isPreview && !app.requestSingleInstanceLock()) {
  app.quit();
} else if (isQuitOnly) {
  // 没有任何旧实例在运行时收到 --quit，直接退出而不启动新实例
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (argv.includes('--quit')) {
      app.quit();
    } else {
      openFlyoutAtAnchor('tray');
    }
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('org.batterywidget.portable');

    if (process.argv.includes('--check-devices')) {
      try {
        const data = await readAll();
        console.log(JSON.stringify(data));
      } finally { closeAll(); app.quit(); }
      return;
    }
    if (process.argv.includes('--uninstall-autostart')) {
      setAutostart(false);
      setTimeout(() => app.quit(), 200);
      return;
    }

    if (isPreview) {
      await runPreviewExport();
      app.quit();
      return;
    }

    // 自愈：启动时同步开机自启项到当前新目录
    if (getConfig().autostart !== false) {
      setAutostart(true);
    }

    createFlyoutWindow();
    await waitIconRenderer();

    await createTrays();
    if (getConfig().capsuleEnabled) {
      createCapsuleWindow();
    }

    await poll();
    if (app.isPackaged && !fs.existsSync(configPath())) {
      saveConfig({});
      await openFlyoutAtAnchor('tray');
    }
    pollTimer = setInterval(poll, POLL_MS);

    screen.on('display-metrics-changed', () => {
      lastIconKey = {};
      updateTrayIcons(true);
      if (capsuleWin && !capsuleWin.isDestroyed()) {
        const b = capsuleWin.getBounds();
        const clamped = clampCapsulePos(b.x, b.y);
        capsuleWin.setBounds({ x: clamped.x, y: clamped.y, width: CAPSULE_W, height: CAPSULE_H });
        refreshCapsuleGlass();
      }
    });
  });

  app.on('window-all-closed', (e) => {
    e.preventDefault();
  });

  app.on('before-quit', () => {
    clearInterval(pollTimer);
    destroyTrays();
    destroyCapsuleWindow();
    closeAll();
  });
}

/* --------------------- 视觉验收预览图导出模式 --------------------- */
async function runPreviewExport() {
  const outDir = path.join(__dirname, 'preview');
  fs.mkdirSync(outDir, { recursive: true });

  // 1. 导出 4 套托盘风格 1x & 3x 放大对比图
  const sheetWin = new BrowserWindow({
    width: 780,
    height: 540,
    show: false,
    backgroundColor: '#191B20',
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });
  await sheetWin.loadFile(path.join(__dirname, 'tools', 'preview-sheet.html'));
  await new Promise((r) => setTimeout(r, 350));
  const sheetImg = await sheetWin.webContents.capturePage();
  fs.writeFileSync(path.join(outDir, 'tray-styles.png'), sheetImg.toPNG());

  // 2. 导出毛玻璃详情卡片预览
  lastData = {
    ts: Date.now(),
    devices: [
      { id: 'mouse', icon: 'mouse', label: '雷蛇鼠标', shortLabel: '鼠标', model: 'Razer DeathAdder V3 Pro', online: true, percent: 76, charging: false },
      { id: 'headset', icon: 'headset', label: '极度未知耳机', shortLabel: '耳机', model: 'HyperX Cloud III Wireless', online: true, percent: 88, charging: true },
    ],
  };
  createFlyoutWindow();
  await waitIconRenderer();
  flyoutWin.setPosition(100, 100);
  broadcastState();
  flyoutWin.showInactive();
  await new Promise((r) => setTimeout(r, 450));
  const flyoutImg = await flyoutWin.webContents.capturePage();
  fs.writeFileSync(path.join(outDir, 'flyout-card.png'), flyoutImg.toPNG());

  await flyoutWin.webContents.executeJavaScript("document.getElementById('btnOpenSettings').click()");
  await new Promise((r) => setTimeout(r, 500));
  const settings = await flyoutWin.webContents.capturePage();
  fs.writeFileSync(path.join(outDir, 'settings.png'), settings.toPNG());
  // 3. 导出悬浮胶囊条预览
  createCapsuleWindow();
  await new Promise((r) => setTimeout(r, 450));
  const capImg = await capsuleWin.webContents.capturePage();
  fs.writeFileSync(path.join(outDir, 'capsule-bar.png'), capImg.toPNG());
  sheetWin.destroy();
}

