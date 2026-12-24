// English and Swedish. The English text is the key and lang/sv.js holds the
// Swedish, so a missing translation shows English.
//
//   t('Level {n}', { n: 3 })     text now, in the current language
//   N_('Neon Garden')            marks text in a data table; show it with t(x)
//   liveText(el, () => t('…'))   text that follows a language change by itself
//   onLang(fn)                   run fn after a language change
//
// Text written in index.html needs no code: setLang() translates it. Give an
// element data-i18n to translate it whole, tags included, and translate="no"
// to leave it alone. A test reads the t() and N_() calls from the source, so
// write their text as a plain 'single-quoted' string.

import sv from './lang/sv.js';

export const LANGS = { en: 'English', sv: 'Svenska' };
const TEXTS = { sv };
const ATTRS = ['aria-label', 'title', 'placeholder', 'alt'];

let current = 'en';
let page = null; // [English text, function that shows a text]
const live = new Map(); // element -> function returning its text
const listeners = [];

export const N_ = (s) => s;
export const lang = () => current;
/** Locale for numbers and dates. */
export const locale = () => (current === 'sv' ? 'sv-SE' : 'en-GB');
export const onLang = (fn) => listeners.push(fn);

export function t(text, params) {
  const s = TEXTS[current]?.[text] ?? text;
  return params ? s.replace(/\{(\w+)\}/g, (m, k) => params[k] ?? m) : s;
}

/** The saved choice, else the browser's first language we have, else English. */
export function pickLang(saved, prefs = navigator.languages || [navigator.language]) {
  return [saved, ...prefs].map((l) => String(l || '').toLowerCase().split('-')[0]).find((l) => Object.hasOwn(LANGS, l)) || 'en';
}

/** Switches language. The first call must come before the game fills the page. */
export function setLang(code) {
  current = code;
  document.documentElement.lang = code;
  page ||= readPage();
  for (const [text, show] of page) show(t(text));
  for (const [el, fn] of live) {
    if (el.isConnected) el.textContent = fn();
    else live.delete(el);
  }
  for (const fn of listeners) fn(code);
}

export function liveText(el, fn) {
  if (fn) live.set(el, fn);
  else live.delete(el);
  el.textContent = fn ? fn() : '';
}

function readPage() {
  const out = [];
  const add = (raw, show) => {
    const text = raw.replace(/\s+/g, ' ').trim();
    if (/\p{L}{2}/u.test(text)) out.push([text, show]);
  };
  const walk = (el) => {
    if (el.matches('script, noscript, [translate="no"]')) return;
    for (const a of ATTRS) if (el.hasAttribute(a)) add(el.getAttribute(a), (s) => el.setAttribute(a, s));
    if (el.hasAttribute('data-i18n')) return add(el.innerHTML, (s) => (el.innerHTML = s));
    for (const n of el.childNodes) {
      if (n.nodeType === 1) walk(n);
      else if (n.nodeType === 3) {
        const [, before, after] = n.nodeValue.match(/^(\s*)[^]*?(\s*)$/);
        add(n.nodeValue, (s) => (n.nodeValue = before + s + after));
      }
    }
  };
  walk(document.body);
  return out;
}
