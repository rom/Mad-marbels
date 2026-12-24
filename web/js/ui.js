// Menu screens (DOM). Every screen is navigable with mouse, touch,
// keyboard and gamepad: arrows / D-pad move a focus ring spatially,
// Enter / A activates, Esc / B goes back.

import { el, relabel, fmtNum, fmtDec, framed } from './util.js';
import { t as tr, N_ } from './i18n.js';
import { showFlags } from './flags.js';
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

// The language flags take the place of the pause button on every screen.
function playing(on) {
  showFlags(!on);
  document.getElementById('hud-pause').classList.toggle('hidden', !on);
}

/** Moves the focus from the language flags back to the screen. */
export function refocus() {
  if (!current || !document.activeElement.closest('#lang-flags')) return;
  const e = current.node.querySelector('.focus') || focusables(current.node)[0];
  if (e) focus(e);
}

/** Shows a screen. opts: {name, dim, onBack, focus}. */
export function show(node, opts = {}) {
  close(true);
  const wrap = el('div', { class: 'screen' + (opts.dim ? ' dim' : '') + (opts.name === 'title' ? ' title' : '') }, node);
  root().append(wrap);
  current = { node: wrap, ...opts };
  playing(false);
  const first = opts.focus ? wrap.querySelector(opts.focus) : focusables(wrap)[0];
  if (first) focus(first);
  return wrap;
}

export function close(immediate) {
  if (!current) return;
  const n = current.node;
  current = null;
  playing(true);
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

/** label: an N_() text */
export function button(label, onClick, cls = '') {
  return el('button', { class: 'btn ' + cls, onclick: (e) => { audio.play('select'); onClick(e); } }, () => tr(label));
}

// ---------------------------------------------------------------- screens

export function titleScreen(app) {
  const s = settings.get();
  const items = [
    button(N_('Play'), () => difficultyScreen(app), 'primary'),
    app.cfg.levelSelect ? button(N_('Practice'), () => practiceScreen(app)) : null,
    button(N_('High scores'), () => scoresScreen(app, s.difficulty)),
    button(N_('Settings'), () => settingsScreen(app, () => titleScreen(app))),
    button(N_('How to play'), () => helpScreen(app)),
    framed ? button(N_('Exit to arcade'), () => app.exitToLauncher()) : null,
  ];
  show(el('div', { class: 'title-wrap' },
    el('h1', { class: 'logo' }, 'Mad', el('span', null, 'Marbles')),
    el('div', { class: 'tagline' }, () => tr('{n} courses · 6 difficulties · one marble', { n: app.cfg.levelCount })),
    el('nav', { class: 'menu' }, items),
    el('div', { class: 'footer-note' }, `v${app.cfg.version} · `, () => (input.device() === 'gamepad' ? tr('Ⓐ select · Ⓑ back') : tr('Arrows + Enter · Esc back'))),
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
  }, () => tr(d.name), el('small', null, () => tr(d.blurb)))));
  show(el('div', { class: 'panel' },
    el('h2', null, () => (practiceLevel ? tr('Practice · level {n}', { n: practiceLevel }) : tr('Choose difficulty'))),
    grid,
    el('div', { class: 'row end', style: { marginTop: '1rem' } }, button(N_('Back'), () => (practiceLevel ? practiceScreen(app) : titleScreen(app)), 'ghost')),
  ), { name: 'difficulty', onBack: () => (practiceLevel ? practiceScreen(app) : titleScreen(app)), focus: '.selected' });
}

function practiceScreen(app) {
  const max = app.cfg.unlockAll ? app.levels.length : settings.maxReached();
  const cards = app.levels.map((l) => {
    const locked = l.id > max;
    return el('button', {
      class: 'btn level-card' + (locked ? ' locked' : ''), disabled: locked,
      onclick: () => { audio.play('select'); difficultyScreen(app, l.id); },
    }, el('span', { class: 'num' }, String(l.id).padStart(2, '0')), el('span', { class: 'name' }, () => tr(l.name)), el('span', { class: 'sub' }, () => (locked ? tr('Locked — reach it in a game') : tr(l.subtitle))));
  });
  show(el('div', { class: 'panel wide' },
    el('h2', null, () => tr('Practice')),
    el('p', null, () => tr('Roll any course you have reached. Practice runs do not enter the high score lists.')),
    el('div', { class: 'levels' }, cards),
    el('div', { class: 'row end', style: { marginTop: '1rem' } }, button(N_('Back'), () => titleScreen(app), 'ghost')),
  ), { name: 'practice', onBack: () => titleScreen(app) });
}

export async function scoresScreen(app, difficulty, highlight, backTo) {
  const back = backTo || (() => titleScreen(app));
  const body = el('div', null, el('div', { class: 'empty' }, () => tr('Loading…')));
  const tabs = el('div', { class: 'tabs' }, app.cfg.difficulties.map((d) => el('button', {
    class: 'btn' + (d.id === difficulty ? ' selected' : ''),
    onclick: () => { audio.play('menu'); scoresScreen(app, d.id, highlight, backTo); },
  }, () => tr(d.name))));
  show(el('div', { class: 'panel wide' },
    el('h2', null, () => tr('Top 10')),
    tabs, body,
    el('div', { class: 'row end', style: { marginTop: '1rem' } }, button(N_('Back'), back, 'ghost')),
  ), { name: 'scores', onBack: back, focus: '.tabs .selected' });
  let entries = [];
  try {
    entries = (await app.api.scores(difficulty)).entries || [];
  } catch (e) {
    entries = app.localScores(difficulty);
  }
  body.replaceChildren(entries.length ? el('table', { class: 'scores' },
    el('thead', null, el('tr', null, el('th', null, '#'), el('th', null, () => tr('Name')), el('th', null, () => tr('Level')), el('th', null, () => tr('Gems')), el('th', { style: { textAlign: 'right' } }, () => tr('Score')))),
    el('tbody', null, entries.map((e, i) => el('tr', {
      class: `r${i + 1}` + (highlight && highlight.name === e.name && highlight.score === e.score ? ' me' : ''),
      style: { animationDelay: `${i * 0.05}s` },
    }, el('td', { class: 'rank' }, i + 1), el('td', null, e.name), el('td', null, e.levels >= app.cfg.levelCount ? () => tr('★ all') : e.level), el('td', null, e.gems), el('td', { class: 'score' }, () => fmtNum(e.score))))),
  ) : el('div', { class: 'empty' }, () => tr('No scores yet. Be the first!')));
}

function helpScreen(app) {
  const k = settings.get().keys;
  const keys = (a) => k[a].filter(Boolean).map(settings.keyName).join(' / ');
  show(el('div', { class: 'panel' },
    el('h2', null, () => tr('How to play')),
    el('p', null, () => tr('Roll your marble from the start pad to the checkered goal before the clock runs out. Time left over carries into the next course.')),
    el('div', { class: 'help-grid' },
      el('div', { class: 'icon' }, '🎮'), el('div', null, () => tr('Roll: {keys} — or a gamepad stick, touch stick, mouse drag or tilt.', { keys: ['up', 'left', 'down', 'right'].map(keys).join(', ') })),
      el('div', { class: 'icon' }, '🛑'), el('div', null, () => tr('Brake: {brake}.  Pause: {pause}.  Zoom: {zoom}.', { brake: keys('brake'), pause: keys('pause'), zoom: `${keys('zoomIn')} ${keys('zoomOut')}` })),
      el('div', { class: 'icon' }, '💎'), el('div', null, () => tr('Gems are worth points. Checkered flags are checkpoints.')),
      el('div', { class: 'icon' }, '💥'), el('div', null, () => tr('Big drops shatter the marble. Falling off the edge loses it. Both cost time.')),
      el('div', { class: 'icon' }, '🧊'), el('div', null, () => tr('Ice is slippery, brown mud is sticky, arrows push, red rings bounce you up.')),
      el('div', { class: 'icon' }, '☠️'), el('div', null, () => tr('Avoid acid, green munchers, vortices and birds. Black steelies push you around.')),
    ),
    el('div', { class: 'row end', style: { marginTop: '1rem' } }, button(N_('Back'), () => titleScreen(app), 'ghost')),
  ), { name: 'help', onBack: () => titleScreen(app) });
}

// ---------------------------------------------------------------- settings

export function settingsScreen(app, back, tab = 'controls') {
  const s = settings.get();
  const tabs = [['controls', N_('Controls')], ['display', N_('Display')], ['audio', N_('Audio')], ['marble', N_('Marble')]];
  const tabBar = el('div', { class: 'tabs' }, tabs.map(([id, name]) => el('button', {
    class: 'btn' + (id === tab ? ' selected' : ''), dataset: { tab: id },
    onclick: () => { audio.play('menu'); settingsScreen(app, back, id); },
  }, () => tr(name))));
  const grid = el('div', { class: 'settings-grid' });
  const row = (label, control) => grid.append(el('label', null, () => tr(label)), control);
  const select = (key, options, onChange) => {
    const sel = el('select', { onchange: (e) => { settings.save({ [key]: e.target.value }); onChange && onChange(e.target.value); } },
      options.map(([v, n]) => el('option', { value: v, selected: s[key] === v }, () => tr(n))));
    return sel;
  };
  const range = (key, min, max, step, onChange) => el('input', {
    type: 'range', min, max, step, value: s[key],
    oninput: (e) => { settings.save({ [key]: Number(e.target.value) }); onChange && onChange(Number(e.target.value)); },
  });
  const toggle = (key, label, onChange) => el('label', { class: 'toggle' },
    el('input', { type: 'checkbox', checked: !!s[key], onchange: (e) => { settings.save({ [key]: e.target.checked }); onChange && onChange(e.target.checked); } }), () => tr(label));

  if (tab === 'controls') {
    for (const a of settings.ACTIONS) {
      const binds = el('div', { class: 'bind' });
      [0, 1].forEach((slot) => {
        let wait = false;
        const b = el('button', { class: 'btn small' }, () => (wait ? tr('Press a key…') : settings.keyName(s.keys[a.id][slot])));
        b.addEventListener('click', () => {
          wait = true;
          relabel(b);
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
    row(N_('Arrow mode'), select('controlMode', [['screen', N_('Screen (up = up the screen)')], ['iso', N_('Grid (up = along the track)')]]));
    row(N_('Touch control'), select('touchMode', [['stick', N_('Virtual stick')], ['drag', N_('Drag (trackball)')], ['tilt', N_('Tilt the device')]], async (v) => {
      if (v === 'tilt' && !(await input.enableTilt())) { app.toast(tr('Tilt needs motion permission')); settings.save({ touchMode: 'stick' }); }
    }));
    row(N_('Sensitivity'), range('sensitivity', 0.5, 1.5, 0.05));
    row(N_('Gamepad dead zone'), range('deadzone', 0.05, 0.5, 0.01));
    grid.append(el('div'), el('div', { class: 'row' }, button(N_('Default keys'), () => { settings.save({ keys: structuredClone(settings.DEFAULT_KEYS) }); settingsScreen(app, back, 'controls'); }, 'small')));
  } else if (tab === 'display') {
    row(N_('Theme'), select('uiTheme', settings.UI_THEMES.map((t) => [t.id, t.name]), () => app.applyTheme()));
    row(N_('Course colours'), select('terrainTheme', [['auto', N_('Per course (default)')], ...Object.entries(TERRAIN_THEMES).map(([id, t]) => [id, t.name])], () => app.refreshWorld()));
    row(N_('Quality'), select('quality', [['high', N_('High')], ['medium', N_('Medium')], ['low', N_('Low (fast)')]], () => app.applyQuality()));
    row(N_('Zoom'), range('zoom', 0.5, 2.2, 0.05, (v) => app.renderer.setZoom(v)));
    row(N_('Effects'), el('div', { class: 'row' }, toggle('shake', N_('Screen shake')), toggle('reducedMotion', N_('Reduced motion')), toggle('showFps', N_('Show FPS'), () => app.applyFps())));
  } else if (tab === 'audio') {
    const upd = () => { const c = settings.get(); audio.setVolumes(c.musicVolume, c.sfxVolume, c.muted); };
    row(N_('Music volume'), range('musicVolume', 0, 1, 0.05, upd));
    row(N_('Effects volume'), range('sfxVolume', 0, 1, 0.05, () => { upd(); audio.play('gem'); }));
    row(N_('Music'), toggle('muted', N_('Mute music'), upd));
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
      class: 'swatch' + (s.marbleColor === c.color ? ' selected' : ''), title: () => tr(c.name), 'aria-label': () => tr(c.name),
      style: { background: c.color },
      onclick: () => { settings.save({ marbleColor: c.color }); settingsScreen(app, back, 'marble'); },
    })), el('input', { type: 'color', value: s.marbleColor, 'aria-label': () => tr('Custom colour'), onchange: (e) => { settings.save({ marbleColor: e.target.value }); } }));
    row(N_('Preview'), prev);
    row(N_('Colour'), sw);
    row(N_('Marble finish'), select('marbleSkin', settings.MARBLE_SKINS.map((k) => [k.id, k.name])));
    row(N_('Player name'), el('input', { type: 'text', maxLength: 16, value: s.name, placeholder: () => tr('Your name'), onchange: (e) => settings.save({ name: e.target.value.trim() }) }));
  }
  show(el('div', { class: 'panel wide' },
    el('h2', null, () => tr('Settings')), tabBar, grid,
    el('div', { class: 'row', style: { marginTop: '1.2rem' } },
      button(N_('Reset all'), () => { settings.reset(); app.applyAll(); settingsScreen(app, back, tab); }, 'ghost small'),
      el('div', { class: 'spacer' }),
      button(N_('Done'), back, 'primary')),
  ), { name: 'settings', onBack: back, focus: `.tabs [data-tab="${tab}"]` });
}

// ------------------------------------------------------------------- in game

export function pauseScreen(app) {
  const g = app.game;
  show(el('div', { class: 'panel', style: { width: 'min(26rem, 100%)' } },
    el('h2', null, () => tr('Paused')),
    el('p', null, () => tr('{name} · level {n}', { name: tr(g.L.name), n: g.levelId })),
    el('nav', { class: 'menu', style: { width: '100%' } },
      button(N_('Resume'), () => app.resume(), 'primary'),
      g.practice ? button(N_('Restart course'), () => { close(); app.restartLevel(); }) : null,
      button(N_('Settings'), () => settingsScreen(app, () => pauseScreen(app))),
      button(N_('Quit to title'), () => app.quit()),
      framed ? button(N_('Exit to arcade'), () => app.exitToLauncher()) : null,
    ),
  ), { name: 'pause', dim: true, onBack: () => app.resume() });
}

export function completeScreen(app, st, onNext) {
  const rows = [
    [N_('Time left'), () => `${fmtDec(st.timeLeft, 1)} s`],
    [N_('Time bonus'), () => fmtNum(st.timeBonus)],
    [N_('Course bonus'), () => fmtNum(st.levelBonus)],
    [N_('Gems'), `${st.gems} / ${st.gemsTotal}`],
  ];
  const tally = el('div', { class: 'tally' });
  rows.forEach(([k, v], i) => {
    tally.append(el('div', { style: { animationDelay: `${0.15 + i * 0.25}s` } }, () => tr(k)), el('div', { class: 'v', style: { animationDelay: `${0.15 + i * 0.25}s` } }, v));
  });
  tally.append(el('div', { class: 'total', style: { animationDelay: '1.2s' } }, () => tr('Score')), el('div', { class: 'v total', style: { animationDelay: '1.2s' } }, () => fmtNum(st.score)));
  let t = 0;
  const tick = setInterval(() => { if (t++ < 6) audio.play('score', t); else clearInterval(tick); }, 220);
  show(el('div', { class: 'panel', style: { width: 'min(30rem, 100%)' } },
    el('h2', null, () => tr('Course complete!')),
    el('p', null, () => `${st.level.id}. ${tr(st.level.name)}`),
    tally,
    el('div', { class: 'row end' },
      button(st.last || st.practice ? N_('Finish') : N_('Next course'), onNext, 'primary')),
  ), { name: 'complete', dim: true, onBack: onNext });
}

export function finishScreen(app, res, qualifies, onSubmit, onSkip) {
  const titles = { victory: N_('You beat every course!'), time: N_('Time\'s up'), lives: N_('Out of marbles'), practice: N_('Practice over'), quit: N_('Run ended') };
  const nameIn = el('input', { type: 'text', maxLength: 16, value: settings.get().name || '', placeholder: () => tr('Your name'), 'aria-label': () => tr('Your name') });
  const submit = () => {
    const name = nameIn.value.trim();
    if (!name) { nameIn.focus(); return; }
    settings.save({ name });
    onSubmit(name);
  };
  show(el('div', { class: 'panel', style: { width: 'min(30rem, 100%)' } },
    el('h2', null, () => tr(titles[res.reason] || N_('Game over'))),
    el('div', { class: 'big-score' }, () => fmtNum(res.score)),
    el('p', { style: { textAlign: 'center' } }, () => tr('Reached level {level} · {levels} courses completed · {gems} gems', { level: res.level, levels: res.levels, gems: res.gems })),
    qualifies ? el('div', null,
      el('h3', null, () => tr('New high score! Enter your name')),
      nameIn,
      el('div', { class: 'row end', style: { marginTop: '1rem' } }, button(N_('Skip'), onSkip, 'ghost'), button(N_('Save score'), submit, 'primary')))
      : el('div', { class: 'row end', style: { marginTop: '1rem' } }, button(N_('Continue'), onSkip, 'primary')),
  ), { name: 'finish', dim: true, onBack: onSkip, onConfirm: qualifies ? submit : onSkip, focus: qualifies ? 'input' : '.primary' });
}
