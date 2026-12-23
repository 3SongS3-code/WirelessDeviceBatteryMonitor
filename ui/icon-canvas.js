'use strict';
/**
 * Apple 风格托盘矢量渲染引擎（Skia Canvas 2D）
 * 支持「黑色负型（dark）」与「纯白图标（light）」实时一键切换。
 *
 * 4 套苹果风格预设：
 *   1. squircle_neg — 液面方块（仅 2 格）：苹果圆角方液面 + 视觉居中负型/纯白图标 ★默认
 *   2. squircle_num — 方块 + 数字（4 格）：左格液面方块 + 右格清晰百分比数字
 *   3. iosring      — 苹果电量圆环（仅 2 格）：苹果绿进度环 + 居中鼠标箭头/耳机
 *   4. iosbat       — iOS 状态栏内嵌数字电池（仅 2 格）
 */
(function (root) {
  const APPLE = {
    white:     '#FFFFFF',
    green:     '#30D158',
    yellow:    '#FFD60A',
    red:       '#FF453A',
    baseGray:  '#48484A',
    stale:     '#8E8E93',
    offline:   '#58585C',
    track:     'rgba(255, 255, 255, 0.22)',
    batBorder: 'rgba(255, 255, 255, 0.55)',
  };

  function resolveState(dev) {
    if (!dev) return { kind: 'offline', ring: APPLE.offline, fg: APPLE.offline, fill: APPLE.offline };
    if (dev.stale) return { kind: 'stale', ring: APPLE.stale, fg: APPLE.stale, fill: APPLE.stale };
    if (!dev.online) return { kind: 'offline', ring: APPLE.offline, fg: APPLE.offline, fill: APPLE.offline };
    if (dev.charging) return { kind: 'charging', ring: APPLE.green, fg: APPLE.green, fill: APPLE.green };
    if (dev.percent <= 0) return { kind: 'low', ring: APPLE.baseGray, fg: APPLE.red, fill: APPLE.baseGray };
    if (dev.percent <= 15) return { kind: 'low', ring: APPLE.red, fg: APPLE.red, fill: APPLE.red };
    if (dev.percent <= 25) return { kind: 'warn', ring: APPLE.yellow, fg: APPLE.yellow, fill: APPLE.yellow };
    return { kind: 'normal', ring: APPLE.green, fg: APPLE.white, fill: APPLE.green };
  }

  function rr(ctx, x, y, w, h, r) {
    const a = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + a, y);
    ctx.arcTo(x + w, y, x + w, y + h, a);
    ctx.arcTo(x + w, y + h, x, y + h, a);
    ctx.arcTo(x, y + h, x, y, a);
    ctx.arcTo(x, y, x + w, y, a);
    ctx.closePath();
  }

  /** 视觉重心校准后的斜向鼠标指针箭头（按面积重心 x=6.35, y=7.95 居中） */
  function drawOpticArrow(ctx, mode, color, scale = 0.78) {
    ctx.save();
    if (mode === 'cutout') ctx.globalCompositeOperation = 'destination-out';
    ctx.translate(8.0, 8.0);
    ctx.scale(scale, scale);
    ctx.translate(-6.35, -7.95);
    ctx.beginPath();
    ctx.moveTo(2.9, 1.4);
    ctx.lineTo(2.9, 13.0);
    ctx.lineTo(6.1, 10.1);
    ctx.lineTo(8.3, 14.6);
    ctx.lineTo(10.3, 13.6);
    ctx.lineTo(8.1, 9.2);
    ctx.lineTo(12.2, 9.2);
    ctx.closePath();
    if (mode === 'fill') {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
      ctx.shadowBlur = 1.2;
      ctx.shadowOffsetY = 0.4;
      ctx.fillStyle = color;
    } else {
      ctx.fillStyle = '#000000';
    }
    ctx.fill();
    ctx.restore();
  }

  /** 视觉居中的苹果风头戴耳机 */
  function drawOpticHeadset(ctx, mode, color, scale = 0.78) {
    ctx.save();
    if (mode === 'cutout') ctx.globalCompositeOperation = 'destination-out';
    ctx.translate(8.0, 8.0);
    ctx.scale(scale, scale);
    ctx.translate(-8.0, -8.2);
    const ink = mode === 'cutout' ? '#000000' : color;
    if (mode === 'fill') {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.24)';
      ctx.shadowBlur = 1.2;
      ctx.shadowOffsetY = 0.4;
    }

    ctx.beginPath();
    ctx.arc(8, 8.1, 5.2, Math.PI * 1.03, Math.PI * -0.03, false);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.85;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.fillStyle = ink;
    ctx.save(); ctx.translate(3.4, 10.4); ctx.rotate(-0.18); rr(ctx, -1.75, -2.75, 3.5, 5.5, 1.5); ctx.fill(); ctx.restore();
    ctx.save(); ctx.translate(12.6, 10.4); ctx.rotate(0.18); rr(ctx, -1.75, -2.75, 3.5, 5.5, 1.5); ctx.fill(); ctx.restore();
    ctx.restore();
  }

  function drawBoltBadge(ctx) {
    ctx.save();
    ctx.translate(13.3, 2.7);
    ctx.beginPath(); ctx.arc(0, 0, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = '#141519'; ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0.4, -1.9); ctx.lineTo(-1.3, 0.2); ctx.lineTo(-0.1, 0.2);
    ctx.lineTo(-0.4, 1.9); ctx.lineTo(1.3, -0.2); ctx.lineTo(0.1, -0.2);
    ctx.closePath();
    ctx.fillStyle = '#FFD60A'; ctx.fill();
    ctx.restore();
  }

  function drawAppleNum(ctx, text, color, opts = {}) {
    const len = text.length;
    const {
      cy = 8.4,
      size = len >= 3 ? 10.0 : len === 1 ? 12.6 : 12.2,
      sx = len >= 3 ? 0.80 : 0.96,
      weight = 700,
      stroke = 'rgba(0, 0, 0, 0.55)',
    } = opts;
    ctx.save();
    ctx.translate(8, cy);
    ctx.scale(sx, 1.02);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${weight} ${size}px "Segoe UI Variable Display", "Bahnschrift", "Segoe UI", sans-serif`;
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = 'round';
      ctx.strokeText(text, 0, 0);
    }
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  /** 方案 1：苹果圆角方液面（支持 ink = 'dark' 黑色负型 / 'light' 纯白图标） */
  function drawSquircleSlot(ctx, dev, st, ink) {
    const hasVal = !!(dev && (dev.online || dev.stale));
    const pct = hasVal ? Math.max(0, Math.min(100, dev.percent)) : 0;

    ctx.save();
    rr(ctx, 0.6, 0.6, 14.8, 14.8, 4.2);
    ctx.clip();

    ctx.fillStyle = hasVal ? APPLE.baseGray : '#3E3E42';
    ctx.fillRect(0, 0, 16, 16);

    if (hasVal && pct > 0) {
      const h = (14.8 * pct) / 100;
      ctx.fillStyle = st.fill;
      ctx.fillRect(0, 15.4 - h, 16, h + 1);
    }
    ctx.restore();

    const mode = ink === 'light' ? 'fill' : 'cutout';
    if (dev && dev.id === 'headset') {
      drawOpticHeadset(ctx, mode, APPLE.white, 0.78);
    } else {
      drawOpticArrow(ctx, mode, APPLE.white, 0.78);
    }

    if (dev && dev.online && dev.charging) {
      drawBoltBadge(ctx);
    }
  }

  /** 方案 3：苹果电量圆环（light = 透明底+纯白图标；dark = 浅雾底+黑色图标） */
  function drawIosRingSlot(ctx, dev, st, ink) {
    const hasVal = !!(dev && (dev.online || dev.stale));
    const pct = hasVal ? Math.max(0, Math.min(100, dev.percent)) : 0;
    const cx = 8, cy = 8, r = 6.45;

    ctx.save();
    if (ink === 'dark') {
      ctx.beginPath();
      ctx.arc(cx, cy, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = hasVal ? 'rgba(245, 245, 247, 0.90)' : 'rgba(142, 142, 147, 0.45)';
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = APPLE.track;
    ctx.lineWidth = 2.05;
    ctx.stroke();

    if (hasVal && pct > 0) {
      const start = -Math.PI / 2;
      const end = start + (Math.PI * 2 * Math.max(pct, 4)) / 100;
      ctx.beginPath();
      ctx.arc(cx, cy, r, start, end, false);
      ctx.strokeStyle = st.ring;
      ctx.lineWidth = 2.1;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.restore();

    const iconCol = ink === 'dark' ? '#141416' : (hasVal ? APPLE.white : APPLE.offline);
    if (dev && dev.id === 'headset') {
      drawOpticHeadset(ctx, 'fill', iconCol, 0.56);
    } else {
      drawOpticArrow(ctx, 'fill', iconCol, 0.56);
    }

    if (dev && dev.online && dev.charging) {
      drawBoltBadge(ctx);
    }
  }

  /** 方案 4：iOS 状态栏内嵌数字电池（支持黑白文字对比） */
  function drawIosBatSlot(ctx, dev, st, ink) {
    const hasVal = !!(dev && (dev.online || dev.stale));
    const pct = hasVal ? Math.max(0, Math.min(100, dev.percent)) : 0;
    const text = hasVal ? String(pct) : '--';
    const isChg = !!(dev && dev.online && dev.charging);

    const bx = 0.6, by = 2.7, bw = 13.4, bh = 10.6;
    ctx.save();
    rr(ctx, bx, by, bw, bh, 2.8);
    ctx.fillStyle = ink === 'dark' ? 'rgba(245, 245, 247, 0.88)' : 'rgba(255, 255, 255, 0.14)';
    ctx.fill();
    ctx.strokeStyle = isChg ? 'rgba(48, 209, 88, 0.85)' : (st.kind === 'low' ? 'rgba(255, 69, 58, 0.85)' : APPLE.batBorder);
    ctx.lineWidth = 1.05;
    ctx.stroke();

    rr(ctx, bx + bw + 0.5, 6.2, 1.3, 3.6, 0.6);
    ctx.fillStyle = isChg ? 'rgba(48, 209, 88, 0.85)' : APPLE.batBorder;
    ctx.fill();

    if (hasVal && pct > 0) {
      const pad = 1.2;
      const fillW = Math.max(2.0, ((bw - pad * 2) * pct) / 100);
      rr(ctx, bx + pad, by + pad, fillW, bh - pad * 2, 1.6);
      if (isChg) ctx.fillStyle = 'rgba(48, 209, 88, 0.88)';
      else if (st.kind === 'low') ctx.fillStyle = 'rgba(255, 69, 58, 0.88)';
      else if (st.kind === 'warn') ctx.fillStyle = 'rgba(255, 214, 10, 0.82)';
      else ctx.fillStyle = ink === 'dark' ? 'rgba(48, 209, 88, 0.85)' : 'rgba(48, 209, 88, 0.56)';
      ctx.fill();
    }
    ctx.restore();

    drawAppleNum(ctx, text, ink === 'dark' ? '#141416' : '#FFFFFF', {
      cy: 8.3,
      size: text.length >= 3 ? 7.8 : 9.6,
      sx: text.length >= 3 ? 0.78 : 0.92,
      stroke: ink === 'dark' ? null : 'rgba(0, 0, 0, 0.72)',
    });
  }

  function drawTrayIcon(ctx, size, spec, dev) {
    ctx.save();
    ctx.clearRect(0, 0, size, size);
    const s = size / 16;
    ctx.scale(s, s);

    const st = resolveState(dev);
    const ink = spec.ink === 'light' ? 'light' : 'dark';
    const hasVal = !!(dev && (dev.online || dev.stale));
    const text = hasVal ? String(dev.percent) : '--';

    if (spec.style === 'squircle_neg') {
      drawSquircleSlot(ctx, dev, st, ink);
    } else if (spec.style === 'squircle_num') {
      if (spec.kind === 'sq') drawSquircleSlot(ctx, dev, st, ink);
      else drawAppleNum(ctx, text, st.fg);
    } else if (spec.style === 'iosring') {
      drawIosRingSlot(ctx, dev, st, ink);
    } else if (spec.style === 'iosbat') {
      drawIosBatSlot(ctx, dev, st, ink);
    } else {
      drawSquircleSlot(ctx, dev, st, ink);
    }

    ctx.restore();
  }

  function renderToDataURL(size, spec, dev) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    drawTrayIcon(ctx, size, spec, dev);
    return canvas.toDataURL('image/png');
  }

  root.IconCanvas = {
    APPLE,
    resolveState,
    drawTrayIcon,
    renderToDataURL,
  };
})(typeof window !== 'undefined' ? window : globalThis);
