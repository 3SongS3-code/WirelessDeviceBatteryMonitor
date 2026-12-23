'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
process.chdir(path.resolve(__dirname, '..'));
if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('Use Windows x64');
const pkg = require('../package.json');
const runtime = process.env.BW_ELECTRON_DIST || path.dirname(require('electron'));
if (fs.readFileSync(path.join(runtime, 'version'), 'utf8').trim() !== pkg.devDependencies.electron)
  throw Error('Unexpected Electron version');
const out = path.resolve('dist');
fs.mkdirSync(out, {recursive: true});
const stage = fs.mkdtempSync(path.join(out, 'stage-'));
const root = path.join(stage, 'BatteryWidget');
const app = path.join(root, 'resources', 'app');
const copy = (src, dst) => fs.cpSync(src, dst, {recursive:true});
try {
  fs.cpSync(runtime, root, {recursive:true, filter: f => path.basename(f) !== 'default_app.asar'});
  fs.renameSync(path.join(root, 'electron.exe'), path.join(root, 'BatteryWidget.exe'));
  for (const item of ['main.js','preload.js','package.json','lib/hid.js','ui/flyout.html','ui/icon-canvas.js','ui/capsule.html'])
    copy(item,path.join(app,item));
  for (const file of [
    'node-hid/package.json','node-hid/LICENSE-bsd.txt','node-hid/nodehid.js','node-hid/binding-options.js',
    'node-hid/hidapi/LICENSE-bsd.txt','node-hid/prebuilds/HID-win32-x64/node-napi-v4.node',
    'pkg-prebuilds/LICENSE','pkg-prebuilds/package.json','pkg-prebuilds/bindings.js','pkg-prebuilds/lib/prebuild.js'
  ]) copy(path.join('node_modules',file),path.join(app,'node_modules',file));
  copy('LICENSE',path.join(root,'BatteryWidget-LICENSE.txt'));
  copy('使用说明.html',path.join(root,'GUIDE.html'));
  for (const file of ['flyout-card.png','settings.png','capsule-bar.png'])
    copy(path.join('preview',file),path.join(root,'preview',file));
  const zip = 'BatteryWidget-win-x64.zip';
  const result = spawnSync('tar.exe',['-a','-cf',path.join(stage,zip),'-C',stage,'BatteryWidget'],{stdio:'inherit'});
  if (result.status !== 0) throw result.error || Error('ZIP creation failed');
  const sha = createHash('sha256').update(fs.readFileSync(path.join(stage,zip))).digest('hex');
  fs.renameSync(path.join(stage,zip),path.join(out,zip));
  fs.writeFileSync(path.join(out,'SHA256SUMS.txt'),sha+'  '+zip+'\n');
  console.log(sha, zip);
} finally {
  fs.rmSync(stage,{force:true,recursive:true});
}

