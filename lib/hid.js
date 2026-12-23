'use strict';
/**
 * 硬件通信层：通过厂商私有 HID 协议直接读取 2.4G 无线设备电量与充电状态。
 * 支持设备：
 *   1. Razer DeathAdder V3 Pro（接收器 VID 0x1532, PID 0x00C3, MI_00）
 *   2. HyperX Cloud III Wireless（接收器 VID 0x03F0, PID 0x05B7, usagePage 0xFF13）
 */
const HID = require('node-hid');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DBG = !!process.env.BW_HID_DEBUG;
const dbg = (...args) => {
  if (DBG) console.log(new Date().toISOString().slice(11, 23), '[hid]', ...args);
};

/* ------------------------------------------------------------------ *
 * Razer DeathAdder V3 Pro
 * ------------------------------------------------------------------ */
const RAZER_VID = 0x1532;
const RAZER_PID = 0x00c3;

let razerDev = null;
let razerTxn = 0x10;

function closeRazer() {
  try { if (razerDev) razerDev.close(); } catch { /* ignore */ }
  razerDev = null;
}

function findRazerPath() {
  const d = HID.devices().find(
    (x) => x.vendorId === RAZER_VID && x.productId === RAZER_PID && /MI_00#/i.test(x.path)
  );
  return d ? d.path : null;
}

function openRazer() {
  const p = findRazerPath();
  if (!p) return false;
  try {
    razerDev = new HID.HID(p);
    dbg('Razer 已连接');
    return true;
  } catch (e) {
    dbg('Razer 打开失败:', e.message);
    razerDev = null;
    return false;
  }
}

function razerFrame(cls, id, args, txn) {
  const r = Buffer.alloc(90);
  r[0] = 0x00;
  r[1] = txn & 0xff;
  r[5] = args.length;
  r[6] = cls;
  r[7] = id;
  args.forEach((v, i) => { r[8 + i] = v; });
  let crc = 0;
  for (let i = 2; i < 88; i++) crc ^= r[i];
  r[88] = crc;
  return r;
}

async function razerQuery(cls, id, args) {
  if (!razerDev && !openRazer()) return null;
  const frame = Array.from(razerFrame(cls, id, args, razerTxn++));
  try {
    razerDev.sendFeatureReport([0x00, ...frame]);
  } catch (e) {
    dbg('Razer sendFeatureReport 失败:', e.message);
    closeRazer();
    return null;
  }
  for (let k = 0; k < 20; k++) {
    await sleep(8);
    let res;
    try {
      res = razerDev.getFeatureReport(0x00, 91);
    } catch (e) {
      dbg('Razer getFeatureReport 失败:', e.message);
      closeRazer();
      return null;
    }
    if (!res || res.length < 11) return null;
    if (res[1] !== 0x01) {
      return { status: res[1], args: Array.from(res.slice(9, 25)) };
    }
  }
  return null;
}

async function readRazer() {
  const present = !!findRazerPath();
  let bat = await razerQuery(0x07, 0x80, [0x00, 0x00]);
  if (!bat || bat.status !== 0x02) {
    closeRazer();
    await sleep(60);
    bat = await razerQuery(0x07, 0x80, [0x00, 0x00]);
  }
  if (!bat || bat.status !== 0x02) return { online: false, present };

  const percent = Math.max(0, Math.min(100, Math.round((bat.args[1] * 100) / 255)));
  let charging = false;
  const ch = await razerQuery(0x07, 0x84, [0x00]);
  if (ch && ch.status === 0x02) charging = ch.args[1] === 1;
  if (percent === 0 && !charging) return { online: false, present, uncertain: true };
  return { online: true, percent, charging, present: true };
}

/* ------------------------------------------------------------------ *
 * HyperX Cloud III Wireless
 * ------------------------------------------------------------------ */
const HX_VID = 0x03f0;
const HX_PID = 0x05b7;

let hxDev = null;

function closeHx() {
  try { if (hxDev) hxDev.close(); } catch { /* ignore */ }
  hxDev = null;
}

function findHxPath() {
  const d = HID.devices().find(
    (x) => x.vendorId === HX_VID && x.productId === HX_PID && x.usagePage === 0xff13
  );
  return d ? d.path : null;
}

function openHx() {
  const p = findHxPath();
  if (!p) return false;
  try {
    hxDev = new HID.HID(p);
    const handle = hxDev;
    handle.on('error', () => {
      if (hxDev === handle) closeHx();
    });
    dbg('HyperX 已连接');
    return true;
  } catch (e) {
    dbg('HyperX 打开失败:', e.message);
    hxDev = null;
    return false;
  }
}

function hxRequest(cmd, waitMs = 700) {
  return new Promise((resolve) => {
    if (!hxDev && !openHx()) return resolve(null);
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (hxDev) hxDev.removeListener('data', onData);
      resolve(val);
    };
    const onData = (buf) => {
      if (buf.length > 4 && buf[0] === 0x66 && buf[1] === cmd) finish(Buffer.from(buf));
    };
    const timer = setTimeout(() => finish(null), waitMs);
    hxDev.on('data', onData);
    const out = new Array(62).fill(0);
    out[0] = 0x66;
    out[1] = cmd;
    try {
      hxDev.write(out);
    } catch {
      closeHx();
      finish(null);
    }
  });
}

async function readHyperX() {
  const present = !!findHxPath();
  const rep = await hxRequest(0x89);
  if (!rep) { closeHx(); return { online: false, present }; }

  const percent = rep[4];
  if (!Number.isFinite(percent) || percent > 100) return { online: false, present };

  let charging = false;
  const ch = await hxRequest(0x8a, 400);
  if (ch) charging = ch[2] === 1;

  // HyperX Cloud III 关机但接收器在线时，经常返回 percent=0 且 charging=false
  if (percent === 0 && !charging) return { online: false, present, uncertain: true };
  if (DBG) dbg('HyperX raw:', Array.from(rep.slice(0, 8)));

  return { online: true, percent, charging, present: true };
}

/* ------------------------------------------------------------------ */

async function readAll() {
  const [mouse, headset] = await Promise.all([
    readRazer().catch(() => ({ online: false, present: false })),
    readHyperX().catch(() => ({ online: false, present: false })),
  ]);
  return {
    ts: Date.now(),
    devices: [
      {
        id: 'mouse',
        icon: 'mouse',
        label: '雷蛇鼠标',
        shortLabel: '鼠标',
        model: 'Razer DeathAdder V3 Pro',
        ...mouse,
      },
      {
        id: 'headset',
        icon: 'headset',
        label: '极度未知耳机',
        shortLabel: '耳机',
        model: 'HyperX Cloud III Wireless',
        ...headset,
      },
    ],
  };
}

function closeAll() {
  closeRazer();
  closeHx();
}

module.exports = { readAll, readRazer, readHyperX, closeAll };

