// 人机 AI：经济期 → 建设期 → 进攻期（损失过 60% 撤退重整），基地遭入侵时回防
(function () {
  'use strict';
  const ST = window.ST = window.ST || {};
  const E = () => ST.Economy;

  class AI {
    constructor(game, owner, mode, pdef) {
      this.game = game; this.owner = owner; this.mode = mode;
      this.cfg = ST.data.config.ai;
      this.phase = mode === 'outpost' ? 'guard' : 'economy';
      this.thinkT = 1 + Math.random();
      this.attackDelay = pdef.attackDelay != null ? pdef.attackDelay : this.cfg.economyPhaseEnd;
      this.attackers = []; this.defenders = new Set();
      this.attackSize = this.rollAttackSize();
      this.home = new Map();
      for (const u of game.units) if (u.owner === owner) this.home.set(u.id, { x: u.x, y: u.y });
      this.alarm = null; this.waves = 0;
    }
    get p() { return this.game.players[this.owner]; }
    rollAttackSize() { return this.cfg.attackGroupMin + Math.floor(Math.random() * (this.cfg.attackGroupMax - this.cfg.attackGroupMin + 1)); }
    myBuildings() { return this.game.buildings.filter((b) => b.alive && b.owner === this.owner); }
    baseCenter() {
      const cc = this.game.buildings.find((b) => b.alive && b.owner === this.owner && b.type === 'cc');
      if (cc) return { x: cc.x, y: cc.y, tx: cc.tx + 1, ty: cc.ty + 1 };
      const bs = this.myBuildings(); if (!bs.length) return null;
      return { x: bs[0].x, y: bs[0].y, tx: bs[0].tx, ty: bs[0].ty };
    }
    enemyBase() {
      const g = this.game; const bc = this.baseCenter() || { x: 0, y: 0 };
      let best = null, bd = Infinity;
      for (const b of g.buildings) {
        if (!b.alive || !g.isEnemy(this.owner, b.owner)) continue;
        const d = Math.hypot(b.x - bc.x, b.y - bc.y) - (b.type === 'cc' ? 200 : 0);
        if (d < bd) { bd = d; best = b; }
      }
      return best;
    }
    isCombat(u) { return u.weapon && !u.def.canHarvest; }
    onUnitSpawn(u) { }
    onAttacked(victim, attacker) {
      if (!attacker) return;
      this.alarm = { x: attacker.x, y: attacker.y, t: this.game.time };
    }

    update(dt) {
      this.thinkT -= dt;
      if (this.thinkT > 0) return;
      this.thinkT = this.cfg.thinkInterval;
      if (this.p.defeated) return;
      const myB = this.myBuildings();
      if (!myB.length && !this.game.units.some((u) => u.owner === this.owner)) { this.p.defeated = true; return; }
      if (this.mode === 'outpost') { this.defend(true); return; }
      const t = this.game.time;
      if (this.phase === 'economy' && (t >= this.cfg.economyPhaseEnd || (this.p.credits > 3000 && this.count('refinery', false) >= 2))) this.phase = 'build';
      this.placeReady();
      this.manageBuildings();
      this.manageProduction();
      this.manageWorkers();
      const defending = this.defend(false);
      if (!defending) this.manageArmy();
    }

    // ---------- 建筑 ----------
    count(type, unfinished = true) { return E().countBuildings(this.game, this.owner, type, unfinished); }
    queuedBuilding() { const q = this.p.queues.building; return q.length ? q[0].type : null; }
    powerMargin() { return this.p.powerProd - this.p.powerUse; }
    nextBuilding() {
      const has = (t) => this.count(t);
      const credits = this.p.credits;
      let want = null;
      if (has('refinery') < 1) want = 'refinery';
      else if (has('barracks') < 1) want = 'barracks';
      else if (this.phase === 'economy') want = has('refinery') < 2 && this.game.time > 60 ? 'refinery' : (has('workshop') < 1 && credits > 2200 ? 'workshop' : null);
      else if (has('workshop') < 1) want = 'workshop';
      else if (has('techcenter') < 1) want = 'techcenter';
      else if (has('turret') < this.cfg.turretCount) want = 'turret';
      else if (has('refinery') < 3 && this.game.map.oreTiles.size > 20 && credits > 1500) want = 'refinery';
      else if (has('workshop') < 2 && credits > 3500) want = 'workshop';
      else if (has('turret') < this.cfg.turretCount + 3 && credits > 2500) want = 'turret';
      // 电力优先
      const need = want ? -(ST.data.buildings[want].power || 0) : 0;
      if (this.p.lowPower || this.powerMargin() - Math.max(0, need) < this.cfg.powerMargin) want = 'power';
      if (!want) return null;
      return E().availability(this.game, this.owner, 'building', want).ok ? want : (E().availability(this.game, this.owner, 'building', 'power').ok && want !== 'power' && this.powerMargin() < 30 ? 'power' : null);
    }
    manageBuildings() {
      if (this.p.queues.building.length) return;
      const b = this.nextBuilding();
      if (b) E().enqueue(this.game, this.owner, 'building', b);
    }
    placeReady() {
      const q = this.p.queues.building;
      if (!q.length || !q[0].done) return;
      const type = q[0].type;
      const spot = this.findSpot(type);
      if (spot) E().placeReady(this.game, this.owner, spot[0], spot[1]);
      else { this.p.credits += q[0].cost; q.shift(); }
    }
    findSpot(type) {
      const g = this.game, def = ST.data.buildings[type];
      const bc = this.baseCenter(); if (!bc) return null;
      let cx = bc.tx, cy = bc.ty;
      const enemy = this.enemyBase();
      if (type === 'refinery') {
        const o = g.findOre(bc.x, bc.y, 22, null);
        if (o >= 0) { cx = Math.round((cx + o % g.map.w) / 2); cy = Math.round((cy + (o / g.map.w | 0)) / 2); }
      } else if (type === 'turret' && enemy) {
        const dx = enemy.x - bc.x, dy = enemy.y - bc.y, d = Math.hypot(dx, dy) || 1;
        const k = this.count('turret');
        const side = (k % 3 - 1) * 4;
        cx = Math.round(bc.tx + dx / d * 7 - dy / d * side); cy = Math.round(bc.ty + dy / d * 7 + dx / d * side);
      }
      let best = null, bd = Infinity;
      for (let r = 0; r <= 14; r++) {
        const steps = Math.max(1, r * 8);
        for (let s = 0; s < steps; s++) {
          const a = s / steps * Math.PI * 2;
          const tx = Math.round(cx + Math.cos(a) * r - def.w / 2), ty = Math.round(cy + Math.sin(a) * r - def.h / 2);
          if (!ST.canPlaceBuilding(g, this.owner, type, tx, ty).ok) continue;
          if (!this.hasClearance(tx, ty, def.w, def.h)) continue;
          const d = Math.hypot(tx + def.w / 2 - cx, ty + def.h / 2 - cy);
          if (d < bd) { bd = d; best = [tx, ty]; }
        }
        if (best && r > 3) break;
      }
      return best;
    }
    hasClearance(tx, ty, w, h) {
      const m = this.game.map;
      for (let y = ty - 1; y <= ty + h; y++) for (let x = tx - 1; x <= tx + w; x++) {
        if (x >= tx && x < tx + w && y >= ty && y < ty + h) continue;
        if (!m.inBounds(x, y)) return false;
        if (m.occ[y * m.w + x]) return false;
      }
      // 底部出口必须可通行
      let exit = false; for (let x = tx; x < tx + w; x++) if (m.terrainPassable(x, ty + h)) exit = true;
      return exit;
    }

    // ---------- 生产 ----------
    available(kind, type) { return E().availability(this.game, this.owner, kind, type).ok; }
    pickUnit(cat) {
      const w = this.cfg.unitWeights[this.p.faction] || {};
      const opts = [];
      for (const k in w) {
        const d = ST.data.units[k]; if (!d) continue;
        const c = d.category === 'infantry' ? 'infantry' : 'vehicle';
        if (c !== cat || !this.available('unit', k)) continue;
        opts.push([k, w[k]]);
      }
      if (!opts.length) return null;
      let sum = opts.reduce((s, o) => s + o[1], 0), r = Math.random() * sum;
      for (const [k, wt] of opts) { r -= wt; if (r <= 0) return k; }
      return opts[0][0];
    }
    manageProduction() {
      const g = this.game, p = this.p, f = p.faction;
      const units = g.units.filter((u) => u.owner === this.owner);
      const collectors = units.filter((u) => u.def.canHarvest).length;
      const target = this.cfg.targetCollectors[f] || 3;
      const qi = p.queues.infantry, qv = p.queues.vehicle;
      const queued = (q, t) => q.some((x) => x.type === t);
      const refineries = this.count('refinery', false);
      if (f === 'dome') {
        if (collectors < target + (refineries - 1) * 2 && qi.length < 2 && !queued(qi, 'engineer') && this.available('unit', 'engineer')) E().enqueue(g, this.owner, 'unit', 'engineer');
      } else {
        if (refineries && collectors < target + (refineries - 1) && qv.length < 2 && !queued(qv, 'harvester') && this.available('unit', 'harvester')) E().enqueue(g, this.owner, 'unit', 'harvester');
        if (!units.some((u) => u.type === 'craftsman') && !queued(qi, 'craftsman') && this.available('unit', 'craftsman')) E().enqueue(g, this.owner, 'unit', 'craftsman');
      }
      const eco = this.phase === 'economy';
      const reserve = eco ? 700 : 150;
      const combat = units.filter((u) => this.isCombat(u)).length;
      if (p.credits > reserve && (!eco || combat < 6)) {
        if (qi.length < (eco ? 1 : 2)) { const t = this.pickUnit('infantry'); if (t) E().enqueue(g, this.owner, 'unit', t); }
        if (!eco && qv.length < 2) { const t = this.pickUnit('vehicle'); if (t) E().enqueue(g, this.owner, 'unit', t); }
      }
      for (const k in ST.data.upgrades) {
        const up = ST.data.upgrades[k];
        if (up.faction === f && !p.upgrades[k] && p.credits > 2500 && this.available('upgrade', k)) E().enqueue(g, this.owner, 'upgrade', k);
      }
    }
    manageWorkers() {
      const g = this.game;
      const damaged = this.myBuildings().filter((b) => b.completed && b.hp < b.maxHp * 0.6);
      const ruins = g.ruins.filter((r) => r.owner === this.owner && r.exists && !r.paid && this.p.credits > r.def.cost * 0.3 + 300 && r.type !== 'turret');
      for (const u of g.units) {
        if (u.owner !== this.owner || !u.alive) continue;
        if (u.def.canHarvest && u.order.type === 'idle') { u.commandHarvest(g, null); continue; }
        if (u.def.canRepair && !u.def.canHarvest && u.order.type === 'idle') {
          if (damaged.length) u.commandRepair(g, damaged[0]);
          else if (ruins.length) u.commandRepair(g, ruins[0]);
        }
      }
    }

    // ---------- 军队 ----------
    gatherPoint() {
      const bc = this.baseCenter(); if (!bc) return null;
      const en = this.enemyBase();
      let gx = bc.tx, gy = bc.ty + 4;
      if (en) { const dx = en.x - bc.x, dy = en.y - bc.y, d = Math.hypot(dx, dy) || 1; gx = Math.round(bc.tx + dx / d * 7); gy = Math.round(bc.ty + dy / d * 7); }
      const p = this.game.map.nearestPassable(gx, gy, 8);
      return p ? { x: (p[0] + 0.5) * ST.TS, y: (p[1] + 0.5) * ST.TS } : null;
    }
    defend(outpost) {
      const g = this.game, R = this.cfg.defenseRadius * ST.TS;
      const myB = this.myBuildings();
      const intruders = [];
      for (const u of g.units) {
        if (!u.alive || !g.isEnemy(this.owner, u.owner)) continue;
        for (const b of myB) { if (Math.abs(u.x - b.x) < R + 64 && Math.abs(u.y - b.y) < R + 64 && g.distToEntity(u, b) < R) { intruders.push(u); break; } }
      }
      const army = g.units.filter((u) => u.alive && u.owner === this.owner && this.isCombat(u) && !u.tag);
      if (!intruders.length) {
        if (this.defenders.size) {
          for (const u of army) if (this.defenders.has(u.id) && u.order.type === 'idle' && !u.target) {
            const h = outpost ? this.home.get(u.id) : this.gatherPoint();
            if (h) u.commandMove(g, h.x, h.y, true);
          }
          this.defenders.clear();
        }
        this.phaseBeforeDefense && (this.phase = this.phaseBeforeDefense, this.phaseBeforeDefense = null);
        return false;
      }
      if (this.phase !== 'defend') { this.phaseBeforeDefense = this.phase === 'attack' ? 'build' : this.phase; this.phase = 'defend'; }
      // 回防：进攻部队也调回
      if (this.attackers.length) { this.attackers = []; this.attackSize = this.rollAttackSize(); }
      for (const u of army) {
        if (u.order.type === 'attack' && u.order.target && u.order.target.alive && intruders.includes(u.order.target)) continue;
        let best = null, bd = Infinity;
        for (const t of intruders) { if (!ST.canAttack(u.weapon, t)) continue; const d = Math.hypot(t.x - u.x, t.y - u.y); if (d < bd) { bd = d; best = t; } }
        if (!best) continue;
        if (outpost && bd > R * 1.8) continue;
        u.commandAttack(g, best); this.defenders.add(u.id);
      }
      return true;
    }
    manageArmy() {
      const g = this.game;
      this.attackers = this.attackers.filter((u) => u.alive);
      const army = g.units.filter((u) => u.alive && u.owner === this.owner && this.isCombat(u) && !u.tag);
      const free = army.filter((u) => !this.attackers.includes(u));
      const gp = this.gatherPoint();
      if (this.phase === 'attack') {
        if (this.attackers.length / Math.max(1, this.attackStart) < 1 - this.cfg.retreatLossRatio) {
          // 损失超过 60%：撤退重整
          for (const u of this.attackers) if (gp) u.commandMove(g, gp.x + (Math.random() - 0.5) * 64, gp.y + (Math.random() - 0.5) * 64, false);
          this.attackers = []; this.phase = 'build'; this.attackSize = this.rollAttackSize();
          return;
        }
        const tgt = this.pickAttackTarget();
        if (!tgt) { this.phase = 'build'; return; }
        for (const u of this.attackers) {
          if (u.order.type === 'idle' && !u.target) u.commandMove(g, tgt.x + (Math.random() - 0.5) * 60, tgt.y + (Math.random() - 0.5) * 60, true);
        }
      } else if (g.time >= this.attackDelay && g.time - (this.lastWave || -999) > 50 && free.length >= this.attackSize) {
        const tgt = this.pickAttackTarget();
        if (tgt) {
          this.phase = 'attack'; this.waves++; this.lastWave = g.time;
          // 集结 8–12 个单位出击；兵力远超时多派一些，其余留守
          const n = free.length >= this.attackSize * 2.5 ? Math.ceil(free.length * 0.6) : this.attackSize;
          this.attackers = free.sort((a, b) => b.maxHp - a.maxHp).slice(0, n); this.attackStart = this.attackers.length;
          for (const u of this.attackers) u.commandMove(g, tgt.x + (Math.random() - 0.5) * 60, tgt.y + (Math.random() - 0.5) * 60, true);
          return;
        }
      }
      // 空闲部队到集结点
      if (gp) for (const u of free) {
        if (u.order.type !== 'idle' || u.target) continue;
        if (Math.hypot(u.x - gp.x, u.y - gp.y) > ST.TS * 5) u.commandMove(g, gp.x + (Math.random() - 0.5) * 96, gp.y + (Math.random() - 0.5) * 96, true);
      }
    }
    pickAttackTarget() {
      const g = this.game;
      let cx = 0, cy = 0, n = 0;
      for (const u of this.attackers) { cx += u.x; cy += u.y; n++; }
      const bc = this.baseCenter();
      if (!n) { if (!bc) return null; cx = bc.x; cy = bc.y; } else { cx /= n; cy /= n; }
      let best = null, bd = Infinity;
      for (const b of g.buildings) {
        if (!b.alive || !g.isEnemy(this.owner, b.owner) || g.players[b.owner].neutral) continue;
        const d = Math.hypot(b.x - cx, b.y - cy) + (b.weapon ? -100 : 0);
        if (d < bd) { bd = d; best = b; }
      }
      if (best) return best;
      for (const u of g.units) {
        if (!u.alive || !g.isEnemy(this.owner, u.owner)) continue;
        const d = Math.hypot(u.x - cx, u.y - cy); if (d < bd) { bd = d; best = u; }
      }
      return best;
    }
  }
  ST.AI = AI;
})();
