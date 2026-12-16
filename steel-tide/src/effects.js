// 粒子、爆炸、弹道轨迹、地面焦痕、建造闪光
(function () {
  'use strict';
  const ST = window.ST = window.ST || {};
  const MAX_PARTICLES = 1800;

  class Effects {
    constructor() {
      this.particles = []; // {x,y,vx,vy,life,max,size,grow,color,glow,drag,z,vz}
      this.beams = [];     // 瞬时光束/曳光
      this.decals = [];    // 焦痕
      this.flashes = [];   // 建造完成闪光/环
      this.texts = [];     // 浮动文字
    }
    add(p) {
      if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
      p.max = p.life; this.particles.push(p);
    }
    smoke(x, y, n = 1, dark = false) {
      for (let i = 0; i < n; i++) this.add({ x: x + (Math.random() - 0.5) * 4, y, vx: (Math.random() - 0.5) * 6, vy: -14 - Math.random() * 10, life: 1.4 + Math.random(), size: 3, grow: 5, color: dark ? '60,55,52' : '150,145,140', alpha: 0.35, drag: 0.98 });
    }
    sparks(x, y, n, color = '255,200,80', speed = 120) {
      for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, s = speed * (0.3 + Math.random()); this.add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.2 + Math.random() * 0.35, size: 1.6, grow: -1, color, alpha: 1, glow: true, drag: 0.9 }); }
    }
    explosion(x, y, scale = 1) {
      const n = Math.round(14 * scale);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.283, s = (40 + Math.random() * 110) * scale;
        this.add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.35 + Math.random() * 0.4, size: (3 + Math.random() * 4) * scale, grow: 10 * scale, color: Math.random() < 0.5 ? '255,170,50' : '255,90,30', alpha: 0.9, glow: true, drag: 0.88 });
      }
      for (let i = 0; i < n * 0.6; i++) {
        const a = Math.random() * 6.283, s = (10 + Math.random() * 40) * scale;
        this.add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 10, life: 1 + Math.random() * 1.2, size: 4 * scale, grow: 14 * scale, color: '70,62,58', alpha: 0.5, drag: 0.95 });
      }
      this.sparks(x, y, Math.round(10 * scale), '255,230,140', 200 * scale);
      this.flashes.push({ x, y, r: 6, maxR: 26 * scale, life: 0.25, max: 0.25, color: '255,220,150' });
      if (scale >= 0.8) this.decals.push({ x, y, r: 10 * scale + Math.random() * 4, life: 40, max: 40 });
      if (this.decals.length > 140) this.decals.shift();
    }
    buildFlash(x, y, w, h) {
      this.flashes.push({ x, y, r: Math.max(w, h) * 0.3, maxR: Math.max(w, h) * 0.9, life: 0.7, max: 0.7, color: '200,255,255', rect: { w, h } });
      for (let i = 0; i < 26; i++) { const a = Math.random() * 6.283; this.add({ x: x + Math.cos(a) * w * 0.4, y: y + Math.sin(a) * h * 0.4, vx: Math.cos(a) * 40, vy: Math.sin(a) * 40 - 20, life: 0.6 + Math.random() * 0.5, size: 2, grow: -1, color: '190,255,255', alpha: 1, glow: true, drag: 0.92 }); }
    }
    beam(x1, y1, x2, y2, color, width, life) { this.beams.push({ x1, y1, x2, y2, color, width, life, max: life }); }
    text(x, y, str, color) { this.texts.push({ x, y, str, color, life: 1.3, max: 1.3 }); }

    update(dt) {
      const P = this.particles;
      let w = 0;
      for (let i = 0; i < P.length; i++) {
        const p = P[i];
        p.life -= dt; if (p.life <= 0) continue;
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.drag) { const d = Math.pow(p.drag, dt * 60); p.vx *= d; p.vy *= d; }
        p.size = Math.max(0.3, p.size + p.grow * dt);
        P[w++] = p;
      }
      P.length = w;
      for (const arr of [this.beams, this.flashes, this.texts]) {
        let k = 0; for (let i = 0; i < arr.length; i++) { arr[i].life -= dt; if (arr[i].life > 0) arr[k++] = arr[i]; } arr.length = k;
      }
      for (const t of this.texts) t.y -= 18 * dt;
      let k = 0; for (let i = 0; i < this.decals.length; i++) { const d = this.decals[i]; d.life -= dt; if (d.life > 0) this.decals[k++] = d; } this.decals.length = k;
    }
    renderDecals(ctx, view) {
      for (const d of this.decals) {
        if (d.x < view.x0 - 30 || d.x > view.x1 + 30 || d.y < view.y0 - 30 || d.y > view.y1 + 30) continue;
        ctx.fillStyle = 'rgba(20,15,10,' + (0.35 * Math.min(1, d.life / 8)).toFixed(3) + ')';
        ctx.beginPath(); ctx.ellipse(d.x, d.y, d.r, d.r * 0.7, 0, 0, 6.283); ctx.fill();
      }
    }
    render(ctx, view) {
      const inView = (x, y) => x > view.x0 - 40 && x < view.x1 + 40 && y > view.y0 - 40 && y < view.y1 + 40;
      // 普通粒子（烟）
      for (const p of this.particles) {
        if (p.glow || !inView(p.x, p.y)) continue;
        ctx.fillStyle = 'rgba(' + p.color + ',' + (p.alpha * p.life / p.max).toFixed(3) + ')';
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 6.283); ctx.fill();
      }
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (const p of this.particles) {
        if (!p.glow || !inView(p.x, p.y)) continue;
        ctx.fillStyle = 'rgba(' + p.color + ',' + (p.alpha * p.life / p.max).toFixed(3) + ')';
        ctx.fillRect(p.x - p.size, p.y - p.size, p.size * 2, p.size * 2);
      }
      for (const b of this.beams) {
        const a = b.life / b.max;
        ctx.strokeStyle = 'rgba(' + b.color + ',' + a.toFixed(3) + ')'; ctx.lineWidth = b.width;
        ctx.beginPath(); ctx.moveTo(b.x1, b.y1); ctx.lineTo(b.x2, b.y2); ctx.stroke();
      }
      for (const f of this.flashes) {
        const t = 1 - f.life / f.max, r = f.r + (f.maxR - f.r) * t;
        if (f.rect) {
          ctx.strokeStyle = 'rgba(' + f.color + ',' + (1 - t).toFixed(3) + ')'; ctx.lineWidth = 3;
          ctx.strokeRect(f.x - f.rect.w / 2 - t * 10, f.y - f.rect.h / 2 - t * 10, f.rect.w + t * 20, f.rect.h + t * 20);
          ctx.fillStyle = 'rgba(' + f.color + ',' + (0.35 * (1 - t)).toFixed(3) + ')';
          ctx.fillRect(f.x - f.rect.w / 2, f.y - f.rect.h / 2, f.rect.w, f.rect.h);
        } else {
          const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
          g.addColorStop(0, 'rgba(' + f.color + ',' + (0.9 * (1 - t)).toFixed(3) + ')'); g.addColorStop(1, 'rgba(' + f.color + ',0)');
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(f.x, f.y, r, 0, 6.283); ctx.fill();
        }
      }
      ctx.restore();
      ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center';
      for (const t of this.texts) {
        ctx.fillStyle = t.color; ctx.globalAlpha = Math.min(1, t.life / t.max * 2);
        ctx.fillText(t.str, t.x, t.y);
      }
      ctx.globalAlpha = 1;
    }
  }
  ST.Effects = Effects;
})();
