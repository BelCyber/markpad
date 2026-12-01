'use strict';
const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  nativeTheme,
  shell,
  Menu,
  clipboard,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { decode, encode, ENCODINGS } = require('./encoding');

const APP_NAME = 'Markpad';
const MAX_FILE_SIZE = 50 * 1024 * 1024;
const TEXT_EXT = ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'txt', 'log', 'ini', 'cfg', 'csv', 'json', 'xml', 'yaml', 'yml'];

app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId('com.markpad.app');

// ---------- helpers ----------
function filesFromArgv(argv, cwd) {
  const args = argv.slice(app.isPackaged ? 1 : 2);
  const out = [];
  for (const a of args) {
    if (!a || a.startsWith('-')) continue;
    const p = path.resolve(cwd || process.cwd(), a);
    try {
      if (fs.statSync(p).isFile()) out.push(p);
    } catch {
      /* ignore */
    }
  }
  return out;
}

const userDataFile = (name) => path.join(app.getPath('userData'), name);

function readJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(userDataFile(name), 'utf8'));
  } catch {
    return fallback;
  }
}
function writeJson(name, data) {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(userDataFile(name), JSON.stringify(data, null, 2));
  } catch {
    /* ignore */
  }
}

let recent = [];
function addRecent(p) {
  recent = [p, ...recent.filter((x) => x.toLowerCase() !== p.toLowerCase())].slice(0, 15);
  writeJson('recent.json', recent);
  try {
    app.addRecentDocument(p);
  } catch {
    /* ignore */
  }
  return recent;
}

// ---------- windows ----------
const pendingFiles = new Map(); // webContents.id -> [paths]
let lastFocused = null;

function themeColors(dark) {
  return dark
    ? { bg: '#1f1e1d', symbol: '#c2c0b6' }
    : { bg: '#f0eee6', symbol: '#3d3d3a' };
}

function createWindow(files = []) {
  const state = readJson('window.json', {});
  const dark = state.dark ?? nativeTheme.shouldUseDarkColors;
  const c = themeColors(dark);
  const focused = BrowserWindow.getFocusedWindow();
  const opts = {
    width: state.width || 1180,
    height: state.height || 820,
    minWidth: 560,
    minHeight: 380,
    show: false,
    title: APP_NAME,
    backgroundColor: c.bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: c.bg, symbolColor: c.symbol, height: 40 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  };
  if (focused) {
    const [x, y] = focused.getPosition();
    opts.x = x + 28;
    opts.y = y + 28;
  }
  const icon = path.join(__dirname, '..', 'build', 'icon.png');
  if (fs.existsSync(icon)) opts.icon = icon;

  const win = new BrowserWindow(opts);
  if (state.maximized && !focused) win.maximize();
  pendingFiles.set(win.webContents.id, files);

  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.once('ready-to-show', () => win.show());
  // Fallback in case ready-to-show never fires
  setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) win.show();
  }, 3000);

  win.on('focus', () => (lastFocused = win));
  win.on('close', (e) => {
    if (!win.isMaximized() && !win.isMinimized()) {
      const [width, height] = win.getSize();
      writeJson('window.json', { ...readJson('window.json', {}), width, height, maximized: false });
    } else if (win.isMaximized()) {
      writeJson('window.json', { ...readJson('window.json', {}), maximized: true });
    }
    // Ask the renderer about unsaved tabs. If the UI never became ready, just close.
    if (win.__forceClose || !win.__rendererReady) return;
    e.preventDefault();
    win.webContents.send('app:request-close');
  });
  win.on('closed', () => {
    if (lastFocused === win) lastFocused = null;
  });

  const wc = win.webContents;
  wc.on('will-navigate', (e, url) => {
    e.preventDefault();
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
  });
  wc.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('render-process-gone', () => {
    win.__rendererReady = false;
  });
  wc.on('context-menu', (_e, p) => buildContextMenu(win, p).popup({ window: win }));
  return win;
}

function buildContextMenu(win, p) {
  const wc = win.webContents;
  const t = [];
  if (p.misspelledWord) {
    const sugg = (p.dictionarySuggestions || []).slice(0, 6);
    for (const s of sugg) t.push({ label: s, click: () => wc.replaceMisspelling(s) });
    if (!sugg.length) t.push({ label: 'Нет вариантов', enabled: false });
    t.push({
      label: 'Добавить в словарь',
      click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord),
    });
    t.push({ type: 'separator' });
  }
  if (p.linkURL && /^(https?|mailto):/i.test(p.linkURL)) {
    t.push({ label: 'Открыть ссылку', click: () => shell.openExternal(p.linkURL) });
    t.push({ label: 'Копировать адрес ссылки', click: () => clipboard.writeText(p.linkURL) });
    t.push({ type: 'separator' });
  }
  const f = p.editFlags || {};
  if (p.isEditable) {
    t.push({ label: 'Вырезать', role: 'cut', enabled: f.canCut, accelerator: 'Ctrl+X' });
  }
  t.push({ label: 'Копировать', role: 'copy', enabled: f.canCopy, accelerator: 'Ctrl+C' });
  if (p.isEditable) {
    t.push({ label: 'Вставить', role: 'paste', enabled: f.canPaste, accelerator: 'Ctrl+V' });
    t.push({ label: 'Удалить', role: 'delete', enabled: f.canDelete, accelerator: 'Del' });
  }
  t.push({ type: 'separator' });
  t.push({ label: 'Выделить всё', role: 'selectAll', accelerator: 'Ctrl+A' });
  return Menu.buildFromTemplate(t);
}

// ---------- single instance ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv, cwd) => {
    const files = filesFromArgv(argv, cwd);
    const wins = BrowserWindow.getAllWindows();
    const target = lastFocused && !lastFocused.isDestroyed() ? lastFocused : wins[wins.length - 1];
    if (!files.length || !target) {
      createWindow(files);
      return;
    }
    target.webContents.send('open-files', files);
    if (target.isMinimized()) target.restore();
    target.show();
    target.focus();
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    recent = readJson('recent.json', []).filter((p) => typeof p === 'string');
    createWindow(filesFromArgv(process.argv, process.cwd()));
  });

  app.on('window-all-closed', () => app.quit());
}

// ---------- IPC ----------
const winOf = (e) => BrowserWindow.fromWebContents(e.sender);

ipcMain.handle('app:ready', (e) => {
  const win = winOf(e);
  if (win) win.__rendererReady = true;
  const files = pendingFiles.get(e.sender.id) || [];
  pendingFiles.delete(e.sender.id);
  return { files, recent, encodings: ENCODINGS, version: app.getVersion() };
});

ipcMain.handle('file:read', async (_e, p) => {
  try {
    const st = await fs.promises.stat(p);
    if (st.size > MAX_FILE_SIZE) return { error: `Файл слишком большой (${Math.round(st.size / 1048576)} МБ).` };
    const buf = await fs.promises.readFile(p);
    const r = decode(buf);
    addRecent(p);
    return { path: p, name: path.basename(p), ...r, recent };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('file:write', async (_e, { path: p, text, encoding, eol }) => {
  try {
    const { buf, lossy } = encode(text, encoding, eol);
    await fs.promises.writeFile(p, buf);
    addRecent(p);
    return { ok: true, lossy, name: path.basename(p), recent };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('dialog:open', async (e) => {
  const r = await dialog.showOpenDialog(winOf(e), {
    title: 'Открыть',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Текст и Markdown', extensions: TEXT_EXT },
      { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd'] },
      { name: 'Текстовые файлы', extensions: ['txt'] },
      { name: 'Все файлы', extensions: ['*'] },
    ],
  });
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('dialog:open-image', async (e) => {
  const r = await dialog.showOpenDialog(winOf(e), {
    title: 'Вставить изображение',
    properties: ['openFile'],
    filters: [{ name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'] }],
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('dialog:save', async (e, { defaultName, kind, dir }) => {
  const filters =
    kind === 'txt'
      ? [
          { name: 'Текстовый файл', extensions: ['txt'] },
          { name: 'Markdown', extensions: ['md'] },
          { name: 'Все файлы', extensions: ['*'] },
        ]
      : [
          { name: 'Markdown', extensions: ['md'] },
          { name: 'Текстовый файл', extensions: ['txt'] },
          { name: 'Все файлы', extensions: ['*'] },
        ];
  const r = await dialog.showSaveDialog(winOf(e), {
    title: 'Сохранить как',
    defaultPath: path.join(dir || app.getPath('documents'), defaultName || 'Без названия.md'),
    filters,
  });
  return r.canceled ? null : r.filePath;
});

ipcMain.handle('dialog:unsaved', async (e, { name, count }) => {
  const message =
    count > 1
      ? `Сохранить изменения в ${count} файлах?`
      : `Сохранить изменения в «${name}»?`;
  const r = await dialog.showMessageBox(winOf(e), {
    type: 'warning',
    title: APP_NAME,
    message,
    buttons: count > 1 ? ['Сохранить все', 'Не сохранять', 'Отмена'] : ['Сохранить', 'Не сохранять', 'Отмена'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  return ['save', 'discard', 'cancel'][r.response];
});

ipcMain.handle('dialog:message', async (e, { type = 'info', message, detail, buttons }) => {
  const r = await dialog.showMessageBox(winOf(e), {
    type,
    title: APP_NAME,
    message,
    detail,
    buttons: buttons || ['OK'],
    noLink: true,
  });
  return r.response;
});

ipcMain.handle('path:relative', (_e, { from, to }) => {
  const rel = path.relative(path.dirname(from), to);
  if (!rel || path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) return null;
  return rel.split(path.sep).join('/');
});

ipcMain.handle('image:save', async (_e, { docPath, data, ext }) => {
  try {
    const dir = path.join(path.dirname(docPath), 'images');
    await fs.promises.mkdir(dir, { recursive: true });
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    let name = `image-${stamp}.${ext || 'png'}`;
    let i = 1;
    while (fs.existsSync(path.join(dir, name))) name = `image-${stamp}-${i++}.${ext || 'png'}`;
    await fs.promises.writeFile(path.join(dir, name), Buffer.from(data));
    return `images/${name}`;
  } catch (err) {
    return null;
  }
});

ipcMain.handle('recent:clear', () => {
  recent = [];
  writeJson('recent.json', recent);
  try {
    app.clearRecentDocuments();
  } catch {
    /* ignore */
  }
  return recent;
});

ipcMain.handle('win:new', () => {
  createWindow([]);
});

ipcMain.handle('win:theme', (e, { dark }) => {
  const win = winOf(e);
  const c = themeColors(dark);
  writeJson('window.json', { ...readJson('window.json', {}), dark });
  if (!win) return;
  try {
    win.setTitleBarOverlay({ color: c.bg, symbolColor: c.symbol, height: 40 });
  } catch {
    /* not supported on this platform */
  }
  win.setBackgroundColor(c.bg);
});

ipcMain.on('win:close-confirmed', (e) => {
  const win = winOf(e);
  if (!win) return;
  win.__forceClose = true;
  win.close();
});

ipcMain.handle('win:close', (e) => {
  const win = winOf(e);
  if (win) win.close();
});

ipcMain.handle('app:quit', () => {
  for (const w of BrowserWindow.getAllWindows()) w.close();
});

ipcMain.handle('edit:native', (e, cmd) => {
  const wc = e.sender;
  if (['undo', 'redo', 'cut', 'copy', 'paste', 'delete', 'selectAll'].includes(cmd)) wc[cmd]();
});

ipcMain.handle('clipboard:write', (_e, { text, html }) => {
  if (html) clipboard.write({ text: text || '', html });
  else clipboard.writeText(text || '');
});

ipcMain.handle('shell:open', (_e, url) => {
  if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
});

ipcMain.handle('shell:reveal', (_e, p) => {
  if (p && fs.existsSync(p)) shell.showItemInFolder(p);
});

async function withHtmlWindow(html, fn) {
  const tmp = path.join(os.tmpdir(), `markpad-print-${process.pid}-${Date.now()}.html`);
  await fs.promises.writeFile(tmp, html, 'utf8');
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    await w.loadFile(tmp);
    return await fn(w);
  } finally {
    setTimeout(() => {
      if (!w.isDestroyed()) w.destroy();
      fs.promises.unlink(tmp).catch(() => {});
    }, 1000);
  }
}

ipcMain.handle('print', async (_e, { html }) => {
  return withHtmlWindow(
    html,
    (w) =>
      new Promise((resolve) => {
        w.webContents.print({ silent: false, printBackground: true }, (ok, reason) =>
          resolve({ ok, reason })
        );
      })
  );
});

ipcMain.handle('export:pdf', async (e, { html, defaultName, dir }) => {
  const r = await dialog.showSaveDialog(winOf(e), {
    title: 'Экспорт в PDF',
    defaultPath: path.join(dir || app.getPath('documents'), defaultName || 'document.pdf'),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return { canceled: true };
  try {
    const data = await withHtmlWindow(html, (w) =>
      w.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { marginType: 'custom', top: 0.7, bottom: 0.7, left: 0.75, right: 0.75 },
      })
    );
    await fs.promises.writeFile(r.filePath, data);
    shell.showItemInFolder(r.filePath);
    return { ok: true, path: r.filePath };
  } catch (err) {
    return { error: err.message };
  }
});
