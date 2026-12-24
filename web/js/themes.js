// Visual themes of the courses. Each level names one; the player can force
// one in the settings. Colours are [r, g, b].

import { hex } from './util.js';
import { N_ } from './i18n.js';

const T = (o) => {
  const out = { ...o };
  for (const k of ['a', 'b', 'side', 'edge', 'ice', 'sticky', 'acid', 'rail', 'pillar', 'gem', 'conv', 'spring', 'check']) {
    if (typeof out[k] === 'string') out[k] = hex(out[k]);
  }
  out.sky = o.sky.map(hex);
  return out;
};

const common = { ice: '#bdf3ff', sticky: '#7a4f2a', acid: '#6dff3a', rail: '#c9d2e6', pillar: '#8a7f9e', conv: '#4b5468', spring: '#ff4d6d', check: '#ffd23f' };

export const TERRAIN_THEMES = {
  classic: T({ ...common, name: N_('Classic'), sky: ['#0b1a3a', '#1f4d8f', '#6aa9e9'], a: '#4f7cff', b: '#e8eefc', side: '#2b3f8f', edge: '#ffffff', grid: 0.18, deco: 'stars', gem: '#ff3fa4' }),
  candy: T({ ...common, name: N_('Candy'), sky: ['#ffd6ec', '#ffb3d9', '#b8e6ff'], a: '#ff8cc6', b: '#fff1f8', side: '#c2448a', edge: '#ffffff', grid: 0.12, deco: 'bokeh', gem: '#36c8ff', acid: '#9dff5a' }),
  meadow: T({ ...common, name: N_('Meadow'), sky: ['#7ec8ff', '#bfe6ff', '#fef6d8'], a: '#5fcf5a', b: '#a7ea79', side: '#6b4a2b', edge: '#eaffd0', grid: 0.12, deco: 'clouds', gem: '#ff4d6d' }),
  jungle: T({ ...common, name: N_('Jungle'), sky: ['#052616', '#0e4a2a', '#3d8f4f'], a: '#2f9e44', b: '#69c46b', side: '#4a3420', edge: '#c8ffb0', grid: 0.15, deco: 'fireflies', gem: '#ffd23f' }),
  glacier: T({ ...common, name: N_('Glacier'), sky: ['#0a2440', '#3c79a8', '#d6f1ff'], a: '#9ed9f5', b: '#e9f8ff', side: '#3d7fb3', edge: '#ffffff', grid: 0.2, deco: 'snow', gem: '#ff5fa2', ice: '#dff9ff' }),
  midnight: T({ ...common, name: N_('Midnight'), sky: ['#02020a', '#0d0b2a', '#2a1650'], a: '#2c2a5a', b: '#4a3f8a', side: '#16133a', edge: '#8f7bff', grid: 0.35, deco: 'stars', gem: '#2de2ff' }),
  sunset: T({ ...common, name: N_('Sunset'), sky: ['#2a0f3a', '#a63a5a', '#ffb36b'], a: '#ff8a5b', b: '#ffd0a1', side: '#7a2f4a', edge: '#fff0d0', grid: 0.15, deco: 'sun', gem: '#7a5cff' }),
  toxic: T({ ...common, name: N_('Toxic'), sky: ['#050d05', '#10261a', '#2a4a1a'], a: '#3a4a3a', b: '#5a6b52', side: '#1e2a1e', edge: '#b6ff4d', grid: 0.3, deco: 'bubbles', gem: '#ff4dd2', acid: '#8cff1a' }),
  factory: T({ ...common, name: N_('Factory'), sky: ['#14161c', '#2a2f3a', '#4a505e'], a: '#6b7385', b: '#9aa3b5', side: '#3a404d', edge: '#ffcf4d', grid: 0.35, deco: 'sparks', gem: '#2de2ff', conv: '#3a3f4c' }),
  ocean: T({ ...common, name: N_('Ocean'), sky: ['#021a33', '#06508a', '#38b6d9'], a: '#2bb5c9', b: '#bdf4f2', side: '#1a5a7a', edge: '#e6ffff', grid: 0.15, deco: 'bubbles', gem: '#ffb02e' }),
  cosmic: T({ ...common, name: N_('Cosmic'), sky: ['#05010f', '#1d0838', '#4a1577'], a: '#6f3bd1', b: '#2de2ff', side: '#2a0f5a', edge: '#ff9cf5', grid: 0.25, deco: 'nebula', gem: '#ffd23f' }),
  desert: T({ ...common, name: N_('Desert'), sky: ['#3a7bd5', '#8ec5fc', '#ffe7b3'], a: '#e0b36b', b: '#f3d9a4', side: '#a0683a', edge: '#fff6dc', grid: 0.12, deco: 'sun', gem: '#2de2ff' }),
  gold: T({ ...common, name: N_('Gold'), sky: ['#120b02', '#3a2608', '#7a5a14'], a: '#d4a017', b: '#fff0b3', side: '#6b4a0a', edge: '#ffffff', grid: 0.2, deco: 'bokeh', gem: '#ff3b5c' }),
  lava: T({ ...common, name: N_('Lava'), sky: ['#120202', '#3a0a05', '#8a2a0a'], a: '#3a2a2a', b: '#5a3f38', side: '#1f1212', edge: '#ff8a3d', grid: 0.3, deco: 'embers', gem: '#2de2ff', acid: '#ff5a1a' }),
  sky: T({ ...common, name: N_('Sky'), sky: ['#4aa3ff', '#9ad2ff', '#ffffff'], a: '#f4f7ff', b: '#c7d9ff', side: '#6f8fd0', edge: '#ffffff', grid: 0.15, deco: 'clouds', gem: '#ff4d6d' }),
  neon: T({ ...common, name: N_('Neon'), sky: ['#05000f', '#1a0333', '#3d0a5c'], a: '#130a2a', b: '#22104a', side: '#0a0418', edge: '#ff3fa4', grid: 0.9, gridColor: '#2de2ff', deco: 'synthgrid', gem: '#ffd23f' }),
};

export function terrainTheme(name) {
  return TERRAIN_THEMES[name] || TERRAIN_THEMES.classic;
}
