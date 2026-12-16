// 战争迷雾：未探索=纯黑，已探索但不可见=半透明暗色（只显示建筑轮廓）
(function () {
  'use strict';
  const ST = window.ST = window.ST || {};

  class Fog {
    constructor(map, owner) {
      this.w = map.w; this.h = map.h; this.owner = owner;
      this.explored = new Uint8Array(map.w * map.h);
      this.visible = new Uint8Array(map.w * map.h);
      this.canvas = document.createElement('canvas'); this.canvas.width = map.w; this.canvas.height = map.h;
      this.ctx = this.canvas.getContext('2d');
      this.img = this.ctx.createImageData(map.w, map.h);
      this.ghosts = new Map(); // 敌方建筑的最后已知轮廓
      this.circles = {};
      this.timer = 0; this.disabled = false;
    }
    circle(r) {
      const k = Math.round(r * 2) / 2;
      if (this.circles[k]) return this.circles[k];
      const pts = []; const R = Math.ceil(k);
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) if (dx * dx + dy * dy <= k * k + 0.5) pts.push(dx, dy);
      return (this.circles[k] = pts);
    }
    isExplored(x, y) { return this.disabled || (x >= 0 && y >= 0 && x < this.w && y < this.h && this.explored[y * this.w + x] === 1); }
    isVisibleTile(x, y) { return this.disabled || (x >= 0 && y >= 0 && x < this.w && y < this.h && this.visible[y * this.w + x] === 1); }
    isVisiblePx(px, py) { return this.isVisibleTile(Math.floor(px / ST.TS), Math.floor(py / ST.TS)); }
    entityVisible(e) {
      if (this.disabled || e.owner === this.owner) return true;
      if (e.kind === 'building' || e.kind === 'ruin') {
        for (let y = e.ty; y < e.ty + e.h; y++) for (let x = e.tx; x < e.tx + e.w; x++) if (this.visible[y * this.w + x]) return true;
        return false;
      }
      return this.isVisiblePx(e.x, e.y);
    }
    reveal(cx, cy, r) {
      const pts = this.circle(r), W = this.w, H = this.h;
      for (let i = 0; i < pts.length; i += 2) {
        const x = cx + pts[i], y = cy + pts[i + 1];
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const k = y * W + x; this.visible[k] = 1; this.explored[k] = 1;
      }
    }
    update(game, dt, force) {
      this.timer -= dt;
      if (this.timer > 0 && !force) return;
      this.timer = 0.15;
      this.visible.fill(0);
      const allies = (o) => o === this.owner || game.isAlly(this.owner, o);
      for (const u of game.units) if (u.alive && allies(u.owner)) this.reveal(Math.floor(u.x / ST.TS), Math.floor(u.y / ST.TS), u.sight);
      for (const b of game.buildings) if (b.alive && allies(b.owner)) this.reveal(Math.floor(b.x / ST.TS), Math.floor(b.y / ST.TS), b.sight + Math.max(b.w, b.h) / 2);
      // 更新建筑轮廓记忆
      for (const b of game.buildings) {
        if (!b.alive || allies(b.owner)) continue;
        if (this.entityVisible(b)) this.ghosts.set(b.id, { id: b.id, type: b.type, owner: b.owner, faction: b.faction, tx: b.tx, ty: b.ty, w: b.w, h: b.h });
      }
      for (const [id, g] of this.ghosts) {
        const b = game.buildingById.get(id);
        let vis = false;
        for (let y = g.ty; y < g.ty + g.h && !vis; y++) for (let x = g.tx; x < g.tx + g.w; x++) if (this.visible[y * this.w + x]) { vis = true; break; }
        if (vis && (!b || !b.alive)) this.ghosts.delete(id);
      }
      // 写入迷雾纹理
      const d = this.img.data, N = this.w * this.h;
      for (let i = 0; i < N; i++) {
        const a = this.visible[i] ? 0 : this.explored[i] ? 150 : 255;
        d[i * 4] = 4; d[i * 4 + 1] = 6; d[i * 4 + 2] = 10; d[i * 4 + 3] = a;
      }
      this.ctx.putImageData(this.img, 0, 0);
    }
    render(ctx, view) {
      if (this.disabled) return;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      // 只绘制视口相关部分
      const TS = ST.TS;
      const sx = Math.max(0, Math.floor(view.x0 / TS) - 1), sy = Math.max(0, Math.floor(view.y0 / TS) - 1);
      const ex = Math.min(this.w, Math.ceil(view.x1 / TS) + 1), ey = Math.min(this.h, Math.ceil(view.y1 / TS) + 1);
      ctx.drawImage(this.canvas, sx, sy, ex - sx, ey - sy, sx * TS, sy * TS, (ex - sx) * TS, (ey - sy) * TS);
      ctx.restore();
    }
    renderGhosts(ctx, game) {
      if (this.disabled) return;
      for (const g of this.ghosts.values()) {
        const b = game.buildingById.get(g.id);
        if (b && b.alive && this.entityVisible(b)) continue;
        ST.drawBuildingOutline(ctx, g, 'rgba(255,150,120,0.6)');
      }
    }
  }
  ST.Fog = Fog;
})();
