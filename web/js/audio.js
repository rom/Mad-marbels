// Audio: everything is synthesised with the Web Audio API, so the game
// ships without sound files. Sound effects are short synth patches; music is
// composed per level by music.js and scheduled here.

import { compose } from './music.js';
import { clamp } from './util.js';

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.musicVol = 0.6;
    this.sfxVol = 0.8;
    this.muted = false;
    this.song = null;
    this.tempoMul = 1;
  }

  /** Must be called from a user gesture (browsers block autoplay). */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const c = new AC({ latencyHint: 'interactive' });
      this.ctx = c;
      this.master = c.createDynamicsCompressor();
      this.master.threshold.value = -14;
      this.master.ratio.value = 4;
      this.master.connect(c.destination);
      this.musicBus = c.createGain();
      this.sfxBus = c.createGain();
      this.musicBus.connect(this.master);
      this.sfxBus.connect(this.master);
      // shared reverb (generated impulse response)
      this.reverb = c.createConvolver();
      this.reverb.buffer = this.impulse(2.4, 2.2);
      this.reverbSend = c.createGain();
      this.reverbSend.gain.value = 0.28;
      this.reverbSend.connect(this.reverb);
      this.reverb.connect(this.master);
      // echo for leads
      this.delay = c.createDelay(1);
      this.delayFb = c.createGain();
      this.delayFb.gain.value = 0.32;
      this.delayOut = c.createGain();
      this.delayOut.gain.value = 0.25;
      this.delay.connect(this.delayFb);
      this.delayFb.connect(this.delay);
      this.delay.connect(this.delayOut);
      this.delayOut.connect(this.musicBus);
      this.noise = this.noiseBuffer();
      this.applyVolumes();
      this.startRoll();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  get ready() { return !!this.ctx && this.ctx.state === 'running'; }

  setVolumes(music, sfx, muted) {
    this.musicVol = music;
    this.sfxVol = sfx;
    this.muted = muted;
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicBus.gain.setTargetAtTime(this.muted ? 0 : this.musicVol * 0.55, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(this.sfxVol, t, 0.05);
  }

  impulse(sec, decay) {
    const c = this.ctx, n = Math.floor(c.sampleRate * sec);
    const b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay);
    }
    return b;
  }

  noiseBuffer() {
    const c = this.ctx, n = c.sampleRate * 2;
    const b = c.createBuffer(1, n, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  // ------------------------------------------------------------ primitives

  env(gainNode, t, a, d, peak, sustain = 0, rel = 0.05) {
    const g = gainNode.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(0.0001, t);
    g.linearRampToValueAtTime(peak, t + a);
    g.exponentialRampToValueAtTime(Math.max(0.0001, sustain || 0.0001), t + a + d);
    if (sustain) g.setTargetAtTime(0.0001, t + a + d, rel);
  }

  tone(opts) {
    if (!this.ctx) return;
    const c = this.ctx;
    const t = opts.t ?? c.currentTime;
    const o = c.createOscillator();
    o.type = opts.type || 'sine';
    o.frequency.setValueAtTime(opts.f, t);
    if (opts.f2) o.frequency.exponentialRampToValueAtTime(opts.f2, t + (opts.glide || opts.d || 0.2));
    if (opts.detune) o.detune.value = opts.detune;
    const g = c.createGain();
    this.env(g, t, opts.a ?? 0.005, opts.d ?? 0.2, opts.v ?? 0.3);
    let node = o;
    if (opts.lp) {
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = opts.lp;
      f.Q.value = opts.q || 1;
      node.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(opts.bus || this.sfxBus);
    if (opts.verb) g.connect(this.reverbSend);
    if (opts.echo) g.connect(this.delay);
    o.start(t);
    o.stop(t + (opts.a ?? 0.005) + (opts.d ?? 0.2) + 0.1);
  }

  noiseHit(opts) {
    if (!this.ctx) return;
    const c = this.ctx;
    const t = opts.t ?? c.currentTime;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    s.playbackRate.value = opts.rate || 1;
    const f = c.createBiquadFilter();
    f.type = opts.filter || 'bandpass';
    f.frequency.setValueAtTime(opts.f || 1000, t);
    if (opts.f2) f.frequency.exponentialRampToValueAtTime(opts.f2, t + (opts.d || 0.2));
    f.Q.value = opts.q || 1;
    const g = c.createGain();
    this.env(g, t, opts.a ?? 0.002, opts.d ?? 0.15, opts.v ?? 0.3);
    s.connect(f); f.connect(g); g.connect(opts.bus || this.sfxBus);
    if (opts.verb) g.connect(this.reverbSend);
    s.start(t, Math.random() * 1.5);
    s.stop(t + (opts.a ?? 0.002) + (opts.d ?? 0.15) + 0.05);
  }

  // --------------------------------------------------------- rolling sound

  startRoll() {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    this.rollFilter = c.createBiquadFilter();
    this.rollFilter.type = 'lowpass';
    this.rollFilter.frequency.value = 300;
    this.rollFilter.Q.value = 3;
    this.rollGain = c.createGain();
    this.rollGain.gain.value = 0;
    s.connect(this.rollFilter);
    this.rollFilter.connect(this.rollGain);
    this.rollGain.connect(this.sfxBus);
    s.start();
  }

  /** Updates the continuous rolling rumble (speed in cells/s). */
  roll(speed, grounded, surface) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = grounded ? clamp(speed / 12, 0, 1) : 0;
    const icy = surface === 'I';
    this.rollGain.gain.setTargetAtTime(v * (icy ? 0.12 : 0.22), t, 0.06);
    this.rollFilter.frequency.setTargetAtTime((icy ? 1800 : 180) + v * (icy ? 2400 : 700), t, 0.08);
  }

  // ----------------------------------------------------------- effects

  play(name, x = 1) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    switch (name) {
      case 'bump': {
        const v = clamp(x / 10, 0.1, 1);
        this.tone({ f: 140, f2: 60, d: 0.12, v: 0.5 * v, type: 'sine' });
        this.noiseHit({ f: 900, d: 0.05, v: 0.25 * v, q: 0.7 });
        break;
      }
      case 'land': {
        const v = clamp(x / 14, 0.1, 1);
        this.tone({ f: 110, f2: 45, d: 0.18, v: 0.6 * v });
        this.noiseHit({ f: 400, d: 0.08, v: 0.3 * v, filter: 'lowpass' });
        break;
      }
      case 'spring':
        this.tone({ f: 180, f2: 720, d: 0.35, v: 0.35, type: 'triangle', glide: 0.25 });
        this.tone({ f: 360, f2: 1100, d: 0.25, v: 0.12, type: 'square', lp: 2000, t: t + 0.03 });
        break;
      case 'gem':
        [1318.5, 1760, 2637].forEach((f, i) => this.tone({ f, d: 0.25, v: 0.18, type: 'triangle', t: t + i * 0.05, verb: true }));
        break;
      case 'checkpoint':
        [784, 988, 1175, 1568].forEach((f, i) => this.tone({ f, d: 0.4, v: 0.16, type: 'sine', t: t + i * 0.07, verb: true }));
        break;
      case 'goal':
        [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568].forEach((f, i) => {
          this.tone({ f, d: 0.6, v: 0.2, type: 'square', lp: 3000, t: t + i * 0.09, verb: true });
          this.tone({ f: f / 2, d: 0.6, v: 0.12, type: 'triangle', t: t + i * 0.09 });
        });
        break;
      case 'shatter':
        this.noiseHit({ f: 5000, f2: 2000, d: 0.5, v: 0.5, filter: 'highpass', verb: true });
        for (let i = 0; i < 10; i++) this.tone({ f: 2000 + Math.random() * 4000, d: 0.08 + Math.random() * 0.2, v: 0.08, type: 'sine', t: t + Math.random() * 0.25, verb: true });
        break;
      case 'fall':
        this.tone({ f: 900, f2: 90, d: 1.1, v: 0.25, type: 'triangle', glide: 1.1 });
        break;
      case 'acid':
        for (let i = 0; i < 8; i++) this.tone({ f: 200 + Math.random() * 500, f2: 800 + Math.random() * 600, d: 0.08, v: 0.15, type: 'sine', t: t + i * 0.06 });
        this.noiseHit({ f: 600, f2: 200, d: 0.6, v: 0.25, filter: 'lowpass' });
        break;
      case 'munch':
        for (let i = 0; i < 3; i++) this.noiseHit({ f: 300, d: 0.07, v: 0.5, q: 2, t: t + i * 0.12 });
        this.tone({ f: 120, f2: 70, d: 0.4, v: 0.35, type: 'sawtooth', lp: 500 });
        break;
      case 'vacuum':
        this.noiseHit({ f: 300, f2: 3000, d: 0.8, v: 0.3, q: 4 });
        break;
      case 'bird':
        this.tone({ f: 1800, f2: 1200, d: 0.12, v: 0.15, type: 'square', lp: 2500 });
        this.tone({ f: 1600, f2: 900, d: 0.15, v: 0.12, type: 'square', lp: 2500, t: t + 0.13 });
        break;
      case 'clack':
        this.tone({ f: 2400, f2: 1200, d: 0.06, v: 0.3 * clamp(x / 6, 0.2, 1), type: 'triangle' });
        this.noiseHit({ f: 3000, d: 0.03, v: 0.2 });
        break;
      case 'beep':
        this.tone({ f: x > 1 ? 1760 : 880, d: 0.12, v: 0.2, type: 'square', lp: 4000 });
        break;
      case 'go':
        this.tone({ f: 1760, d: 0.4, v: 0.22, type: 'square', lp: 5000 });
        break;
      case 'tick':
        this.tone({ f: 1500, d: 0.03, v: 0.12, type: 'square', lp: 4000 });
        break;
      case 'menu':
        this.tone({ f: 660, d: 0.05, v: 0.1, type: 'triangle' });
        break;
      case 'select':
        this.tone({ f: 880, d: 0.08, v: 0.14, type: 'triangle' });
        this.tone({ f: 1320, d: 0.12, v: 0.1, type: 'triangle', t: t + 0.05 });
        break;
      case 'back':
        this.tone({ f: 520, f2: 330, d: 0.1, v: 0.12, type: 'triangle' });
        break;
      case 'gameover':
        [392, 349.2, 311.1, 261.6].forEach((f, i) => this.tone({ f, d: 0.5, v: 0.2, type: 'sawtooth', lp: 1500, t: t + i * 0.28, verb: true }));
        break;
      case 'score':
        this.tone({ f: 1200 + x * 40, d: 0.04, v: 0.08, type: 'square', lp: 3000 });
        break;
      default:
        break;
    }
  }

  // --------------------------------------------------------------- music

  /** Starts the song described by spec ({seed, tempo, root, scale, style}). */
  playMusic(spec) {
    if (!this.ctx) { this.pending = spec; return; }
    const key = JSON.stringify(spec);
    if (this.song && this.song.key === key) return;
    this.stopMusic();
    const song = compose(spec);
    song.key = key;
    song.step = 0;
    song.next = this.ctx.currentTime + 0.15;
    song.gain = this.ctx.createGain();
    song.gain.gain.value = 0;
    song.gain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.4);
    song.gain.connect(this.musicBus);
    this.song = song;
    this.tempoMul = 1;
    this.timer = setInterval(() => this.schedule(), 25);
  }

  stopMusic(fade = 0.4) {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.song && this.ctx) {
      const g = this.song.gain;
      g.gain.setTargetAtTime(0, this.ctx.currentTime, fade / 3);
      setTimeout(() => g.disconnect(), fade * 1000 + 300);
    }
    this.song = null;
  }

  setTempoMul(m) { this.tempoMul = m; }

  schedule() {
    const s = this.song;
    if (!s || !this.ctx) return;
    const ahead = this.ctx.currentTime + 0.12;
    while (s.next < ahead) {
      const stepDur = 60 / (s.tempo * this.tempoMul) / 4; // 16th notes
      for (const ev of s.events[s.step % s.length]) this.voice(ev, s.next, stepDur, s.gain);
      s.next += stepDur * (s.swing && s.step % 2 === 0 ? 1 + s.swing : s.swing && s.step % 2 === 1 ? 1 - s.swing : 1);
      s.step++;
    }
  }

  voice(ev, t, step, bus) {
    const f = 440 * Math.pow(2, (ev.n - 69) / 12);
    const dur = ev.len * step;
    switch (ev.i) {
      case 'kick':
        this.tone({ f: 150, f2: 42, glide: 0.12, d: 0.3, v: 0.9 * ev.v, t, bus });
        break;
      case 'snare':
        this.noiseHit({ f: 1800, d: 0.16, v: 0.45 * ev.v, q: 0.8, t, bus, verb: true });
        this.tone({ f: 220, f2: 160, d: 0.08, v: 0.25 * ev.v, type: 'triangle', t, bus });
        break;
      case 'hat':
        this.noiseHit({ f: 8000, d: ev.open ? 0.18 : 0.04, v: 0.16 * ev.v, filter: 'highpass', t, bus });
        break;
      case 'tom':
        this.tone({ f, f2: f * 0.6, d: 0.3, v: 0.5 * ev.v, t, bus, verb: true });
        break;
      case 'bass':
        this.tone({ f, d: Math.max(0.08, dur * 0.9), v: 0.36 * ev.v, type: ev.wave || 'sawtooth', lp: 380 + ev.v * 500, q: 4, t, bus });
        this.tone({ f: f / 2, d: Math.max(0.08, dur * 0.9), v: 0.25 * ev.v, type: 'sine', t, bus });
        break;
      case 'pad':
        for (const d of [-8, 7]) this.tone({ f, d: dur, a: Math.min(0.4, dur * 0.3), v: 0.06 * ev.v, type: 'sawtooth', lp: 1400, detune: d, t, bus, verb: true });
        break;
      case 'lead':
        this.tone({ f, d: Math.max(0.1, dur), a: 0.01, v: 0.12 * ev.v, type: ev.wave || 'square', lp: 2600, t, bus, verb: true, echo: true });
        break;
      case 'arp':
        this.tone({ f, d: Math.max(0.06, dur * 0.8), v: 0.08 * ev.v, type: ev.wave || 'triangle', lp: 4000, t, bus, echo: true });
        break;
      case 'bell':
        this.tone({ f, d: 1.2, v: 0.08 * ev.v, type: 'sine', t, bus, verb: true });
        this.tone({ f: f * 2.76, d: 0.5, v: 0.03 * ev.v, type: 'sine', t, bus, verb: true });
        break;
      default:
        break;
    }
  }
}

export const audio = new AudioEngine();
