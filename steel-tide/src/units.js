// 单位：移动、采矿、修理、战斗、弹道与绘制
(function () {
  'use strict';
  const ST = window.ST = window.ST || {};
  const PI2 = Math.PI * 2, Q = Math.PI / 4;

  ST.PALETTE = {
    dome: { body: '#7b8fa1', dark: '#46535f', light: '#b8cad8', glow: '#8fe9ff', metal: '#5d6b77', glowRGB: '143,233,255' },
    forge: { body: '#b04a2a', dark: '#5a2314', light: '#e8844f', glow: '#ffb347', metal: '#6b3a2a', glowRGB: '255,179,71' }
  };
  ST.snap8 = (a) => Math.round(a / Q) * Q;
  const angDiff = (a, b) => { let d = (b - a) % PI2; if (d > Math.PI) d -= PI2; if (d < -Math.PI) d += PI2; return d; };
  ST.angDiff = angDiff;
  const turnToward = (a, b, max) => { const d = angDiff(a, b); return Math.abs(d) <= max ? b : a + Math.sign(d) * max; };
  ST.dmgCategory = (e) => (e.kind === 'building' ? 'building' : e.category);

  // ---- 伤害公式：实际伤害 = 攻击力 × 伤害倍率 × (1 - 护甲/100)，最低 1 ----
  ST.damageMultiplier = function (weapon, target) {
    const row = ST.data.damage[weapon.type]; if (!row) return 1;
    return row[ST.dmgCategory(target)] || 0;
  };
  ST.canAttack = function (weapon, target) { return !!weapon && ST.damageMultiplier(weapon, target) > 0; };
  ST.computeDamage = function (weapon, attackerPlayer, attackerCategory, target, falloff) {
    let mult = ST.damageMultiplier(weapon, target);
    if (mult <= 0) return 0;
    if (weapon.bonusVs && weapon.bonusVs[ST.dmgCategory(target)]) mult *= weapon.bonusVs[ST.dmgCategory(target)];
    let atk = weapon.damage;
    if (attackerPlayer && attackerCategory) atk *= attackerPlayer.mods.damage[attackerCategory] || 1;
    const armor = Math.min(95, target.getArmor());
    return Math.max(1, atk * mult * (1 - armor / 100) * (falloff == null ? 1 : falloff));
  };

  let NEXT_ID = 1;
  ST.nextId = () => NEXT_ID++;
  ST.resetIds = () => { NEXT_ID = 1; };

  class Unit {
    constructor(game, type, owner, x, y) {
      const def = ST.data.units[type];
      this.id = NEXT_ID++; this.kind = 'unit'; this.type = type; this.def = def; this.owner = owner;
      this.player = game.players[owner]; this.faction = def.faction;
      this.category = def.category; this.isAir = def.category === 'air';
      this.x = x; this.y = y; this.z = this.isAir ? 18 : 0;
      this.hp = def.hp; this.maxHp = def.hp;
      this.radius = def.radius || 8;
      this.angle = Math.random() * PI2; this.angle = ST.snap8(this.angle); this.turretAngle = this.angle;
      this.speed = def.speed * ST.TS; this.turnRate = def.turnRate || 0;
      this.sight = def.sight || ST.data.config.defaultSight;
      this.weapon = def.weapon ? ST.data.weapons[def.weapon] : null;
      this.order = { type: 'idle' };
      this.path = null; this.pathIdx = 0; this.pathPending = false; this.dest = null;
      this.target = null; this.cooldown = 0;
      this.carry = 0; this.hs = null; this.hNode = -1; this.hTimer = 0;
      this.animT = Math.random(); this.moving = false; this.alive = true; this.selected = false;
      this.guardX = x; this.guardY = y; this.scanT = Math.random() * 0.4;
      this.stuckT = 0; this.stuckRef = 1e9; this.stuckCount = 0; this.crowdT = 0; this.repathT = 0;
      this.kills = 0; this.hitFlash = 0; this.tag = null; this.forced = false;
      this.bob = Math.random() * 6;
    }
    getArmor() { return (this.def.armor || 0) + (this.player.mods.armor[this.category] || 0); }
    get tx() { return Math.floor(this.x / ST.TS); }
    get ty() { return Math.floor(this.y / ST.TS); }

    // ---------- 指令 ----------
    stop() { this.order = { type: 'idle' }; this.path = null; this.target = null; this.forced = false; this.guardX = this.x; this.guardY = this.y; this.releaseClaim(); }
    commandMove(game, x, y, attackMove) {
      this.releaseClaim();
      this.order = { type: 'move', x, y, attackMove: !!attackMove };
      this.forced = !attackMove; this.target = null; this.hs = null;
      this.goTo(game, x, y);
    }
    commandAttack(game, target) {
      if (!this.weapon || !ST.canAttack(this.weapon, target)) return false;
      this.releaseClaim();
      this.order = { type: 'attack', target }; this.target = target; this.forced = false; this.path = null; this.repathT = 0;
      return true;
    }
    commandHarvest(game, tileIdx) {
      if (!this.def.canHarvest) return false;
      this.order = { type: 'harvest' }; this.forced = false; this.target = null;
      this.releaseClaim();
      if (tileIdx != null && tileIdx >= 0) { this.claim(game, tileIdx); this.badOre = null; }
      this.hs = this.carry >= this.def.harvestCapacity ? 'toRefinery' : 'toOre';
      this.path = null;
      if (this.hs === 'toOre' && this.hNode >= 0) this.goToTile(game, this.hNode);
      return true;
    }
    commandRepair(game, target) {
      if (!this.def.canRepair) return false;
      this.releaseClaim();
      this.order = { type: 'repair', target, started: false, progress: 0 }; this.forced = false; this.path = null; this.target = null;
      const p = game.adjacentTile(target, this);
      if (p) this.goTo(game, (p[0] + 0.5) * ST.TS, (p[1] + 0.5) * ST.TS);
      return true;
    }
    goTo(game, x, y) {
      this.dest = { x, y }; this.path = null; this.pathIdx = 0; this.stuckCount = 0; this.stuckT = 0; this.stuckRef = 1e9; this.crowdT = 0;
      if (this.isAir) { this.path = [[Math.floor(x / ST.TS), Math.floor(y / ST.TS)]]; this.pathPending = false; return; }
      game.requestPath(this, Math.floor(x / ST.TS), Math.floor(y / ST.TS));
    }
    goToTile(game, idx) { const W = game.map.w; this.goTo(game, (idx % W + 0.5) * ST.TS, ((idx / W | 0) + 0.5) * ST.TS); }
    claim(game, idx) { this.releaseClaim(); this.hNode = idx; this.claimGame = game; game.oreClaims[idx] = (game.oreClaims[idx] || 0) + 1; }
    releaseClaim() { if (this.hNode >= 0 && this.claimGame) { this.claimGame.oreClaims[this.hNode] = Math.max(0, (this.claimGame.oreClaims[this.hNode] || 1) - 1); } this.hNode = -1; }

    // ---------- 主更新 ----------
    update(dt, game) {
      if (this.cooldown > 0) this.cooldown -= dt;
      if (this.hitFlash > 0) this.hitFlash -= dt;
      this.moving = false;
      switch (this.order.type) {
        case 'idle': this.updateIdle(dt, game); break;
        case 'move': this.updateMove(dt, game); break;
        case 'attack': this.updateAttack(dt, game); break;
        case 'harvest': this.updateHarvest(dt, game); break;
        case 'repair': this.updateRepair(dt, game); break;
      }
      if (this.moving) this.animT += dt;
      if (!this.target || !this.def.turret) this.turretAngle = turnToward(this.turretAngle, this.angle, 5 * dt);
      if (this.isAir) this.bob += dt * 3;
      // 熔炉车辆的烟囱
      if (this.faction === 'forge' && this.category === 'vehicle' && Math.random() < dt * 3 && game.isOnScreen(this.x, this.y)) {
        game.effects.smoke(this.x - Math.cos(this.angle) * 8, this.y - Math.sin(this.angle) * 8 - 8, 1, true);
      }
    }

    validTarget(game, t) {
      if (!t || !t.alive) return false;
      if (t.kind === 'ruin') return false;
      return game.isEnemy(this.owner, t.owner);
    }
    acquireRange() { return this.weapon ? Math.min(this.sight, this.weapon.range + 2) * ST.TS : 0; }
    scan(game, dt, range) {
      this.scanT -= dt;
      if (this.scanT > 0) return null;
      this.scanT = 0.35 + Math.random() * 0.15;
      return game.findTarget(this, range || this.acquireRange());
    }

    updateIdle(dt, game) {
      if (!this.weapon) {
        if (this.def.autoHarvest && this.def.canHarvest) { this.scanT -= dt; if (this.scanT <= 0) { this.scanT = 2; this.commandHarvest(game, null); } }
        if (this.path || this.pathPending) { if (this.followPath(dt, game) === 'arrived') this.path = null; }
        return;
      }
      if (this.target && !this.validTarget(game, this.target)) this.target = null;
      if (!this.target) {
        const t = this.scan(game, dt);
        if (t) { this.target = t; this.path = null; }
      }
      if (this.target) {
        const leash = (this.target === this.retaliateTarget ? ST.data.config.retaliateChaseLeash : ST.data.config.idleChaseLeash) * ST.TS;
        if (Math.hypot(this.x - this.guardX, this.y - this.guardY) > leash) {
          this.target = null; this.goTo(game, this.guardX, this.guardY);
        } else {
          this.engage(dt, game, this.target);
          return;
        }
      }
      if (this.path || this.pathPending) { if (this.followPath(dt, game) === 'arrived') this.path = null; }
    }

    updateMove(dt, game) {
      const o = this.order;
      if (o.attackMove && this.weapon) {
        if (this.target && !this.validTarget(game, this.target)) { this.target = null; this.goTo(game, o.x, o.y); }
        if (!this.target) { const t = this.scan(game, dt); if (t) { this.target = t; } }
        if (this.target) {
          if (Math.hypot(this.target.x - this.x, this.target.y - this.y) > this.sight * ST.TS * 1.5) { this.target = null; this.goTo(game, o.x, o.y); }
          else { this.engage(dt, game, this.target); if (!this.target || !this.target.alive) { this.target = null; this.goTo(game, o.x, o.y); } return; }
        }
      }
      const r = this.followPath(dt, game);
      if (r === 'arrived' || r === 'failed') {
        this.order = { type: 'idle' }; this.forced = false; this.guardX = this.x; this.guardY = this.y; this.path = null;
      }
    }

    updateAttack(dt, game) {
      const t = this.order.target;
      if (!this.validTarget(game, t)) { this.stop(); return; }
      this.target = t;
      this.engage(dt, game, t);
    }

    // 接近并攻击目标
    engage(dt, game, t) {
      const range = this.weapon.range * ST.TS;
      const d = game.distToEntity(this, t);
      if (d <= range) {
        this.path = null; this.pathPending = false;
        this.aimAndFire(dt, game, t);
      } else {
        this.repathT -= dt;
        const tx = t.x, ty = t.y;
        if (!this.path && !this.pathPending || this.repathT <= 0) {
          this.repathT = 0.8 + Math.random() * 0.4;
          if (!this.dest || Math.hypot(this.dest.x - tx, this.dest.y - ty) > ST.TS * 1.5 || !this.path) {
            if (t.kind === 'building') {
              const p = game.adjacentTile(t, this);
              if (p) this.goTo(game, (p[0] + 0.5) * ST.TS, (p[1] + 0.5) * ST.TS);
            } else this.goTo(game, tx, ty);
          }
        }
        const r = this.followPath(dt, game);
        if (r === 'failed') this.path = null;
        if (this.def.turret) this.turretAngle = turnToward(this.turretAngle, Math.atan2(ty - this.y, tx - this.x), 5 * dt);
      }
    }
    aimAndFire(dt, game, t) {
      const want = Math.atan2(t.y - this.y, t.x - this.x);
      let aimed;
      if (this.def.turret) {
        this.turretAngle = turnToward(this.turretAngle, want, 6 * dt);
        aimed = Math.abs(angDiff(this.turretAngle, want)) < 0.25;
      } else if (this.turnRate && !this.isAir) {
        this.angle = turnToward(this.angle, want, this.turnRate * dt);
        aimed = Math.abs(angDiff(this.angle, want)) < 0.35;
      } else { this.angle = want; aimed = true; }
      if (aimed && this.cooldown <= 0) {
        this.cooldown = this.weapon.cooldown;
        const fa = this.def.turret ? this.turretAngle : this.angle;
        const len = this.radius + 4;
        ST.fireWeapon(game, this, this.weapon, t, this.x + Math.cos(fa) * len, this.y + Math.sin(fa) * len - this.z, this.category);
      }
    }

    inRangeOf(game, t) { return this.weapon && game.distToEntity(this, t) <= this.weapon.range * ST.TS; }
    onDamaged(game, attacker) {
      this.hitFlash = 0.12;
      if (!attacker || !attacker.alive || !game.isEnemy(this.owner, attacker.owner)) return;
      if (this.weapon && ST.canAttack(this.weapon, attacker)) {
        const o = this.order.type;
        if (!this.forced && (o === 'idle' || (o === 'move' && this.order.attackMove)) && (!this.target || !this.target.alive || this.target.kind === 'building' || !this.inRangeOf(game, this.target))) {
          this.target = attacker; this.retaliateTarget = attacker; this.path = null;
        }
      }
      game.callAssist(this, attacker);
    }

    // ---------- 采矿 ----------
    updateHarvest(dt, game) {
      const def = this.def, map = game.map;
      switch (this.hs) {
        case 'toOre': {
          if (this.hNode < 0 || map.ore[this.hNode] <= 0) {
            const n = game.findOre(this.x, this.y, 40, this.badOre);
            if (n < 0) { if (this.carry > 0) { this.hs = 'toRefinery'; this.path = null; } else { this.releaseClaim(); this.stop(); } return; }
            this.claim(game, n); this.goToTile(game, n);
          }
          const W = map.w, nx = (this.hNode % W + 0.5) * ST.TS, ny = ((this.hNode / W | 0) + 0.5) * ST.TS;
          const dn = Math.hypot(nx - this.x, ny - this.y);
          if (dn < ST.TS * 0.75) { this.hs = 'mining'; this.path = null; break; }
          if (!this.path && !this.pathPending) this.goToTile(game, this.hNode);
          const r = this.followPath(dt, game);
          if (r === 'arrived' || r === 'failed') {
            if (dn < ST.TS * 1.6) { this.hs = 'mining'; this.path = null; }
            else { (this.badOre || (this.badOre = new Set())).add(this.hNode); this.releaseClaim(); this.path = null; }
          }
          break;
        }
        case 'mining': {
          if (map.ore[this.hNode] <= 0) {
            const n = game.findOre(this.x, this.y, 8, this.badOre);
            if (n >= 0) { this.claim(game, n); this.hs = 'toOre'; this.goToTile(game, n); }
            else { this.hs = this.carry > 0 ? 'toRefinery' : 'toOre'; this.releaseClaim(); this.path = null; }
            return;
          }
          const amt = Math.min(def.harvestRate * dt, map.ore[this.hNode], def.harvestCapacity - this.carry);
          this.carry += amt; map.ore[this.hNode] -= amt;
          this.animT += dt; this.mineFx = (this.mineFx || 0) - dt;
          if (this.mineFx <= 0) { this.mineFx = 0.25; if (game.isOnScreen(this.x, this.y)) game.effects.sparks((this.hNode % map.w + 0.5) * ST.TS, ((this.hNode / map.w | 0) + 0.5) * ST.TS, 2, '120,255,240', 50); }
          if (map.ore[this.hNode] <= 0) game.depleteOre(this.hNode);
          if (this.carry >= def.harvestCapacity - 0.01) { this.hs = 'toRefinery'; this.path = null; }
          break;
        }
        case 'toRefinery': {
          const ref = game.findNearestBuilding(this.owner, 'refinery', this.x, this.y);
          if (!ref) { this.stop(); return; }
          const dock = game.dockPoint(ref);
          if (!this.path && !this.pathPending || !this.dock || this.dock.ref !== ref) { this.dock = { ref, x: dock.x, y: dock.y }; this.goTo(game, dock.x, dock.y); }
          const r = this.followPath(dt, game);
          if (Math.hypot(dock.x - this.x, dock.y - this.y) < ST.TS * 0.9 || ((r === 'arrived' || r === 'failed') && Math.hypot(dock.x - this.x, dock.y - this.y) < ST.TS * 2.2)) {
            this.hs = 'unloading'; this.hTimer = ST.data.config.unloadTime; this.path = null;
          } else if (r === 'arrived' || r === 'failed') { this.path = null; }
          break;
        }
        case 'unloading': {
          this.hTimer -= dt;
          if (this.hTimer <= 0) {
            game.depositOre(this.owner, this.carry, this.x, this.y);
            this.carry = 0; this.hs = 'toOre'; this.path = null; this.dock = null;
          }
          break;
        }
        default: this.hs = 'toOre';
      }
    }

    // ---------- 修理 / 修复废墟 ----------
    updateRepair(dt, game) {
      const o = this.order, t = o.target;
      if (!t || (t.kind === 'building' && (!t.alive || t.hp >= t.maxHp)) || (t.kind === 'ruin' && !t.exists)) { this.stop(); return; }
      const d = game.distToEntity(this, t);
      if (d > ST.TS * 0.9) {
        if (!this.path && !this.pathPending) { const p = game.adjacentTile(t, this); if (!p) { this.stop(); return; } this.goTo(game, (p[0] + 0.5) * ST.TS, (p[1] + 0.5) * ST.TS); }
        const r = this.followPath(dt, game);
        if ((r === 'arrived' || r === 'failed') && game.distToEntity(this, t) > ST.TS * 1.2) { this.path = null; o.fails = (o.fails || 0) + 1; if (o.fails > 3) this.stop(); }
        return;
      }
      this.path = null;
      this.angle = Math.atan2(t.y - this.y, t.x - this.x); this.animT += dt * 2;
      if (Math.random() < dt * 6 && game.isOnScreen(this.x, this.y)) game.effects.sparks(this.x + Math.cos(this.angle) * 8, this.y + Math.sin(this.angle) * 8, 2, '160,240,255', 60);
      if (t.kind === 'building') {
        t.hp = Math.min(t.maxHp, t.hp + ST.data.config.engineerRepairRate * dt);
        if (t.hp >= t.maxHp) this.stop();
      } else {
        if (!t.paid) {
          const cost = Math.round(t.def.cost * ST.data.config.ruinRestoreCostRatio);
          if (this.player.credits < cost) { game.lowFunds(this.owner); this.stop(); return; }
          this.player.credits -= cost; t.paid = true; t.progress = 0;
          game.notify(this.owner, '开始修复：' + game.buildingName(t.type, t.owner));
        }
        t.progress += dt * game.players[this.owner].buildSpeed() / Math.max(1, t.def.buildTime * ST.data.config.ruinRestoreTimeRatio);
        if (t.progress >= 1) { game.restoreRuin(t); this.stop(); }
      }
    }

    // ---------- 移动 ----------
    followPath(dt, game) {
      if (this.pathPending) return 'waiting';
      if (!this.path) return this.pathFailed ? (this.pathFailed = false, 'failed') : 'arrived';
      if (this.pathIdx >= this.path.length) { this.path = null; return 'arrived'; }
      const wp = this.path[this.pathIdx];
      const last = this.pathIdx === this.path.length - 1;
      let tx, ty;
      if (last && this.dest && Math.floor(this.dest.x / ST.TS) === wp[0] && Math.floor(this.dest.y / ST.TS) === wp[1]) { tx = this.dest.x; ty = this.dest.y; }
      else { tx = (wp[0] + 0.5) * ST.TS; ty = (wp[1] + 0.5) * ST.TS; }
      const dx = tx - this.x, dy = ty - this.y, d = Math.hypot(dx, dy);
      if (d < (last ? 3 : 9)) {
        this.pathIdx++; this.stuckRef = 1e9;
        if (this.pathIdx >= this.path.length) { this.path = null; return 'arrived'; }
        return 'moving';
      }
      if (last && d < ST.TS * 1.2 && this.crowdT > 0.5) { this.path = null; return 'arrived'; }
      // 卡住检测
      this.stuckT += dt;
      if (this.stuckT > 1.2) {
        if (d > this.stuckRef - 6) {
          this.stuckCount++;
          if (last && d < ST.TS * 1.6) { this.path = null; return 'arrived'; }
          if (this.stuckCount > 3) { this.path = null; return 'failed'; }
          if (this.dest && !this.isAir) game.requestPath(this, Math.floor(this.dest.x / ST.TS), Math.floor(this.dest.y / ST.TS));
        }
        this.stuckRef = d; this.stuckT = 0;
      }
      this.steer(dx / d, dy / d, dt, game, d);
      return 'moving';
    }
    steer(nx, ny, dt, game, dist) {
      const want = Math.atan2(ny, nx);
      let factor = 1;
      if (this.turnRate && !this.isAir && this.category !== 'infantry') {
        this.angle = turnToward(this.angle, want, this.turnRate * dt);
        const diff = Math.abs(angDiff(this.angle, want));
        factor = diff > 1.0 ? 0.08 : Math.cos(diff);
      } else this.angle = this.isAir ? turnToward(this.angle, want, (this.turnRate || 8) * dt) : want;
      const step = Math.min(this.speed * factor * dt, dist);
      if (step <= 0.001) { this.moving = true; return; }
      this.tryMove(game, nx * step, ny * step);
      this.moving = true;
    }
    tryMove(game, dx, dy) {
      if (this.isAir) { this.x = Math.max(4, Math.min(game.map.w * ST.TS - 4, this.x + dx)); this.y = Math.max(4, Math.min(game.map.h * ST.TS - 4, this.y + dy)); return; }
      const map = game.map, TS = ST.TS;
      const nx = this.x + dx, ny = this.y + dy;
      if (map.passable(Math.floor(nx / TS), Math.floor(ny / TS))) { this.x = nx; this.y = ny; return true; }
      if (map.passable(Math.floor(nx / TS), Math.floor(this.y / TS))) { this.x = nx; return true; }
      if (map.passable(Math.floor(this.x / TS), Math.floor(ny / TS))) { this.y = ny; return true; }
      return false;
    }
  }
  ST.Unit = Unit;

  // ---------- 开火与弹道 ----------
  ST.fireWeapon = function (game, shooter, weapon, target, ox, oy, category) {
    const tx = target.x, ty = target.y - (target.z || 0);
    const owner = shooter.owner, player = game.players[owner];
    const onScreen = game.isOnScreen(ox, oy);
    switch (weapon.fx) {
      case 'tracer':
        game.effects.beam(ox, oy, tx + (Math.random() - 0.5) * 6, ty + (Math.random() - 0.5) * 6, '255,230,140', 1.5, 0.07);
        if (onScreen) game.effects.sparks(tx, ty, 2, '255,220,120', 60);
        game.hit(shooter, owner, weapon, category, target, 1);
        game.sfx('mg', ox, oy);
        break;
      case 'melee':
        if (onScreen) game.effects.sparks(tx, ty, 4, '255,255,200', 80);
        game.hit(shooter, owner, weapon, category, target, 1);
        game.sfx('melee', ox, oy);
        break;
      case 'rail':
        game.effects.beam(ox, oy, tx, ty, '255,170,80', 5, 0.25);
        game.effects.beam(ox, oy, tx, ty, '255,255,230', 1.6, 0.3);
        if (onScreen) { game.effects.sparks(tx, ty, 12, '255,200,120', 160); game.effects.explosion(tx, ty, 0.4); }
        game.hit(shooter, owner, weapon, category, target, 1);
        game.sfx('rail', ox, oy);
        break;
      case 'flame': {
        const a = Math.atan2(ty - oy, tx - ox), d = Math.hypot(tx - ox, ty - oy);
        for (let i = 0; i < 18; i++) {
          const s = (d / 0.35) * (0.6 + Math.random() * 0.5), aa = a + (Math.random() - 0.5) * 0.45;
          game.effects.add({ x: ox, y: oy, vx: Math.cos(aa) * s, vy: Math.sin(aa) * s, life: 0.3 + Math.random() * 0.15, size: 3, grow: 18, color: Math.random() < 0.5 ? '255,140,30' : '255,210,80', alpha: 0.85, glow: true, drag: 0.93 });
        }
        game.splash(shooter, owner, weapon, category, tx, ty, target);
        game.sfx('flame', ox, oy);
        break;
      }
      default: // shell / rocket
        game.projectiles.push({ x: ox, y: oy, target, tx, ty, speed: (weapon.projectileSpeed || 12) * ST.TS, weapon, owner, shooter, category, fx: weapon.fx, trailT: 0, life: 4, angle: Math.atan2(ty - oy, tx - ox) });
        game.sfx(weapon.fx === 'rocket' ? 'rocket' : 'cannon', ox, oy);
    }
  };
  ST.updateProjectiles = function (game, dt) {
    const P = game.projectiles; let w = 0;
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      p.life -= dt;
      if (p.target && p.target.alive) { p.tx = p.target.x; p.ty = p.target.y - (p.target.z || 0); }
      const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy);
      const step = p.speed * dt;
      p.angle = Math.atan2(dy, dx);
      if (d <= step + 2 || p.life <= 0) {
        // 命中
        if (p.weapon.splash) game.splash(p.shooter, p.owner, p.weapon, p.category, p.tx, p.ty, p.target && p.target.alive ? p.target : null);
        else if (p.target && p.target.alive) game.hit(p.shooter, p.owner, p.weapon, p.category, p.target, 1);
        if (game.isOnScreen(p.tx, p.ty)) game.effects.explosion(p.tx, p.ty, p.fx === 'rocket' ? 0.5 : 0.6);
        game.sfx('impact', p.tx, p.ty);
        continue;
      }
      p.x += dx / d * step; p.y += dy / d * step;
      if (p.fx === 'rocket') { p.trailT -= dt; if (p.trailT <= 0) { p.trailT = 0.025; game.effects.add({ x: p.x, y: p.y, vx: (Math.random() - 0.5) * 10, vy: (Math.random() - 0.5) * 10, life: 0.5, size: 2, grow: 6, color: '190,185,180', alpha: 0.45, drag: 0.95 }); } }
      P[w++] = p;
    }
    P.length = w;
  };
  ST.renderProjectiles = function (ctx, game) {
    for (const p of game.projectiles) {
      if (p.fx === 'rocket') {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.angle);
        ctx.fillStyle = '#ddd'; ctx.fillRect(-5, -1.5, 8, 3);
        ctx.fillStyle = 'rgba(255,180,60,0.9)'; ctx.beginPath(); ctx.arc(-6, 0, 2.6, 0, PI2); ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle = 'rgba(255,230,160,0.35)'; ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, PI2); ctx.fill();
        ctx.fillStyle = '#fff6d0'; ctx.beginPath(); ctx.arc(p.x, p.y, 2.4, 0, PI2); ctx.fill();
      }
    }
  };

  // ---------- 绘制 ----------
  function shadow(ctx, rx, ry, ox = 0, oy = 2) { ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.beginPath(); ctx.ellipse(ox, oy, rx, ry, 0, 0, PI2); ctx.fill(); }
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r); ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath(); }
  ST.roundRect = rr;
  function tracks(ctx, len, w, off, frame, col) {
    // 两侧履带，frame 0/1 两帧纹理滚动
    for (const s of [-1, 1]) {
      const y = s * off - w / 2;
      ctx.fillStyle = '#26282a'; ctx.fillRect(-len / 2, y, len, w);
      ctx.fillStyle = col || '#4a4d50';
      for (let x = -len / 2 + (frame ? 2 : 0); x < len / 2 - 1; x += 4) ctx.fillRect(x, y + 0.5, 1.6, w - 1);
    }
  }
  function polygon(ctx, pts) { ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.closePath(); }

  // u: {type, faction, owner, angle, turretAngle, animT, moving, carry, def, z, bob, hitFlash}
  ST.drawUnit = function (ctx, u, time, teamColor) {
    const pal = ST.PALETTE[u.faction];
    const a = ST.snap8(u.angle), ta = ST.snap8(u.turretAngle == null ? u.angle : u.turretAngle);
    const frame = u.moving ? (Math.floor(u.animT * 8) & 1) : 0;
    const type = u.type;
    ctx.save();
    ctx.translate(u.x, u.y);
    if (u.def.category === 'air') {
      const z = (u.z || 18) + Math.sin(u.bob || 0) * 2;
      shadow(ctx, 10, 5, 4, 6);
      ctx.translate(0, -z);
      ctx.rotate(a);
      // 侦察无人机：X 型机架 + 4 旋翼
      ctx.strokeStyle = pal.dark; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-8, -8); ctx.lineTo(8, 8); ctx.moveTo(-8, 8); ctx.lineTo(8, -8); ctx.stroke();
      for (const [rx, ry] of [[-8, -8], [8, 8], [-8, 8], [8, -8]]) {
        ctx.fillStyle = 'rgba(200,220,235,0.35)'; ctx.beginPath(); ctx.arc(rx, ry, 5.5, 0, PI2); ctx.fill();
        ctx.strokeStyle = 'rgba(230,240,250,0.8)'; ctx.lineWidth = 1;
        const ra = time * 40 + rx; ctx.beginPath(); ctx.moveTo(rx - Math.cos(ra) * 5, ry - Math.sin(ra) * 5); ctx.lineTo(rx + Math.cos(ra) * 5, ry + Math.sin(ra) * 5); ctx.stroke();
      }
      ctx.fillStyle = pal.body; rr(ctx, -6, -5, 12, 10, 3); ctx.fill();
      ctx.fillStyle = pal.light; ctx.fillRect(-4, -3, 5, 6);
      ctx.fillStyle = pal.glow; ctx.beginPath(); ctx.arc(5, 0, 2.2, 0, PI2); ctx.fill();
      ctx.fillStyle = teamColor; ctx.fillRect(-6, -1, 2, 2);
      ctx.restore();
      return;
    }
    ctx.rotate(a);
    if (u.def.category === 'infantry') {
      ctx.scale(1.3, 1.3);
      shadow(ctx, 6, 4, 0, 2);
      // 腿部两帧摆动
      ctx.fillStyle = pal.dark;
      const s = frame ? 2.5 : -2.5;
      ctx.fillRect(-3 + (u.moving ? s : 0), -3.5, 4, 2.2);
      ctx.fillRect(-3 - (u.moving ? s : 0), 1.3, 4, 2.2);
      const big = type === 'shieldTrooper' ? 1.25 : 1;
      ctx.fillStyle = pal.body; ctx.beginPath(); ctx.arc(-0.5, 0, 4.6 * big, 0, PI2); ctx.fill();
      ctx.strokeStyle = pal.dark; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = teamColor; ctx.fillRect(-4 * big, -1, 2, 2);
      if (type === 'engineer' || type === 'craftsman') {
        ctx.fillStyle = pal.metal; ctx.fillRect(-6.5, -3, 3, 6); // 背包
        ctx.strokeStyle = '#d9d9d9'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(2, 2.5); ctx.lineTo(8, 4); ctx.stroke();
        ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.arc(1, 0, 2.8, 0, PI2); ctx.fill(); // 安全帽
      } else if (type === 'lightInfantry') {
        ctx.fillStyle = '#2b2f33'; ctx.fillRect(1, 1.3, 9, 1.8);
        ctx.fillStyle = pal.light; ctx.beginPath(); ctx.arc(1, 0, 2.6, 0, PI2); ctx.fill();
        ctx.fillStyle = pal.glow; ctx.fillRect(2.2, -1, 1.2, 2);
      } else if (type === 'rocketTrooper') {
        ctx.fillStyle = '#3a3330'; ctx.fillRect(-6, -5, 15, 3.2);
        ctx.fillStyle = pal.glow; ctx.fillRect(8, -5, 1.5, 3.2);
        ctx.fillStyle = pal.light; ctx.beginPath(); ctx.arc(1, 0.5, 2.6, 0, PI2); ctx.fill();
      } else if (type === 'shieldTrooper') {
        ctx.fillStyle = pal.metal; polygon(ctx, [4, -7, 8, -4, 8, 4, 4, 7, 5.5, 0]); ctx.fill();
        ctx.strokeStyle = pal.glow; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(7.2, -3.5); ctx.lineTo(7.2, 3.5); ctx.stroke();
        ctx.fillStyle = pal.light; ctx.beginPath(); ctx.arc(0, 0, 2.8, 0, PI2); ctx.fill();
      }
    } else {
      // 车辆
      const flash = u.hitFlash > 0;
      if (type === 'assaultCar') {
        shadow(ctx, 14, 9, 1, 3);
        ctx.fillStyle = '#222';
        for (const [wx, wy] of [[-9, -8], [5, -8], [-9, 5], [5, 5]]) { ctx.fillRect(wx, wy, 7, 3.4); ctx.fillStyle = '#555'; ctx.fillRect(wx + (frame ? 1 : 4), wy, 1.5, 3.4); ctx.fillStyle = '#222'; }
        ctx.fillStyle = pal.body; polygon(ctx, [-12, -6, 9, -6, 13, -3, 13, 3, 9, 6, -12, 6]); ctx.fill();
        ctx.fillStyle = pal.dark; ctx.fillRect(-12, -6, 3, 12);
        ctx.fillStyle = pal.glow; ctx.globalAlpha = 0.85; polygon(ctx, [5, -4.5, 9, -4, 9, 4, 5, 4.5]); ctx.fill(); ctx.globalAlpha = 1;
        ctx.fillStyle = teamColor; ctx.fillRect(-8, -6, 6, 1.6); ctx.fillRect(-8, 4.4, 6, 1.6);
        ctx.rotate(ta - a);
        ctx.fillStyle = pal.dark; ctx.beginPath(); ctx.arc(-2, 0, 4.2, 0, PI2); ctx.fill();
        ctx.fillStyle = '#2c3036'; ctx.fillRect(0, -2, 9, 1.4); ctx.fillRect(0, 0.8, 9, 1.4);
        ctx.fillStyle = pal.light; ctx.beginPath(); ctx.arc(-2, 0, 2.2, 0, PI2); ctx.fill();
      } else if (type === 'heavyTank') {
        shadow(ctx, 18, 13, 1, 3);
        tracks(ctx, 30, 7, 10, frame);
        ctx.fillStyle = pal.body; polygon(ctx, [-14, -8, 12, -8, 15, -5, 15, 5, 12, 8, -14, 8]); ctx.fill();
        ctx.fillStyle = pal.dark; ctx.fillRect(-14, -8, 4, 16);
        ctx.strokeStyle = pal.metal; ctx.lineWidth = 1; ctx.strokeRect(-8, -6, 16, 12);
        ctx.fillStyle = teamColor; ctx.fillRect(-13, -2, 2.5, 4);
        ctx.rotate(ta - a);
        ctx.fillStyle = '#3a4149'; ctx.fillRect(4, -2.6, 17, 2.2); ctx.fillRect(4, 0.4, 17, 2.2);
        ctx.fillStyle = '#2a2e33'; ctx.fillRect(19, -3.2, 3, 6.4);
        ctx.fillStyle = pal.light; polygon(ctx, [-7, -6, 4, -6, 7, -3, 7, 3, 4, 6, -7, 6]); ctx.fill();
        ctx.strokeStyle = pal.dark; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = pal.glow; ctx.fillRect(-4, -1, 3, 2);
      } else if (type === 'harvester') {
        shadow(ctx, 17, 12, 1, 3);
        tracks(ctx, 28, 6, 9, frame);
        ctx.fillStyle = pal.body; polygon(ctx, [-14, -7, 10, -7, 14, -4, 14, 4, 10, 7, -14, 7]); ctx.fill();
        ctx.fillStyle = pal.dark; ctx.fillRect(-13, -6, 15, 12);
        const fill = u.carry ? Math.min(1, u.carry / (u.def.harvestCapacity || 1)) : 0;
        if (fill > 0) { ctx.fillStyle = 'rgba(60,240,230,0.9)'; ctx.fillRect(-12, -5, 13 * fill, 10); }
        ctx.strokeStyle = pal.metal; ctx.lineWidth = 1; for (let k = -10; k < 2; k += 4) { ctx.beginPath(); ctx.moveTo(k, -6); ctx.lineTo(k, 6); ctx.stroke(); }
        ctx.fillStyle = pal.light; ctx.fillRect(4, -5, 8, 10);
        ctx.fillStyle = pal.glow; ctx.fillRect(10, -3, 2, 6);
        ctx.fillStyle = '#2a2a2a'; ctx.fillRect(13, -6, 3, 12); // 采掘铲
        ctx.fillStyle = '#333'; ctx.beginPath(); ctx.arc(-4, -9, 2.4, 0, PI2); ctx.fill(); // 烟囱
        ctx.fillStyle = 'rgba(255,170,60,' + (0.5 + 0.4 * Math.sin(time * 6)).toFixed(2) + ')'; ctx.beginPath(); ctx.arc(-4, -9, 1.3, 0, PI2); ctx.fill();
        ctx.fillStyle = teamColor; ctx.fillRect(-14, -2, 2, 4);
      } else if (type === 'railgunCar') {
        shadow(ctx, 18, 11, 1, 3);
        tracks(ctx, 30, 6, 8.5, frame, '#5a3a30');
        ctx.fillStyle = pal.body; polygon(ctx, [-15, -6, 10, -7, 15, -3, 15, 3, 10, 7, -15, 6]); ctx.fill();
        ctx.fillStyle = pal.dark; polygon(ctx, [-12, -4, 0, -5, 4, 0, 0, 5, -12, 4]); ctx.fill();
        ctx.fillStyle = teamColor; ctx.fillRect(-14, -1.5, 2.5, 3);
        ctx.rotate(ta - a);
        ctx.fillStyle = '#2b2422'; ctx.fillRect(-2, -3.4, 26, 2); ctx.fillRect(-2, 1.4, 26, 2);
        for (let k = 2; k < 22; k += 5) { ctx.fillStyle = 'rgba(255,170,70,' + (0.5 + 0.5 * Math.sin(time * 8 + k)).toFixed(2) + ')'; ctx.fillRect(k, -1.4, 2, 2.8); }
        ctx.fillStyle = pal.light; polygon(ctx, [-6, -5, 3, -5, 6, 0, 3, 5, -6, 5]); ctx.fill();
        ctx.fillStyle = '#333'; ctx.beginPath(); ctx.arc(-4, 0, 1.8, 0, PI2); ctx.fill();
      } else if (type === 'flameMech') {
        shadow(ctx, 13, 10, 0, 3);
        // 两条机械腿，两帧摆动
        const s = u.moving ? (frame ? 4 : -4) : 0;
        ctx.fillStyle = pal.dark;
        polygon(ctx, [-2 + s, -11, 4 + s, -11, 3, -5, -3, -5]); ctx.fill();
        polygon(ctx, [-2 - s, 11, 4 - s, 11, 3, 5, -3, 5]); ctx.fill();
        ctx.fillStyle = '#222'; ctx.fillRect(-3 + s, -12, 8, 2.5); ctx.fillRect(-3 - s, 9.5, 8, 2.5);
        ctx.fillStyle = pal.body; polygon(ctx, [-9, -7, 3, -8, 9, -4, 9, 4, 3, 8, -9, 7, -11, 0]); ctx.fill();
        ctx.strokeStyle = pal.dark; ctx.lineWidth = 1; ctx.stroke();
        ctx.fillStyle = '#3a2a24'; ctx.fillRect(5, -8, 9, 3); ctx.fillRect(5, 5, 9, 3); // 喷火臂
        ctx.fillStyle = pal.glow; ctx.fillRect(13, -8, 2, 3); ctx.fillRect(13, 5, 2, 3);
        const hg = 0.5 + 0.5 * Math.sin(time * 5 + u.x);
        ctx.fillStyle = 'rgba(255,150,40,' + (0.5 + hg * 0.5).toFixed(2) + ')'; ctx.fillRect(-6, -2, 6, 4); // 热光
        ctx.fillStyle = '#333'; ctx.beginPath(); ctx.arc(-7, -4, 2.2, 0, PI2); ctx.fill();
        ctx.fillStyle = teamColor; ctx.fillRect(-9, 2, 3, 2);
      }
      if (flash) { ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.beginPath(); ctx.arc(0, 0, u.def.radius, 0, PI2); ctx.fill(); }
    }
    ctx.restore();
  };

  // 侧栏图标：预渲染
  ST.makeUnitIcon = function (type, owner) {
    const def = ST.data.units[type];
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 40;
    const g = cv.getContext('2d');
    const scale = def.category === 'infantry' ? 2.3 : 1.45;
    g.translate(32, 22); g.scale(scale, scale);
    ST.drawUnit(g, { type, def, faction: def.faction, x: 0, y: 0, angle: 0, turretAngle: 0, animT: 0, moving: false, carry: def.harvestCapacity ? def.harvestCapacity * 0.6 : 0, z: 6, bob: 0, hitFlash: 0 }, 0.4, ST.data.config.playerColors[owner || 0]);
    return cv;
  };
})();
