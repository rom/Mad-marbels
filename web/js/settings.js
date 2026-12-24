// Player settings, stored in localStorage. The server provides defaults
// (/api/config) that apply until the player changes something.

import { t, N_ } from './i18n.js';

const KEY = 'madmarbles.settings.v1';
const PROGRESS = 'madmarbles.progress.v1';

export const ACTIONS = [
  { id: 'up', label: N_('Roll up') },
  { id: 'down', label: N_('Roll down') },
  { id: 'left', label: N_('Roll left') },
  { id: 'right', label: N_('Roll right') },
  { id: 'brake', label: N_('Brake') },
  { id: 'pause', label: N_('Pause / back') },
  { id: 'zoomIn', label: N_('Zoom in') },
  { id: 'zoomOut', label: N_('Zoom out') },
  { id: 'mute', label: N_('Mute music') },
  { id: 'fullscreen', label: N_('Fullscreen') },
];

export const DEFAULT_KEYS = {
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  brake: ['Space', 'ShiftLeft'],
  pause: ['Escape', 'KeyP'],
  zoomIn: ['Equal', 'NumpadAdd'],
  zoomOut: ['Minus', 'NumpadSubtract'],
  mute: ['KeyM', ''],
  fullscreen: ['KeyF', ''],
};

export const MARBLE_COLORS = [
  { id: 'aqua', name: N_('Aqua'), color: '#2de2ff' },
  { id: 'ruby', name: N_('Ruby'), color: '#ff3b5c' },
  { id: 'emerald', name: N_('Emerald'), color: '#2ee07a' },
  { id: 'gold', name: N_('Gold'), color: '#ffc531' },
  { id: 'violet', name: N_('Violet'), color: '#a86bff' },
  { id: 'tangerine', name: N_('Tangerine'), color: '#ff8a1f' },
  { id: 'pink', name: N_('Bubblegum'), color: '#ff6ec7' },
  { id: 'pearl', name: N_('Pearl'), color: '#e9e6f5' },
];

export const MARBLE_SKINS = [
  { id: 'glass', name: N_('Glass swirl') },
  { id: 'solid', name: N_('Glossy') },
  { id: 'striped', name: N_('Beach ball') },
  { id: 'cat', name: N_('Cat\'s eye') },
  { id: 'chrome', name: N_('Chrome') },
];

export const UI_THEMES = [
  { id: 'synthwave', name: N_('Synthwave') },
  { id: 'arcade', name: N_('Arcade') },
  { id: 'ocean', name: N_('Ocean') },
  { id: 'sunset', name: N_('Sunset') },
  { id: 'forest', name: N_('Forest') },
  { id: 'candy', name: N_('Candy') },
  { id: 'mono', name: N_('High contrast') },
];

export function defaults(server = {}) {
  return {
    name: '',
    lang: '', // 'en' | 'sv'; '' follows the browser
    difficulty: server.defaultDifficulty || 'normal',
    keys: structuredClone(DEFAULT_KEYS),
    controlMode: 'screen', // 'screen': up rolls up the screen; 'iso': keys follow the grid diagonals
    touchMode: 'stick', // 'stick' | 'drag' | 'tilt'
    sensitivity: 1,
    deadzone: 0.18,
    musicVolume: server.musicVolume ?? 0.6,
    sfxVolume: server.sfxVolume ?? 0.8,
    muted: false,
    uiTheme: server.defaultTheme || 'synthwave',
    terrainTheme: 'auto',
    marbleColor: '#2de2ff',
    marbleSkin: 'glass',
    quality: 'high', // low | medium | high
    shake: true,
    showFps: false,
    zoom: 1,
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
  };
}

let current = null;
let serverDefaults = {};

export function load(server) {
  serverDefaults = server || {};
  const base = defaults(serverDefaults);
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    current = { ...base, ...saved, keys: { ...base.keys, ...(saved.keys || {}) } };
  } catch (e) {
    current = base;
  }
  return current;
}

export function get() {
  return current;
}

export function save(patch) {
  Object.assign(current, patch);
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch (e) { /* private mode */ }
  for (const f of listeners) f(current);
  return current;
}

export function reset() {
  const lang = current.lang; // the language is not reset
  current = { ...defaults(serverDefaults), lang };
  try {
    if (lang) localStorage.setItem(KEY, JSON.stringify({ lang }));
    else localStorage.removeItem(KEY);
  } catch (e) { /* ignore */ }
  for (const f of listeners) f(current);
  return current;
}

const listeners = new Set();
export function onChange(f) { listeners.add(f); return () => listeners.delete(f); }

// --- progress: highest level reached per difficulty (for practice) ---
export function progress() {
  try { return JSON.parse(localStorage.getItem(PROGRESS) || '{}'); } catch (e) { return {}; }
}
export function reached(difficulty, level) {
  const p = progress();
  if ((p[difficulty] || 1) < level) {
    p[difficulty] = level;
    try { localStorage.setItem(PROGRESS, JSON.stringify(p)); } catch (e) { /* ignore */ }
  }
}
export function maxReached() {
  const p = progress();
  return Math.max(1, ...Object.values(p).map(Number).filter(Number.isFinite));
}

/** Human readable name of a KeyboardEvent.code. */
export function keyName(code) {
  if (!code) return '—';
  const map = { Space: t('Space'), Escape: 'Esc', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift', ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl', Enter: 'Enter',
    Equal: '=', Minus: '-', NumpadAdd: 'Num +', NumpadSubtract: 'Num -', Backspace: 'Bksp', Tab: 'Tab' };
  if (map[code]) return map[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}
