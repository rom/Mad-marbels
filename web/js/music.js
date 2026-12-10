// Procedural music: turns a level's music spec ({seed, tempo, root, scale,
// style}) into a looping pattern of note events. Each level has its own
// seed, key, tempo and style, so every course has its own tune.

import { rng } from './util.js';

const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  harmonic: [0, 2, 3, 5, 7, 8, 11],
  pentatonic: [0, 2, 4, 7, 9, 12, 14],
  blues: [0, 3, 5, 6, 7, 10, 12],
};

// Chord progressions as scale degrees (0-based).
const PROGRESSIONS = [
  [0, 4, 5, 3], [0, 5, 3, 4], [5, 3, 0, 4], [0, 3, 4, 0], [0, 6, 5, 6], [0, 3, 0, 4],
  [0, 2, 3, 4], [5, 4, 3, 4], [0, 0, 3, 4], [0, 5, 1, 4],
];

const STYLES = {
  chill: { drums: 'soft', bass: 'whole', lead: 0.45, arp: true, pad: true, swing: 0.08, leadWave: 'triangle' },
  drive: { drums: 'four', bass: 'eighths', lead: 0.6, arp: false, pad: true, swing: 0, leadWave: 'square' },
  bounce: { drums: 'bounce', bass: 'octave', lead: 0.6, arp: true, pad: false, swing: 0.16, leadWave: 'square' },
  spooky: { drums: 'sparse', bass: 'whole', lead: 0.35, arp: false, pad: true, swing: 0, leadWave: 'sine', bells: true },
  epic: { drums: 'epic', bass: 'eighths', lead: 0.55, arp: true, pad: true, swing: 0, leadWave: 'sawtooth' },
  funk: { drums: 'funk', bass: 'funk', lead: 0.5, arp: false, pad: false, swing: 0.12, leadWave: 'square' },
  waltz: { drums: 'waltz', bass: 'waltz', lead: 0.5, arp: true, pad: true, swing: 0, leadWave: 'triangle', beats: 3 },
  chip: { drums: 'four', bass: 'octave', lead: 0.7, arp: true, pad: false, swing: 0, leadWave: 'square', bassWave: 'square' },
};

export function compose(spec) {
  const r = rng(spec.seed || 1);
  const scale = SCALES[spec.scale] || SCALES.major;
  const st = STYLES[spec.style] || STYLES.chill;
  const beats = st.beats || 4;
  const barSteps = beats * 4;
  const bars = 16;
  const length = bars * barSteps;
  const events = Array.from({ length }, () => []);
  const root = spec.root || 60;
  const note = (deg, oct = 0) => {
    const n = scale.length;
    const o = Math.floor(deg / n);
    const d = ((deg % n) + n) % n;
    return root + scale[d] + 12 * (o + oct);
  };
  const add = (step, ev) => events[step % length].push(ev);
  const progA = PROGRESSIONS[Math.floor(r() * PROGRESSIONS.length)];
  const progB = PROGRESSIONS[Math.floor(r() * PROGRESSIONS.length)];
  const chordAt = (bar) => (bar < 8 ? progA : progB)[bar % 4];

  // --- drums
  for (let bar = 0; bar < bars; bar++) {
    const b0 = bar * barSteps;
    const fill = bar % 8 === 7;
    for (let s = 0; s < barSteps; s++) {
      const beat = s % 4 === 0;
      switch (st.drums) {
        case 'four':
          if (beat) add(b0 + s, { i: 'kick', v: 1 });
          if (s === 4 || s === 12) add(b0 + s, { i: 'snare', v: 0.9 });
          if (s % 2 === 0) add(b0 + s, { i: 'hat', v: s % 4 === 2 ? 0.9 : 0.5, open: s % 4 === 2 });
          break;
        case 'soft':
          if (s === 0 || s === 10) add(b0 + s, { i: 'kick', v: 0.6 });
          if (s === 8) add(b0 + s, { i: 'snare', v: 0.4 });
          if (s % 4 === 2) add(b0 + s, { i: 'hat', v: 0.4 });
          break;
        case 'bounce':
          if (s === 0 || s === 6 || s === 10) add(b0 + s, { i: 'kick', v: 0.9 });
          if (s === 4 || s === 12) add(b0 + s, { i: 'snare', v: 0.8 });
          if (s % 2 === 0) add(b0 + s, { i: 'hat', v: 0.5 });
          break;
        case 'sparse':
          if (s === 0) add(b0 + s, { i: 'kick', v: 0.7 });
          if (s === 12 && bar % 2) add(b0 + s, { i: 'snare', v: 0.4 });
          if (s % 8 === 6) add(b0 + s, { i: 'hat', v: 0.3, open: true });
          break;
        case 'epic':
          if (s === 0 || s === 3 || s === 8 || s === 11) add(b0 + s, { i: 'kick', v: 1 });
          if (s === 4 || s === 12) add(b0 + s, { i: 'snare', v: 1 });
          if (s % 2 === 0) add(b0 + s, { i: 'hat', v: 0.45 });
          if (fill && s >= 8 && s % 2 === 0) add(b0 + s, { i: 'tom', n: 50 - (s - 8), v: 0.8 });
          break;
        case 'funk':
          if (s === 0 || s === 7 || s === 10) add(b0 + s, { i: 'kick', v: 0.95 });
          if (s === 4 || s === 12) add(b0 + s, { i: 'snare', v: 0.9 });
          if (s === 15 || s === 9) add(b0 + s, { i: 'snare', v: 0.25 });
          add(b0 + s, { i: 'hat', v: s % 2 ? 0.3 : 0.55 });
          break;
        case 'waltz':
          if (s === 0) add(b0 + s, { i: 'kick', v: 0.8 });
          if (s === 4 || s === 8) add(b0 + s, { i: 'hat', v: 0.5, open: true });
          break;
        default: break;
      }
      if (fill && st.drums !== 'epic' && st.drums !== 'sparse' && s >= barSteps - 4) add(b0 + s, { i: 'snare', v: 0.5 + (s - barSteps + 4) * 0.12 });
    }
  }

  // --- bass, pads, arps follow the chords
  for (let bar = 0; bar < bars; bar++) {
    const b0 = bar * barSteps;
    const c = chordAt(bar);
    const bn = note(c, -2);
    const bassWave = st.bassWave || 'sawtooth';
    switch (st.bass) {
      case 'whole': add(b0, { i: 'bass', n: bn, len: barSteps, v: 0.8, wave: bassWave }); break;
      case 'eighths': for (let s = 0; s < barSteps; s += 2) add(b0 + s, { i: 'bass', n: bn, len: 1.6, v: s % 4 ? 0.6 : 0.9, wave: bassWave }); break;
      case 'octave': for (let s = 0; s < barSteps; s += 2) add(b0 + s, { i: 'bass', n: bn + (s % 4 ? 12 : 0), len: 1.5, v: 0.8, wave: bassWave }); break;
      case 'funk': [0, 3, 6, 8, 10, 14].forEach((s, i) => add(b0 + s, { i: 'bass', n: bn + (i === 3 ? 12 : i === 5 ? 7 : 0), len: 1.2, v: 0.85, wave: bassWave })); break;
      case 'waltz': add(b0, { i: 'bass', n: bn, len: 4, v: 0.9, wave: bassWave }); add(b0 + 4, { i: 'bass', n: note(c + 4, -2), len: 3, v: 0.5, wave: bassWave }); add(b0 + 8, { i: 'bass', n: note(c + 2, -2), len: 3, v: 0.5, wave: bassWave }); break;
      default: break;
    }
    const triad = [note(c), note(c + 2), note(c + 4)];
    if (st.pad && (bar % 2 === 0)) for (const n of triad) add(b0, { i: 'pad', n: n - 12, len: barSteps * 2, v: 0.8 });
    if (st.arp && bar >= 2) {
      const pat = [0, 1, 2, 1, 0, 2, 1, 2];
      for (let s = 0; s < barSteps; s += 2) add(b0 + s, { i: 'arp', n: triad[pat[(s / 2) % pat.length]] + 12, len: 1.5, v: 0.6 + (s % 4 ? 0 : 0.3), wave: st.drums === 'four' ? 'square' : 'triangle' });
    }
    if (st.bells && bar % 2 === 1) add(b0 + 8, { i: 'bell', n: triad[Math.floor(r() * 3)] + 12, len: 8, v: 0.8 });
  }

  // --- melody: a two-bar motif, repeated with variations, rests in bars 0–1
  const motif = [];
  let deg = 4 + Math.floor(r() * 3);
  for (let s = 0; s < barSteps * 2; ) {
    const len = [2, 2, 4, 1, 3, 2, 6][Math.floor(r() * 7)];
    if (r() < st.lead) {
      deg += [-2, -1, -1, 1, 1, 2, 0, 3, -3][Math.floor(r() * 9)];
      deg = Math.max(0, Math.min(11, deg));
      motif.push({ s, deg, len: Math.min(len, barSteps * 2 - s) });
    }
    s += len;
  }
  for (let bar = 2; bar < bars; bar += 2) {
    const b0 = bar * barSteps;
    const shift = bar >= 8 ? (r() < 0.5 ? 2 : -1) : bar % 4 === 2 ? 0 : 1;
    for (const m of motif) {
      // snap the motif onto the current chord a little
      add(b0 + m.s, { i: 'lead', n: note(m.deg + shift, 1) - 12, len: m.len, v: 0.85, wave: st.leadWave });
    }
  }
  return { tempo: spec.tempo || 120, swing: st.swing, length, events };
}

export const MENU_MUSIC = { seed: 4242, tempo: 108, root: 57, scale: 'dorian', style: 'chill' };
export const GAMEOVER_MUSIC = { seed: 99, tempo: 72, root: 50, scale: 'minor', style: 'spooky' };
export const VICTORY_MUSIC = { seed: 777, tempo: 128, root: 60, scale: 'major', style: 'epic' };
