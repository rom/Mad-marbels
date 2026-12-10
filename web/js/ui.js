// Menu screens (DOM). Every screen is navigable with mouse, touch,
// keyboard and gamepad: arrows / D-pad move a focus ring spatially,
// Enter / A activates, Esc / B goes back.

import { el, fmtNum, framed } from './util.js';
import * as settings from './settings.js';
import * as input from './input.js';
import { audio } from './audio.js';
import { drawBall } from './render.js';
import { TERRAIN_THEMES } from './themes.js';
import { rotIdentity } from './physics.js';

const root = () => document.getElementById('screens');
let current = null;

export function screenOpen() { return !!current; }
export function currentName() { return current && current.name; }

/** Shows a screen. opts: {name, dim, onBack, focus}. */
export function show(node, opts = {}) {
  close(true);
  const wrap = el('div', { class: 'screen' + (opts.dim ? ' dim' : '') + (opts.name === 'title' ? ' title' : '') }, node);
  root().append(wrap);
  current = { node: wrap, ...opts };
  const first = opts.focus ? wrap.querySelector(opts.focus) : focusables(wrap)[0];
  if (first) focus(first);
  return wrap;
}

export function close(immediate) {
  if (!current) return;
  const n = current.node;
  current = null;
  if (immediate) n.remove();
  else {
    n.classList.add('leaving');
    setTimeout(() => n.remove(), 250);
  }
}

function focusables(scope) {
  return [...scope.querySelectorAll('button:not([disabled]), input, select, [tabindex="0"]')].filter((e) => e.offsetParent !== null);
}

function focus(e) {
  document.querySelectorAll('.focus').forEach((x) => x.classList.remove('focus'));
  e.focus({ preventScroll: false });
  if (input.device() !== 'mouse') e.classList.add('focus');
  e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function move(dx, dy) {
  if (!current) return;
  const items = focusables(current.node);
  const a = document.activeElement;
  if (!items.length) return;
  if (!items.includes(a)) { focus(items[0]); return; }
  // range inputs take left/right
  if (a.type === 'range' && dx) {
    const step = Number(a.step) || 1;
    a.value = String(Number(a.value) + dx * step);
    a.dispatchEvent(new Event('input', { bubbles: true }));
    a.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  if (a.tagName === 'SELECT' && dx) {
    a.selectedIndex = Math.max(0, Math.min(a.options.length - 1, a.selectedIndex + dx));
    a.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  const r = a.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let best = null, bs = Infinity;
  for (const it of items) {
    if (it === a) continue;
    const q = it.getBoundingClientRect();
    const qx = q.left + q.width / 2, qy = q.top + q.height / 2;
    const vx = qx - cx, vy = qy - cy;
    const along = vx * dx + vy * dy;
    if (along <= 4) continue;
    const across = Math.abs(vx * dy - vy * dx);
    const score = along + across * 2.5;
    if (score < bs) { bs = score; best = it; }
  }
  if (best) { focus(best); audio.play('menu'); }
}

input.onAction((a) => {
  if (!current) return;
  switch (a) {
    case 'navUp': move(0, -1); break;
    case 'navDown': move(0, 1); break;
    case 'navLeft': move(-1, 0); break;
    case 'navRight': move(1, 0); break;
    case 'confirm': {
      const e = document.activeElement;
      if (e && current.node.contains(e) && (e.tagName === 'BUTTON' || e.classList.contains('swatch'))) { e.click(); }
      else if (e && e.type === 'checkbox') { e.click(); }
      else if (current.onConfirm) current.onConfirm();
      break;
    }
    case 'back':
    case 'pause':
      if (current.onBack) { audio.play('back'); current.onBack(a); }
      break;
    default: break;
  }
});

// mouse hover moves the focus too, so keyboard and mouse never disagree
document.addEventListener('pointerover', (e) => {
  const b = e.target.closest && e.target.closest('.btn');
  if (b && current && current.node.contains(b) && e.pointerType === 'mouse') {
    document.querySelectorAll('.focus').forEach((x) => x.classList.remove('focus'));
    b.focus({ preventScroll: true });
  }
});

export function button(label, onClick, cls = '') {
  return el('button', { class: 'btn ' + cls, onclick: (e) => { audio.play('select'); onClick(e); } }, label);
}

// ---------------------------------------------------------------- screens

export function titleScreen(app) {
  const s = settings.get();
  const items = [
    button('Play', () => difficultyScreen(app), 'primary'),
    app.cfg.levelSelect ? button('Practice', () => practiceScreen(app)) : null,
    button('High scores', () => scoresScreen(app, s.difficulty)),
    button('Settings', () => settingsScreen(app, () => titleScreen(app))),
    button('How to play', () => helpScreen(app)),
    framed ? button('Exit to arcade', () => app.exitToLauncher()) : null,
  ];
  show(el('div', { class: 'title-wrap' },
    el('h1', { class: 'logo' }, 'Mad', el('span', null, 'Marbles')),
    el('div', { class: 'tagline' }, `${app.cfg.levelCount} courses · 6 difficulties · one marble`),
    el('nav', { class: 'menu' }, items),
    el('div', { class: 'footer-note' }, `v${app.cfg.version} · `, input.device() === 'gamepad' ? 'Ⓐ select · Ⓑ back' : 'Arrows + Enter · Esc back'),
  ), { name: 'title', onBack: framed ? () => app.exitToLauncher() : null });
}

function difficultyScreen(app, practiceLevel) {
  const s = settings.get();
  const list = app.cfg.difficulties;
  let chosen = s.difficulty;
  const grid = el('div', { class: 'choice' }, list.map((d) => el('button', {
    class: `btn diff-${d.index}` + (d.id === chosen ? ' selected' : ''),
    onclick: () => {
      audio.play('select');
      settings.save({ difficulty: d.id });
      if (practiceLevel) app.startRun(d, practiceLevel, true);
      else app.startRun(d, 1, false);
    },
  }, d.name, el('small', null, d.blurb))));
  show(el('div', { class: 'panel' },
    el('h2', null, practiceLevel ? `Practice · level ${practiceLevel}` : 'Choose difficulty'),
    grid,
    el('div', { class: 'row end', style: { marginTop: '1rem' } }, button('Back', () => (practiceLevel ? practiceScreen(app) : titleScreen(app)), 'ghost')),
  ), { name: 'difficulty', onBack: () => (practiceLevel ? practiceScreen(app) : titleScreen(app)), focus: '.selected' });
}

function practiceScreen(app) {
  const max = app.cfg.unlockAll ? app.levels.length : settings.maxReached();
  const cards = app.levels.map((l) => {
    const locked = l.id > max;
    return el('button', {
      class: 'btn level-card' + (locked ? ' locked' : ''), disabled: locked,
      onclick: () => { audio.play('select'); difficultyScreen(app, l.id); },
    }, el('span', { class: 'num' }, String(l.id).padStart(2, '0')), el('span', { class: 'name' }, l.name), el('span', { class: 'sub' }, locked ? 'Locked — reach it in a game' : l.subtitle));
  });
  show(el('div', { class: 'panel wide' },
    el('h2', null, 'Practice'),
    el('p', null, 'Roll any course you have reached. Practice runs do not enter the high score lists.'),
    el('div', { class: 'levels' }, cards),
    el('div', { class: 'row end', style: { marginTop: '1rem' } }, button('Back', () => titleScreen(app), 'ghost')),
  ), { name: 'practice', onBack: () => titleScreen(app) });
}

export async function scoresScreen(app, difficulty, highlight, backTo) {
  const back = backTo || (() => titleScreen(app));
  const body = el('div', null, el('div', { class: 'empty' }, 'Loading…'));
  const tabs = el('div', { class: 'tabs' }, app.cfg.difficulties.map((d) => el('button', {
    class: 'btn' + (d.id === difficulty ? ' selected' : ''),
    onclick: () => { audio.play('menu'); scoresScreen(app, d.id, highlight, backTo); },
  }, d.name)));
  show(el('div', { class: 'panel wide' },
    el('h2', null, 'Top 10'),
    tabs, body,
    el('div', { class: 'row end', style: { marginTop: '1rem' } }, button('Back', back, 'ghost')),
  ), { name: 'scores', onBack: back, focus: '.tabs .selected' });
  let entries = [];
  try {
    entries = (await app.api.scores(difficulty)).entries || [];
  } catch (e) {
    entries = app.localScores(difficulty);
  }
  body.replaceChildren(entries.length ? el('table', { class: 'scores' },
    el('thead', null, el('tr', null, el('th', null, '#'), el('th', null, 'Name'), el('th', null, 'Level'), el('th', null, 'Gems'), el('th', { style: { textAlign: 'right' } }, 'Score'))),
    el('tbody', null, entries.map((e, i) => el('tr', {
      class: `r${i + 1}` + (highlight && highlight.name === e.name && highlight.score === e.score ? ' me' : ''),
      style: { animationDelay: `${i * 0.05}s` },
    }, el('td', { class: 'rank' }, i + 1), el('td', null, e.name), el('td', null, e.levels >= app.cfg.levelCount ? '★ all' : e.level), el('td', null, e.gems), el('td', { class: 'score' }, fmtNum(e.score))))),
  ) : el('div', { class: 'empty' }, 'No scores yet. Be the first!'));
}

function helpScreen(app) {
  const k = settings.get().keys;
  const keys = (a) => k[a].filter(Boolean).map(settings.keyName).join(' / ');
  show(el('div', { class: 'panel' },
    el('h2', null, 'How to play'),
    el('p', null, 'Roll your marble from the start pad to the checkered goal before the clock runs out. Time left over carries into the next course.'),
    el('div', { class: 'help-grid' },
      el('div', { class: 'icon' }, '🎮'), el('div', null, `Roll: ${keys('up')}, ${keys('left')}, ${keys('down')}, ${keys('right')} — or a gamepad stick, touch stick, mouse drag or tilt.`),
      el('div', { class: 'icon' }, '🛑'), el('div', null, `Brake: ${keys('brake')}.  Pause: ${keys('pause')}.  Zoom: ${keys('zoomIn')} ${keys('zoomOut')}.`),
      el('div', { class: 'icon' }, '💎'), el('div', null, 'Gems are worth points. Checkered flags are checkpoints.'),
      el('div', { class: 'icon' }, '💥'), el('div', null, 'Big drops shatter the marble. Falling off the edge loses it. Both cost time.'),
      el('div', { class: 'icon' }, '🧊'), el('div', null, 'Ice is slippery, brown mud is sticky, arrows push, red rings bounce you up.'),
      el('div', { class: 'icon' }, '☠️'), el('div', null, 'Avoid acid, green munchers, vortices and birds. Black steelies push you around.'),
    ),
    el('div', { class: 'row end', style: { marginTop: '1rem' } }, button('Back', () => titleScreen(app), 'ghost')),
  ), { name: 'help', onBack: () => titleScreen(app) });
}

// ---------------------------------------------------------------- settings

export function settingsScreen(app, back, tab = 'controls') {
  const s = settings.get();
  const tabs = [['controls', 'Controls'], ['display', 'Display'], ['audio', 'Audio'], ['marble', 'Marble']];
  const tabBar = el('div', { class: 'tabs' }, tabs.map(([id, name]) => el('button', {
    class: 'btn' + (id === tab ? ' selected' : ''), dataset: { tab: id },
    onclick: () => { audio.play('menu'); settingsScreen(app, back, id); },
  }, name)));
  const grid = el('div', { class: 'settings-grid' });
  const row = (label, control) => grid.append(el('label', null, label), control);
  const select = (key, options, onChange) => {
    const sel = el('select', { onchange: (e) => { settings.save({ [key]: e.target.value }); onChange && onChange(e.target.value); } },
      options.map(([v, n]) => el('option', { value: v, selected: s[key] === v }, n)));
    return sel;
  };
  const range = (key, min, max, step, onChange) => el('input', {
    type: 'range', min, max, step, value: s[key],
    oninput: (e) => { settings.save({ [key]: Number(e.target.value) }); onChange && onChange(Number(e.target.value)); },
  });
  const toggle = (key, label, onChange) => el('label', { class: 'toggle' },
    el('input', { type: 'checkbox', checked: !!s[key], onchange: (e) => { settings.save({ [key]: e.target.checked }); onChange && onChange(e.target.checked); } }), label);

  if (tab === 'controls') {
    for (const a of settings.ACTIONS) {
      const binds = el('div', { class: 'bind' });
      [0, 1].forEach((slot) => {
        const b = el('button', { class: 'btn small' }, settings.keyName(s.keys[a.id][slot]));
        b.addEventListener('click', () => {
          b.textContent = 'Press a key…';
          b.classList.add('listening');
          input.captureKey((code) => {
            const keys = structuredClone(settings.get().keys);
            if (code !== 'Escape' || a.id === 'pause') {
              // a key belongs to one action only
              for (const k of Object.keys(keys)) keys[k] = keys[k].map((c) => (c === code ? '' : c));
              keys[a.id][slot] = code === 'Backspace' ? '' : code;
              settings.save({ keys });
            }
            settingsScreen(app, back, 'controls');
          });
        });
        binds.append(b);
      });
      row(a.label, binds);
    }
    row('Arrow mode', select('controlMode', [['screen', 'Screen (up = up the screen)'], ['iso', 'Grid (up = along the track)']]));
    row('Touch control', select('touchMode', [['stick', 'Virtual stick'], ['drag', 'Drag (trackball)'], ['tilt', 'Tilt the device']], async (v) => {
      if (v === 'tilt' && !(await input.enableTilt())) { app.toast('Tilt needs motion permission'); settings.save({ touchMode: 'stick' }); }
    }));
    row('Sensitivity', range('sensitivity', 0.5, 1.5, 0.05));
    row('Gamepad dead zone', range('deadzone', 0.05, 0.5, 0.01));
    grid.append(el('div'), el('div', { class: 'row' }, button('Default keys', () => { settings.save({ keys: structuredClone(settings.DEFAULT_KEYS) }); settingsScreen(app, back, 'controls'); }, 'small')));
  } else if (tab === 'display') {
    row('Theme', select('uiTheme', settings.UI_THEMES.map((t) => [t.id, t.name]), () => app.applyTheme()));
    row('Course colours', select('terrainTheme', [['auto', 'Per course (default)'], ...Object.entries(TERRAIN_THEMES).map(([id, t]) => [id, t.name])], () => app.refreshWorld()));
    row('Quality', select('quality', [['high', 'High'], ['medium', 'Medium'], ['low', 'Low (fast)']], () => app.applyQuality()));
    row('Zoom', range('zoom', 0.5, 2.2, 0.05, (v) => app.renderer.setZoom(v)));
    row('Effects', el('div', { class: 'row' }, toggle('shake', 'Screen shake'), toggle('reducedMotion', 'Reduced motion'), toggle('showFps', 'Show FPS', () => app.applyFps())));
  } else if (tab === 'audio') {
    const upd = () => { const c = settings.get(); audio.setVolumes(c.musicVolume, c.sfxVolume, c.muted); };
    row('Music volume', range('musicVolume', 0, 1, 0.05, upd));
    row('Effects volume', range('sfxVolume', 0, 1, 0.05, () => { upd(); audio.play('gem'); }));
    row('Music', toggle('muted', 'Mute music', upd));
  } else if (tab === 'marble') {
    const prev = el('canvas', { width: 160, height: 160, style: { width: '6rem', height: '6rem' } });
    const rot = rotIdentity();
    let a = 0;
    const draw = () => {
      if (!prev.isConnected) return;
      const g = prev.getContext('2d');
      g.clearRect(0, 0, 160, 160);
      const c = settings.get();
      a += 0.03;
      // spin around a tilted axis
      const ca = Math.cos(a), sa = Math.sin(a);
      rot.set([ca, 0, sa, 0, 1, 0, -sa, 0, ca]);
      drawBall(g, 80, 80, 60, { color: c.marbleColor, skin: c.marbleSkin }, rot, 0, a, null);
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
    const sw = el('div', { class: 'swatches' }, settings.MARBLE_COLORS.map((c) => el('button', {
      class: 'swatch' + (s.marbleColor === c.color ? ' selected' : ''), title: c.name, 'aria-label': c.name,
      style: { background: c.color },
      onclick: () => { settings.save({ marbleColor: c.color }); settingsScreen(app, back, 'marble'); },
    })), el('input', { type: 'color', value: s.marbleColor, 'aria-label': 'Custom colour', onchange: (e) => { settings.save({ marbleColor: e.target.value }); } }));
    row('Preview', prev);
    row('Colour', sw);
    row('Finish', select('marbleSkin', settings.MARBLE_SKINS.map((k) => [k.id, k.name])));
    row('Player name', el('input', { type: 'text', maxLength: 16, value: s.name, placeholder: 'Your name', onchange: (e) => settings.save({ name: e.target.value.trim() }) }));
  }
  show(el('div', { class: 'panel wide' },
    el('h2', null, 'Settings'), tabBar, grid,
    el('div', { class: 'row', style: { marginTop: '1.2rem' } },
      button('Reset all', () => { settings.reset(); app.applyAll(); settingsScreen(app, back, tab); }, 'ghost small'),
      el('div', { class: 'spacer' }),
      button('Done', back, 'primary')),
  ), { name: 'settings', onBack: back, focus: `.tabs [data-tab="${tab}"]` });
}

// ------------------------------------------------------------------- in game

export function pauseScreen(app) {
  const g = app.game;
  show(el('div', { class: 'panel', style: { width: 'min(26rem, 100%)' } },
    el('h2', null, 'Paused'),
    el('p', null, `${g.L.name} · level ${g.levelId}`),
    el('nav', { class: 'menu', style: { width: '100%' } },
      button('Resume', () => app.resume(), 'primary'),
      g.practice ? button('Restart course', () => { close(); app.restartLevel(); }) : null,
      button('Settings', () => settingsScreen(app, () => pauseScreen(app))),
      button('Quit to title', () => app.quit()),
      framed ? button('Exit to arcade', () => app.exitToLauncher()) : null,
    ),
  ), { name: 'pause', dim: true, onBack: () => app.resume() });
}

export function completeScreen(app, st, onNext) {
  const rows = [
    ['Time left', `${st.timeLeft.toFixed(1)} s`],
    ['Time bonus', fmtNum(st.timeBonus)],
    ['Course bonus', fmtNum(st.levelBonus)],
    ['Gems', `${st.gems} / ${st.gemsTotal}`],
  ];
  const tally = el('div', { class: 'tally' });
  rows.forEach(([k, v], i) => {
    tally.append(el('div', { style: { animationDelay: `${0.15 + i * 0.25}s` } }, k), el('div', { class: 'v', style: { animationDelay: `${0.15 + i * 0.25}s` } }, v));
  });
  tally.append(el('div', { class: 'total', style: { animationDelay: '1.2s' } }, 'Score'), el('div', { class: 'v total', style: { animationDelay: '1.2s' } }, fmtNum(st.score)));
  let t = 0;
  const tick = setInterval(() => { if (t++ < 6) audio.play('score', t); else clearInterval(tick); }, 220);
  show(el('div', { class: 'panel', style: { width: 'min(30rem, 100%)' } },
    el('h2', null, 'Course complete!'),
    el('p', null, `${st.level.id}. ${st.level.name}`),
    tally,
    el('div', { class: 'row end' },
      button(st.last || st.practice ? 'Finish' : 'Next course', onNext, 'primary')),
  ), { name: 'complete', dim: true, onBack: onNext });
}

export function finishScreen(app, res, qualifies, onSubmit, onSkip) {
  const titles = { victory: 'You beat every course!', time: "Time's up", lives: 'Out of marbles', practice: 'Practice over', quit: 'Run ended' };
  const nameIn = el('input', { type: 'text', maxLength: 16, value: settings.get().name || '', placeholder: 'Your name', 'aria-label': 'Your name' });
  const submit = () => {
    const name = nameIn.value.trim();
    if (!name) { nameIn.focus(); return; }
    settings.save({ name });
    onSubmit(name);
  };
  show(el('div', { class: 'panel', style: { width: 'min(30rem, 100%)' } },
    el('h2', null, titles[res.reason] || 'Game over'),
    el('div', { class: 'big-score' }, fmtNum(res.score)),
    el('p', { style: { textAlign: 'center' } }, `Reached level ${res.level} · ${res.levels} courses completed · ${res.gems} gems`),
    qualifies ? el('div', null,
      el('h3', null, 'New high score! Enter your name'),
      nameIn,
      el('div', { class: 'row end', style: { marginTop: '1rem' } }, button('Skip', onSkip, 'ghost'), button('Save score', submit, 'primary')))
      : el('div', { class: 'row end', style: { marginTop: '1rem' } }, button('Continue', onSkip, 'primary')),
  ), { name: 'finish', dim: true, onBack: onSkip, onConfirm: qualifies ? submit : onSkip, focus: qualifies ? 'input' : '.primary' });
}
