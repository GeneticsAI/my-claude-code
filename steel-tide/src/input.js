// 鼠标与键盘：框选/点选、Shift 追加、Ctrl+数字编组、右键指令、建筑放置、镜头滚动
(function () {
  'use strict';
  const ST = window.ST = window.ST || {};
  const L = () => ST.LAYOUT;
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

  const I = ST.Input = {
    mouse: { x: 640, y: 360, wx: 0, wy: 0, inside: false, down: false, dragging: false, sx: 0, sy: 0, swx: 0, swy: 0 },
    keys: new Set(), placing: null, lastClick: { t: 0, id: 0 }, lastGroupKey: { k: null, t: 0 }, settings: null,
    hover: null, cursor: 'arrow', placeCheck: null
  };

  I.init = function (canvas) {
    I.canvas = canvas;
    const toCanvas = (e) => {
      const r = canvas.getBoundingClientRect();
      return { x: (e.clientX - r.left) * (ST.LAYOUT.W / r.width), y: (e.clientY - r.top) * (ST.LAYOUT.H / r.height) };
    };
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('mousedown', (e) => {
      ST.Audio.init();
      const p = toCanvas(e); I.setMouse(p);
      const g = ST.game; if (!g || g.state !== 'playing' || g.paused) return;
      let button = e.button;
      if (isMac && button === 0 && e.ctrlKey) button = 2; // Mac 单键鼠标：Ctrl+点击 = 右键
      if (ST.UI.handleMouseDown(p.x, p.y, button, e)) return;
      if (!I.inViewport(p.x, p.y)) return;
      if (button === 0) {
        I.mouse.down = true; I.mouse.dragging = false;
        I.mouse.sx = p.x; I.mouse.sy = p.y; I.mouse.swx = I.mouse.wx; I.mouse.swy = I.mouse.wy;
      } else if (button === 2) {
        I.rightClick(g, I.mouse.wx, I.mouse.wy, e.altKey);
      }
    });
    window.addEventListener('mousemove', (e) => {
      const p = toCanvas(e); I.setMouse(p);
      const r = canvas.getBoundingClientRect();
      I.mouse.inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (I.mouse.down && Math.hypot(p.x - I.mouse.sx, p.y - I.mouse.sy) > 6) I.mouse.dragging = true;
      ST.UI.handleMouseMove(p.x, p.y);
    });
    document.addEventListener('mouseleave', () => { I.mouse.inside = false; });
    window.addEventListener('mouseup', (e) => {
      const p = toCanvas(e); I.setMouse(p);
      ST.UI.handleMouseUp(p.x, p.y, e.button);
      if (e.button !== 0 || !I.mouse.down) return;
      I.mouse.down = false;
      const g = ST.game; if (!g || g.state !== 'playing') { I.mouse.dragging = false; return; }
      if (I.placing) { I.tryPlace(g); I.mouse.dragging = false; return; }
      if (I.mouse.dragging) I.boxSelect(g, e.shiftKey);
      else I.clickSelect(g, I.mouse.wx, I.mouse.wy, e.shiftKey);
      I.mouse.dragging = false;
    });
    canvas.addEventListener('wheel', (e) => {
      const g = ST.game; if (!g) return;
      e.preventDefault();
      const p = toCanvas(e);
      if (ST.UI.handleWheel(p.x, p.y, e.deltaY)) return;
      g.cam.x += e.deltaX; g.cam.y += e.deltaY; g.clampCam();
    }, { passive: false });
    window.addEventListener('keydown', (e) => I.keyDown(e));
    window.addEventListener('keyup', (e) => I.keys.delete(e.code));
    window.addEventListener('blur', () => I.keys.clear());
  };
  I.setMouse = function (p) {
    I.mouse.x = p.x; I.mouse.y = p.y;
    const g = ST.game; if (!g) return;
    I.mouse.wx = p.x - L().vx + g.cam.x; I.mouse.wy = p.y - L().vy + g.cam.y;
  };
  I.inViewport = (x, y) => x >= L().vx && x < L().vx + L().vw && y >= L().vy && y < L().vy + L().vh;

  // ---------- 镜头 ----------
  I.update = function (dt, g) {
    if (g.state !== 'playing') return;
    const sp = ST.data.config.scrollSpeed * dt;
    let dx = 0, dy = 0;
    const k = I.keys;
    if (!k.has('ControlLeft') && !k.has('ControlRight') && !k.has('MetaLeft') && !k.has('MetaRight')) {
      if (k.has('KeyA') || k.has('ArrowLeft')) dx -= sp;
      if (k.has('KeyD') || k.has('ArrowRight')) dx += sp;
      if (k.has('KeyW') || k.has('ArrowUp')) dy -= sp;
      if (k.has('KeyS') || k.has('ArrowDown')) dy += sp;
    }
    const s = ST.UI.settings;
    if (s.edgeScroll && I.mouse.inside && !I.mouse.down) {
      const m = ST.data.config.edgeScrollMargin;
      if (I.mouse.x < m) dx -= sp; if (I.mouse.x > L().W - m) dx += sp;
      if (I.mouse.y < m) dy -= sp; if (I.mouse.y > L().H - m) dy += sp;
    }
    if (dx || dy) { g.cam.x += dx; g.cam.y += dy; g.clampCam(); I.setMouse(I.mouse); }
    I.updateHover(g);
  };

  // ---------- 拾取 ----------
  I.entityAt = function (g, wx, wy) {
    let best = null, bd = Infinity;
    for (const u of g.units) {
      if (!u.alive) continue;
      if (u.owner !== g.human && !g.isAlly(g.human, u.owner) && !g.fog.isVisiblePx(u.x, u.y)) continue;
      const d = Math.hypot(u.x - wx, u.y - u.z - wy);
      if (d < u.radius + 5 && d < bd) { bd = d; best = u; }
    }
    if (best) return best;
    for (const b of g.buildings) {
      if (!b.alive || !g.fog.entityVisible(b)) continue;
      if (wx >= b.tx * ST.TS && wx < (b.tx + b.w) * ST.TS && wy >= b.ty * ST.TS && wy < (b.ty + b.h) * ST.TS) return b;
    }
    for (const r of g.ruins) {
      if (!r.exists || !g.fog.isExplored(r.tx, r.ty)) continue;
      if (wx >= r.tx * ST.TS && wx < (r.tx + r.w) * ST.TS && wy >= r.ty * ST.TS && wy < (r.ty + r.h) * ST.TS) return r;
    }
    return null;
  };
  I.setSelection = function (g, list, add) {
    if (!add) for (const e of g.selection) e.selected = false;
    const sel = add ? g.selection.slice() : [];
    for (const e of list) if (!sel.includes(e)) sel.push(e);
    for (const e of sel) e.selected = true;
    g.selection = sel;
    if (list.length) {
      const e = list[0];
      if (e.kind === 'building') ST.Audio.sfx('select_building');
      else if (e.owner === g.human) ST.Audio.sfx('select_' + e.category);
    }
  };
  I.boxSelect = function (g, add) {
    const x0 = Math.min(I.mouse.swx, I.mouse.wx), x1 = Math.max(I.mouse.swx, I.mouse.wx);
    const y0 = Math.min(I.mouse.swy, I.mouse.wy), y1 = Math.max(I.mouse.swy, I.mouse.wy);
    const list = g.units.filter((u) => u.alive && u.owner === g.human && u.x >= x0 - u.radius && u.x <= x1 + u.radius && u.y - u.z >= y0 - u.radius && u.y - u.z <= y1 + u.radius);
    // 若框中同时有战斗单位与工程师/采矿机，优先战斗单位
    const combat = list.filter((u) => u.weapon);
    I.setSelection(g, combat.length && combat.length < list.length ? combat : list, add);
  };
  I.clickSelect = function (g, wx, wy, add) {
    const e = I.entityAt(g, wx, wy);
    const now = performance.now();
    if (!e || e.kind === 'ruin') { if (!add) I.setSelection(g, [], false); return; }
    if (e.kind === 'unit' && e.owner === g.human && I.lastClick.id === e.id && now - I.lastClick.t < 350) {
      // 双击：选中屏幕内同类单位
      const same = g.units.filter((u) => u.alive && u.owner === g.human && u.type === e.type && g.isOnScreen(u.x, u.y));
      I.setSelection(g, same, add);
    } else if (add && e.kind === 'unit' && e.owner === g.human) {
      if (e.selected) { e.selected = false; g.selection = g.selection.filter((x) => x !== e); }
      else if (g.selection.every((x) => x.kind === 'unit' && x.owner === g.human)) I.setSelection(g, [e], true);
      else I.setSelection(g, [e], false);
    } else I.setSelection(g, [e], false);
    I.lastClick = { t: now, id: e.id };
  };

  // ---------- 指令 ----------
  I.myUnits = (g) => g.selection.filter((e) => e.kind === 'unit' && e.owner === g.human && e.alive);
  I.rightClick = function (g, wx, wy, alt) {
    if (I.placing) { I.placing = null; return; }
    const units = I.myUnits(g);
    if (units.length) { I.issueCommand(g, units, wx, wy, alt); return; }
    const blds = g.selection.filter((e) => e.kind === 'building' && e.owner === g.human);
    if (blds.length) {
      for (const b of blds) b.rally = { x: wx, y: wy };
      g.markers.push({ x: wx, y: wy, t: 0.6, color: 'rgba(125,255,160,A)' });
      ST.Audio.sfx('click');
    }
  };
  I.issueCommand = function (g, units, wx, wy, attackMove) {
    const t = I.entityAt(g, wx, wy);
    const map = g.map;
    const tx = Math.floor(wx / ST.TS), ty = Math.floor(wy / ST.TS);
    let rest = units.slice();
    if (t && t.kind !== 'ruin' && g.isEnemy(g.human, t.owner)) {
      rest = rest.filter((u) => !u.commandAttack(g, t));
      g.markers.push({ x: wx, y: wy, t: 0.6, color: 'rgba(255,90,70,A)' });
      ST.Audio.sfx('attack_ack');
      if (!rest.length) return;
    } else if (t && (t.kind === 'building' || t.kind === 'ruin') && t.owner === g.human) {
      const needsRepair = t.kind === 'ruin' || t.hp < t.maxHp;
      if (needsRepair) {
        const reps = rest.filter((u) => u.def.canRepair);
        reps.forEach((u) => u.commandRepair(g, t));
        rest = rest.filter((u) => !u.def.canRepair);
      }
      if (t.kind === 'building' && t.type === 'refinery') {
        const hv = rest.filter((u) => u.def.canHarvest);
        hv.forEach((u) => { u.commandHarvest(g, null); u.hs = u.carry > 0 ? 'toRefinery' : 'toOre'; u.path = null; });
        rest = rest.filter((u) => !u.def.canHarvest);
      }
      if (!rest.length) { ST.Audio.sfx('ack'); return; }
    }
    if (map.inBounds(tx, ty) && map.ore[map.idx(tx, ty)] > 0 && g.fog.isExplored(tx, ty)) {
      const hv = rest.filter((u) => u.def.canHarvest);
      hv.forEach((u) => u.commandHarvest(g, map.idx(tx, ty)));
      rest = rest.filter((u) => !u.def.canHarvest);
      if (hv.length) g.markers.push({ x: wx, y: wy, t: 0.6, color: 'rgba(80,255,240,A)' });
    }
    if (rest.length) {
      I.formationMove(g, rest, wx, wy, attackMove);
      g.markers.push({ x: wx, y: wy, t: 0.6, color: attackMove ? 'rgba(255,170,60,A)' : 'rgba(125,255,160,A)' });
    }
    ST.Audio.sfx('ack');
  };
  I.formationMove = function (g, units, wx, wy, attackMove) {
    if (units.length === 1) { units[0].commandMove(g, wx, wy, attackMove); return; }
    const map = g.map, tx = Math.floor(wx / ST.TS), ty = Math.floor(wy / ST.TS);
    const air = units.filter((u) => u.isAir), ground = units.filter((u) => !u.isAir);
    air.forEach((u, i) => u.commandMove(g, wx + (i % 3 - 1) * 24, wy + ((i / 3 | 0) - 1) * 24, attackMove));
    // 收集目标附近的可通行格（螺旋）
    const slots = [];
    const start = map.nearestPassable(tx, ty, 10); if (!start) return;
    const seen = new Set([start[1] * map.w + start[0]]); const qu = [start];
    while (qu.length && slots.length < ground.length * 1.2 + 2) {
      const [x, y] = qu.shift(); slots.push([x, y]);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, k = ny * map.w + nx;
        if (!seen.has(k) && map.passable(nx, ny)) { seen.add(k); qu.push([nx, ny]); }
      }
    }
    // 大单位占一格，步兵两个一格
    const used = new Map();
    const sorted = ground.slice().sort((a, b) => Math.hypot(a.x - wx, a.y - wy) - Math.hypot(b.x - wx, b.y - wy));
    for (const u of sorted) {
      let best = null, bd = Infinity;
      for (const s of slots) {
        const k = s[1] * map.w + s[0], cap = u.category === 'infantry' ? 2 : 1;
        if ((used.get(k) || 0) >= cap) continue;
        const d = Math.hypot((s[0] + 0.5) * ST.TS - wx, (s[1] + 0.5) * ST.TS - wy) * 2 + Math.hypot((s[0] + 0.5) * ST.TS - u.x, (s[1] + 0.5) * ST.TS - u.y) * 0.15;
        if (d < bd) { bd = d; best = s; }
      }
      if (!best) best = start;
      const k = best[1] * map.w + best[0]; const n = used.get(k) || 0; used.set(k, n + 1);
      const off = u.category === 'infantry' ? (n ? 7 : -7) : 0;
      u.commandMove(g, (best[0] + 0.5) * ST.TS + off, (best[1] + 0.5) * ST.TS + off * 0.5, attackMove);
    }
  };
  I.tryPlace = function (g) {
    const type = I.placing; if (!type) return;
    const def = ST.data.buildings[type];
    const tx = Math.floor(I.mouse.wx / ST.TS - def.w / 2 + 0.5), ty = Math.floor(I.mouse.wy / ST.TS - def.h / 2 + 0.5);
    if (ST.Economy.placeReady(g, g.human, tx, ty)) I.placing = null;
  };
  I.startPlacing = function (type) { I.placing = type; };

  // ---------- 键盘 ----------
  I.keyDown = function (e) {
    const g = ST.game;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    I.keys.add(e.code);
    if (!g) return;
    if (e.code === 'Escape') {
      if (I.placing) { I.placing = null; return; }
      if (g.state === 'playing') ST.UI.togglePause(); return;
    }
    if (e.code === 'KeyP') { if (g.state === 'playing') ST.UI.togglePause(); return; }
    if (g.state !== 'playing' || g.paused) return;
    const mod = e.ctrlKey || e.metaKey;
    const m = e.code.match(/^Digit(\d)$/);
    if (m) {
      e.preventDefault();
      const n = m[1];
      if (mod) {
        const units = I.myUnits(g);
        for (const u of g.units) if (u.groupNo === n) u.groupNo = null;
        g.groups[n] = units; units.forEach((u) => (u.groupNo = n));
        g.notify(g.human, '编组 ' + n + '：' + units.length + ' 个单位');
      } else {
        const grp = (g.groups[n] || []).filter((u) => u.alive);
        if (!grp.length) return;
        const now = performance.now();
        if (I.lastGroupKey.k === n && now - I.lastGroupKey.t < 400) {
          const cx = grp.reduce((s, u) => s + u.x, 0) / grp.length, cy = grp.reduce((s, u) => s + u.y, 0) / grp.length;
          g.centerOn(cx, cy);
        }
        I.lastGroupKey = { k: n, t: now };
        I.setSelection(g, grp, e.shiftKey);
      }
      return;
    }
    if (mod && e.code === 'KeyA') { e.preventDefault(); I.setSelection(g, g.units.filter((u) => u.owner === g.human && u.weapon), false); return; }
    if (e.code === 'KeyX') { for (const u of I.myUnits(g)) u.stop(); ST.Audio.sfx('ack'); return; }
    if (e.code === 'KeyH' || e.code === 'Space') {
      e.preventDefault();
      const cc = g.buildings.find((b) => b.owner === g.human && b.type === 'cc');
      if (cc) g.centerOn(cc.x, cc.y); return;
    }
    if (e.code === 'Tab') { e.preventDefault(); ST.UI.tab = ST.UI.tab === 'building' ? 'unit' : 'building'; return; }
    if (e.code === 'Delete' || e.code === 'Backspace') { ST.UI.sellSelected(g); return; }
    if (e.code === 'F2') { ST.UI.settings.showFps = !ST.UI.settings.showFps; ST.UI.saveSettings(); }
  };

  // ---------- 悬停与光标 ----------
  I.updateHover = function (g) {
    I.cursor = 'arrow'; I.hover = null;
    if (!I.inViewport(I.mouse.x, I.mouse.y)) return;
    if (I.placing) { I.cursor = 'none'; return; }
    const e = I.entityAt(g, I.mouse.wx, I.mouse.wy); I.hover = e;
    const units = I.myUnits(g);
    if (!units.length) { I.cursor = e && e.kind !== 'ruin' ? 'select' : 'arrow'; return; }
    const tx = Math.floor(I.mouse.wx / ST.TS), ty = Math.floor(I.mouse.wy / ST.TS);
    if (e && e.kind !== 'ruin' && g.isEnemy(g.human, e.owner) && units.some((u) => u.weapon && ST.canAttack(u.weapon, e))) I.cursor = 'attack';
    else if (e && e.owner === g.human && (e.kind === 'ruin' || (e.kind === 'building' && e.hp < e.maxHp)) && units.some((u) => u.def.canRepair)) I.cursor = 'repair';
    else if (g.map.inBounds(tx, ty) && g.map.ore[g.map.idx(tx, ty)] > 0 && units.some((u) => u.def.canHarvest)) I.cursor = 'harvest';
    else if (e && e.owner === g.human && e.kind === 'unit') I.cursor = 'select';
    else if (!units.some((u) => u.isAir) && g.fog.isExplored(tx, ty) && !g.map.passable(tx, ty)) I.cursor = 'nogo';
    else I.cursor = I.keys.has('AltLeft') || I.keys.has('AltRight') ? 'attackmove' : 'move';
  };

  // 世界坐标中的绘制：框选、放置预览
  I.renderWorld = function (ctx, g) {
    if (I.mouse.down && I.mouse.dragging && !I.placing) {
      const x0 = Math.min(I.mouse.swx, I.mouse.wx), y0 = Math.min(I.mouse.swy, I.mouse.wy);
      ctx.strokeStyle = 'rgba(125,255,160,0.9)'; ctx.lineWidth = 1; ctx.fillStyle = 'rgba(125,255,160,0.08)';
      ctx.fillRect(x0, y0, Math.abs(I.mouse.wx - I.mouse.swx), Math.abs(I.mouse.wy - I.mouse.swy));
      ctx.strokeRect(x0 + 0.5, y0 + 0.5, Math.abs(I.mouse.wx - I.mouse.swx), Math.abs(I.mouse.wy - I.mouse.swy));
    }
    if (I.placing) {
      const type = I.placing, def = ST.data.buildings[type];
      const tx = Math.floor(I.mouse.wx / ST.TS - def.w / 2 + 0.5), ty = Math.floor(I.mouse.wy / ST.TS - def.h / 2 + 0.5);
      const chk = ST.canPlaceBuilding(g, g.human, type, tx, ty);
      I.placeCheck = chk;
      // 可建范围提示
      ctx.strokeStyle = 'rgba(125,255,160,0.18)'; ctx.lineWidth = 1;
      const R = ST.data.config.buildRadius;
      for (const b of g.buildings) if (b.owner === g.human) ctx.strokeRect((b.tx - R) * ST.TS, (b.ty - R) * ST.TS, (b.w + 2 * R) * ST.TS, (b.h + 2 * R) * ST.TS);
      ctx.globalAlpha = 0.55;
      ST.drawBuilding(ctx, { type, def, faction: g.players[g.human].faction, tx, ty, w: def.w, h: def.h, buildAnim: 1, turretAngle: -1.2, hitFlash: 0, player: null }, g.time, g.players[g.human].color);
      ctx.globalAlpha = 1;
      for (let y = ty; y < ty + def.h; y++) for (let x = tx; x < tx + def.w; x++) {
        const okTile = g.map.buildable(x, y) && g.fog.isExplored(x, y);
        ctx.fillStyle = chk.ok ? 'rgba(60,255,120,0.35)' : okTile ? 'rgba(255,170,60,0.35)' : 'rgba(255,50,50,0.45)';
        ctx.fillRect(x * ST.TS + 1, y * ST.TS + 1, ST.TS - 2, ST.TS - 2);
      }
      ctx.strokeStyle = chk.ok ? '#3cff78' : '#ff4040'; ctx.lineWidth = 2; ctx.strokeRect(tx * ST.TS, ty * ST.TS, def.w * ST.TS, def.h * ST.TS);
      if (!chk.ok) { ctx.fillStyle = '#ff8080'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(chk.reason, (tx + def.w / 2) * ST.TS, ty * ST.TS - 8); }
    }
  };
})();
