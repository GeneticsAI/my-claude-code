// 游戏循环、世界状态、战斗结算、关卡与胜负判定
(function () {
  'use strict';
  const ST = window.ST = window.ST || {};
  const L = ST.LAYOUT = { W: 1280, H: 720, left: 196, right: 208, top: 34 };
  L.vx = L.left; L.vy = L.top; L.vw = L.W - L.left - L.right; L.vh = L.H - L.top;
  const STEP = 1 / 60;
  const CELL = 128;

  class Game {
    constructor(levelDef, opts) {
      ST.resetIds();
      this.def = levelDef; this.opts = opts;
      this.mode = opts.mode; this.levelIndex = opts.levelIndex;
      this.time = 0; this.state = 'playing'; this.paused = false;
      this.map = new ST.GameMap(levelDef);
      this.map.prerender();
      this.effects = new ST.Effects();
      this.units = []; this.buildings = []; this.ruins = []; this.projectiles = [];
      this.buildingById = new Map(); this.oreClaims = {};
      this.pathQueue = []; this.messages = []; this.markers = [];
      this.selection = []; this.groups = {};
      this.cam = { x: 0, y: 0 };
      this.ais = [];
      const diff = ST.data.config.difficulty[opts.difficulty || 'normal'];
      // 玩家
      this.players = []; this.teams = [];
      const pdefs = opts.players;
      pdefs.forEach((pd, i) => {
        const isAI = !pd.human && !pd.neutral;
        const p = new ST.Player(i, { faction: pd.faction, human: pd.human, neutral: pd.neutral, ai: pd.ai, credits: pd.credits,
          incomeMult: isAI ? diff.incomeMultiplier : 1, buildSpeedMult: isAI ? diff.buildSpeedMultiplier : 1 });
        this.players.push(p); this.teams.push(pd.team != null ? pd.team : (pd.neutral ? 0 : i));
      });
      this.human = this.players.findIndex((p) => p.human);
      this.fog = new ST.Fog(this.map, this.human);
      if (opts.noFog) this.fog.disabled = true;
      // 实体
      pdefs.forEach((pd, i) => {
        for (const e of pd.entities || []) {
          if (e.building) this.addBuilding(e.building, i, e.x, e.y, { instant: true, noFreeUnit: true });
          else if (e.unit) {
            const n = e.count || 1;
            for (let k = 0; k < n; k++) {
              const p = this.map.nearestPassable(e.x + (k % 3), e.y + ((k / 3) | 0), 6) || [e.x, e.y];
              const u = this.addUnit(e.unit, i, (p[0] + 0.5) * ST.TS + (Math.random() - 0.5) * 8, (p[1] + 0.5) * ST.TS + (Math.random() - 0.5) * 8);
              if (e.tag) u.tag = e.tag;
              if (pd.faction === 'forge' && e.unit === 'harvester') u.commandHarvest(this, null);
            }
          }
        }
        if (!pd.human && !pd.neutral && pd.ai) this.ais.push(new ST.AI(this, i, pd.ai, pd));
      });
      // 镜头
      const cam = pdefs[this.human].camera || [10, 10];
      this.centerOn((cam[0] + 0.5) * ST.TS, (cam[1] + 0.5) * ST.TS);
      // 目标
      this.objectives = opts.objectives || { main: { type: 'destroyAll', text: '摧毁敌方全部建筑' }, optional: [] };
      this.optState = (this.objectives.optional || []).map(() => 'pending');
      this.tutorial = opts.tutorial || null; this.tutStep = 0;
      this.checkT = 0;
      this.grid = null; this.gw = Math.ceil(this.map.w * ST.TS / CELL); this.gh = Math.ceil(this.map.h * ST.TS / CELL);
      this.grid = new Array(this.gw * this.gh); for (let i = 0; i < this.grid.length; i++) this.grid[i] = [];
      this.fog.update(this, 0, true);
      this.stats = { start: performance.now() };
      this.fps = 60;
    }

    // ---------- 实体管理 ----------
    addUnit(type, owner, x, y) {
      const u = new ST.Unit(this, type, owner, x, y);
      this.units.push(u);
      return u;
    }
    addBuilding(type, owner, tx, ty, opts) {
      const b = new ST.Building(this, type, owner, tx, ty, opts);
      for (let y = ty; y < ty + b.h; y++) for (let x = tx; x < tx + b.w; x++) if (this.map.inBounds(x, y)) this.map.occ[y * this.map.w + x] = b.id;
      this.buildings.push(b); this.buildingById.set(b.id, b);
      this.map.version++;
      // 把压在地基上的单位挤出去
      for (const u of this.units) {
        if (u.isAir) continue;
        const utx = u.tx, uty = u.ty;
        if (utx >= tx && utx < tx + b.w && uty >= ty && uty < ty + b.h) {
          const p = this.map.nearestPassable(utx, uty, 8);
          if (p) { u.x = (p[0] + 0.5) * ST.TS; u.y = (p[1] + 0.5) * ST.TS; u.path = null; }
        }
      }
      return b;
    }
    onBuildingComplete(b) {
      this.effects.buildFlash(b.x, b.y, b.w * ST.TS, b.h * ST.TS);
      const p = this.players[b.owner];
      if (p.human) { this.sfx('complete'); this.notify(b.owner, this.buildingName(b.type, b.owner) + ' 已完工', '#9fe8ff'); }
      if (b.def.freeUnit && !b.noFreeUnit) {
        const t = b.def.freeUnit[b.faction];
        if (t) {
          const pos = this.exitPoint(b);
          const u = this.addUnit(t, b.owner, pos.x, pos.y);
          if (u.def.canHarvest) u.commandHarvest(this, null);
        }
      }
    }
    exitPoint(b) {
      const p = this.map.nearestPassable(b.tx + Math.floor(b.w / 2), b.ty + b.h, 8) || [b.tx, b.ty + b.h];
      return { x: (p[0] + 0.5) * ST.TS, y: (p[1] + 0.5) * ST.TS };
    }
    spawnFromProducer(owner, type) {
      const def = ST.data.units[type], p = this.players[owner];
      let cands = this.buildings.filter((b) => b.owner === owner && b.alive && b.completed && def.producedBy.includes(b.type));
      if (!cands.length) return null;
      cands.sort((a, b) => (def.producedBy.indexOf(a.type) - def.producedBy.indexOf(b.type)) || ((b.primary ? 1 : 0) - (a.primary ? 1 : 0)) || (b.id - a.id));
      const prod = cands[0];
      const pos = def.category === 'air' ? { x: prod.x, y: prod.y } : this.exitPoint(prod);
      const u = this.addUnit(type, owner, pos.x, pos.y);
      u.angle = Math.PI / 2; u.turretAngle = u.angle;
      if (prod.rally) {
        if (u.def.canHarvest && this.map.ore[this.map.idx(Math.floor(prod.rally.x / ST.TS), Math.floor(prod.rally.y / ST.TS))] > 0) u.commandHarvest(this, this.map.idx(Math.floor(prod.rally.x / ST.TS), Math.floor(prod.rally.y / ST.TS)));
        else u.commandMove(this, prod.rally.x + (Math.random() - 0.5) * 20, prod.rally.y + (Math.random() - 0.5) * 20, !!u.weapon);
      } else if (u.def.autoHarvest) u.commandHarvest(this, null);
      else if (!u.isAir) {
        const q = this.map.nearestPassable(Math.floor(pos.x / ST.TS), Math.floor(pos.y / ST.TS) + 1, 4);
        if (q) u.commandMove(this, (q[0] + 0.5) * ST.TS, (q[1] + 0.5) * ST.TS, true);
      }
      if (!p.human) for (const ai of this.ais) if (ai.owner === owner) ai.onUnitSpawn(u);
      return u;
    }
    killEntity(e, killer) {
      if (!e.alive) return;
      e.alive = false;
      const owner = this.players[e.owner];
      if (killer && this.players[killer.owner]) { this.players[killer.owner].stats.kills++; if (killer.kills != null) killer.kills++; }
      if (e.kind === 'unit') {
        owner.stats.unitsLost++;
        if (e.category === 'vehicle') owner.stats.vehicleLossTimes.push(this.time);
        e.releaseClaim();
        const big = e.category === 'vehicle' ? 1 : e.isAir ? 0.7 : 0.35;
        if (this.isOnScreen(e.x, e.y)) this.effects.explosion(e.x, e.y - e.z, big);
        if (e.category !== 'infantry') this.sfx('explode', e.x, e.y);
      } else if (e.kind === 'building') {
        owner.stats.buildingsLost++;
        for (let y = e.ty; y < e.ty + e.h; y++) for (let x = e.tx; x < e.tx + e.w; x++) this.map.occ[y * this.map.w + x] = 0;
        for (let i = 0; i < 4 + e.w * e.h; i++) setTimeout(() => this.effects.explosion(e.x + (Math.random() - 0.5) * e.w * 28, e.y + (Math.random() - 0.5) * e.h * 28, 0.9 + Math.random() * 0.6), i * 90);
        this.sfx('explode', e.x, e.y);
        const ruin = new ST.Ruin(e);
        for (let y = e.ty; y < e.ty + e.h; y++) for (let x = e.tx; x < e.tx + e.w; x++) this.map.occ[y * this.map.w + x] = ruin.id;
        this.ruins.push(ruin);
        // 生产队列中依赖该建筑的项目会自动暂停
        if (owner.human) this.notify(e.owner, this.buildingName(e.type, e.owner) + ' 被摧毁！', '#ff7a5a');
        this.map.version++;
      }
    }
    restoreRuin(r) {
      if (!r.exists) return;
      r.exists = false;
      this.ruins = this.ruins.filter((x) => x !== r);
      for (let y = r.ty; y < r.ty + r.h; y++) for (let x = r.tx; x < r.tx + r.w; x++) this.map.occ[y * this.map.w + x] = 0;
      const b = this.addBuilding(r.type, r.owner, r.tx, r.ty, { noFreeUnit: true });
      if (this.players[r.owner].human) this.notify(r.owner, this.buildingName(r.type, r.owner) + ' 已修复', '#9fe8ff');
      return b;
    }

    // ---------- 关系与查询 ----------
    isEnemy(a, b) { return a !== b && this.teams[a] !== this.teams[b]; }
    isAlly(a, b) { return a === b || this.teams[a] === this.teams[b]; }
    buildingName(type, owner) {
      const d = ST.data.buildings[type]; if (!d) return type;
      const f = this.players[owner] ? this.players[owner].faction : 'dome';
      return (d.names && d.names[f]) || d.name;
    }
    distToEntity(a, e) {
      if (e.kind === 'building' || e.kind === 'ruin') {
        const x0 = e.tx * ST.TS, y0 = e.ty * ST.TS, x1 = x0 + e.w * ST.TS, y1 = y0 + e.h * ST.TS;
        const dx = Math.max(x0 - a.x, 0, a.x - x1), dy = Math.max(y0 - a.y, 0, a.y - y1);
        return Math.hypot(dx, dy);
      }
      return Math.max(0, Math.hypot(e.x - a.x, e.y - a.y) - (e.radius || 0) * 0.6);
    }
    rebuildGrid() {
      for (const c of this.grid) c.length = 0;
      for (const u of this.units) {
        if (!u.alive) continue;
        const cx = Math.min(this.gw - 1, Math.max(0, (u.x / CELL) | 0)), cy = Math.min(this.gh - 1, Math.max(0, (u.y / CELL) | 0));
        this.grid[cy * this.gw + cx].push(u);
      }
    }
    unitsNear(x, y, r, fn) {
      const c0 = Math.max(0, ((x - r) / CELL) | 0), c1 = Math.min(this.gw - 1, ((x + r) / CELL) | 0);
      const r0 = Math.max(0, ((y - r) / CELL) | 0), r1 = Math.min(this.gh - 1, ((y + r) / CELL) | 0);
      for (let cy = r0; cy <= r1; cy++) for (let cx = c0; cx <= c1; cx++) {
        const cell = this.grid[cy * this.gw + cx];
        for (let i = 0; i < cell.length; i++) fn(cell[i]);
      }
    }
    findTarget(shooter, range) {
      const w = shooter.weapon; if (!w) return null;
      let best = null, bestScore = Infinity;
      const owner = shooter.owner;
      this.unitsNear(shooter.x, shooter.y, range + 32, (u) => {
        if (!u.alive || !this.isEnemy(owner, u.owner) || !ST.canAttack(w, u)) return;
        const d = Math.hypot(u.x - shooter.x, u.y - shooter.y);
        if (d > range + u.radius) return;
        const s = d - (u.weapon ? 40 : 0);
        if (s < bestScore) { bestScore = s; best = u; }
      });
      for (const b of this.buildings) {
        if (!b.alive || !this.isEnemy(owner, b.owner) || !ST.canAttack(w, b)) continue;
        if (Math.abs(b.x - shooter.x) > range + 100 || Math.abs(b.y - shooter.y) > range + 100) continue;
        const d = this.distToEntity(shooter, b);
        if (d > range) continue;
        const s = d + (b.weapon ? 20 : 140);
        if (s < bestScore) { bestScore = s; best = b; }
      }
      return best;
    }
    callAssist(victim, attacker) {
      const R = ST.data.config.assistRadius * ST.TS;
      this.unitsNear(victim.x, victim.y, R, (u) => {
        if (u === victim || !u.alive || u.owner !== victim.owner || !u.weapon || u.target || u.forced) return;
        if (u.order.type !== 'idle') return;
        if (!ST.canAttack(u.weapon, attacker)) return;
        if (Math.hypot(u.x - victim.x, u.y - victim.y) > R) return;
        u.target = attacker; u.path = null;
      });
      const ai = this.ais.find((a) => a.owner === victim.owner);
      if (ai) ai.onAttacked(victim, attacker);
    }
    hit(shooter, owner, weapon, category, target, falloff) {
      if (!target.alive) return;
      const dmg = ST.computeDamage(weapon, this.players[owner], category, target, falloff);
      if (dmg <= 0) return;
      target.hp -= dmg;
      target.onDamaged(this, shooter && shooter.alive ? shooter : null);
      if (target.hp <= 0) this.killEntity(target, shooter);
    }
    splash(shooter, owner, weapon, category, x, y, primary) {
      const R = (weapon.splash || 0.5) * ST.TS;
      if (primary && primary.alive) this.hit(shooter, owner, weapon, category, primary, 1);
      this.unitsNear(x, y, R + 16, (u) => {
        if (u === primary || !u.alive || !this.isEnemy(owner, u.owner)) return;
        if (u.isAir && weapon.type !== 'rocket' && weapon.type !== 'machinegun') return;
        const d = Math.hypot(u.x - x, u.y - y);
        if (d > R + u.radius) return;
        this.hit(shooter, owner, weapon, category, u, 0.5);
      });
      for (const b of this.buildings) {
        if (b === primary || !b.alive || !this.isEnemy(owner, b.owner)) continue;
        if (this.distToEntity({ x, y }, b) <= R) this.hit(shooter, owner, weapon, category, b, 0.5);
      }
    }
    onBuildingAttacked(b, attacker) {
      const p = this.players[b.owner];
      if (p.human && this.time - p.lastAttackNotice > ST.data.config.underAttackNoticeInterval) {
        p.lastAttackNotice = this.time; this.notify(b.owner, '我方基地遭受攻击！', '#ff7a5a'); this.sfx('alert');
        this.minimapPing = { x: b.x, y: b.y, t: 2 };
      }
    }
    findOre(x, y, maxTiles, exclude) {
      const W = this.map.w, TS = ST.TS;
      let best = -1, bestS = Infinity; const maxD = maxTiles * TS;
      for (const i of this.map.oreTiles) {
        if (exclude && exclude.has(i)) continue;
        const ox = (i % W + 0.5) * TS, oy = ((i / W | 0) + 0.5) * TS;
        const d = Math.hypot(ox - x, oy - y);
        if (d > maxD) continue;
        const s = d + (this.oreClaims[i] || 0) * TS * 2.5;
        if (s < bestS) { bestS = s; best = i; }
      }
      return best;
    }
    depleteOre(i) { this.map.ore[i] = 0; this.map.oreTiles.delete(i); }
    findNearestBuilding(owner, type, x, y) {
      let best = null, bd = Infinity;
      for (const b of this.buildings) {
        if (!b.alive || b.owner !== owner || b.type !== type || !b.completed) continue;
        const d = Math.hypot(b.x - x, b.y - y); if (d < bd) { bd = d; best = b; }
      }
      return best;
    }
    dockPoint(ref) {
      if (!ref._dock || ref._dockV !== this.map.version) {
        const p = this.map.nearestPassable(ref.tx + Math.floor(ref.w / 2), ref.ty + ref.h, 5) || [ref.tx, ref.ty + ref.h];
        ref._dock = { x: (p[0] + 0.5) * ST.TS, y: (p[1] + 0.5) * ST.TS }; ref._dockV = this.map.version;
      }
      return ref._dock;
    }
    depositOre(owner, amount, x, y) {
      const p = this.players[owner];
      const v = Math.round(amount * p.incomeMult);
      p.credits += v; p.stats.harvested += amount;
      if (p.human && this.isOnScreen(x, y)) this.effects.text(x, y - 14, '+' + v, '#7ff6ee');
    }
    adjacentTile(e, unit) {
      if (e.kind !== 'building' && e.kind !== 'ruin') return [Math.floor(e.x / ST.TS), Math.floor(e.y / ST.TS)];
      let best = null, bd = Infinity;
      for (let y = e.ty - 1; y <= e.ty + e.h; y++) for (let x = e.tx - 1; x <= e.tx + e.w; x++) {
        if (x >= e.tx && x < e.tx + e.w && y >= e.ty && y < e.ty + e.h) continue;
        if (!this.map.passable(x, y)) continue;
        const d = Math.hypot((x + 0.5) * ST.TS - unit.x, (y + 0.5) * ST.TS - unit.y);
        if (d < bd) { bd = d; best = [x, y]; }
      }
      return best || this.map.nearestPassable(e.tx, e.ty + e.h, 6);
    }
    requestPath(unit, tx, ty) {
      if (!unit.pathReq) this.pathQueue.push(unit);
      unit.pathReq = { tx, ty }; unit.pathPending = true;
    }
    processPaths(budgetMs) {
      const t0 = performance.now(); let n = 0;
      while (this.pathQueue.length && (n < 2 || performance.now() - t0 < budgetMs)) {
        const u = this.pathQueue.shift(); const r = u.pathReq; u.pathReq = null;
        if (!u.alive || !r) continue;
        const path = this.map.findPath(u.tx, u.ty, r.tx, r.ty);
        u.pathPending = false; u.pathIdx = 0; u.stuckT = 0; u.stuckRef = 1e9;
        if (path && path.length) { u.path = path; u.pathFailed = false; }
        else { u.path = null; u.pathFailed = true; }
        n++;
      }
    }

    // ---------- 通知与音效 ----------
    notify(owner, text, color) {
      if (owner !== this.human) return;
      if (this.messages.length && this.messages[this.messages.length - 1].text === text) { this.messages[this.messages.length - 1].t = 5; return; }
      this.messages.push({ text, color: color || '#e8f0f6', t: 5 });
      if (this.messages.length > 5) this.messages.shift();
    }
    lowFunds(owner) {
      const p = this.players[owner];
      if (!p.human) return;
      if (this.time - p.lastLowFunds > ST.data.config.lowFundsNoticeInterval) {
        p.lastLowFunds = this.time; this.notify(owner, '资金不足，生产已暂停', '#ffb347'); this.sfx('lowfunds');
      }
    }
    sfx(name, x, y) {
      if (x == null) { ST.Audio.sfx(name); return; }
      const cx = this.cam.x + L.vw / 2, cy = this.cam.y + L.vh / 2;
      const d = Math.hypot(x - cx, y - cy);
      if (d > 1100) return;
      const vol = d < 500 ? 1 : 1 - (d - 500) / 600;
      ST.Audio.sfx(name, vol * 0.8, (x - cx) / 800);
    }
    isOnScreen(x, y) { return x > this.cam.x - 64 && x < this.cam.x + L.vw + 64 && y > this.cam.y - 64 && y < this.cam.y + L.vh + 64; }
    centerOn(x, y) { this.cam.x = x - L.vw / 2; this.cam.y = y - L.vh / 2; this.clampCam(); }
    clampCam() {
      this.cam.x = Math.max(0, Math.min(this.map.w * ST.TS - L.vw, this.cam.x));
      this.cam.y = Math.max(0, Math.min(this.map.h * ST.TS - L.vh, this.cam.y));
    }

    // ---------- 更新 ----------
    update(dt) {
      this.time += dt;
      this.rebuildGrid();
      this.processPaths(3);
      for (const u of this.units) { u._px = u.x; u._py = u.y; }
      for (const u of this.units) if (u.alive) u.update(dt, this);
      this.separate(dt);
      for (const b of this.buildings) if (b.alive) b.update(dt, this);
      ST.updateProjectiles(this, dt);
      for (const r of this.ruins) { if (!r.paid) { r.life -= dt; if (r.life <= 0) { r.exists = false; for (let y = r.ty; y < r.ty + r.h; y++) for (let x = r.tx; x < r.tx + r.w; x++) if (this.map.occ[y * this.map.w + x] === r.id) this.map.occ[y * this.map.w + x] = 0; this.map.version++; } } }
      ST.Economy.update(this, dt);
      for (const ai of this.ais) ai.update(dt);
      this.effects.update(dt);
      this.fog.update(this, dt);
      // 清理
      if (this.units.some((u) => !u.alive)) {
        this.units = this.units.filter((u) => u.alive);
        this.selection = this.selection.filter((e) => e.alive);
        for (const k in this.groups) this.groups[k] = this.groups[k].filter((e) => e.alive);
      }
      if (this.buildings.some((b) => !b.alive)) {
        for (const b of this.buildings) if (!b.alive) this.buildingById.delete(b.id);
        this.buildings = this.buildings.filter((b) => b.alive);
        this.selection = this.selection.filter((e) => e.alive);
      }
      if (this.ruins.some((r) => !r.exists)) this.ruins = this.ruins.filter((r) => r.exists);
      for (const m of this.messages) m.t -= dt;
      this.messages = this.messages.filter((m) => m.t > 0);
      for (const m of this.markers) m.t -= dt;
      this.markers = this.markers.filter((m) => m.t > 0);
      if (this.minimapPing) { this.minimapPing.t -= dt; if (this.minimapPing.t <= 0) this.minimapPing = null; }
      this.checkT -= dt;
      if (this.checkT <= 0) { this.checkT = 0.5; this.checkObjectives(); }
    }
    separate(dt) {
      for (const u of this.units) {
        if (!u.alive || u.isAir) continue;
        this.unitsNear(u.x, u.y, 40, (o) => {
          if (o.id <= u.id || o.isAir || !o.alive) return;
          const dx = o.x - u.x, dy = o.y - u.y, rr = (u.radius + o.radius) * 0.85;
          const d2 = dx * dx + dy * dy;
          if (d2 >= rr * rr) return;
          const d = Math.sqrt(d2) || 0.01, push = (rr - d) * 0.25;
          const nx = d2 > 0.0001 ? dx / d : Math.random() - 0.5, ny = d2 > 0.0001 ? dy / d : Math.random() - 0.5;
          // 静止单位更容易被推开
          const wu = u.moving ? 0.35 : 1, wo = o.moving ? 0.35 : 1, s = wu + wo;
          u.tryMove(this, -nx * push * 2 * wu / s, -ny * push * 2 * wu / s);
          o.tryMove(this, nx * push * 2 * wo / s, ny * push * 2 * wo / s);
        });
      }
      for (const u of this.units) {
        const moved = Math.hypot(u.x - u._px, u.y - u._py);
        if (u.moving && moved < u.speed * dt * 0.3) u.crowdT += dt; else u.crowdT = Math.max(0, u.crowdT - dt);
      }
    }

    // ---------- 目标与胜负 ----------
    checkObjectives() {
      if (this.state !== 'playing') return;
      const H = this.human, me = this.players[H];
      // 教程
      if (this.tutorial && this.tutStep < this.tutorial.length) {
        const c = this.tutorial[this.tutStep].check;
        let ok = false;
        if (c.type === 'hasBuilding') ok = ST.Economy.hasBuilding(this, H, c.building);
        else if (c.type === 'harvested') ok = me.stats.harvested >= c.amount;
        else if (c.type === 'trained') ok = (me.stats.trained[c.unit] || 0) >= c.count;
        if (ok) { this.tutStep++; this.sfx('complete'); this.notify(H, this.tutStep >= this.tutorial.length ? '教程完成！现在去摧毁敌方前哨站。' : '教程步骤完成', '#9fffb0'); }
      }
      // 可选任务
      (this.objectives.optional || []).forEach((o, i) => {
        if (this.optState[i] !== 'pending') return;
        if (o.type === 'rescue') {
          const trapped = this.units.filter((u) => u.alive && u.tag === o.tag && u.owner === o.owner);
          if (!trapped.length) { this.optState[i] = 'failed'; this.notify(H, '可选任务失败：被困工程师全部阵亡', '#ff7a5a'); return; }
          if (this.time >= o.deadline && !o._executed) {
            o._executed = true;
            this.notify(H, '敌军开始处决被困工程师！', '#ff7a5a');
            for (const g of this.units) if (g.alive && g.tag === o.guardTag) g.commandAttack(this, trapped[0]);
          }
          const R = o.radius * ST.TS, CR = o.clearRadius * ST.TS;
          for (const t of trapped) {
            let near = false, enemy = false;
            this.unitsNear(t.x, t.y, CR, (u) => {
              if (!u.alive) return;
              const d = Math.hypot(u.x - t.x, u.y - t.y);
              if (u.owner === H && d < R) near = true;
              if (this.isEnemy(H, u.owner) && d < CR) enemy = true;
            });
            if (near && !enemy) {
              for (const u of trapped) { u.owner = H; u.player = me; u.tag = null; u.stop(); }
              this.optState[i] = 'done'; this.notify(H, '可选任务完成：工程师已获救并加入我方！', '#9fffb0'); this.sfx('rescue');
              break;
            }
          }
        } else if (o.type === 'noVehicleLoss') {
          if (me.stats.vehicleLossTimes.some((t) => t <= o.duration)) { this.optState[i] = 'failed'; this.notify(H, '可选任务失败：损失了车辆', '#ff7a5a'); }
          else if (this.time >= o.duration) { this.optState[i] = 'done'; this.notify(H, '可选任务完成：' + o.text, '#9fffb0'); this.sfx('rescue'); }
        }
      });
      // 失败：己方指挥中心被毁
      const myCC = this.buildings.some((b) => b.alive && b.owner === H && b.type === 'cc');
      if (!myCC) { this.end(false, '我方指挥中心被摧毁'); return; }
      // 胜利
      const m = this.objectives.main;
      const enemyBuildings = this.buildings.filter((b) => b.alive && this.isEnemy(H, b.owner));
      if (m.type === 'destroyAll') {
        if (!enemyBuildings.length) this.end(true, '敌方建筑已全部摧毁');
      } else if (m.type === 'destroyBuilding') {
        if (!enemyBuildings.some((b) => b.type === m.building)) this.end(true, '敌方' + this.buildingName(m.building, 1) + '已被摧毁');
      } else if (m.type === 'captureZone') {
        const z = this.def.zones[m.zone];
        const inZ = (b) => b.x >= z.x * ST.TS && b.x <= (z.x + z.w) * ST.TS && b.y >= z.y * ST.TS && b.y <= (z.y + z.h) * ST.TS;
        const enemyIn = enemyBuildings.some(inZ);
        const mineIn = this.buildings.some((b) => b.alive && b.owner === H && b.type === m.building && b.completed && inZ(b));
        this.zoneStatus = { enemyIn, mineIn };
        if (!enemyIn && mineIn) this.end(true, '峡谷矿区已被我方占领');
      }
    }
    end(victory, reason) {
      if (this.state !== 'playing') return;
      this.state = 'ended';
      this.result = { victory, reason, time: this.time };
      ST.Audio.sfx(victory ? 'victory' : 'defeat');
      if (victory && this.mode === 'campaign') {
        const prog = +(localStorage.getItem('steeltide.progress') || 0);
        if (this.levelIndex + 1 > prog) localStorage.setItem('steeltide.progress', String(this.levelIndex + 1));
      }
      setTimeout(() => ST.UI.showEnd(this), 1200);
    }

    // ---------- 渲染 ----------
    render(ctx, time) {
      const TS = ST.TS, cam = this.cam;
      ctx.fillStyle = '#05070a'; ctx.fillRect(0, 0, L.W, L.H);
      ctx.save();
      ctx.beginPath(); ctx.rect(L.vx, L.vy, L.vw, L.vh); ctx.clip();
      const ox = Math.round(L.vx - cam.x), oy = Math.round(L.vy - cam.y);
      ctx.translate(ox, oy);
      const view = { x0: cam.x, y0: cam.y, x1: cam.x + L.vw, y1: cam.y + L.vh };
      const sw = Math.min(L.vw, this.map.terrainCanvas.width - cam.x), sh = Math.min(L.vh, this.map.terrainCanvas.height - cam.y);
      ctx.drawImage(this.map.terrainCanvas, cam.x, cam.y, sw, sh, cam.x, cam.y, sw, sh);
      const tx0 = Math.floor(cam.x / TS) - 1, ty0 = Math.floor(cam.y / TS) - 1, tx1 = Math.ceil(view.x1 / TS), ty1 = Math.ceil(view.y1 / TS);
      this.map.renderDynamic(ctx, tx0, ty0, tx1, ty1, time);
      this.effects.renderDecals(ctx, view);
      // 区域
      if (this.def.zones) for (const k in this.def.zones) {
        const z = this.def.zones[k];
        ctx.strokeStyle = 'rgba(255,230,120,' + (0.45 + 0.2 * Math.sin(time * 2)).toFixed(2) + ')'; ctx.setLineDash([10, 6]); ctx.lineWidth = 2;
        ctx.strokeRect(z.x * TS, z.y * TS, z.w * TS, z.h * TS); ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(255,230,120,0.8)'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'left';
        ctx.fillText(z.label, z.x * TS + 8, z.y * TS + 20);
      }
      const inV = (x, y, m) => x > view.x0 - m && x < view.x1 + m && y > view.y0 - m && y < view.y1 + m;
      for (const r of this.ruins) if (inV(r.x, r.y, 100) && this.fog.isExplored(r.tx, r.ty)) ST.drawRuin(ctx, r, time);
      const fog = this.fog;
      for (const b of this.buildings) {
        if (!inV(b.x, b.y, 120)) continue;
        if (!fog.entityVisible(b)) continue;
        ST.drawBuilding(ctx, b, time, this.players[b.owner].color);
      }
      const ground = [], air = [];
      for (const u of this.units) {
        if (!inV(u.x, u.y, 40)) continue;
        if (u.owner !== this.human && !this.isAlly(this.human, u.owner) && !fog.isVisiblePx(u.x, u.y)) continue;
        (u.isAir ? air : ground).push(u);
      }
      ground.sort((a, b) => a.y - b.y);
      for (const u of ground) ST.drawUnit(ctx, u, time, this.players[u.owner].color);
      ST.renderProjectiles(ctx, this);
      for (const u of air) ST.drawUnit(ctx, u, time, this.players[u.owner].color);
      this.effects.render(ctx, view);
      fog.render(ctx, view);
      fog.renderGhosts(ctx, this);
      // 选择框与血条
      for (const b of this.buildings) {
        if (!inV(b.x, b.y, 120) || !fog.entityVisible(b)) continue;
        if (b.selected) this.drawBrackets(ctx, b.tx * TS, b.ty * TS, b.w * TS, b.h * TS, b.owner === this.human ? '#7dffa0' : '#ff7a5a');
        if (b.selected || b.hp < b.maxHp) this.drawHpBar(ctx, b.x, b.ty * TS - 6, b.w * TS * 0.8, b.hp / b.maxHp);
        if (b.owner === this.human && b.player.lowPower && b.def.power < 0 && Math.sin(time * 4) > 0) {
          ctx.fillStyle = '#ffd34d'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('⚡', b.x, b.y + 5);
        }
      }
      for (const u of ground.concat(air)) {
        const yy = u.y - u.z;
        if (u.selected) {
          ctx.strokeStyle = u.owner === this.human ? 'rgba(125,255,160,0.9)' : 'rgba(255,122,90,0.9)'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.ellipse(u.x, u.y + 2, u.radius + 3, (u.radius + 3) * 0.6, 0, 0, Math.PI * 2); ctx.stroke();
        }
        if (u.selected || u.hp < u.maxHp) this.drawHpBar(ctx, u.x, yy - u.radius - 8, Math.max(16, u.radius * 2), u.hp / u.maxHp);
        if (u.selected && u.def.canHarvest && u.carry > 0) {
          ctx.fillStyle = '#3ff0e6'; ctx.fillRect(u.x - Math.max(16, u.radius * 2) / 2, yy - u.radius - 4, Math.max(16, u.radius * 2) * u.carry / u.def.harvestCapacity, 2);
        }
        if (u.groupNo != null && u.selected) { ctx.fillStyle = '#fff'; ctx.font = '10px sans-serif'; ctx.textAlign = 'left'; ctx.fillText(u.groupNo, u.x + u.radius, yy + u.radius + 4); }
      }
      // 集结点
      for (const e of this.selection) {
        if (e.kind === 'building' && e.rally && e.owner === this.human) {
          ctx.strokeStyle = 'rgba(125,255,160,0.8)'; ctx.setLineDash([6, 5]); ctx.lineDashOffset = -time * 20; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.rally.x, e.rally.y); ctx.stroke(); ctx.setLineDash([]); ctx.lineDashOffset = 0;
          ctx.fillStyle = '#7dffa0'; ctx.fillRect(e.rally.x - 1, e.rally.y - 14, 2, 14);
          ctx.beginPath(); ctx.moveTo(e.rally.x + 1, e.rally.y - 14); ctx.lineTo(e.rally.x + 10, e.rally.y - 10); ctx.lineTo(e.rally.x + 1, e.rally.y - 6); ctx.fill();
        }
      }
      // 指令标记
      for (const m of this.markers) {
        const a = m.t / 0.6;
        ctx.strokeStyle = m.color.replace('A', a.toFixed(2)); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(m.x, m.y, 4 + (1 - a) * 10, 0, Math.PI * 2); ctx.stroke();
      }
      ST.Input.renderWorld(ctx, this, time);
      ctx.restore();
    }
    drawHpBar(ctx, x, y, w, f) {
      f = Math.max(0, Math.min(1, f));
      ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(x - w / 2 - 1, y - 1, w + 2, 5);
      const col = f > 0.6 ? '#4ee35a' : f > 0.3 ? '#f2d43a' : '#ef4b3a';
      ctx.fillStyle = col; ctx.fillRect(x - w / 2, y, w * f, 3);
    }
    drawBrackets(ctx, x, y, w, h, col) {
      ctx.strokeStyle = col; ctx.lineWidth = 2; const s = 8;
      ctx.beginPath();
      ctx.moveTo(x, y + s); ctx.lineTo(x, y); ctx.lineTo(x + s, y);
      ctx.moveTo(x + w - s, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + s);
      ctx.moveTo(x + w, y + h - s); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - s, y + h);
      ctx.moveTo(x + s, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + h - s);
      ctx.stroke();
    }
  }
  ST.Game = Game;

  // ---------- 关卡构建 ----------
  ST.buildCampaign = function (index, difficulty) {
    const lv = ST.data.levels.campaign[index];
    return new Game(lv, {
      mode: 'campaign', levelIndex: index, difficulty,
      players: lv.players, objectives: lv.objectives, tutorial: lv.tutorial || null
    });
  };
  ST.buildSkirmish = function (mapIndex, playerFaction, aiFaction, difficulty, credits) {
    const mdef = ST.data.levels.skirmish.maps[mapIndex];
    const su = ST.data.levels.skirmish.startUnits;
    const factions = [playerFaction, aiFaction];
    const players = mdef.starts.map((s, i) => {
      const f = factions[i];
      const ents = [{ building: 'cc', x: s.x, y: s.y }];
      for (const [t, n] of su[f]) ents.push({ unit: t, x: s.x + 1, y: s.y + 4, count: n });
      return { faction: f, human: i === 0, ai: i === 0 ? null : 'full', credits, camera: [s.x + 1, s.y + 1], entities: ents };
    });
    const g = new Game(mdef, { mode: 'skirmish', difficulty, players, objectives: { main: { type: 'destroyAll', text: '摧毁敌方全部建筑' }, optional: [] } });
    return g;
  };

  // ---------- 主循环 ----------
  let last = 0, acc = 0, fpsAcc = 0, fpsN = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (ts - last) / 1000 || 0); last = ts;
    const g = ST.game;
    const ctx = ST.ctx;
    fpsAcc += dt; fpsN++;
    if (fpsAcc >= 0.5) { ST.fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
    if (g) {
      if (g.state !== 'paused' && !g.paused) {
        ST.Input.update(dt, g);
        acc += dt; let steps = 0;
        while (acc >= STEP && steps < 3) { g.update(STEP); acc -= STEP; steps++; }
        if (steps >= 3) acc = 0;
      }
      g.render(ctx, g.time);
      ST.UI.render(ctx, g, g.time);
    } else {
      ST.UI.renderBackground(ctx, ts / 1000);
    }
  }

  async function loadData() {
    const files = ['config', 'damage', 'units', 'buildings', 'levels'];
    let raw = null;
    if (!(window.ST_DATA_BUNDLE && window.ST_DATA_BUNDLE.__inline)) {
      try {
        const arr = await Promise.all(files.map((f) => fetch('src/data/' + f + '.json', { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(f); return r.json(); })));
        raw = {}; files.forEach((f, i) => (raw[f] = arr[i]));
      } catch (e) { raw = null; }
    }
    if (!raw) {
      if (!window.ST_DATA_BUNDLE) throw new Error('无法加载数据文件。请通过启动脚本（本地服务器）运行，或先执行 node tools/build.js 生成 src/data/bundle.js。');
      raw = window.ST_DATA_BUNDLE; ST.dataSource = 'bundle';
    } else ST.dataSource = 'json';
    const damage = {}; for (const k in raw.damage) if (k[0] !== '_') damage[k] = raw.damage[k];
    ST.data = {
      config: raw.config, damage,
      units: raw.units.units, weapons: raw.units.weapons, upgrades: raw.units.upgrades,
      buildings: raw.buildings.buildings, buildOrder: raw.buildings.buildOrder,
      levels: raw.levels
    };
    ST.TS = raw.config.tileSize;
  }

  ST.boot = async function () {
    const canvas = document.getElementById('game');
    ST.canvas = canvas; ST.ctx = canvas.getContext('2d');
    try { await loadData(); }
    catch (e) { document.getElementById('loading').textContent = e.message; return; }
    document.getElementById('loading').style.display = 'none';
    ST.UI.init();
    ST.Input.init(canvas);
    requestAnimationFrame(frame);
    if (location.search.includes('bench')) ST.UI.startBenchmark();
  };
  window.addEventListener('load', () => ST.boot());
})();
