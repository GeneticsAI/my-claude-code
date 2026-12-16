// Web Audio 合成：背景音乐（低音/和弦/旋律三轨 + 鼓）与音效
(function () {
  'use strict';
  const ST = window.ST = window.ST || {};
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // ---- 乐曲（约 90 BPM，4 小节循环，每小节 16 个十六分音符）----
  // chords: 每小节一个和弦（MIDI）；bass: 每步低音偏移（相对和弦根音，null=休止）；melody: 64 步（MIDI 或 null）
  const SONGS = {
    menu: {
      bpm: 84, pad: 'sine', padCut: 1400, bassType: 'triangle', leadType: 'triangle', drums: '',
      chords: [[50, 53, 57], [46, 50, 53], [53, 57, 60], [48, 52, 55]],
      bass: [0, null, null, null, null, null, 0, null, null, null, null, null, 7, null, null, null],
      melody: [null, null, 69, null, 72, null, null, null, 74, null, null, 72, null, null, 69, null,
               null, null, 65, null, 69, null, null, null, 70, null, 69, null, 65, null, null, null,
               null, null, 72, null, 77, null, null, null, 76, null, 74, null, 72, null, null, null,
               null, null, 67, null, 72, null, 71, null, 67, null, null, null, 64, null, null, null]
    },
    tundra: { // 冷冽合成器
      bpm: 90, pad: 'sine', padCut: 2200, padDetune: 9, bassType: 'triangle', leadType: 'sine', bell: true, drums: 'soft',
      chords: [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]],
      bass: [0, null, null, 0, null, null, 12, null, 0, null, null, 0, null, 7, null, null],
      melody: [76, null, null, 79, null, null, 81, null, null, null, 79, null, 76, null, null, null,
               77, null, null, 76, null, null, 72, null, null, null, 69, null, 72, null, null, null,
               79, null, null, 76, null, null, 72, null, 74, null, 76, null, null, null, null, null,
               74, null, null, 71, null, null, 67, null, 71, null, 74, null, 79, null, null, null]
    },
    lava: { // 鼓点与低频
      bpm: 90, pad: 'sawtooth', padCut: 700, padDetune: 12, bassType: 'sawtooth', bassCut: 380, leadType: 'square', drums: 'heavy', padVol: 0.5,
      chords: [[52, 55, 59], [53, 57, 60], [52, 55, 59], [50, 54, 57]],
      bass: [0, null, 0, 0, null, 0, 12, null, 0, null, 0, 0, 1, null, 0, null],
      melody: [null, null, null, null, 64, null, 65, null, 64, null, null, null, null, null, null, null,
               null, null, null, null, 65, null, 67, null, 65, null, 64, null, null, null, null, null,
               null, null, null, null, 71, null, 72, null, 71, null, null, null, 67, null, null, null,
               null, null, null, null, 69, null, 67, null, 66, null, 64, null, 62, null, null, null]
    },
    fortress: {
      bpm: 92, pad: 'sawtooth', padCut: 1100, padDetune: 8, bassType: 'square', bassCut: 600, leadType: 'sawtooth', leadCut: 2400, drums: 'march', padVol: 0.6,
      chords: [[48, 51, 55], [44, 48, 51], [51, 55, 58], [46, 50, 53]],
      bass: [0, null, 0, null, 0, null, 0, 7, 0, null, 0, null, 0, null, 10, null],
      melody: [72, null, null, 75, null, 74, null, 72, 70, null, null, null, 67, null, null, null,
               68, null, null, 72, null, 75, null, 77, 75, null, null, null, 72, null, null, null,
               70, null, null, 74, null, 75, null, 79, 77, null, 75, null, 74, null, null, null,
               74, null, null, 70, null, 72, null, 74, 70, null, null, null, null, null, null, null]
    }
  };

  class AudioSys {
    constructor() {
      this.ctx = null;
      const s = JSON.parse(localStorage.getItem('steeltide.audio') || '{}');
      this.musicVol = s.music == null ? 0.45 : s.music;
      this.sfxVol = s.sfx == null ? 0.7 : s.sfx;
      this.song = null; this.step = 0; this.nextTime = 0; this.timer = null;
      this.lastPlay = {}; this.voices = 0;
    }
    save() { localStorage.setItem('steeltide.audio', JSON.stringify({ music: this.musicVol, sfx: this.sfxVol })); }
    init() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const c = this.ctx = new AC();
      this.comp = c.createDynamicsCompressor(); this.comp.connect(c.destination);
      this.musicGain = c.createGain(); this.musicGain.gain.value = this.musicVol; this.musicGain.connect(this.comp);
      this.sfxGain = c.createGain(); this.sfxGain.gain.value = this.sfxVol; this.sfxGain.connect(this.comp);
      // 音乐延迟混响
      this.delay = c.createDelay(1); this.delay.delayTime.value = 60 / 90 * 0.75;
      this.fb = c.createGain(); this.fb.gain.value = 0.35;
      this.delayLP = c.createBiquadFilter(); this.delayLP.type = 'lowpass'; this.delayLP.frequency.value = 2500;
      this.delay.connect(this.delayLP); this.delayLP.connect(this.fb); this.fb.connect(this.delay); this.delayLP.connect(this.musicGain);
      this.send = c.createGain(); this.send.gain.value = 0.4; this.send.connect(this.delay);
      // 噪声缓冲
      const len = c.sampleRate; const buf = c.createBuffer(1, len, c.sampleRate); const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
      if (this.pendingSong) { const s = this.pendingSong; this.pendingSong = null; this.playMusic(s); }
    }
    setMusicVolume(v) { this.musicVol = v; if (this.musicGain) this.musicGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); this.save(); }
    setSfxVolume(v) { this.sfxVol = v; if (this.sfxGain) this.sfxGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); this.save(); }

    // ---------- 音乐 ----------
    playMusic(name) {
      if (!this.ctx) { this.pendingSong = name; return; }
      if (this.songName === name && this.timer) return;
      this.stopMusic();
      this.songName = name; this.song = SONGS[name] || SONGS.menu; this.step = 0;
      this.nextTime = this.ctx.currentTime + 0.1;
      this.delay.delayTime.value = 60 / this.song.bpm * 0.75;
      this.timer = setInterval(() => this.schedule(), 25);
    }
    stopMusic() { if (this.timer) clearInterval(this.timer); this.timer = null; this.songName = null; }
    schedule() {
      const c = this.ctx, s = this.song; if (!c || !s) return;
      const stepDur = 60 / s.bpm / 4;
      while (this.nextTime < c.currentTime + 0.15) {
        this.playStep(s, this.step, this.nextTime, stepDur);
        this.step = (this.step + 1) % 64; this.nextTime += stepDur;
      }
    }
    playStep(s, step, t, sd) {
      const bar = (step / 16) | 0, inBar = step % 16, chord = s.chords[bar];
      if (inBar === 0) for (const n of chord) this.pad(n, t, sd * 16, s);
      const b = s.bass[inBar];
      if (b != null) this.bass(chord[0] - 12 + b, t, sd * (s.drums === 'heavy' ? 1.6 : 2.5), s);
      const m = s.melody[step];
      if (m != null) this.lead(m, t, sd * 2.5, s);
      // 鼓
      if (s.drums === 'heavy') {
        if (inBar % 4 === 0 || inBar === 10) this.kick(t, 1);
        if (inBar === 4 || inBar === 12) this.snare(t, 0.8);
        if (inBar % 2 === 1) this.hat(t, 0.25);
        if (bar === 3 && inBar >= 12) this.tom(t, 120 - (inBar - 12) * 15);
      } else if (s.drums === 'march') {
        if (inBar % 4 === 0) this.kick(t, 0.9);
        if (inBar === 4 || inBar === 12 || inBar === 14) this.snare(t, 0.6);
        if (inBar % 2 === 0) this.hat(t, 0.18);
      } else if (s.drums === 'soft') {
        if (inBar === 0 || inBar === 8) this.kick(t, 0.45);
        if (inBar % 4 === 2) this.hat(t, 0.12);
      }
    }
    pad(n, t, dur, s) {
      const c = this.ctx; const g = c.createGain(); const f = c.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = s.padCut || 1500;
      const v = 0.045 * (s.padVol || 1);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.5); g.gain.setValueAtTime(v, t + dur - 0.4); g.gain.linearRampToValueAtTime(0, t + dur + 0.3);
      for (const det of [-(s.padDetune || 6), (s.padDetune || 6)]) {
        const o = c.createOscillator(); o.type = s.pad; o.frequency.value = mtof(n); o.detune.value = det;
        o.connect(f); o.start(t); o.stop(t + dur + 0.4);
      }
      f.connect(g); g.connect(this.musicGain); g.connect(this.send);
    }
    bass(n, t, dur, s) {
      const c = this.ctx; const o = c.createOscillator(); const g = c.createGain(); const f = c.createBiquadFilter();
      o.type = s.bassType; o.frequency.value = mtof(n);
      f.type = 'lowpass'; f.frequency.setValueAtTime((s.bassCut || 800) * 2.5, t); f.frequency.exponentialRampToValueAtTime(s.bassCut || 800, t + 0.15);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(f); f.connect(g); g.connect(this.musicGain); o.start(t); o.stop(t + dur + 0.05);
    }
    lead(n, t, dur, s) {
      const c = this.ctx; const o = c.createOscillator(); const g = c.createGain(); const f = c.createBiquadFilter();
      o.type = s.leadType; o.frequency.value = mtof(n);
      f.type = 'lowpass'; f.frequency.value = s.leadCut || 3200;
      const v = s.leadType === 'sine' ? 0.09 : s.leadType === 'triangle' ? 0.08 : 0.035;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + dur * (s.bell ? 1.6 : 1));
      o.connect(f); f.connect(g); g.connect(this.musicGain); g.connect(this.send);
      o.start(t); o.stop(t + dur * 1.7);
      if (s.bell) { // 冰冷的钟音泛音
        const o2 = c.createOscillator(), g2 = c.createGain(); o2.type = 'sine'; o2.frequency.value = mtof(n) * 2.76;
        g2.gain.setValueAtTime(0.025, t); g2.gain.exponentialRampToValueAtTime(0.0005, t + 0.6);
        o2.connect(g2); g2.connect(this.send); g2.connect(this.musicGain); o2.start(t); o2.stop(t + 0.7);
      }
    }
    noise(t, dur, type, freq, vol, dest, q) {
      const c = this.ctx; const src = c.createBufferSource(); src.buffer = this.noiseBuf;
      const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; if (q) f.Q.value = q;
      const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(f); f.connect(g); g.connect(dest || this.musicGain);
      src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
      return { f, g };
    }
    kick(t, v) {
      const c = this.ctx; const o = c.createOscillator(); const g = c.createGain();
      o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.15);
      g.gain.setValueAtTime(0.5 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      o.connect(g); g.connect(this.musicGain); o.start(t); o.stop(t + 0.32);
    }
    snare(t, v) { this.noise(t, 0.18, 'bandpass', 1800, 0.25 * v, null, 0.8); const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.type = 'triangle'; o.frequency.value = 190; g.gain.setValueAtTime(0.15 * v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.1); o.connect(g); g.connect(this.musicGain); o.start(t); o.stop(t + 0.12); }
    hat(t, v) { this.noise(t, 0.045, 'highpass', 7000, 0.2 * v); }
    tom(t, f0) { const c = this.ctx, o = c.createOscillator(), g = c.createGain(); o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f0 * 0.6, t + 0.2); g.gain.setValueAtTime(0.3, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25); o.connect(g); g.connect(this.musicGain); o.start(t); o.stop(t + 0.3); }

    // ---------- 音效 ----------
    tone(type, f0, f1, t, dur, vol, dest, pan) {
      const c = this.ctx; const o = c.createOscillator(); const g = c.createGain();
      o.type = type; o.frequency.setValueAtTime(f0, t); if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.02);
    }
    sfx(name, vol, pan) {
      const c = this.ctx; if (!c || this.sfxVol <= 0) return;
      const minGap = { mg: 0.035, melee: 0.05, cannon: 0.06, rocket: 0.06, rail: 0.08, flame: 0.12, impact: 0.05, explode: 0.06, select: 0.08, ack: 0.1, lowfunds: 0.5, lowpower: 1, alert: 1, error: 0.2 }[name] || 0.03;
      const now = c.currentTime;
      if (this.lastPlay[name] && now - this.lastPlay[name] < minGap) return;
      if (this.voices > 28) return;
      this.lastPlay[name] = now;
      this.voices++; setTimeout(() => this.voices--, 400);
      vol = vol == null ? 1 : vol;
      let dest = this.sfxGain;
      if (pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(this.sfxGain); dest = p; }
      const t = now + 0.005;
      const nz = (dur, type, freq, v, q) => this.noise(t, dur, type, freq, v * vol, dest, q);
      switch (name) {
        case 'mg': nz(0.05, 'bandpass', 2600, 0.35, 1.2); this.tone('square', 180, 90, t, 0.03, 0.08 * vol, dest); break;
        case 'melee': nz(0.06, 'bandpass', 1200, 0.3, 2); break;
        case 'cannon': { nz(0.25, 'lowpass', 900, 0.6); this.tone('sine', 110, 38, t, 0.3, 0.5 * vol, dest); break; }
        case 'rocket': { const n = nz(0.45, 'bandpass', 700, 0.4, 2); n.f.frequency.exponentialRampToValueAtTime(2400, t + 0.4); break; }
        case 'rail': this.tone('sawtooth', 1800, 160, t, 0.35, 0.18 * vol, dest); nz(0.2, 'highpass', 3000, 0.3); this.tone('sine', 80, 40, t, 0.3, 0.4 * vol, dest); break;
        case 'flame': { const n = nz(0.45, 'lowpass', 1400, 0.4); n.f.Q.value = 3; break; }
        case 'impact': nz(0.15, 'lowpass', 700, 0.35); break;
        case 'explode': { const n = nz(0.9, 'lowpass', 1200, 0.9); n.f.frequency.exponentialRampToValueAtTime(90, t + 0.8); this.tone('sine', 80, 28, t, 0.6, 0.6 * vol, dest); break; }
        case 'select_infantry': this.tone('square', 880, 880, t, 0.05, 0.08 * vol, dest); this.tone('square', 1175, 1175, t + 0.06, 0.06, 0.07 * vol, dest); break;
        case 'select_vehicle': this.tone('sawtooth', 196, 196, t, 0.07, 0.1 * vol, dest); this.tone('sawtooth', 294, 294, t + 0.07, 0.08, 0.09 * vol, dest); break;
        case 'select_air': this.tone('sine', 1320, 1760, t, 0.12, 0.1 * vol, dest); break;
        case 'select_building': this.tone('sine', 660, 660, t, 0.1, 0.12 * vol, dest); break;
        case 'ack': this.tone('triangle', 988, 988, t, 0.05, 0.1 * vol, dest); this.tone('triangle', 740, 740, t + 0.055, 0.07, 0.1 * vol, dest); break;
        case 'attack_ack': this.tone('square', 523, 523, t, 0.05, 0.07 * vol, dest); this.tone('square', 784, 784, t + 0.05, 0.05, 0.07 * vol, dest); this.tone('square', 523, 523, t + 0.1, 0.05, 0.07 * vol, dest); break;
        case 'complete': [523, 659, 784, 1047].forEach((f, i) => this.tone('triangle', f, f, t + i * 0.08, 0.18, 0.13 * vol, dest)); break;
        case 'ready': this.tone('triangle', 784, 784, t, 0.1, 0.12 * vol, dest); this.tone('triangle', 1047, 1047, t + 0.11, 0.16, 0.12 * vol, dest); break;
        case 'unitready': this.tone('sine', 600, 900, t, 0.12, 0.1 * vol, dest); break;
        case 'place': this.tone('sine', 140, 70, t, 0.2, 0.35 * vol, dest); nz(0.12, 'lowpass', 500, 0.3); break;
        case 'lowfunds': this.tone('square', 220, 220, t, 0.16, 0.09 * vol, dest); this.tone('square', 165, 165, t + 0.18, 0.24, 0.09 * vol, dest); break;
        case 'lowpower': this.tone('sine', 600, 200, t, 0.6, 0.15 * vol, dest); this.tone('sine', 400, 150, t + 0.3, 0.6, 0.12 * vol, dest); break;
        case 'error': this.tone('sawtooth', 130, 110, t, 0.15, 0.08 * vol, dest); break;
        case 'alert': for (let i = 0; i < 4; i++) this.tone('square', i % 2 ? 660 : 880, null, t + i * 0.13, 0.11, 0.07 * vol, dest); break;
        case 'click': this.tone('square', 1500, 1500, t, 0.02, 0.05 * vol, dest); break;
        case 'victory': [523, 659, 784, 1047, 784, 1047].forEach((f, i) => this.tone('triangle', f, f, t + i * 0.15, 0.3, 0.14 * vol, dest)); break;
        case 'defeat': [392, 349, 311, 262].forEach((f, i) => this.tone('sawtooth', f, f * 0.98, t + i * 0.25, 0.4, 0.06 * vol, dest)); break;
        case 'rescue': [659, 784, 988].forEach((f, i) => this.tone('sine', f, f, t + i * 0.1, 0.2, 0.12 * vol, dest)); break;
      }
    }
  }
  ST.Audio = new AudioSys();
})();
