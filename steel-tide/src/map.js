// 地图、瓦片、地形渲染与 A* 寻路
(function () {
  'use strict';
  const ST = window.ST = window.ST || {};

  const T = ST.TILE = { TUNDRA: 0, DESERT: 1, LAVALAND: 2, LAVA: 3, ICEWATER: 4, CHASM: 5, ROCK: 6, ICEBERG: 7, RUINS: 8, BRIDGE: 9, BROKEN: 10 };
  const NAME2T = { tundra: 0, desert: 1, lavaland: 2, lava: 3, icewater: 4, chasm: 5, rock: 6, iceberg: 7, ruins: 8, bridge: 9, broken: 10 };
  const PASSABLE = [1, 1, 1, 0, 0, 0, 0, 0, 0, 1, 0];
  const BUILDABLE = [1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0];
  const LIQUID = [0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 0];
  const GROUND_COLORS = {
    0: ['#8b9dab', '#97a9b6', '#7f919f', '#a9bac6'], // 冻原
    1: ['#c2a066', '#caa86f', '#b8955c', '#d4b47c'], // 荒漠
    2: ['#4a1f18', '#54241b', '#3f1914', '#5e2a1e']  // 熔岩地
  };
  const MINI_COLORS = ['#8b9dab', '#c2a066', '#4f2219', '#ff6a1a', '#21456a', '#0c0b10', '#6d6a66', '#d7f2ff', '#5f5a52', '#7a6a50', '#3a3026'];

  // ---- 随机数与噪声 ----
  ST.rng = function (seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  function hash2(x, y, s) {
    let h = (x * 374761393 + y * 668265263 + s * 1442695041) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function valueNoise(x, y, s) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  ST.hash2 = hash2;
  // 安全的本地存储（沙盒环境中 localStorage 可能不可用）
  ST.store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 忽略 */ } }
  };
  ST.valueNoise = valueNoise;

  // ---- 二叉堆（A* open 表）----
  class Heap {
    constructor(cap) { this.idx = new Int32Array(cap); this.f = new Float32Array(cap); this.n = 0; }
    clear() { this.n = 0; }
    push(i, f) {
      if (this.n >= this.idx.length) { const ni = new Int32Array(this.idx.length * 2); ni.set(this.idx); this.idx = ni; const nf = new Float32Array(this.f.length * 2); nf.set(this.f); this.f = nf; }
      let k = this.n++;
      const I = this.idx, F = this.f;
      while (k > 0) { const p = (k - 1) >> 1; if (F[p] <= f) break; I[k] = I[p]; F[k] = F[p]; k = p; }
      I[k] = i; F[k] = f;
    }
    pop() {
      const I = this.idx, F = this.f;
      const top = I[0]; const n = --this.n;
      if (n > 0) {
        const li = I[n], lf = F[n]; let k = 0;
        while (true) {
          let c = 2 * k + 1; if (c >= n) break;
          if (c + 1 < n && F[c + 1] < F[c]) c++;
          if (F[c] >= lf) break;
          I[k] = I[c]; F[k] = F[c]; k = c;
        }
        I[k] = li; F[k] = lf;
      }
      return top;
    }
  }

  class GameMap {
    constructor(def) {
      this.def = def;
      this.w = def.width; this.h = def.height;
      const N = this.w * this.h;
      this.tiles = new Uint8Array(N);
      this.ore = new Int32Array(N);
      this.oreMax = new Int32Array(N);
      this.occ = new Int32Array(N); // 建筑/废墟占用：实体 id
      this.variant = new Uint8Array(N);
      this.oreTiles = new Set();
      this.version = 0;
      const S = N;
      this._g = new Float32Array(S); this._par = new Int32Array(S); this._seen = new Uint32Array(S); this._closed = new Uint32Array(S); this._gen = 1;
      this._heap = new Heap(4096);
      this.generate(def);
    }
    idx(x, y) { return y * this.w + x; }
    inBounds(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
    terrainPassable(x, y) { return this.inBounds(x, y) && PASSABLE[this.tiles[y * this.w + x]] === 1; }
    passable(x, y) { if (!this.inBounds(x, y)) return false; const i = y * this.w + x; return PASSABLE[this.tiles[i]] === 1 && this.occ[i] === 0; }
    buildable(x, y) { if (!this.inBounds(x, y)) return false; const i = y * this.w + x; return BUILDABLE[this.tiles[i]] === 1 && this.occ[i] === 0 && this.ore[i] <= 0; }
    isLiquid(t) { return LIQUID[t] === 1; }

    generate(def) {
      const rnd = ST.rng(def.seed || 1);
      const W = this.w, H = this.h, seed = def.seed || 1;
      const base = NAME2T[def.baseTerrain] || 0;
      this.tiles.fill(base);
      for (let i = 0; i < this.variant.length; i++) this.variant[i] = (rnd() * 4) | 0;
      // 地形块
      for (const p of def.terrain || []) {
        const t = NAME2T[p.type]; const nz = p.noise || 0;
        for (let y = Math.max(0, Math.floor(p.y - p.ry - 3)); y < Math.min(H, p.y + p.ry + 3); y++) {
          for (let x = Math.max(0, Math.floor(p.x - p.rx - 3)); x < Math.min(W, p.x + p.rx + 3); x++) {
            const dx = (x - p.x) / p.rx, dy = (y - p.y) / p.ry;
            const d = Math.sqrt(dx * dx + dy * dy) + (valueNoise(x * 0.25, y * 0.25, seed + 7) - 0.5) * nz * 2;
            if (d < 1) this.tiles[y * W + x] = t;
          }
        }
      }
      // 河流（折线 + 宽度 + 噪声扰动）
      for (const r of def.rivers || []) {
        const t = NAME2T[r.type]; const pts = r.points; const hw = r.width / 2;
        for (let s = 0; s < pts.length - 1; s++) {
          const [x1, y1] = pts[s], [x2, y2] = pts[s + 1];
          const minX = Math.max(0, Math.floor(Math.min(x1, x2) - hw - 2)), maxX = Math.min(W - 1, Math.ceil(Math.max(x1, x2) + hw + 2));
          const minY = Math.max(0, Math.floor(Math.min(y1, y2) - hw - 2)), maxY = Math.min(H - 1, Math.ceil(Math.max(y1, y2) + hw + 2));
          const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy || 1;
          for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
            const cx = x + 0.5, cy = y + 0.5;
            let u = ((cx - x1) * dx + (cy - y1) * dy) / L2; u = Math.max(0, Math.min(1, u));
            const px = x1 + u * dx - cx, py = y1 + u * dy - cy;
            const d = Math.sqrt(px * px + py * py) + (valueNoise(x * 0.35, y * 0.35, seed + 13) - 0.5) * 1.2;
            if (d < hw) this.tiles[y * W + x] = t;
          }
        }
      }
      // 桥梁：只把矩形内的液体/深渊格变成桥
      for (const b of def.bridges || []) {
        for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) {
          if (!this.inBounds(x, y)) continue;
          const i = y * W + x;
          if (LIQUID[this.tiles[i]]) this.tiles[i] = b.broken ? T.BROKEN : T.BRIDGE;
        }
      }
      // 受保护区域（基地、矿区、桥头）不放随机障碍
      const protect = [];
      for (const p of def.players || []) {
        for (const e of p.entities || []) protect.push([e.x + 1, e.y + 1, e.building ? 5 : 3]);
      }
      for (const s of def.starts || []) protect.push([s.x + 1, s.y + 1, 9]);
      for (const o of def.ore || []) protect.push([o.x, o.y, o.r + 2]);
      for (const b of def.bridges || []) protect.push([b.x + b.w / 2, b.y + b.h / 2, Math.max(b.w, b.h) / 2 + 3]);
      if (def.zones) for (const k in def.zones) { const z = def.zones[k]; protect.push([z.x + z.w / 2, z.y + z.h / 2, 5]); }
      const isProtected = (x, y) => protect.some(([px, py, r]) => (x - px) * (x - px) + (y - py) * (y - py) < r * r);
      const placeObstacle = (t, x, y) => {
        if (!this.inBounds(x, y)) return;
        const i = y * W + x;
        if (BUILDABLE[this.tiles[i]] && !isProtected(x, y)) this.tiles[i] = t;
      };
      for (const c of def.clusters || []) {
        const t = NAME2T[c.type];
        for (let y = Math.floor(c.y - c.r); y <= c.y + c.r; y++) for (let x = Math.floor(c.x - c.r); x <= c.x + c.r; x++) {
          const d = Math.hypot(x - c.x, y - c.y) / c.r;
          if (d <= 1 && rnd() < c.density * (1.2 - d * 0.5)) placeObstacle(t, x, y);
        }
      }
      for (const k in def.scatter || {}) {
        const t = NAME2T[k]; const n = def.scatter[k];
        for (let i = 0; i < n; i++) {
          const x = (rnd() * W) | 0, y = (rnd() * H) | 0;
          const size = rnd() < 0.3 ? 2 : 1;
          for (let j = 0; j < size; j++) placeObstacle(t, x + (j && rnd() < 0.5 ? 1 : 0), y + (j && rnd() >= 0.5 ? 1 : 0));
        }
      }
      // 晶矿
      for (const o of def.ore || []) {
        const cand = [];
        for (let y = Math.floor(o.y - o.r); y <= o.y + o.r; y++) for (let x = Math.floor(o.x - o.r); x <= o.x + o.r; x++) {
          if (!this.inBounds(x, y)) continue;
          if (Math.hypot(x - o.x, y - o.y) > o.r + 0.3) continue;
          const i = y * W + x;
          if (BUILDABLE[this.tiles[i]]) cand.push(i);
        }
        for (let k = cand.length - 1; k > 0; k--) { const j = (rnd() * (k + 1)) | 0; const tmp = cand[k]; cand[k] = cand[j]; cand[j] = tmp; }
        const cap = ST.data.config.oreNodeMax;
        for (let k = 0; k < Math.min(o.nodes, cand.length); k++) {
          const amt = Math.min(cap, o.amount);
          this.ore[cand[k]] = amt; this.oreMax[cand[k]] = cap; this.oreTiles.add(cand[k]);
        }
      }
    }

    // ---- 预渲染地形 ----
    prerender() {
      const TS = ST.TS, W = this.w, H = this.h;
      const cv = document.createElement('canvas'); cv.width = W * TS; cv.height = H * TS;
      const g = cv.getContext('2d');
      const seed = this.def.seed || 1;
      const groundOf = (t) => (t <= 2 ? t : (t === T.ROCK || t === T.ICEBERG || t === T.RUINS) ? null : null);
      // 第一遍：地面底色（低频噪声明暗 + 轻微逐格差异，避免棋盘格感）
      const RGB = {}; for (const k in GROUND_COLORS) { const c = GROUND_COLORS[k][0]; RGB[k] = [parseInt(c.substr(1, 2), 16), parseInt(c.substr(3, 2), 16), parseInt(c.substr(5, 2), 16)]; }
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x; const t = this.tiles[i];
        let gt = groundOf(t);
        if (gt === null) gt = this.nearestGround(x, y);
        const n = valueNoise(x * 0.11, y * 0.11, seed + 21) * 0.65 + valueNoise(x * 0.37, y * 0.37, seed + 5) * 0.35;
        const f = 0.9 + n * 0.2 + (this.variant[i] - 1.5) * 0.012;
        const c = RGB[gt];
        g.fillStyle = 'rgb(' + Math.min(255, c[0] * f | 0) + ',' + Math.min(255, c[1] * f | 0) + ',' + Math.min(255, c[2] * f | 0) + ')';
        g.fillRect(x * TS, y * TS, TS, TS);
      }
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const t = this.tiles[y * W + x]; if (t > 2) continue;
        for (let k = 0; k < 2; k++) {
          const h = hash2(x * 31 + k, y * 17 - k, seed + 9);
          g.fillStyle = h < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.035)';
          g.beginPath(); g.arc(x * TS + hash2(x, y, k + 40) * TS, y * TS + hash2(y, x, k + 41) * TS, 8 + h * 14, 0, 6.283); g.fill();
        }
      }
      // 软化不同地面交界
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const t = this.tiles[y * W + x]; if (t > 2) continue;
        for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
          const nx = x + dx, ny = y + dy; if (!this.inBounds(nx, ny)) continue;
          const nt = this.tiles[ny * W + nx];
          if (nt <= 2 && nt !== t) {
            g.fillStyle = GROUND_COLORS[t][0]; g.globalAlpha = 0.55;
            for (let k = 0; k < 4; k++) {
              const r = 4 + hash2(x * 7 + k, y * 3 + dx, seed) * 8;
              g.beginPath(); g.arc(nx * TS + TS / 2 - dx * TS * 0.45 + (hash2(x, y + k, seed) - 0.5) * 20, ny * TS + TS / 2 - dy * TS * 0.45 + (hash2(x + k, y, seed) - 0.5) * 20, r, 0, 6.283); g.fill();
            }
            g.globalAlpha = 1;
          }
        }
      }
      // 第二遍：细节纹理
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x; const t = this.tiles[i];
        const px = x * TS, py = y * TS;
        const r = (k) => hash2(x * 13 + k, y * 17 + k * 3, seed);
        if (t === T.TUNDRA) {
          g.fillStyle = 'rgba(235,245,255,0.55)';
          for (let k = 0; k < 4; k++) g.fillRect(px + r(k) * 30, py + r(k + 9) * 30, 2, 2);
          if (r(20) < 0.25) { g.strokeStyle = 'rgba(60,80,95,0.35)'; g.beginPath(); g.moveTo(px + r(21) * 32, py + r(22) * 32); g.lineTo(px + r(23) * 32, py + r(24) * 32); g.stroke(); }
        } else if (t === T.DESERT) {
          g.strokeStyle = 'rgba(120,85,40,0.25)'; g.lineWidth = 1.5;
          if (r(1) < 0.5) { g.beginPath(); const yy = py + 8 + r(2) * 16; g.moveTo(px, yy); g.quadraticCurveTo(px + 16, yy - 5, px + 32, yy); g.stroke(); }
          g.fillStyle = 'rgba(90,60,30,0.35)'; for (let k = 0; k < 3; k++) g.fillRect(px + r(k + 4) * 30, py + r(k + 7) * 30, 2, 2);
        } else if (t === T.LAVALAND) {
          g.strokeStyle = 'rgba(255,110,30,' + (0.25 + r(3) * 0.35) + ')'; g.lineWidth = 1.2;
          if (r(1) < 0.55) { g.beginPath(); g.moveTo(px + r(4) * 32, py + r(5) * 32); g.lineTo(px + r(6) * 32, py + r(7) * 32); g.lineTo(px + r(8) * 32, py + r(9) * 32); g.stroke(); }
          g.fillStyle = 'rgba(20,8,6,0.4)'; for (let k = 0; k < 3; k++) g.fillRect(px + r(k + 10) * 30, py + r(k + 12) * 30, 3, 3);
        } else if (t === T.LAVA) {
          const gr = g.createRadialGradient(px + 16, py + 16, 2, px + 16, py + 16, 24);
          gr.addColorStop(0, '#ffb43a'); gr.addColorStop(0.6, '#f0581c'); gr.addColorStop(1, '#a82a10');
          g.fillStyle = gr; g.fillRect(px, py, TS, TS);
          g.fillStyle = 'rgba(60,15,5,0.5)'; for (let k = 0; k < 3; k++) { g.beginPath(); g.arc(px + r(k) * 32, py + r(k + 5) * 32, 2 + r(k + 8) * 4, 0, 6.283); g.fill(); }
        } else if (t === T.ICEWATER) {
          g.fillStyle = '#1f4569'; g.fillRect(px, py, TS, TS);
          g.fillStyle = 'rgba(120,180,220,0.25)'; g.fillRect(px + r(1) * 20, py + r(2) * 26, 10 + r(3) * 8, 2);
          if (r(4) < 0.2) { g.fillStyle = 'rgba(220,240,255,0.8)'; g.beginPath(); const cx = px + 6 + r(5) * 20, cy = py + 6 + r(6) * 20; g.moveTo(cx - 5, cy); g.lineTo(cx, cy - 4); g.lineTo(cx + 6, cy - 1); g.lineTo(cx + 2, cy + 4); g.closePath(); g.fill(); }
        } else if (t === T.CHASM) {
          g.fillStyle = '#0d0a0c'; g.fillRect(px, py, TS, TS);
          g.fillStyle = 'rgba(255,90,20,' + (0.08 + r(1) * 0.12) + ')'; g.fillRect(px + r(2) * 24, py + r(3) * 24, 8, 8);
        } else if (t === T.BRIDGE || t === T.BROKEN) {
          const under = this.neighborLiquid(x, y);
          g.fillStyle = under === T.LAVA ? '#c2431a' : under === T.CHASM ? '#0d0a0c' : '#1f4569'; g.fillRect(px, py, TS, TS);
          const horiz = this.bridgeHorizontal(x, y);
          if (t === T.BRIDGE) {
            g.fillStyle = under === T.ICEWATER ? '#a8c4d6' : '#5d5048'; g.fillRect(px, py, TS, TS);
            g.strokeStyle = under === T.ICEWATER ? 'rgba(80,120,150,0.6)' : 'rgba(30,20,15,0.7)'; g.lineWidth = 2;
            for (let k = 4; k < 32; k += 8) { g.beginPath(); if (horiz) { g.moveTo(px + k, py); g.lineTo(px + k, py + TS); } else { g.moveTo(px, py + k); g.lineTo(px + TS, py + k); } g.stroke(); }
          } else {
            g.fillStyle = '#5a504a';
            if (r(1) < 0.6) { g.beginPath(); g.moveTo(px + r(2) * 10, py + r(3) * 10); g.lineTo(px + 20 + r(4) * 12, py + r(5) * 12); g.lineTo(px + 14 + r(6) * 16, py + 22 + r(7) * 10); g.closePath(); g.fill(); }
            g.strokeStyle = '#2a2420'; g.lineWidth = 2; g.beginPath(); g.moveTo(px + 4, py + 6); g.lineTo(px + 26, py + 22); g.stroke();
          }
        }
      }
      // 液体边缘
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const t = this.tiles[y * W + x]; if (!LIQUID[t]) continue;
        for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
          const nx = x + dx, ny = y + dy; if (!this.inBounds(nx, ny)) continue;
          const nt = this.tiles[ny * W + nx];
          if (!LIQUID[nt] && nt !== T.BRIDGE && nt !== T.BROKEN) {
            g.fillStyle = t === T.LAVA ? 'rgba(40,10,5,0.75)' : t === T.ICEWATER ? 'rgba(225,240,250,0.8)' : 'rgba(60,40,30,0.9)';
            const px = x * TS, py = y * TS;
            if (dx === 1) g.fillRect(px + TS - 4, py, 4, TS); if (dx === -1) g.fillRect(px, py, 4, TS);
            if (dy === 1) g.fillRect(px, py + TS - 4, TS, 4); if (dy === -1) g.fillRect(px, py, TS, 4);
          }
        }
      }
      // 障碍物
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const t = this.tiles[y * W + x]; if (t < T.ROCK || t > T.RUINS) continue;
        const px = x * TS, py = y * TS, r = (k) => hash2(x * 5 + k, y * 11 + k, seed + 3);
        if (t === T.ROCK) {
          g.fillStyle = 'rgba(0,0,0,0.3)'; g.beginPath(); g.ellipse(px + 18, py + 22, 14, 8, 0, 0, 6.283); g.fill();
          g.fillStyle = '#6b6762'; g.beginPath(); g.moveTo(px + 3, py + 22); g.lineTo(px + 7 + r(1) * 4, py + 6 + r(2) * 4); g.lineTo(px + 18, py + 2 + r(3) * 4); g.lineTo(px + 28, py + 9 + r(4) * 4); g.lineTo(px + 30, py + 24); g.lineTo(px + 16, py + 29); g.closePath(); g.fill();
          g.fillStyle = '#8c8781'; g.beginPath(); g.moveTo(px + 8, py + 10); g.lineTo(px + 18, py + 4); g.lineTo(px + 25, py + 11); g.lineTo(px + 15, py + 15); g.closePath(); g.fill();
          g.strokeStyle = '#3e3b38'; g.lineWidth = 1; g.beginPath(); g.moveTo(px + 15, py + 15); g.lineTo(px + 16, py + 27); g.stroke();
        } else if (t === T.ICEBERG) {
          g.fillStyle = 'rgba(20,40,60,0.3)'; g.beginPath(); g.ellipse(px + 18, py + 24, 14, 7, 0, 0, 6.283); g.fill();
          g.fillStyle = '#cfeaf7'; g.beginPath(); g.moveTo(px + 2, py + 26); g.lineTo(px + 9, py + 4 + r(1) * 5); g.lineTo(px + 17, py + 12); g.lineTo(px + 23, py + 1 + r(2) * 4); g.lineTo(px + 31, py + 26); g.closePath(); g.fill();
          g.fillStyle = '#8fc3df'; g.beginPath(); g.moveTo(px + 17, py + 12); g.lineTo(px + 23, py + 2 + r(2) * 4); g.lineTo(px + 31, py + 26); g.lineTo(px + 18, py + 26); g.closePath(); g.fill();
          g.fillStyle = 'rgba(255,255,255,0.9)'; g.fillRect(px + 8, py + 8, 2, 6);
        } else {
          g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(px + 3, py + 8, 28, 22);
          g.fillStyle = '#6e675d'; g.fillRect(px + 2, py + 6 + r(1) * 6, 10, 20 - r(1) * 6); g.fillRect(px + 14, py + 14, 15, 12);
          g.fillStyle = '#8a8276'; g.fillRect(px + 2, py + 6 + r(1) * 6, 10, 3); g.fillRect(px + 14, py + 14, 15, 3);
          g.fillStyle = '#3c372f'; g.fillRect(px + 5, py + 16, 3, 4); g.fillRect(px + 19, py + 19, 4, 3);
          g.strokeStyle = '#4a4339'; g.beginPath(); g.moveTo(px + 22, py + 14); g.lineTo(px + 26, py + 9); g.lineTo(px + 29, py + 14); g.stroke();
        }
      }
      this.terrainCanvas = cv;
      this.buildMinimapBase();
    }
    nearestGround(x, y) {
      for (let r = 1; r < 6; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx, ny = y + dy; if (!this.inBounds(nx, ny)) continue;
        const t = this.tiles[ny * this.w + nx]; if (t <= 2) return t;
      }
      return NAME2T[this.def.baseTerrain] || 0;
    }
    neighborLiquid(x, y) {
      for (let r = 1; r < 10; r++) for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
        const nx = x + dx, ny = y + dy; if (!this.inBounds(nx, ny)) continue;
        const t = this.tiles[ny * this.w + nx]; if (LIQUID[t]) return t;
      }
      return T.ICEWATER;
    }
    bridgeHorizontal(x, y) {
      let h = 0, v = 0;
      for (let k = -3; k <= 3; k++) {
        if (this.inBounds(x + k, y) && (this.tiles[y * this.w + x + k] === T.BRIDGE || this.tiles[y * this.w + x + k] === T.BROKEN)) h++;
        if (this.inBounds(x, y + k) && (this.tiles[(y + k) * this.w + x] === T.BRIDGE || this.tiles[(y + k) * this.w + x] === T.BROKEN)) v++;
      }
      return h >= v;
    }
    buildMinimapBase() {
      const cv = document.createElement('canvas'); cv.width = this.w; cv.height = this.h;
      const g = cv.getContext('2d'); const img = g.createImageData(this.w, this.h);
      for (let i = 0; i < this.w * this.h; i++) {
        const c = MINI_COLORS[this.tiles[i]];
        img.data[i * 4] = parseInt(c.substr(1, 2), 16); img.data[i * 4 + 1] = parseInt(c.substr(3, 2), 16); img.data[i * 4 + 2] = parseInt(c.substr(5, 2), 16); img.data[i * 4 + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      this.minimapBase = cv;
    }

    // 熔岩动态光效 + 晶矿（按可视区域绘制）
    renderDynamic(ctx, x0, y0, x1, y1, time) {
      const TS = ST.TS, W = this.w;
      for (let y = Math.max(0, y0); y <= Math.min(this.h - 1, y1); y++) {
        for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) {
          const i = y * W + x; const t = this.tiles[i];
          if (t === T.LAVA) {
            const a = 0.18 + 0.18 * Math.sin(time * 2 + x * 0.7 + y * 0.9);
            ctx.fillStyle = 'rgba(255,220,120,' + a.toFixed(3) + ')';
            ctx.fillRect(x * TS, y * TS, TS, TS);
          }
          const ore = this.ore[i];
          if (ore > 0) this.drawCrystal(ctx, x, y, ore / this.oreMax[i], time);
        }
      }
    }
    drawCrystal(ctx, x, y, frac, time) {
      const TS = ST.TS, px = x * TS, py = y * TS;
      const s = this.def.seed || 1;
      const n = 2 + Math.ceil(frac * 3);
      const glow = 0.5 + 0.3 * Math.sin(time * 3 + x + y * 1.7);
      ctx.fillStyle = 'rgba(60,255,240,' + (0.12 + 0.1 * glow).toFixed(3) + ')';
      ctx.beginPath(); ctx.arc(px + 16, py + 18, 10 + frac * 6, 0, 6.283); ctx.fill();
      for (let k = 0; k < n; k++) {
        const cx = px + 6 + hash2(x + k, y, s) * 20, cy = py + 10 + hash2(x, y + k, s) * 16;
        const h = (6 + hash2(x * 3 + k, y, s) * 8) * (0.5 + frac * 0.5), wd = 3 + hash2(x, y * 3 + k, s) * 2;
        ctx.fillStyle = '#1fb5b0';
        ctx.beginPath(); ctx.moveTo(cx - wd, cy); ctx.lineTo(cx, cy - h); ctx.lineTo(cx + wd, cy); ctx.lineTo(cx, cy + 3); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(170,255,250,' + (0.6 + 0.4 * glow).toFixed(3) + ')';
        ctx.beginPath(); ctx.moveTo(cx - 1, cy - 1); ctx.lineTo(cx, cy - h); ctx.lineTo(cx + wd * 0.6, cy - 1); ctx.closePath(); ctx.fill();
      }
    }

    // ---- 寻路 ----
    nearestPassable(tx, ty, maxR = 12, pred) {
      const ok = pred || ((x, y) => this.passable(x, y));
      if (ok(tx, ty)) return [tx, ty];
      for (let r = 1; r <= maxR; r++) {
        let best = null, bd = 1e9;
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const x = tx + dx, y = ty + dy;
          if (ok(x, y)) { const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = [x, y]; } }
        }
        if (best) return best;
      }
      return null;
    }
    // 返回瓦片路径 [[x,y],...]（不含起点），已做视线平滑
    findPath(sx, sy, gx, gy, maxNodes = 14000) {
      const W = this.w, H = this.h;
      if (!this.inBounds(sx, sy)) return null;
      if (!this.passable(gx, gy)) { const np = this.nearestPassable(gx, gy, 10); if (!np) return null; gx = np[0]; gy = np[1]; }
      if (sx === gx && sy === gy) return [[gx, gy]];
      const gen = ++this._gen;
      const G = this._g, P = this._par, seen = this._seen, closed = this._closed, heap = this._heap;
      heap.clear();
      const start = sy * W + sx, goal = gy * W + gx;
      const hfn = (x, y) => { const dx = Math.abs(x - gx), dy = Math.abs(y - gy); return (dx + dy) + (1.4142 - 2) * Math.min(dx, dy); };
      G[start] = 0; P[start] = -1; seen[start] = gen; heap.push(start, hfn(sx, sy));
      let best = start, bestH = hfn(sx, sy), expanded = 0, found = false;
      const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1], DC = [1, 1, 1, 1, 1.4142, 1.4142, 1.4142, 1.4142];
      const tiles = this.tiles, occ = this.occ;
      const pass = (x, y) => x >= 0 && y >= 0 && x < W && y < H && PASSABLE[tiles[y * W + x]] === 1 && occ[y * W + x] === 0;
      while (heap.n > 0) {
        const cur = heap.pop();
        if (closed[cur] === gen) continue;
        closed[cur] = gen;
        if (cur === goal) { found = true; break; }
        if (++expanded > maxNodes) break;
        const cx = cur % W, cy = (cur / W) | 0;
        const hc = hfn(cx, cy); if (hc < bestH) { bestH = hc; best = cur; }
        for (let k = 0; k < 8; k++) {
          const nx = cx + DX[k], ny = cy + DY[k];
          if (!pass(nx, ny)) continue;
          if (k >= 4 && (!pass(cx + DX[k], cy) || !pass(cx, cy + DY[k]))) continue; // 不切角
          const ni = ny * W + nx;
          if (closed[ni] === gen) continue;
          const ng = G[cur] + DC[k];
          if (seen[ni] !== gen || ng < G[ni]) {
            seen[ni] = gen; G[ni] = ng; P[ni] = cur;
            heap.push(ni, ng + hfn(nx, ny) * 1.001);
          }
        }
      }
      let end = found ? goal : best;
      if (end === start) return null;
      const path = [];
      for (let c = end; c !== -1 && c !== start; c = P[c]) path.push([c % W, (c / W) | 0]);
      path.reverse();
      return this.smoothPath(sx, sy, path);
    }
    lineClear(x0, y0, x1, y1) {
      // 以格中心为端点，沿线采样并检查两侧偏移
      const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
      if (len < 0.01) return true;
      const steps = Math.ceil(len * 4), nx = -dy / len * 0.38, ny = dx / len * 0.38;
      for (let s = 1; s < steps; s++) {
        const t = s / steps, px = x0 + 0.5 + dx * t, py = y0 + 0.5 + dy * t;
        if (!this.passable(Math.floor(px), Math.floor(py))) return false;
        if (!this.passable(Math.floor(px + nx), Math.floor(py + ny))) return false;
        if (!this.passable(Math.floor(px - nx), Math.floor(py - ny))) return false;
      }
      return true;
    }
    smoothPath(sx, sy, path) {
      if (path.length < 3) return path;
      const out = []; let ax = sx, ay = sy, i = 0;
      while (i < path.length) {
        let j = Math.min(path.length - 1, i + 12);
        while (j > i && !this.lineClear(ax, ay, path[j][0], path[j][1])) j--;
        out.push(path[j]); ax = path[j][0]; ay = path[j][1]; i = j + 1;
      }
      return out;
    }
  }

  ST.GameMap = GameMap;
})();
