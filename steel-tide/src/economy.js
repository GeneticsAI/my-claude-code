// 资源、电力、生产队列与科技解锁
(function () {
  'use strict';
  const ST = window.ST = window.ST || {};

  class Player {
    constructor(idx, opts) {
      const cfg = ST.data.config;
      this.id = idx; this.faction = opts.faction; this.human = !!opts.human; this.neutral = !!opts.neutral;
      this.aiMode = opts.ai || null; this.credits = opts.credits == null ? cfg.startCredits : opts.credits;
      this.color = cfg.playerColors[idx] || '#fff';
      this.mods = { armor: { infantry: 0, vehicle: 0, air: 0 }, damage: { infantry: 1, vehicle: 1, air: 1 } };
      this.upgrades = {};
      this.queues = { building: [], infantry: [], vehicle: [], upgrade: [] };
      this.powerProd = 0; this.powerUse = 0; this.lowPower = false;
      this.incomeMult = opts.incomeMult || 1; this.buildSpeedMult = opts.buildSpeedMult || 1;
      this.stats = { harvested: 0, trained: {}, unitsLost: 0, vehiclesLost: 0, buildingsLost: 0, kills: 0, built: 0, vehicleLossTimes: [] };
      this.lastLowFunds = -99; this.lastAttackNotice = -99;
      this.defeated = false;
    }
    buildSpeed() { return (this.lowPower ? ST.data.config.lowPowerSpeedFactor : 1) * this.buildSpeedMult; }
  }
  ST.Player = Player;

  const E = ST.Economy = {};

  E.queueKey = function (kind, type) {
    if (kind === 'building') return 'building';
    if (kind === 'upgrade') return 'upgrade';
    const c = ST.data.units[type].category;
    return c === 'infantry' ? 'infantry' : 'vehicle';
  };
  E.itemDef = function (kind, type) {
    return kind === 'building' ? ST.data.buildings[type] : kind === 'upgrade' ? ST.data.upgrades[type] : ST.data.units[type];
  };
  E.countBuildings = function (game, owner, type, includeUnfinished) {
    let n = 0;
    for (const b of game.buildings) if (b.owner === owner && b.alive && b.type === type && (includeUnfinished || b.completed)) n++;
    return n;
  };
  E.hasBuilding = (game, owner, type) => E.countBuildings(game, owner, type) > 0;
  E.missingReqs = function (game, owner, reqs) {
    const miss = [];
    for (const r of reqs || []) if (!E.hasBuilding(game, owner, r)) miss.push(r);
    return miss;
  };
  E.hasProducer = function (game, owner, producedBy) {
    if (!producedBy) return true;
    return producedBy.some((t) => E.hasBuilding(game, owner, t));
  };
  // 可用性：{ok, reason, locked}
  E.availability = function (game, owner, kind, type) {
    const p = game.players[owner], def = E.itemDef(kind, type);
    if (!def) return { ok: false, locked: true, reason: '未知项目' };
    if (kind === 'building') {
      if (def.buildable === false) return { ok: false, locked: true, reason: '不可建造' };
      if (!E.hasBuilding(game, owner, 'cc')) return { ok: false, locked: true, reason: '需要指挥中心' };
    } else if (def.faction && def.faction !== p.faction) return { ok: false, locked: true, reason: '其他阵营' };
    const miss = E.missingReqs(game, owner, def.requires);
    if (miss.length) return { ok: false, locked: true, reason: '需要：' + miss.map((m) => game.buildingName(m, owner)).join('、') };
    if (kind !== 'building' && !E.hasProducer(game, owner, def.producedBy)) return { ok: false, locked: true, reason: '需要：' + def.producedBy.map((m) => game.buildingName(m, owner)).join(' 或 ') };
    if (kind === 'upgrade' && (p.upgrades[type] || p.queues.upgrade.some((q) => q.type === type))) return { ok: false, locked: false, reason: p.upgrades[type] ? '已完成' : '研究中' };
    return { ok: true };
  };
  E.enqueue = function (game, owner, kind, type) {
    const p = game.players[owner];
    const av = E.availability(game, owner, kind, type);
    if (!av.ok) { if (p.human) game.notify(owner, av.reason, '#ff8a6a'); return false; }
    const key = E.queueKey(kind, type), q = p.queues[key];
    const max = kind === 'building' ? 1 : ST.data.config.maxQueuePerCategory;
    if (kind === 'building' && q.length >= 1) { if (p.human) game.notify(owner, q[0].done ? '请先放置已就绪的建筑' : '建筑队列已满'); return false; }
    if (q.length >= max) { if (p.human) game.notify(owner, '队列已满'); return false; }
    const def = E.itemDef(kind, type);
    q.push({ kind, type, cost: def.cost, time: def.buildTime, spent: 0, done: false, paused: false });
    return true;
  };
  E.cancel = function (game, owner, kind, type) {
    const p = game.players[owner];
    const q = p.queues[E.queueKey(kind, type)];
    for (let i = q.length - 1; i >= 0; i--) {
      if (q[i].type === type) {
        p.credits += Math.round(q[i].spent); q.splice(i, 1);
        if (p.human) game.sfx('click');
        return true;
      }
    }
    return false;
  };
  E.updatePower = function (game) {
    for (const p of game.players) { p.powerProd = 0; p.powerUse = 0; }
    for (const b of game.buildings) {
      if (!b.alive || !b.completed) continue;
      const p = game.players[b.owner]; const pw = b.def.power || 0;
      if (pw > 0) p.powerProd += pw; else p.powerUse -= pw;
    }
    for (const p of game.players) {
      const was = p.lowPower;
      p.lowPower = p.powerUse > p.powerProd;
      if (p.human && p.lowPower && !was) { game.notify(p.id, '电力不足！生产与建造速度降低 50%', '#ffb347'); game.sfx('lowpower'); }
    }
  };
  E.update = function (game, dt) {
    E.updatePower(game);
    for (const p of game.players) {
      if (p.neutral || p.defeated) continue;
      for (const key in p.queues) {
        const q = p.queues[key];
        if (!q.length) continue;
        const item = q[0];
        if (item.done) continue;
        const def = E.itemDef(item.kind, item.type);
        // 生产建筑被毁则暂停
        if (item.kind !== 'building' && !E.hasProducer(game, p.id, def.producedBy)) { item.paused = true; continue; }
        const speed = p.buildSpeed();
        const rate = item.cost / Math.max(0.1, item.time) * speed;
        const need = Math.min(rate * dt, item.cost - item.spent);
        if (p.credits >= need) {
          p.credits -= need; item.spent += need; item.paused = false;
        } else {
          item.paused = true;
          game.lowFunds(p.id);
          continue;
        }
        if (item.spent >= item.cost - 0.001) E.complete(game, p, key, item);
      }
    }
  };
  E.complete = function (game, p, key, item) {
    const q = p.queues[key];
    if (item.kind === 'building') {
      item.done = true;
      if (p.human) { game.notify(p.id, game.buildingName(item.type, p.id) + ' 建造完成，请选择位置放置', '#9fe8ff'); game.sfx('ready'); }
      return;
    }
    if (item.kind === 'upgrade') {
      q.shift();
      const up = ST.data.upgrades[item.type]; p.upgrades[item.type] = true;
      const ef = up.effect;
      if (ef.stat === 'armor') p.mods.armor[ef.category] = (p.mods.armor[ef.category] || 0) + ef.add;
      if (ef.stat === 'damage') p.mods.damage[ef.category] = (p.mods.damage[ef.category] || 1) * ef.mul;
      if (p.human) { game.notify(p.id, '升级完成：' + up.name, '#9fe8ff'); game.sfx('complete'); }
      return;
    }
    const u = game.spawnFromProducer(p.id, item.type);
    if (u) {
      q.shift();
      p.stats.trained[item.type] = (p.stats.trained[item.type] || 0) + 1;
      if (p.human) game.sfx('unitready');
    } else { item.spent = item.cost; item.paused = true; }
  };
  // 放置已就绪建筑
  E.placeReady = function (game, owner, tx, ty) {
    const p = game.players[owner]; const q = p.queues.building;
    if (!q.length || !q[0].done) return false;
    const type = q[0].type;
    const chk = ST.canPlaceBuilding(game, owner, type, tx, ty);
    if (!chk.ok) { if (p.human) { game.notify(owner, chk.reason, '#ff8a6a'); game.sfx('error'); } return false; }
    q.shift();
    game.addBuilding(type, owner, tx, ty, {});
    p.stats.built++;
    if (p.human) game.sfx('place');
    return true;
  };
})();
