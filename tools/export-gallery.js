'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const outPath = process.argv[process.argv.length - 1];

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 860,
    height: 760,
    show: false,
    backgroundColor: '#14161B',
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });
  await win.loadFile(path.join(__dirname, 'style-gallery.html'));
  await new Promise((r) => setTimeout(r, 350));
  const h = await win.webContents.executeJavaScript('document.body.scrollHeight');
  win.setContentSize(860, h);
  await new Promise((r) => setTimeout(r, 150));
  const img = await win.webContents.capturePage();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, img.toPNG());
  win.destroy();
  app.quit();
});
