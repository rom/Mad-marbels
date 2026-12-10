// Player settings, stored in localStorage. The server provides defaults
// (/api/config) that apply until the player changes something.

const KEY = 'madmarbles.settings.v1';
const PROGRESS = 'madmarbles.progress.v1';

export const ACTIONS = [
  { id: 'up', label: 'Roll up' },
  { id: 'down', label: 'Roll down' },
  { id: 'left', label: 'Roll left' },
  { id: 'right', label: 'Roll right' },
  { id: 'brake', label: 'Brake' },
  { id: 'pause', label: 'Pause / back' },
  { id: 'zoomIn', label: 'Zoom in' },
  { id: 'zoomOut', label: 'Zoom out' },
  { id: 'mute', label: 'Mute music' },
  { id: 'fullscreen', label: 'Fullscreen' },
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
  { id: 'aqua', name: 'Aqua', color: '#2de2ff' },
  { id: 'ruby', name: 'Ruby', color: '#ff3b5c' },
  { id: 'emerald', name: 'Emerald', color: '#2ee07a' },
  { id: 'gold', name: 'Gold', color: '#ffc531' },
  { id: 'violet', name: 'Violet', color: '#a86bff' },
  { id: 'tangerine', name: 'Tangerine', color: '#ff8a1f' },
  { id: 'pink', name: 'Bubblegum', color: '#ff6ec7' },
  { id: 'pearl', name: 'Pearl', color: '#e9e6f5' },
];

export const MARBLE_SKINS = [
  { id: 'glass', name: 'Glass swirl' },
  { id: 'solid', name: 'Glossy' },
  { id: 'striped', name: 'Beach ball' },
  { id: 'cat', name: "Cat's eye" },
  { id: 'chrome', name: 'Chrome' },
];

export const UI_THEMES = [
  { id: 'synthwave', name: 'Synthwave' },
  { id: 'arcade', name: 'Arcade' },
  { id: 'ocean', name: 'Ocean' },
  { id: 'sunset', name: 'Sunset' },
  { id: 'forest', name: 'Forest' },
  { id: 'candy', name: 'Candy' },
  { id: 'mono', name: 'High contrast' },
];

export function defaults(server = {}) {
  return {
    name: '',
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
  current = defaults(serverDefaults);
  try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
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
  const map = { Space: 'Space', Escape: 'Esc', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    ShiftLeft: 'L-Shift', ShiftRight: 'R-Shift', ControlLeft: 'L-Ctrl', ControlRight: 'R-Ctrl', Enter: 'Enter',
    Equal: '=', Minus: '-', NumpadAdd: 'Num +', NumpadSubtract: 'Num -', Backspace: 'Bksp', Tab: 'Tab' };
  if (map[code]) return map[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}
