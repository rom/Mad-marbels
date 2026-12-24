// The language switch: two flags in the top right corner (css/flags.css).
// Inline SVG, because emoji flags are missing on Windows.

import { LANGS, lang, onLang, setLang } from './i18n.js';

const SVG = {
  en: `<svg viewBox="0 0 60 30" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <clipPath id="flag-uk"><path d="M30,15 h30 v15 z v15 h-30 z h-30 v-15 z v-15 h30 z"/></clipPath>
    <path d="M0,0 h60 v30 h-60 z" fill="#012169"/>
    <path d="M0,0 L60,30 M60,0 L0,30" stroke="#fff" stroke-width="6"/>
    <path d="M0,0 L60,30 M60,0 L0,30" clip-path="url(#flag-uk)" stroke="#c8102e" stroke-width="4"/>
    <path d="M30,0 v30 M0,15 h60" stroke="#fff" stroke-width="10"/>
    <path d="M30,0 v30 M0,15 h60" stroke="#c8102e" stroke-width="6"/></svg>`,
  sv: `<svg viewBox="0 0 16 10" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <path d="M0,0 h16 v10 h-16 z" fill="#006aa7"/>
    <path d="M6,0 v10 M0,5 h16" stroke="#fecc02" stroke-width="2"/></svg>`,
};

let box;

/** Adds the flags. save(code) stores the player's choice. */
export function mountFlags(save) {
  box = document.createElement('div');
  box.id = 'lang-flags';
  box.setAttribute('role', 'radiogroup');
  box.setAttribute('aria-label', 'Language · Språk');
  for (const [code, name] of Object.entries(LANGS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.lang = code;
    b.title = name;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', name);
    b.innerHTML = SVG[code];
    b.addEventListener('click', () => {
      save(code);
      setLang(code);
    });
    box.append(b);
  }
  // The game must not see these presses, and a mouse press must not take the
  // focus from where the game needs it.
  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick', 'keydown', 'keyup']) {
    box.addEventListener(type, (e) => {
      e.stopPropagation();
      if (type === 'mousedown') e.preventDefault();
    }, { passive: type === 'touchstart' });
  }
  const mark = () => {
    for (const b of box.children) b.setAttribute('aria-checked', String(b.lang === lang()));
  };
  onLang(mark);
  mark();
  document.body.append(box);
}

/** Hide the flags while playing, show them on every other screen. */
export function showFlags(on) {
  if (box) box.hidden = !on;
}
