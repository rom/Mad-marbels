// Small helpers shared by every module.

import { lang, locale } from './i18n.js';

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);
export const TAU = Math.PI * 2;

/** Deterministic pseudo random numbers (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Parses "#rrggbb" into [r, g, b]. */
export function hex(c) {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgb(c, a = 1) {
  return a >= 1 ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})` : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
}
/** Scales a colour's brightness (f < 1 darker, > 1 lighter) and mixes towards white past 1. */
export function shade(c, f) {
  if (f <= 1) return [c[0] * f, c[1] * f, c[2] * f];
  const t = Math.min(1, f - 1);
  return [lerp(c[0], 255, t), lerp(c[1], 255, t), lerp(c[2], 255, t)];
}
export function mix(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/**
 * Creates an element: el('div', {class: 'x', onclick: f}, child, 'text').
 * A child or attribute given as a function is a text that relabel() reads
 * again after a language change.
 */
export function el(tag, attrs, ...children) {
  const e = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (typeof v === 'function') { live.set(e, [...(live.get(e) || []), () => e.setAttribute(k, v())]); e.setAttribute(k, v()); }
      else if (k === 'class') e.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
      else if (k === 'dataset') Object.assign(e.dataset, v);
      else if (k in e && typeof v !== 'string') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    if (typeof c === 'function') {
      const n = document.createTextNode(c());
      live.set(n, [() => { n.nodeValue = c(); }]);
      e.append(n);
    } else e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

const live = new WeakMap(); // node -> functions that show its texts again

/** Shows the live texts in an element again, in the current language. */
export function relabel(root) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = root; n; n = walk.nextNode()) for (const f of live.get(n) || []) f();
}

export function fmtTime(s) {
  s = Math.max(0, s);
  if (s >= 60) {
    const m = Math.floor(s / 60);
    const r = Math.floor(s % 60);
    return `${m}:${String(r).padStart(2, '0')}`;
  }
  return String(Math.ceil(s));
}

export function fmtNum(n) {
  return Math.round(n).toLocaleString(locale());
}

/** A number with a fixed number of decimals. */
export function fmtDec(n, digits) {
  const s = n.toFixed(digits);
  return lang() === 'sv' ? s.replace('.', ',') : s;
}

export const isTouch = () => matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
export const framed = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
