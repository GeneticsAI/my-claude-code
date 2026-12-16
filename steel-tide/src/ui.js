// 界面：顶部资源/电力/任务栏、左侧小地图与信息面板、右侧建造栏、DOM 菜单
(function () {
  'use strict';
  const ST = window.ST = window.ST || {};
  const L = () => ST.LAYOUT;
  const MM = { x: 8, y: 42, s: 180 };
  const SB = { x: 0, y: 0, w: 0 }; // 侧栏，在 init 中计算
  const BTN_W = 94, BTN_H = 70, BTN_GAP = 6;

  const UI = ST.UI = {
    tab: 'building', icons: {}, hoverBtn: null, scroll: 0, minimapDrag: false,
    settings: Object.assign({ edgeScroll: true, showFps: true, difficulty: 'normal' }, JSON.parse(localStorage.getItem('steeltide.settings') || '{}'))
  };
  UI.saveSettings = () => localStorage.setItem('steeltide.settings', JSON.stringify(UI.settings));

  UI.init = function () {
    SB.x = L().W - L().right; SB.w = L().right;
    UI.root = document.getElementById('overlay');
    UI.fit(); window.addEventListener('resize', UI.fit);
    UI.showMain();
  };
  UI.fit = function () {
    const wrap = document.getElementById('wrap');
    const s = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
    wrap.style.transform = 'translate(-50%,-50%) scale(' + s + ')';
  };

  // ---------- 图标缓存 ----------
  UI.icon = function (kind, type, faction) {
    const key = kind + ':' + type + ':' + faction;
    if (!UI.icons[key]) {
      if (kind === 'building') UI.icons[key] = ST.makeBuildingIcon(type, faction, 0);
      else if (kind === 'unit') UI.icons[key] = ST.makeUnitIcon(type, 0);
      else {
        const cv = document.createElement('canvas'); cv.width = 64; cv.height = 40; const g = cv.getContext('2d');
        const pal = ST.PALETTE[faction];
        g.fillStyle = pal.dark; g.beginPath(); g.moveTo(32, 4); g.lineTo(52, 12); g.lineTo(48, 30); g.lineTo(32, 38); g.lineTo(16, 30); g.lineTo(12, 12); g.closePath(); g.fill();
        g.strokeStyle = pal.glow; g.lineWidth = 2; g.stroke();
        g.fillStyle = pal.glow; g.font = 'bold 18px sans-serif'; g.textAlign = 'center'; g.fillText('▲', 32, 28);
        UI.icons[key] = cv;
      }
    }
    return UI.icons[key];
  };

  // ---------- 侧栏项目 ----------
  UI.items = function (g) {
    const f = g.players[g.human].faction;
    if (UI.tab === 'building') return ST.data.buildOrder.map((t) => ({ kind: 'building', type: t }));
    const list = [];
    for (const k in ST.data.units) if (ST.data.units[k].faction === f) list.push({ kind: 'unit', type: k });
    for (const k in ST.data.upgrades) if (ST.data.upgrades[k].faction === f) list.push({ kind: 'upgrade', type: k });
    return list;
  };
  UI.btnRect = function (i) {
    const col = i % 2, row = (i / 2) | 0;
    return { x: SB.x + 7 + col * (BTN_W + BTN_GAP), y: L().top + 44 + row * (BTN_H + BTN_GAP) - UI.scroll, w: BTN_W, h: BTN_H };
  };

  // ---------- 渲染 ----------
  UI.render = function (ctx, g, time) {
    const W = L().W, H = L().H, me = g.players[g.human];
    // 顶栏
    const grd = ctx.createLinearGradient(0, 0, 0, L().top); grd.addColorStop(0, '#1d252d'); grd.addColorStop(1, '#10161c');
    ctx.fillStyle = grd; ctx.fillRect(0, 0, W, L().top);
    ctx.fillStyle = '#3a4a58'; ctx.fillRect(0, L().top - 1, W, 1);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.font = 'bold 15px sans-serif'; ctx.fillStyle = '#5ff2e6';
    ctx.fillText('◆ 晶矿 ' + Math.floor(me.credits), 12, 17);
    // 电力条
    const px = 150, pw = 150;
    ctx.fillStyle = '#9aa8b4'; ctx.font = '12px sans-serif'; ctx.fillText('电力', px, 17);
    ctx.fillStyle = '#0b0f13'; ctx.fillRect(px + 32, 10, pw, 14);
    const cap = Math.max(me.powerProd, me.powerUse, 1);
    ctx.fillStyle = me.lowPower ? '#e0483a' : '#3fcf6a'; ctx.fillRect(px + 32, 10, pw * Math.min(me.powerUse, cap) / cap, 14);
    ctx.strokeStyle = '#ffd34d'; ctx.beginPath(); ctx.moveTo(px + 32 + pw * me.powerProd / cap, 8); ctx.lineTo(px + 32 + pw * me.powerProd / cap, 26); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(me.powerUse + ' / ' + me.powerProd, px + 32 + pw / 2, 17);
    // 任务目标
    ctx.textAlign = 'left'; ctx.font = '13px sans-serif';
    let obj = g.objectives.main.text;
    if (g.tutorial && g.tutStep < g.tutorial.length) obj = g.tutorial[g.tutStep].text;
    ctx.fillStyle = g.tutorial && g.tutStep < g.tutorial.length ? '#9fffb0' : '#ffe38a';
    UI.clipText(ctx, '▶ ' + obj, 350, 17, 690);
    // 时间与 FPS
    const mm = Math.floor(g.time / 60), ss = Math.floor(g.time % 60);
    ctx.textAlign = 'right'; ctx.fillStyle = '#9aa8b4'; ctx.font = '12px monospace';
    ctx.fillText((UI.settings.showFps ? Math.round(ST.fps || 0) + ' FPS  ' : '') + mm + ':' + String(ss).padStart(2, '0'), W - 74, 17);
    // 菜单按钮
    UI.button(ctx, W - 66, 5, 58, 24, '菜单', UI.hoverId === 'menu');
    ctx.textBaseline = 'alphabetic';

    UI.renderLeft(ctx, g, time);
    UI.renderSidebar(ctx, g, time);
    UI.renderMessages(ctx, g);
    UI.renderTooltip(ctx, g);
    UI.renderCursor(ctx, g, time);
  };
  UI.clipText = function (ctx, text, x, y, maxW) {
    if (ctx.measureText(text).width <= maxW) { ctx.fillText(text, x, y); return; }
    let t = text; while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    ctx.fillText(t + '…', x, y);
  };
  UI.button = function (ctx, x, y, w, h, label, hover, disabled) {
    ctx.fillStyle = disabled ? '#1a2026' : hover ? '#35506a' : '#23313e'; ST.roundRect(ctx, x, y, w, h, 4); ctx.fill();
    ctx.strokeStyle = hover ? '#7fd8ff' : '#45596b'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = disabled ? '#5a6570' : '#dfe9f1'; ctx.font = '12px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, x + w / 2, y + h / 2 + 1); ctx.textBaseline = 'alphabetic';
  };
  UI.panelBg = function (ctx, x, y, w, h) {
    const g = ctx.createLinearGradient(x, 0, x + w, 0); g.addColorStop(0, '#141b22'); g.addColorStop(1, '#0f151b');
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  };

  UI.renderLeft = function (ctx, g, time) {
    const x = 0, y = L().top, w = L().left, h = L().H - y;
    UI.panelBg(ctx, x, y, w, h);
    ctx.fillStyle = '#2c3a47'; ctx.fillRect(w - 1, y, 1, h);
    // 小地图
    const map = g.map, s = MM.s;
    const sc = Math.min(s / map.w, s / map.h), mw = map.w * sc, mh = map.h * sc;
    const ox = MM.x + (s - mw) / 2, oy = MM.y + (s - mh) / 2;
    UI.mm = { ox, oy, sc, mw, mh };
    ctx.fillStyle = '#000'; ctx.fillRect(MM.x - 2, MM.y - 2, s + 4, s + 4);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(map.minimapBase, ox, oy, mw, mh);
    // 晶矿
    ctx.fillStyle = '#3ff0e6';
    for (const i of map.oreTiles) { const tx = i % map.w, ty = (i / map.w) | 0; if (g.fog.isExplored(tx, ty)) ctx.fillRect(ox + tx * sc, oy + ty * sc, Math.max(1.5, sc), Math.max(1.5, sc)); }
    // 建筑与单位
    const TS = ST.TS;
    for (const b of g.buildings) {
      if (!g.fog.entityVisible(b) && !g.fog.ghosts.has(b.id)) continue;
      ctx.fillStyle = b.selected ? '#ffffff' : g.players[b.owner].color;
      ctx.fillRect(ox + b.tx * sc, oy + b.ty * sc, Math.max(2, b.w * sc), Math.max(2, b.h * sc));
    }
    for (const u of g.units) {
      if (u.owner !== g.human && !g.isAlly(g.human, u.owner) && !g.fog.isVisiblePx(u.x, u.y)) continue;
      const sel = u.selected;
      ctx.fillStyle = sel ? '#ffffff' : g.players[u.owner].color;
      const sz = sel ? 3 : 2;
      ctx.fillRect(ox + u.x / TS * sc - sz / 2, oy + u.y / TS * sc - sz / 2, sz, sz);
    }
    // 迷雾
    ctx.globalAlpha = 1; ctx.imageSmoothingEnabled = true;
    if (!g.fog.disabled) ctx.drawImage(g.fog.canvas, ox, oy, mw, mh);
    // 选中单位高亮框
    if (g.selection.length) {
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.5 + 0.5 * Math.sin(time * 6)).toFixed(2) + ')'; ctx.lineWidth = 1;
      for (const e of g.selection) if (e.kind === 'unit') ctx.strokeRect(ox + e.x / TS * sc - 3, oy + e.y / TS * sc - 3, 6, 6);
    }
    if (g.minimapPing) {
      const p = g.minimapPing; ctx.strokeStyle = 'rgba(255,80,60,' + Math.min(1, p.t).toFixed(2) + ')'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(ox + p.x / TS * sc, oy + p.y / TS * sc, 4 + (2 - p.t) * 8, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1;
    ctx.strokeRect(ox + g.cam.x / TS * sc, oy + g.cam.y / TS * sc, L().vw / TS * sc, L().vh / TS * sc);
    // 阵营标题
    ctx.fillStyle = '#9aa8b4'; ctx.font = '12px sans-serif'; ctx.textAlign = 'left';
    const fac = ST.data.config.factions[g.players[g.human].faction];
    ctx.fillText(fac.name + (g.mode === 'campaign' ? ' · 战役' : ' · 遭遇战'), 10, MM.y + s + 20);
    // 选择信息
    UI.renderSelectionInfo(ctx, g, 8, MM.y + s + 32, L().left - 16);
    // 任务面板
    UI.renderObjectives(ctx, g, 8, L().H - 122, L().left - 16);
  };
  UI.renderSelectionInfo = function (ctx, g, x, y, w) {
    ctx.fillStyle = '#0b1015'; ctx.fillRect(x, y, w, 196); ctx.strokeStyle = '#2c3a47'; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, 195);
    UI.infoButtons = [];
    const sel = g.selection.filter((e) => e.alive);
    ctx.textAlign = 'left';
    if (!sel.length) {
      ctx.fillStyle = '#5d6b77'; ctx.font = '12px sans-serif';
      ['左键点选 / 框选单位', 'Shift 追加选择', '右键：移动 / 攻击', 'Alt(⌥)+右键：攻击移动', 'Ctrl/⌘+数字：编组', 'WASD / 边缘滚动镜头', 'X 停止 · Space 回基地'].forEach((s, i) => ctx.fillText(s, x + 10, y + 22 + i * 22));
      return;
    }
    if (sel.length === 1) {
      const e = sel[0];
      const isB = e.kind === 'building';
      const name = isB ? g.buildingName(e.type, e.owner) : e.def.name;
      const own = e.owner === g.human;
      ctx.drawImage(isB ? UI.icon('building', e.type, e.faction) : UI.icon('unit', e.type, e.faction), x + 6, y + 8, 64, 40);
      ctx.fillStyle = own ? '#e6f1f8' : '#ff9a80'; ctx.font = 'bold 13px sans-serif'; ctx.fillText(name, x + 76, y + 22);
      ctx.fillStyle = '#8a98a4'; ctx.font = '11px sans-serif';
      ctx.fillText(own ? '我方' : g.players[e.owner].neutral ? '中立' : '敌方', x + 76, y + 40);
      g.drawHpBar(ctx, x + w / 2, y + 58, w - 16, e.hp / e.maxHp);
      ctx.fillStyle = '#cfdbe4'; ctx.fillText('生命 ' + Math.ceil(e.hp) + ' / ' + e.maxHp + '   护甲 ' + e.getArmor(), x + 10, y + 78);
      const wpn = e.weapon;
      if (wpn) ctx.fillText('武器 ' + wpn.name + ' · ' + { machinegun: '机枪', cannon: '炮弹', rocket: '火箭', flame: '火焰' }[wpn.type] + ' ' + wpn.damage, x + 10, y + 96);
      if (!isB) {
        ctx.fillText('视野 ' + e.sight + ' 格' + (wpn ? ' · 射程 ' + wpn.range : '') + ' · 击杀 ' + e.kills, x + 10, y + 114);
        if (e.def.canHarvest) ctx.fillText('载矿 ' + Math.floor(e.carry) + ' / ' + e.def.harvestCapacity, x + 10, y + 132);
        const st = { idle: '待命', move: e.order.attackMove ? '攻击移动' : '移动（强制）', attack: '攻击', harvest: '采矿', repair: '修理' }[e.order.type];
        ctx.fillStyle = '#7fd8ff'; ctx.fillText('状态：' + st, x + 10, y + 150);
        if (own) UI.infoButtons.push({ x: x + 10, y: y + 162, w: 80, h: 24, label: '停止 (X)', act: () => { e.stop(); } });
      } else {
        const pw = e.def.power || 0;
        ctx.fillText((pw >= 0 ? '发电 +' : '耗电 ') + pw, x + 10, y + 114);
        if (e.buildAnim < 1) ctx.fillText('施工中…', x + 100, y + 114);
        if (own) {
          if (e.rally) { ctx.fillStyle = '#7dffa0'; ctx.fillText('已设置集结点', x + 10, y + 132); }
          else { ctx.fillStyle = '#6d7b87'; ctx.fillText('右键地面设置集结点', x + 10, y + 132); }
          if (e.type !== 'cc') UI.infoButtons.push({ x: x + 10, y: y + 162, w: 80, h: 24, label: '出售 (Del)', act: () => UI.sellSelected(g) });
          const prodTypes = Object.keys(ST.data.units).filter((k) => ST.data.units[k].producedBy.includes(e.type));
          if (prodTypes.length) UI.infoButtons.push({ x: x + 96, y: y + 162, w: 84, h: 24, label: e.primary ? '★ 主生产' : '设为主生产', act: () => { for (const b of g.buildings) if (b.owner === g.human && b.type === e.type) b.primary = false; e.primary = true; } });
        }
      }
    } else {
      const counts = {};
      for (const e of sel) { const k = e.kind + ':' + e.type; counts[k] = counts[k] || { e, n: 0 }; counts[k].n++; }
      let i = 0;
      for (const k in counts) {
        const c = counts[k]; const cx = x + 6 + (i % 3) * 58, cy = y + 8 + ((i / 3) | 0) * 46;
        if (cy > y + 150) break;
        ctx.fillStyle = '#16212b'; ctx.fillRect(cx, cy, 54, 42);
        ctx.drawImage(UI.icon(c.e.kind === 'building' ? 'building' : 'unit', c.e.type, c.e.faction), cx - 5, cy, 64, 40);
        ctx.fillStyle = '#fff'; ctx.font = 'bold 12px sans-serif'; ctx.fillText('×' + c.n, cx + 30, cy + 38);
        i++;
      }
      ctx.fillStyle = '#8a98a4'; ctx.font = '11px sans-serif'; ctx.fillText('已选择 ' + sel.length + ' 个', x + 100, y + 178);
      if (sel.some((e) => e.kind === 'unit' && e.owner === g.human)) UI.infoButtons.push({ x: x + 10, y: y + 162, w: 80, h: 24, label: '停止 (X)', act: () => sel.forEach((e) => e.stop && e.stop()) });
    }
    for (const b of UI.infoButtons) UI.button(ctx, b.x, b.y, b.w, b.h, b.label, UI.hoverId === b);
  };
  UI.renderObjectives = function (ctx, g, x, y, w) {
    ctx.fillStyle = '#0b1015'; ctx.fillRect(x, y, w, 114); ctx.strokeStyle = '#2c3a47'; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, 113);
    ctx.textAlign = 'left'; ctx.fillStyle = '#ffe38a'; ctx.font = 'bold 12px sans-serif'; ctx.fillText('任务目标', x + 8, y + 16);
    ctx.font = '11px sans-serif';
    const lines = [];
    lines.push(['■ ' + g.objectives.main.text, '#e6f1f8']);
    if (g.zoneStatus) lines.push(['   区域敌建筑：' + (g.zoneStatus.enemyIn ? '存在' : '已清除') + ' · 精炼厂：' + (g.zoneStatus.mineIn ? '已建' : '未建'), '#a8b6c2']);
    (g.objectives.optional || []).forEach((o, i) => {
      const st = g.optState[i];
      let t = o.text;
      if (o.type === 'rescue' && st === 'pending') t += ' ' + UI.timeLeft(o.deadline - g.time);
      if (o.type === 'noVehicleLoss' && st === 'pending') t += ' ' + UI.timeLeft(o.duration - g.time);
      lines.push([(st === 'done' ? '✔ ' : st === 'failed' ? '✘ ' : '◇ ') + '[可选] ' + t, st === 'done' ? '#9fffb0' : st === 'failed' ? '#ff8a6a' : '#b8c6d2']);
    });
    let yy = y + 34;
    for (const [t, c] of lines) { ctx.fillStyle = c; yy = UI.wrapText(ctx, t, x + 8, yy, w - 14, 15); if (yy > y + 108) break; }
  };
  UI.timeLeft = (s) => (s <= 0 ? '' : '(' + Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') + ')');
  UI.wrapText = function (ctx, text, x, y, maxW, lh) {
    let line = '';
    for (const ch of text) {
      if (ctx.measureText(line + ch).width > maxW) { ctx.fillText(line, x, y); y += lh; line = '  ' + ch; }
      else line += ch;
    }
    if (line) { ctx.fillText(line, x, y); y += lh; }
    return y;
  };

  UI.renderSidebar = function (ctx, g, time) {
    const x = SB.x, y = L().top, w = SB.w, h = L().H - y;
    UI.panelBg(ctx, x, y, w, h);
    ctx.fillStyle = '#2c3a47'; ctx.fillRect(x, y, 1, h);
    // 标签页
    const tabs = [['building', '建筑'], ['unit', '单位']];
    tabs.forEach(([k, label], i) => {
      const tx = x + 7 + i * 100, active = UI.tab === k;
      ctx.fillStyle = active ? '#2a4256' : '#18222b'; ST.roundRect(ctx, tx, y + 8, 94, 28, 4); ctx.fill();
      ctx.strokeStyle = active ? '#7fd8ff' : '#33414d'; ctx.stroke();
      ctx.fillStyle = active ? '#e8f6ff' : '#8a98a4'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(label, tx + 47, y + 27);
    });
    const me = g.players[g.human];
    const items = UI.items(g);
    UI.sideItems = items;
    ctx.save(); ctx.beginPath(); ctx.rect(x, y + 42, w, h - 42); ctx.clip();
    items.forEach((it, i) => {
      const r = UI.btnRect(i);
      const def = ST.Economy.itemDef(it.kind, it.type);
      const av = ST.Economy.availability(g, g.human, it.kind, it.type);
      const key = ST.Economy.queueKey(it.kind, it.type);
      const q = me.queues[key];
      const inQ = q.filter((e) => e.type === it.type);
      const head = q.length && q[0].type === it.type ? q[0] : null;
      const hover = UI.hoverBtn === i;
      ctx.fillStyle = av.locked ? '#12171c' : hover ? '#24384a' : '#1a2632';
      ST.roundRect(ctx, r.x, r.y, r.w, r.h, 4); ctx.fill();
      ctx.strokeStyle = head && head.done ? 'rgba(125,255,160,' + (0.6 + 0.4 * Math.sin(time * 8)).toFixed(2) + ')' : hover ? '#7fd8ff' : '#33414d'; ctx.lineWidth = head && head.done ? 2 : 1; ctx.stroke();
      ctx.globalAlpha = av.locked ? 0.3 : 1;
      ctx.drawImage(UI.icon(it.kind, it.type, me.faction), r.x + 15, r.y + 4, 64, 40);
      ctx.globalAlpha = 1;
      ctx.fillStyle = av.locked ? '#56616b' : '#dfe9f1'; ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
      const nm = it.kind === 'building' ? g.buildingName(it.type, g.human) : def.name;
      UI.clipText(ctx, nm, r.x + r.w / 2, r.y + 54, r.w - 6);
      ctx.fillStyle = av.locked ? '#4a545c' : '#5ff2e6'; ctx.font = 'bold 10px sans-serif';
      ctx.fillText('◆' + def.cost, r.x + r.w / 2, r.y + 66);
      if (av.locked) { ctx.fillStyle = '#7a8590'; ctx.font = '14px sans-serif'; ctx.fillText('🔒', r.x + r.w - 12, r.y + 16); }
      if (it.kind === 'upgrade' && me.upgrades[it.type]) { ctx.fillStyle = '#9fffb0'; ctx.font = 'bold 12px sans-serif'; ctx.fillText('✔ 已完成', r.x + r.w / 2, r.y + 26); }
      // 进度
      if (head) {
        const p = head.spent / head.cost;
        ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(r.x + 2, r.y + 2, (r.w - 4) * (1 - p), 44);
        ctx.fillStyle = head.done ? '#7dffa0' : head.paused ? '#ffb347' : '#7fd8ff';
        ctx.fillRect(r.x + 2, r.y + 46, (r.w - 4) * p, 3);
        ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center';
        const label = head.done ? '就绪·点击放置' : head.paused ? '暂停' : Math.floor(p * 100) + '%';
        ctx.fillStyle = '#000'; ctx.fillText(label, r.x + r.w / 2 + 1, r.y + 27);
        ctx.fillStyle = head.done ? '#9fffb0' : '#fff'; ctx.fillText(label, r.x + r.w / 2, r.y + 26);
      }
      if (inQ.length > 1 || (inQ.length === 1 && !head)) {
        ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'left'; ctx.fillText('×' + inQ.length, r.x + 5, r.y + 15);
      }
    });
    ctx.restore();
    // 底部：电力提示
    ctx.textAlign = 'center'; ctx.font = '11px sans-serif';
    ctx.fillStyle = me.lowPower ? '#ff8a6a' : '#5d6b77';
    ctx.fillText(me.lowPower ? '⚡ 电力不足：速度 -50%' : '左键：生产 · 右键：取消', x + w / 2, L().H - 12);
  };
  UI.renderMessages = function (ctx, g) {
    ctx.textAlign = 'center'; ctx.font = 'bold 14px sans-serif';
    const cx = L().vx + L().vw / 2;
    g.messages.forEach((m, i) => {
      const y = L().H - 30 - (g.messages.length - 1 - i) * 22;
      ctx.globalAlpha = Math.min(1, m.t);
      ctx.fillStyle = 'rgba(0,0,0,0.55)'; const tw = ctx.measureText(m.text).width; ctx.fillRect(cx - tw / 2 - 10, y - 15, tw + 20, 21);
      ctx.fillStyle = m.color; ctx.fillText(m.text, cx, y);
    });
    ctx.globalAlpha = 1;
    if (g.tutorial && g.tutStep < g.tutorial.length) {
      const t = g.tutorial[g.tutStep].text;
      ctx.font = '13px sans-serif'; ctx.textAlign = 'left';
      const bx = L().vx + 12, by = L().vy + 12, bw = 420;
      ctx.fillStyle = 'rgba(10,30,20,0.85)'; ctx.fillRect(bx, by, bw, 64); ctx.strokeStyle = '#4fd18a'; ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, 63);
      ctx.fillStyle = '#9fffb0'; UI.wrapText(ctx, t, bx + 10, by + 20, bw - 20, 17);
    }
    if (ST.Input.placing) {
      ctx.textAlign = 'center'; ctx.font = '12px sans-serif'; ctx.fillStyle = '#cfe';
      ctx.fillText('左键放置 · 右键 / Esc 取消', cx, L().vy + 18);
    }
  };
  UI.renderTooltip = function (ctx, g) {
    if (UI.hoverBtn == null || !UI.sideItems || !UI.sideItems[UI.hoverBtn]) return;
    const it = UI.sideItems[UI.hoverBtn];
    const def = ST.Economy.itemDef(it.kind, it.type);
    const av = ST.Economy.availability(g, g.human, it.kind, it.type);
    const r = UI.btnRect(UI.hoverBtn);
    const lines = [];
    lines.push([it.kind === 'building' ? g.buildingName(it.type, g.human) : def.name, '#fff', 'bold 13px sans-serif']);
    lines.push(['造价 ' + def.cost + ' · 时间 ' + def.buildTime + ' 秒' + (it.kind === 'building' && def.power ? ' · 电力 ' + (def.power > 0 ? '+' : '') + def.power : ''), '#5ff2e6', '12px sans-serif']);
    if (it.kind === 'unit') {
      const w = def.weapon ? ST.data.weapons[def.weapon] : null;
      lines.push(['生命 ' + def.hp + ' · 护甲 ' + def.armor + ' · 速度 ' + def.speed + (w ? ' · 攻击 ' + w.damage + '（' + { machinegun: '机枪', cannon: '炮弹', rocket: '火箭', flame: '火焰' }[w.type] + '）' : ''), '#cfdbe4', '12px sans-serif']);
    }
    lines.push([def.desc || '', '#a8b6c2', '12px sans-serif']);
    if (!av.ok) lines.push([av.reason, '#ff8a6a', '12px sans-serif']);
    const w = 300, h = lines.length * 18 + 12;
    const x = SB.x - w - 8, y = Math.min(L().H - h - 8, Math.max(L().top + 4, r.y));
    ctx.fillStyle = 'rgba(8,12,16,0.94)'; ctx.fillRect(x, y, w, h); ctx.strokeStyle = '#4a6278'; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.textAlign = 'left';
    lines.forEach(([t, c, f], i) => { ctx.fillStyle = c; ctx.font = f; UI.clipText(ctx, t, x + 10, y + 20 + i * 18, w - 20); });
  };
  UI.renderCursor = function (ctx, g, time) {
    const I = ST.Input, m = I.mouse;
    if (!m.inside) return;
    const x = m.x, y = m.y, c = I.cursor;
    ctx.save(); ctx.lineWidth = 2;
    if (c === 'none') { ctx.restore(); return; }
    if (c === 'attack' || c === 'attackmove') {
      ctx.strokeStyle = c === 'attack' ? '#ff4a3a' : '#ffb347';
      const r = 9 + Math.sin(time * 8) * 1.5;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - r - 5, y); ctx.lineTo(x - r + 4, y); ctx.moveTo(x + r - 4, y); ctx.lineTo(x + r + 5, y); ctx.moveTo(x, y - r - 5); ctx.lineTo(x, y - r + 4); ctx.moveTo(x, y + r - 4); ctx.lineTo(x, y + r + 5); ctx.stroke();
    } else if (c === 'move') {
      ctx.strokeStyle = '#7dffa0';
      for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4, d = 7 + Math.sin(time * 6) * 2; ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d); ctx.lineTo(x + Math.cos(a) * (d + 6), y + Math.sin(a) * (d + 6)); ctx.stroke(); }
    } else if (c === 'harvest') {
      ctx.fillStyle = '#3ff0e6'; ctx.beginPath(); ctx.moveTo(x, y - 10); ctx.lineTo(x + 6, y); ctx.lineTo(x, y + 10); ctx.lineTo(x - 6, y); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke();
    } else if (c === 'repair') {
      ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x - 7, y + 7); ctx.lineTo(x + 4, y - 4); ctx.stroke();
      ctx.beginPath(); ctx.arc(x + 6, y - 6, 4, 0, Math.PI * 1.6); ctx.stroke();
    } else if (c === 'nogo') {
      ctx.strokeStyle = '#ff4a3a'; ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.moveTo(x - 6, y - 6); ctx.lineTo(x + 6, y + 6); ctx.stroke();
    } else if (c === 'select') {
      ctx.strokeStyle = '#7dffa0'; g.drawBrackets(ctx, x - 9, y - 9, 18, 18, '#7dffa0');
    } else {
      ctx.fillStyle = '#e8f2f8'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 16); ctx.lineTo(x + 4.5, y + 12); ctx.lineTo(x + 8, y + 19); ctx.lineTo(x + 10.5, y + 18); ctx.lineTo(x + 7, y + 11); ctx.lineTo(x + 12, y + 11); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  };

  // ---------- 鼠标处理（返回 true 表示已被 UI 消耗） ----------
  UI.hitBtn = function (mx, my) {
    if (mx < SB.x || my < L().top + 42) return null;
    const items = UI.sideItems || [];
    for (let i = 0; i < items.length; i++) { const r = UI.btnRect(i); if (mx >= r.x && mx < r.x + r.w && my >= r.y && my < r.y + r.h) return i; }
    return null;
  };
  UI.handleMouseMove = function (mx, my) {
    UI.hoverBtn = UI.hitBtn(mx, my);
    UI.hoverId = null;
    if (mx >= L().W - 66 && mx < L().W - 8 && my >= 5 && my < 29) UI.hoverId = 'menu';
    for (const b of UI.infoButtons || []) if (mx >= b.x && mx < b.x + b.w && my >= b.y && my < b.y + b.h) UI.hoverId = b;
    if (UI.minimapDrag && ST.game) UI.minimapJump(ST.game, mx, my);
  };
  UI.handleMouseUp = function () { UI.minimapDrag = false; };
  UI.handleWheel = function (mx, my, dy) {
    if (mx >= SB.x) { UI.scroll = Math.max(0, Math.min(400, UI.scroll + dy * 0.5)); return true; }
    return false;
  };
  UI.inMinimap = (mx, my) => UI.mm && mx >= UI.mm.ox && mx < UI.mm.ox + UI.mm.mw && my >= UI.mm.oy && my < UI.mm.oy + UI.mm.mh;
  UI.minimapToWorld = (mx, my) => ({ x: (mx - UI.mm.ox) / UI.mm.sc * ST.TS, y: (my - UI.mm.oy) / UI.mm.sc * ST.TS });
  UI.minimapJump = function (g, mx, my) {
    const mmx = Math.max(UI.mm.ox, Math.min(UI.mm.ox + UI.mm.mw, mx)), mmy = Math.max(UI.mm.oy, Math.min(UI.mm.oy + UI.mm.mh, my));
    const p = UI.minimapToWorld(mmx, mmy); g.centerOn(p.x, p.y);
  };
  UI.handleMouseDown = function (mx, my, button, e) {
    const g = ST.game; if (!g) return false;
    if (mx >= L().W - 66 && mx < L().W - 8 && my >= 5 && my < 29) { UI.togglePause(); return true; }
    if (my < L().top) return true;
    if (UI.inMinimap(mx, my)) {
      if (button === 0) { UI.minimapDrag = true; UI.minimapJump(g, mx, my); }
      else if (button === 2) { const p = UI.minimapToWorld(mx, my); const units = ST.Input.myUnits(g); if (units.length) ST.Input.issueCommand(g, units, p.x, p.y, e.altKey); }
      return true;
    }
    if (mx < L().left) {
      for (const b of UI.infoButtons || []) if (mx >= b.x && mx < b.x + b.w && my >= b.y && my < b.y + b.h) { b.act(); ST.Audio.sfx('click'); return true; }
      return true;
    }
    if (mx >= SB.x) {
      if (my >= L().top + 8 && my < L().top + 36) { UI.tab = mx < SB.x + 104 ? 'building' : 'unit'; UI.scroll = 0; ST.Audio.sfx('click'); return true; }
      const i = UI.hitBtn(mx, my);
      if (i != null) UI.clickItem(g, UI.sideItems[i], button);
      return true;
    }
    return false;
  };
  UI.clickItem = function (g, it, button) {
    const me = g.players[g.human];
    const key = ST.Economy.queueKey(it.kind, it.type);
    if (button === 2) { ST.Economy.cancel(g, g.human, it.kind, it.type); if (ST.Input.placing === it.type) ST.Input.placing = null; return; }
    const q = me.queues[key];
    if (it.kind === 'building' && q.length && q[0].type === it.type && q[0].done) { ST.Input.startPlacing(it.type); ST.Audio.sfx('click'); return; }
    if (ST.Economy.enqueue(g, g.human, it.kind, it.type)) ST.Audio.sfx('click'); else ST.Audio.sfx('error');
  };
  UI.sellSelected = function (g) {
    const b = g.selection.find((e) => e.kind === 'building' && e.owner === g.human && e.type !== 'cc');
    if (!b) return;
    const refund = Math.round(b.def.cost * ST.data.config.sellRefundRatio * b.hp / b.maxHp);
    g.players[g.human].credits += refund;
    b.alive = false;
    for (let y = b.ty; y < b.ty + b.h; y++) for (let x = b.tx; x < b.tx + b.w; x++) g.map.occ[y * g.map.w + x] = 0;
    g.map.version++;
    g.effects.buildFlash(b.x, b.y, b.w * ST.TS, b.h * ST.TS);
    g.notify(g.human, '已出售 ' + g.buildingName(b.type, g.human) + '，返还 ' + refund);
    ST.Audio.sfx('place');
  };

  // ---------- DOM 菜单 ----------
  function el(html) { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; }
  UI.clear = function () { UI.root.innerHTML = ''; UI.root.style.display = 'none'; };
  UI.panel = function (html, cls) {
    UI.root.innerHTML = ''; UI.root.style.display = 'flex';
    const p = el('<div class="panel ' + (cls || '') + '">' + html + '</div>');
    UI.root.appendChild(p);
    p.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { ST.Audio.init(); ST.Audio.sfx('click'); }));
    return p;
  };
  UI.renderBackground = function (ctx, t) {
    const g = ctx.createLinearGradient(0, 0, 0, 720); g.addColorStop(0, '#0d1620'); g.addColorStop(0.6, '#1b1416'); g.addColorStop(1, '#3a160c');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 1280, 720);
    for (let i = 0; i < 60; i++) {
      const x = (i * 137 + t * (8 + i % 5 * 4)) % 1300 - 10, y = 720 - ((i * 89 + t * (20 + i % 7 * 6)) % 760);
      ctx.fillStyle = i % 2 ? 'rgba(255,140,60,0.5)' : 'rgba(140,220,255,0.4)'; ctx.fillRect(x, y, 2, 2);
    }
    ctx.strokeStyle = 'rgba(127,216,255,0.06)';
    for (let x = 0; x < 1280; x += 32) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 720); ctx.stroke(); }
    for (let y = 0; y < 720; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1280, y); ctx.stroke(); }
  };
  UI.showMain = function () {
    ST.game = null;
    ST.Audio.playMusic('menu');
    const p = UI.panel(`
      <div class="title">钢潮指令</div><div class="subtitle">STEEL TIDE COMMAND</div>
      <div class="menu">
        <button data-a="campaign">战役</button>
        <button data-a="skirmish">遭遇战</button>
        <button data-a="settings">设置</button>
        <button data-a="help">操作说明</button>
      </div>
      <div class="foot">原创即时战略 · HTML5 Canvas · 全部美术与音乐由代码实时生成 · 数据来源：${ST.dataSource === 'json' ? 'src/data/*.json' : '内置数据包'}</div>`, 'main');
    p.querySelector('[data-a=campaign]').onclick = UI.showCampaign;
    p.querySelector('[data-a=skirmish]').onclick = UI.showSkirmish;
    p.querySelector('[data-a=settings]').onclick = () => UI.showSettings(UI.showMain);
    p.querySelector('[data-a=help]').onclick = () => UI.showHelp(UI.showMain);
  };
  UI.diffSelect = function () {
    const D = ST.data.config.difficulty;
    return '<select id="diff">' + Object.keys(D).map((k) => '<option value="' + k + '"' + (UI.settings.difficulty === k ? ' selected' : '') + '>' + D[k].label + '（敌方收入 ×' + D[k].incomeMultiplier + '）</option>').join('') + '</select>';
  };
  UI.showCampaign = function () {
    const prog = +(localStorage.getItem('steeltide.progress') || 0);
    const lv = ST.data.levels.campaign;
    const p = UI.panel(`
      <h2>战役 · 铁穹联盟</h2>
      <div class="levels">${lv.map((l, i) => `<button class="level" data-i="${i}" ${i > prog ? 'disabled' : ''}>${i > prog ? '🔒 ' : ''}${l.name}<span>${l.objectives.main.text}</span></button>`).join('')}</div>
      <label>难度 ${UI.diffSelect()}</label>
      <div class="row"><button data-a="back">返回</button><button data-a="unlock" class="ghost">解锁全部关卡</button></div>`);
    p.querySelectorAll('.level').forEach((b) => (b.onclick = () => { UI.settings.difficulty = p.querySelector('#diff').value; UI.saveSettings(); UI.showBriefing(+b.dataset.i); }));
    p.querySelector('[data-a=back]').onclick = UI.showMain;
    p.querySelector('[data-a=unlock]').onclick = () => { localStorage.setItem('steeltide.progress', '2'); UI.showCampaign(); };
  };
  UI.showBriefing = function (i) {
    const l = ST.data.levels.campaign[i];
    const p = UI.panel(`
      <h2>${l.name}</h2>
      <div class="brief">${l.briefing.replace(/\n/g, '<br>')}</div>
      <div class="objs"><b>主要目标：</b>${l.objectives.main.text}<br>${(l.objectives.optional || []).map((o) => '<b>可选任务：</b>' + o.text).join('<br>')}<br><b>失败条件：</b>我方指挥中心被摧毁</div>
      <div class="row"><button data-a="back">返回</button><button data-a="go" class="primary">开始任务</button></div>`);
    p.querySelector('[data-a=back]').onclick = UI.showCampaign;
    p.querySelector('[data-a=go]').onclick = () => UI.startGame(() => ST.buildCampaign(i, UI.settings.difficulty), l.music);
  };
  UI.showSkirmish = function () {
    const maps = ST.data.levels.skirmish.maps, F = ST.data.config.factions;
    const fopts = (sel) => Object.keys(F).map((k) => '<option value="' + k + '"' + (k === sel ? ' selected' : '') + '>' + F[k].name + ' · ' + F[k].desc + '</option>').join('');
    const p = UI.panel(`
      <h2>遭遇战</h2>
      <label>地图 <select id="map">${maps.map((m, i) => '<option value="' + i + '">' + m.name + ' — ' + m.desc + '</option>').join('')}</select></label>
      <label>我方阵营 <select id="pf">${fopts('dome')}</select></label>
      <label>敌方阵营 <select id="af">${fopts('forge')}</select></label>
      <label>难度 ${UI.diffSelect()}</label>
      <label>初始资金 <select id="cr"><option>2000</option><option selected>3000</option><option>5000</option><option>10000</option></select></label>
      <div class="hint">胜利条件：摧毁敌方全部建筑 · 失败条件：我方指挥中心被摧毁</div>
      <div class="row"><button data-a="back">返回</button><button data-a="go" class="primary">开始</button></div>`);
    p.querySelector('[data-a=back]').onclick = UI.showMain;
    p.querySelector('[data-a=go]').onclick = () => {
      const mi = +p.querySelector('#map').value, pf = p.querySelector('#pf').value, af = p.querySelector('#af').value, d = p.querySelector('#diff').value, cr = +p.querySelector('#cr').value;
      UI.settings.difficulty = d; UI.saveSettings();
      UI.startGame(() => ST.buildSkirmish(mi, pf, af, d, cr), maps[mi].music);
    };
  };
  UI.showSettings = function (back) {
    const A = ST.Audio;
    const p = UI.panel(`
      <h2>设置</h2>
      <label>背景音乐 <input type="range" id="mv" min="0" max="1" step="0.05" value="${A.musicVol}"><span id="mvv">${Math.round(A.musicVol * 100)}</span></label>
      <label>音效 <input type="range" id="sv" min="0" max="1" step="0.05" value="${A.sfxVol}"><span id="svv">${Math.round(A.sfxVol * 100)}</span></label>
      <label><input type="checkbox" id="es" ${UI.settings.edgeScroll ? 'checked' : ''}> 屏幕边缘滚动</label>
      <label><input type="checkbox" id="fps" ${UI.settings.showFps ? 'checked' : ''}> 显示帧率 (F2)</label>
      <div class="row"><button data-a="back">返回</button></div>`);
    p.querySelector('#mv').oninput = (e) => { A.init(); A.setMusicVolume(+e.target.value); p.querySelector('#mvv').textContent = Math.round(e.target.value * 100); };
    p.querySelector('#sv').oninput = (e) => { A.init(); A.setSfxVolume(+e.target.value); p.querySelector('#svv').textContent = Math.round(e.target.value * 100); };
    p.querySelector('#sv').onchange = () => A.sfx('explode');
    p.querySelector('#es').onchange = (e) => { UI.settings.edgeScroll = e.target.checked; UI.saveSettings(); };
    p.querySelector('#fps').onchange = (e) => { UI.settings.showFps = e.target.checked; UI.saveSettings(); };
    p.querySelector('[data-a=back]').onclick = back;
  };
  UI.showHelp = function (back) {
    const p = UI.panel(`
      <h2>操作说明</h2>
      <table class="keys">
        <tr><td>左键 / 拖拽</td><td>点选 / 框选单位（Shift 追加；双击选中同类）</td></tr>
        <tr><td>右键</td><td>移动（强制移动，途中不还击）/ 攻击 / 采矿 / 修理；选中建筑时设置集结点</td></tr>
        <tr><td>Alt(⌥) + 右键</td><td>攻击移动（沿途自动交战）</td></tr>
        <tr><td>Ctrl / ⌘ + 1-9</td><td>编组；数字键选择编组，连按两次跳转镜头</td></tr>
        <tr><td>WASD / 方向键 / 屏幕边缘</td><td>滚动镜头；点击或拖动小地图跳转</td></tr>
        <tr><td>X</td><td>停止</td></tr><tr><td>Space / H</td><td>回到指挥中心</td></tr>
        <tr><td>Tab</td><td>切换建筑 / 单位栏</td></tr><tr><td>Delete</td><td>出售选中建筑（返还 50%）</td></tr>
        <tr><td>Esc / P</td><td>暂停菜单 / 取消放置</td></tr><tr><td>Mac 单键鼠标</td><td>Control + 点击 = 右键，触控板双指点按 = 右键</td></tr>
      </table>
      <div class="hint">工程师右键点击被摧毁建筑的废墟可花费造价 30% 修复；电力不足时生产与建造速度减半。</div>
      <div class="row"><button data-a="back">返回</button></div>`);
    p.querySelector('[data-a=back]').onclick = back;
  };
  UI.startGame = function (factory, music) {
    UI.panel('<h2>正在生成战场…</h2>');
    setTimeout(() => {
      ST.game = factory();
      UI.lastFactory = factory; UI.lastMusic = music;
      UI.clear(); UI.tab = 'building'; UI.scroll = 0; ST.Input.placing = null;
      ST.Audio.init(); ST.Audio.playMusic(music);
    }, 30);
  };
  UI.togglePause = function () {
    const g = ST.game; if (!g || g.state === 'ended') return;
    if (g.paused) { g.paused = false; UI.clear(); return; }
    g.paused = true;
    const p = UI.panel(`
      <h2>暂停</h2>
      <div class="menu">
        <button data-a="resume">继续游戏</button>
        <button data-a="settings">设置</button>
        <button data-a="help">操作说明</button>
        <button data-a="restart">重新开始</button>
        <button data-a="quit">退出到主菜单</button>
      </div>`);
    p.querySelector('[data-a=resume]').onclick = () => UI.togglePause();
    p.querySelector('[data-a=settings]').onclick = () => UI.showSettings(() => { g.paused = false; UI.togglePause(); });
    p.querySelector('[data-a=help]').onclick = () => UI.showHelp(() => { g.paused = false; UI.togglePause(); });
    p.querySelector('[data-a=restart]').onclick = () => UI.startGame(UI.lastFactory, UI.lastMusic);
    p.querySelector('[data-a=quit]').onclick = UI.showMain;
  };
  UI.showEnd = function (g) {
    if (ST.game !== g) return;
    const r = g.result, me = g.players[g.human];
    const trained = Object.values(me.stats.trained).reduce((a, b) => a + b, 0);
    const next = g.mode === 'campaign' && r.victory && g.levelIndex < ST.data.levels.campaign.length - 1;
    const opt = (g.objectives.optional || []).map((o, i) => '<div>' + ({ done: '✔', failed: '✘', pending: '◇' }[g.optState[i]]) + ' 可选：' + o.text + '</div>').join('');
    const p = UI.panel(`
      <h2 class="${r.victory ? 'win' : 'lose'}">${r.victory ? '任务胜利' : '任务失败'}</h2>
      <div class="brief">${r.reason}</div>
      <div class="stats">
        <div>用时 <b>${Math.floor(r.time / 60)}:${String(Math.floor(r.time % 60)).padStart(2, '0')}</b></div>
        <div>采集晶矿 <b>${Math.floor(me.stats.harvested)}</b></div>
        <div>生产单位 <b>${trained}</b></div>
        <div>击毁敌军 <b>${me.stats.kills}</b></div>
        <div>损失单位 <b>${me.stats.unitsLost}</b></div>
        <div>损失建筑 <b>${me.stats.buildingsLost}</b></div>
      </div>${opt}
      <div class="row">
        <button data-a="menu">主菜单</button>
        <button data-a="retry">${r.victory ? '再玩一次' : '重试'}</button>
        ${next ? '<button data-a="next" class="primary">下一关</button>' : ''}
      </div>`);
    p.querySelector('[data-a=menu]').onclick = UI.showMain;
    p.querySelector('[data-a=retry]').onclick = () => UI.startGame(UI.lastFactory, UI.lastMusic);
    if (next) p.querySelector('[data-a=next]').onclick = () => UI.showBriefing(g.levelIndex + 1);
  };

  // ---------- 性能测试：同屏 160 个单位混战 ----------
  UI.startBenchmark = function () {
    UI.startGame(() => {
      const g = ST.buildSkirmish(0, 'dome', 'forge', 'normal', 99999);
      g.fog.disabled = true; g.ais = [];
      const cx = 40, cy = 40;
      const A = ['lightInfantry', 'assaultCar', 'heavyTank', 'lightInfantry'], B = ['shieldTrooper', 'rocketTrooper', 'flameMech', 'railgunCar'];
      for (let i = 0; i < 80; i++) {
        const p1 = g.map.nearestPassable(cx - 8 - (i % 8), cy - 6 + ((i / 8) | 0), 6), p2 = g.map.nearestPassable(cx + 8 + (i % 8), cy - 6 + ((i / 8) | 0), 6);
        if (p1) g.addUnit(A[i % 4], 0, (p1[0] + 0.5) * ST.TS, (p1[1] + 0.5) * ST.TS);
        if (p2) g.addUnit(B[i % 4], 1, (p2[0] + 0.5) * ST.TS, (p2[1] + 0.5) * ST.TS);
      }
      for (const u of g.units) if (u.weapon) u.commandMove(g, cx * ST.TS + (u.owner ? -64 : 64), u.y, true);
      g.centerOn(cx * ST.TS, cy * ST.TS);
      g.benchmark = true;
      return g;
    }, 'lava');
  };
})();
