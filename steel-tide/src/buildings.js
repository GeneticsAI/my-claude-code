// 建筑：放置规则、炮塔逻辑、废墟、绘制
(function () {
  'use strict';
  const ST = window.ST = window.ST || {};
  const PI2 = Math.PI * 2;

  class Building {
    constructor(game, type, owner, tx, ty, opts) {
      opts = opts || {};
      const def = ST.data.buildings[type];
      this.id = ST.nextId(); this.kind = 'building'; this.type = type; this.def = def; this.owner = owner;
      this.player = game.players[owner]; this.faction = this.player.faction;
      this.tx = tx; this.ty = ty; this.w = def.w; this.h = def.h;
      this.x = (tx + def.w / 2) * ST.TS; this.y = (ty + def.h / 2) * ST.TS;
      this.radius = Math.max(def.w, def.h) * ST.TS / 2;
      this.maxHp = def.hp; this.hp = def.hp * (opts.hpFrac || 1);
      this.buildAnim = opts.instant ? 1 : 0; this.noFreeUnit = !!opts.noFreeUnit;
      const wk = def.weapon ? (typeof def.weapon === 'string' ? def.weapon : def.weapon[this.faction]) : null;
      this.weapon = wk ? ST.data.weapons[wk] : null;
      this.turretAngle = owner === 0 ? -Math.PI / 2 : Math.PI / 2;
      this.cooldown = 0; this.target = null; this.scanT = Math.random() * 0.4;
      this.rally = null; this.alive = true; this.selected = false;
      this.sight = def.sight || ST.data.config.buildingSight;
      this.fxT = Math.random(); this.category = 'building'; this.hitFlash = 0;
    }
    get completed() { return this.buildAnim >= 1; }
    getArmor() { return this.def.armor || 0; }
    update(dt, game) {
      if (this.hitFlash > 0) this.hitFlash -= dt;
      if (this.buildAnim < 1) {
        this.buildAnim += dt / 1.4;
        if (this.buildAnim >= 1) { this.buildAnim = 1; game.onBuildingComplete(this); }
        return;
      }
      const onScreen = game.isOnScreen(this.x, this.y);
      this.fxT -= dt;
      if (this.fxT <= 0) {
        this.fxT = 0.12;
        if (onScreen) {
          if (this.faction === 'forge') for (const [cx, cy] of chimneys(this)) game.effects.smoke(this.tx * ST.TS + cx, this.ty * ST.TS + cy - 4, 1, true);
          const f = this.hp / this.maxHp;
          if (f < 0.5 && Math.random() < 0.6) game.effects.smoke(this.x + (Math.random() - 0.5) * this.w * 20, this.y + (Math.random() - 0.5) * this.h * 16, 1, true);
          if (f < 0.25 && Math.random() < 0.5) game.effects.add({ x: this.x + (Math.random() - 0.5) * this.w * 20, y: this.y + (Math.random() - 0.5) * this.h * 16, vx: 0, vy: -30, life: 0.5, size: 3, grow: 4, color: '255,140,40', alpha: 0.8, glow: true });
        }
      }
      if (this.weapon) this.updateTurret(dt, game);
    }
    updateTurret(dt, game) {
      if (this.cooldown > 0) this.cooldown -= dt;
      if (this.target && (!this.target.alive || game.distToEntity(this, this.target) > this.weapon.range * ST.TS + 4)) this.target = null;
      this.scanT -= dt;
      if (!this.target && this.scanT <= 0) { this.scanT = 0.4; this.target = game.findTarget(this, this.weapon.range * ST.TS); }
      if (!this.target) return;
      const want = Math.atan2(this.target.y - this.y, this.target.x - this.x);
      this.turretAngle = turnToward(this.turretAngle, want, 4 * dt);
      if (Math.abs(ST.angDiff(this.turretAngle, want)) < 0.2 && this.cooldown <= 0) {
        this.cooldown = this.weapon.cooldown * (this.player.lowPower ? 2 : 1);
        ST.fireWeapon(game, this, this.weapon, this.target, this.x + Math.cos(this.turretAngle) * 12, this.y + Math.sin(this.turretAngle) * 12 - 6, null);
      }
    }
    onDamaged(game, attacker) {
      this.hitFlash = 0.1;
      if (attacker && attacker.alive) game.callAssist(this, attacker);
      game.onBuildingAttacked(this, attacker);
    }
  }
  function turnToward(a, b, max) { const d = ST.angDiff(a, b); return Math.abs(d) <= max ? b : a + Math.sign(d) * max; }
  ST.Building = Building;

  class Ruin {
    constructor(b) {
      this.id = ST.nextId(); this.kind = 'ruin'; this.type = b.type; this.def = b.def; this.owner = b.owner; this.faction = b.faction;
      this.tx = b.tx; this.ty = b.ty; this.w = b.w; this.h = b.h; this.x = b.x; this.y = b.y; this.radius = b.radius;
      this.exists = true; this.paid = false; this.progress = 0; this.life = ST.data.config.ruinLifetime; this.alive = false;
    }
  }
  ST.Ruin = Ruin;

  // ---- 放置规则 ----
  ST.canPlaceBuilding = function (game, owner, type, tx, ty) {
    const def = ST.data.buildings[type], map = game.map;
    let explored = true;
    for (let y = ty; y < ty + def.h; y++) for (let x = tx; x < tx + def.w; x++) {
      if (!map.buildable(x, y)) return { ok: false, reason: '地形不可建造' };
      if (game.players[owner].human && !game.fog.isExplored(x, y)) explored = false;
    }
    if (!explored) return { ok: false, reason: '未探索区域' };
    // 敌方地面单位阻挡
    const x0 = tx * ST.TS, y0 = ty * ST.TS, x1 = (tx + def.w) * ST.TS, y1 = (ty + def.h) * ST.TS;
    for (const u of game.units) {
      if (u.isAir || u.owner === owner) continue;
      if (u.x > x0 - 4 && u.x < x1 + 4 && u.y > y0 - 4 && u.y < y1 + 4) return { ok: false, reason: '有敌方单位阻挡' };
    }
    // 距离：已有建筑 6 格范围内（或指挥中心旁）
    const R = ST.data.config.buildRadius;
    let near = false;
    for (const b of game.buildings) {
      if (b.owner !== owner || !b.alive) continue;
      const gx = Math.max(0, b.tx - (tx + def.w), tx - (b.tx + b.w));
      const gy = Math.max(0, b.ty - (ty + def.h), ty - (b.ty + b.h));
      if (Math.max(gx, gy) <= R) { near = true; break; }
    }
    if (!near) return { ok: false, reason: '必须建在已有建筑 ' + R + ' 格范围内' };
    return { ok: true };
  };

  // ---- 绘制 ----
  const rr = (ctx, x, y, w, h, r) => ST.roundRect(ctx, x, y, w, h, r);
  function poly(ctx, pts) { ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.closePath(); }
  function chimneys(b) {
    const W = b.w * ST.TS, H = b.h * ST.TS;
    switch (b.type) {
      case 'cc': return [[W * 0.22, H * 0.2], [W * 0.78, H * 0.2]];
      case 'power': return [[W * 0.25, H * 0.25], [W * 0.5, H * 0.18], [W * 0.75, H * 0.25]];
      case 'refinery': return [[W * 0.82, H * 0.22]];
      case 'workshop': return [[W * 0.2, H * 0.18], [W * 0.38, H * 0.18]];
      case 'barracks': return [[W * 0.78, H * 0.22]];
      default: return [];
    }
  }
  function glowCol(pal, low, a) { return 'rgba(' + pal.glowRGB + ',' + (a * (low ? 0.35 : 1)).toFixed(3) + ')'; }
  function plate(ctx, W, H, faction) {
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(4, 6, W - 2, H - 2);
    if (faction === 'dome') {
      ctx.fillStyle = '#4d5861'; rr(ctx, 2, 2, W - 4, H - 4, 6); ctx.fill();
      ctx.strokeStyle = '#7d8b96'; ctx.lineWidth = 1.5; ctx.stroke();
    } else {
      ctx.fillStyle = '#3b2620'; poly(ctx, [8, 2, W - 8, 2, W - 2, 8, W - 2, H - 8, W - 8, H - 2, 8, H - 2, 2, H - 8, 2, 8]); ctx.fill();
      ctx.strokeStyle = '#6a3a28'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#7a4a34';
      for (const [x, y] of [[6, 6], [W - 6, 6], [6, H - 6], [W - 6, H - 6]]) { ctx.beginPath(); ctx.arc(x, y, 1.6, 0, PI2); ctx.fill(); }
    }
  }
  function chimney(ctx, x, y, r, time, low) {
    ctx.fillStyle = '#2a201c'; ctx.beginPath(); ctx.arc(x, y + 2, r + 1.5, 0, PI2); ctx.fill();
    ctx.fillStyle = '#4a3a32'; ctx.beginPath(); ctx.arc(x, y, r + 1, 0, PI2); ctx.fill();
    ctx.fillStyle = 'rgba(255,' + (120 + 50 * Math.sin(time * 5 + x)).toFixed(0) + ',40,' + (low ? 0.4 : 0.95) + ')'; ctx.beginPath(); ctx.arc(x, y, r * 0.6, 0, PI2); ctx.fill();
  }

  function drawDome(ctx, b, W, H, pal, team, time, low) {
    const t = b.type;
    plate(ctx, W, H, 'dome');
    if (t === 'cc') {
      ctx.fillStyle = pal.body; poly(ctx, [14, 10, W - 14, 10, W - 6, H / 2, W - 14, H - 12, 14, H - 12, 6, H / 2]); ctx.fill();
      ctx.strokeStyle = pal.dark; ctx.lineWidth = 2; ctx.stroke();
      const g = ctx.createRadialGradient(W / 2 - 8, H / 2 - 10, 4, W / 2, H / 2, 28);
      g.addColorStop(0, '#e8f6ff'); g.addColorStop(0.5, '#9fc4dc'); g.addColorStop(1, '#4e6b80');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(W / 2, H / 2 - 2, 26, 0, PI2); ctx.fill();
      ctx.strokeStyle = 'rgba(40,60,75,0.6)'; ctx.lineWidth = 1;
      for (let k = -2; k <= 2; k++) { ctx.beginPath(); ctx.ellipse(W / 2, H / 2 - 2, Math.abs(k) * 6 + 2, 26, 0, 0, PI2); ctx.stroke(); }
      ctx.fillStyle = team; ctx.fillRect(16, H - 18, W - 32, 4);
      // 雷达
      ctx.save(); ctx.translate(W - 18, 18); ctx.rotate(time * 1.5);
      ctx.fillStyle = pal.light; ctx.fillRect(-9, -2, 18, 4); ctx.fillStyle = pal.dark; ctx.beginPath(); ctx.arc(0, 0, 3, 0, PI2); ctx.fill();
      ctx.restore();
      for (const [x, y] of [[12, H / 2], [W - 12, H / 2]]) { ctx.fillStyle = glowCol(pal, low, 0.6 + 0.4 * Math.sin(time * 3 + x)); ctx.beginPath(); ctx.arc(x, y, 2.5, 0, PI2); ctx.fill(); }
    } else if (t === 'power') {
      for (const [cx, cy] of [[W * 0.32, H * 0.42], [W * 0.68, H * 0.42]]) {
        ctx.fillStyle = pal.dark; ctx.beginPath(); ctx.arc(cx, cy + 3, 13, 0, PI2); ctx.fill();
        ctx.fillStyle = pal.body; ctx.beginPath(); ctx.arc(cx, cy, 12, 0, PI2); ctx.fill();
        ctx.fillStyle = pal.light; ctx.beginPath(); ctx.arc(cx, cy, 8, 0, PI2); ctx.fill();
        ctx.fillStyle = glowCol(pal, low, 0.55 + 0.45 * Math.sin(time * 4 + cx)); ctx.beginPath(); ctx.arc(cx, cy, 5, 0, PI2); ctx.fill();
      }
      ctx.fillStyle = pal.metal; ctx.fillRect(W * 0.32, H * 0.72, W * 0.36, 7);
      ctx.fillStyle = team; ctx.fillRect(8, H - 12, 10, 4);
    } else if (t === 'refinery') {
      ctx.fillStyle = '#c9a43a'; for (let x = W / 2 - 14; x < W / 2 + 14; x += 8) { ctx.fillRect(x, H - 14, 4, 10); }
      ctx.fillStyle = pal.body; rr(ctx, 6, 6, W * 0.42, H - 22, 4); ctx.fill();
      ctx.fillStyle = pal.dark; ctx.beginPath(); ctx.arc(W * 0.24, H * 0.38, 14, 0, PI2); ctx.fill();
      ctx.fillStyle = 'rgba(60,240,230,0.85)'; ctx.beginPath(); ctx.arc(W * 0.24, H * 0.38, 9, 0, PI2); ctx.fill();
      ctx.fillStyle = pal.light; rr(ctx, W * 0.5, 8, W * 0.44, H - 26, 4); ctx.fill();
      ctx.strokeStyle = pal.dark; ctx.lineWidth = 1; for (let x = W * 0.55; x < W * 0.92; x += 7) { ctx.beginPath(); ctx.moveTo(x, 10); ctx.lineTo(x, H - 20); ctx.stroke(); }
      ctx.fillStyle = glowCol(pal, low, 0.8); ctx.fillRect(W * 0.5, H - 22, W * 0.44, 3);
      ctx.fillStyle = team; ctx.fillRect(W * 0.52, 10, 8, 5);
    } else if (t === 'barracks') {
      ctx.fillStyle = pal.body; rr(ctx, 6, 8, W - 12, H - 16, 12); ctx.fill();
      ctx.strokeStyle = pal.dark; ctx.lineWidth = 1.5;
      for (let x = 14; x < W - 10; x += 8) { ctx.beginPath(); ctx.moveTo(x, 10); ctx.lineTo(x, H - 10); ctx.stroke(); }
      ctx.fillStyle = '#2b3238'; ctx.fillRect(W / 2 - 8, H - 16, 16, 10);
      ctx.fillStyle = glowCol(pal, low, 0.9); ctx.fillRect(W / 2 - 8, H - 17, 16, 2);
      ctx.fillStyle = team; ctx.fillRect(10, 12, 6, 6);
    } else if (t === 'workshop') {
      ctx.fillStyle = pal.body; rr(ctx, 6, 8, W - 12, H - 18, 6); ctx.fill();
      ctx.fillStyle = pal.light; rr(ctx, 10, 12, W - 20, H * 0.4, 4); ctx.fill();
      ctx.strokeStyle = pal.metal; ctx.lineWidth = 1; for (let x = 16; x < W - 14; x += 10) { ctx.beginPath(); ctx.moveTo(x, 13); ctx.lineTo(x, 12 + H * 0.4); ctx.stroke(); }
      ctx.fillStyle = '#2b3238'; ctx.fillRect(W / 2 - 22, H - 34, 44, 24);
      ctx.fillStyle = '#c9a43a'; for (let x = W / 2 - 22; x < W / 2 + 22; x += 8) ctx.fillRect(x, H - 34, 4, 3);
      ctx.fillStyle = glowCol(pal, low, 0.8); ctx.fillRect(W / 2 - 22, H - 12, 44, 2);
      ctx.strokeStyle = '#e0b93c'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(W - 14, H - 14); ctx.lineTo(W - 14, 14); ctx.lineTo(W - 40, 14); ctx.stroke();
      ctx.fillStyle = team; ctx.fillRect(12, H - 16, 10, 4);
    } else if (t === 'techcenter') {
      ctx.fillStyle = pal.body; poly(ctx, [W / 2, 6, W - 8, H * 0.35, W - 10, H - 10, 10, H - 10, 8, H * 0.35]); ctx.fill();
      ctx.strokeStyle = pal.dark; ctx.lineWidth = 1.5; ctx.stroke();
      const pulse = 0.5 + 0.5 * Math.sin(time * 3);
      ctx.fillStyle = glowCol(pal, low, 0.25 + 0.2 * pulse); ctx.beginPath(); ctx.arc(W / 2, H * 0.45, 16, 0, PI2); ctx.fill();
      ctx.fillStyle = glowCol(pal, low, 0.9); ctx.beginPath(); ctx.arc(W / 2, H * 0.45, 7, 0, PI2); ctx.fill();
      ctx.strokeStyle = glowCol(pal, low, 0.6); ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(W / 2, H * 0.45, 13, 5, time, 0, PI2); ctx.stroke();
      ctx.fillStyle = team; ctx.fillRect(12, H - 16, 8, 4);
    } else if (t === 'turret') {
      ctx.fillStyle = pal.dark; ctx.beginPath(); ctx.arc(W / 2, H / 2, 12, 0, PI2); ctx.fill();
      ctx.fillStyle = pal.body; ctx.beginPath(); ctx.arc(W / 2, H / 2, 9, 0, PI2); ctx.fill();
      ctx.save(); ctx.translate(W / 2, H / 2); ctx.rotate(ST.snap8(b.turretAngle));
      ctx.fillStyle = '#2f363d'; ctx.fillRect(2, -3.5, 15, 2.6); ctx.fillRect(2, 1, 15, 2.6);
      ctx.fillStyle = pal.light; rr(ctx, -6, -6, 12, 12, 3); ctx.fill();
      ctx.fillStyle = glowCol(pal, low, 0.9); ctx.fillRect(-2, -1.5, 4, 3);
      ctx.restore();
      ctx.fillStyle = team; ctx.fillRect(3, H - 6, 5, 3);
    }
  }
  function drawForge(ctx, b, W, H, pal, team, time, low) {
    const t = b.type;
    plate(ctx, W, H, 'forge');
    const heat = (a) => 'rgba(255,' + (110 + 60 * Math.sin(time * 4 + W)).toFixed(0) + ',30,' + (a * (low ? 0.4 : 1)).toFixed(2) + ')';
    if (t === 'cc') {
      ctx.fillStyle = pal.dark; poly(ctx, [10, 14, W - 10, 14, W - 6, H - 10, 6, H - 10]); ctx.fill();
      ctx.fillStyle = pal.body; poly(ctx, [18, 22, W - 18, 22, W - 14, H - 18, 14, H - 18]); ctx.fill();
      ctx.fillStyle = pal.light; poly(ctx, [28, 30, W - 28, 30, W - 24, H - 28, 24, H - 28]); ctx.fill();
      ctx.fillStyle = heat(0.95); poly(ctx, [W / 2 - 12, H - 18, W / 2 + 12, H - 18, W / 2 + 8, H - 30, W / 2 - 8, H - 30]); ctx.fill();
      ctx.strokeStyle = pal.dark; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(W / 2, 30); ctx.lineTo(W / 2, H - 30); ctx.stroke();
      ctx.fillStyle = team; poly(ctx, [W / 2 - 6, 4, W / 2 + 6, 4, W / 2 + 6, 14, W / 2, 11, W / 2 - 6, 14]); ctx.fill();
    } else if (t === 'power') {
      ctx.fillStyle = pal.body; poly(ctx, [8, 14, W - 8, 14, W - 4, H - 8, 4, H - 8]); ctx.fill();
      ctx.fillStyle = pal.dark; ctx.fillRect(12, H * 0.5, W - 24, 10);
      ctx.fillStyle = heat(0.9); ctx.fillRect(14, H * 0.5 + 2, W - 28, 6);
      ctx.fillStyle = team; ctx.fillRect(6, H - 14, 8, 4);
    } else if (t === 'refinery') {
      ctx.fillStyle = '#c9a43a'; for (let x = W / 2 - 14; x < W / 2 + 14; x += 8) ctx.fillRect(x, H - 14, 4, 10);
      ctx.fillStyle = pal.body; poly(ctx, [6, 10, W * 0.5, 6, W * 0.55, H - 20, 6, H - 18]); ctx.fill();
      ctx.fillStyle = pal.dark; ctx.beginPath(); ctx.arc(W * 0.27, H * 0.4, 13, 0, PI2); ctx.fill();
      ctx.fillStyle = heat(0.9); ctx.beginPath(); ctx.arc(W * 0.27, H * 0.4, 8, 0, PI2); ctx.fill();
      ctx.fillStyle = pal.light; poly(ctx, [W * 0.58, 10, W - 8, 10, W - 6, H - 20, W * 0.6, H - 20]); ctx.fill();
      ctx.fillStyle = 'rgba(60,240,230,0.8)'; ctx.fillRect(W * 0.62, H * 0.45, W * 0.25, 5);
      ctx.fillStyle = team; ctx.fillRect(10, H - 24, 8, 4);
    } else if (t === 'barracks') {
      ctx.fillStyle = pal.body; poly(ctx, [6, 12, W / 2, 4, W - 6, 12, W - 6, H - 8, 6, H - 8]); ctx.fill();
      ctx.fillStyle = pal.dark; ctx.fillRect(W / 2 - 8, H - 18, 16, 10);
      ctx.fillStyle = heat(0.8); ctx.fillRect(W / 2 - 6, H - 16, 12, 2);
      ctx.strokeStyle = pal.light; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(10, 20); ctx.lineTo(W - 10, 20); ctx.stroke();
      ctx.fillStyle = team; poly(ctx, [10, 24, 18, 24, 18, 34, 14, 31, 10, 34]); ctx.fill();
    } else if (t === 'workshop') {
      ctx.fillStyle = pal.body; poly(ctx, [6, 18, W * 0.5, 6, W - 6, 18, W - 6, H - 8, 6, H - 8]); ctx.fill();
      ctx.fillStyle = pal.light; poly(ctx, [12, 22, W * 0.5, 12, W - 12, 22, W - 12, 34, 12, 34]); ctx.fill();
      ctx.fillStyle = pal.dark; ctx.fillRect(W / 2 - 22, H - 36, 44, 28);
      ctx.fillStyle = heat(0.85); ctx.fillRect(W / 2 - 20, H - 14, 40, 4);
      ctx.strokeStyle = '#2a1a14'; ctx.lineWidth = 2; for (let x = W / 2 - 18; x < W / 2 + 22; x += 8) { ctx.beginPath(); ctx.moveTo(x, H - 34); ctx.lineTo(x, H - 16); ctx.stroke(); }
      ctx.fillStyle = team; ctx.fillRect(W - 22, H - 18, 10, 4);
    } else if (t === 'techcenter') {
      ctx.fillStyle = pal.dark; poly(ctx, [W / 2, 4, W - 8, H / 2, W / 2, H - 6, 8, H / 2]); ctx.fill();
      ctx.fillStyle = pal.body; poly(ctx, [W / 2, 12, W - 16, H / 2, W / 2, H - 14, 16, H / 2]); ctx.fill();
      const p = 0.5 + 0.5 * Math.sin(time * 3);
      ctx.fillStyle = heat(0.3 + 0.3 * p); ctx.beginPath(); ctx.arc(W / 2, H / 2, 14, 0, PI2); ctx.fill();
      ctx.fillStyle = heat(1); ctx.beginPath(); ctx.arc(W / 2, H / 2, 6, 0, PI2); ctx.fill();
      ctx.fillStyle = team; ctx.fillRect(8, H - 12, 8, 4);
    } else if (t === 'turret') {
      ctx.fillStyle = pal.dark; poly(ctx, [W / 2 - 6, 3, W / 2 + 6, 3, W - 3, W / 2 - 6, W - 3, W / 2 + 6, W / 2 + 6, H - 3, W / 2 - 6, H - 3, 3, H / 2 + 6, 3, H / 2 - 6]); ctx.fill();
      ctx.save(); ctx.translate(W / 2, H / 2); ctx.rotate(ST.snap8(b.turretAngle));
      ctx.fillStyle = pal.body; ctx.fillRect(-7, -8, 16, 16);
      ctx.fillStyle = '#2a1e1a'; for (const [x, y] of [[4, -6], [4, 1], [-3, -6], [-3, 1]]) { ctx.beginPath(); ctx.arc(x + 3, y + 2.5, 2.3, 0, PI2); ctx.fill(); }
      ctx.fillStyle = heat(0.9); ctx.fillRect(-7, -1, 3, 2);
      ctx.restore();
      ctx.fillStyle = team; ctx.fillRect(3, H - 7, 5, 3);
    }
    for (const [cx, cy] of chimneys(b)) chimney(ctx, cx, cy, 4, time, low);
  }

  ST.drawBuilding = function (ctx, b, time, team) {
    const W = b.w * ST.TS, H = b.h * ST.TS;
    const pal = ST.PALETTE[b.faction];
    const low = b.player ? b.player.lowPower : false;
    ctx.save();
    ctx.translate(b.tx * ST.TS, b.ty * ST.TS);
    if (b.buildAnim < 1) {
      const p = Math.max(0, b.buildAnim);
      ctx.strokeStyle = 'rgba(150,230,255,0.7)'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
      ctx.strokeRect(2, 2, W - 4, H - 4);
      for (let x = 8; x < W; x += 12) { ctx.beginPath(); ctx.moveTo(x, 2); ctx.lineTo(x, H - 2); ctx.stroke(); }
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.rect(0, H * (1 - p), W, H * p + 4); ctx.clip();
    }
    (b.faction === 'dome' ? drawDome : drawForge)(ctx, b, W, H, pal, team, time, low);
    if (b.hitFlash > 0) { ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(0, 0, W, H); }
    ctx.restore();
  };
  ST.drawBuildingOutline = function (ctx, g, color) {
    const W = g.w * ST.TS, H = g.h * ST.TS;
    ctx.save(); ctx.translate(g.tx * ST.TS, g.ty * ST.TS);
    ctx.strokeStyle = color || 'rgba(200,200,200,0.55)'; ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    if (g.faction === 'forge') poly(ctx, [8, 2, W - 8, 2, W - 2, 8, W - 2, H - 8, W - 8, H - 2, 8, H - 2, 2, H - 8, 2, 8]);
    else rr(ctx, 2, 2, W - 4, H - 4, 6);
    ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeRect(W * 0.25, H * 0.25, W * 0.5, H * 0.5);
    ctx.restore();
  };
  ST.drawRuin = function (ctx, r, time) {
    const W = r.w * ST.TS, H = r.h * ST.TS;
    ctx.save(); ctx.translate(r.tx * ST.TS, r.ty * ST.TS);
    ctx.fillStyle = 'rgba(20,15,12,0.55)'; rr(ctx, 2, 2, W - 4, H - 4, 4); ctx.fill();
    const s = r.tx * 7 + r.ty * 13;
    for (let k = 0; k < r.w * r.h * 3; k++) {
      const x = ST.hash2(s, k, 1) * (W - 12) + 4, y = ST.hash2(k, s, 2) * (H - 12) + 4;
      ctx.fillStyle = k % 3 ? '#4a4340' : '#2c2624'; ctx.fillRect(x, y, 4 + ST.hash2(k, k, 3) * 8, 3 + ST.hash2(k, 1, k) * 6);
    }
    if (r.paid) {
      ctx.fillStyle = 'rgba(140,230,255,0.25)'; ctx.fillRect(0, H * (1 - r.progress), W, H * r.progress);
    }
    if (Math.sin(time * 2 + s) > 0.6) { ctx.fillStyle = 'rgba(255,120,40,0.5)'; ctx.fillRect(W / 2 - 2, H / 2 - 2, 4, 4); }
    ctx.restore();
  };
  ST.makeBuildingIcon = function (type, faction, owner) {
    const def = ST.data.buildings[type];
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 40;
    const g = cv.getContext('2d');
    const s = Math.min(60 / (def.w * ST.TS), 38 / (def.h * ST.TS)) * (def.w === 1 ? 0.95 : 1);
    g.translate(32 - def.w * ST.TS * s / 2, 20 - def.h * ST.TS * s / 2); g.scale(s, s);
    ST.drawBuilding(g, { type, def, faction, tx: 0, ty: 0, w: def.w, h: def.h, buildAnim: 1, turretAngle: -0.6, hitFlash: 0, player: null }, 0.5, ST.data.config.playerColors[owner || 0]);
    return cv;
  };
})();
