// Terrain: the height map of a level and queries used by physics and renderer.
//
// Each cell has four corner heights (tl, tr, br, bl) and a kind character.
// Inside a cell the surface is the bilinear interpolation of its corners, so
// ramps are exact and neighbouring cells can have steps between them.

export const K = {
  VOID: '.', FLOOR: '#', GOAL: 'G', ICE: 'I', STICKY: 'S', ACID: 'A', SPRING: 'J',
  CONV_PX: '>', CONV_MX: '<', CONV_PY: 'v', CONV_MY: '^', CHECK: 'C', RAIL: 'R', PILLAR: 'P',
};

export const CONVEYOR_DIR = { '>': [1, 0], '<': [-1, 0], v: [0, 1], '^': [0, -1] };

export class Terrain {
  constructor(L) {
    this.L = L;
    this.w = L.w;
    this.h = L.h;
    this.kinds = L.kinds;
    this.hts = Float32Array.from(L.heights);
    this.minH = L.minHeight;
    this.maxH = L.maxHeight;
    this.base = L.minHeight - 3; // bottom of the terrain columns
  }

  inside(ix, iy) {
    return ix >= 0 && iy >= 0 && ix < this.w && iy < this.h;
  }

  kind(ix, iy) {
    if (!this.inside(ix, iy)) return K.VOID;
    return this.kinds[iy * this.w + ix];
  }

  /** Corner heights of a cell as [tl, tr, br, bl]. */
  corners(ix, iy) {
    const i = (iy * this.w + ix) * 4;
    const h = this.hts;
    return [h[i], h[i + 1], h[i + 2], h[i + 3]];
  }

  cornerMin(ix, iy) {
    const i = (iy * this.w + ix) * 4;
    const h = this.hts;
    return Math.min(h[i], h[i + 1], h[i + 2], h[i + 3]);
  }

  cornerMax(ix, iy) {
    const i = (iy * this.w + ix) * 4;
    const h = this.hts;
    return Math.max(h[i], h[i + 1], h[i + 2], h[i + 3]);
  }

  /**
   * Surface at (x, y): returns height (−Infinity over void), the gradient
   * (dh/dx, dh/dy) and the kind. Writes into `out` to avoid allocations.
   */
  sample(x, y, out = { h: 0, gx: 0, gy: 0, kind: K.VOID }) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const k = this.kind(ix, iy);
    out.kind = k;
    if (k === K.VOID) {
      out.h = -Infinity;
      out.gx = 0;
      out.gy = 0;
      return out;
    }
    const i = (iy * this.w + ix) * 4;
    const hs = this.hts;
    const a = hs[i], b = hs[i + 1], c = hs[i + 2], d = hs[i + 3];
    const u = x - ix, v = y - iy;
    out.h = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * u * v + d * (1 - u) * v;
    out.gx = (b - a) * (1 - v) + (c - d) * v;
    out.gy = (d - a) * (1 - u) + (c - b) * u;
    return out;
  }

  height(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (this.kind(ix, iy) === K.VOID) return -Infinity;
    const i = (iy * this.w + ix) * 4;
    const hs = this.hts;
    const u = x - ix, v = y - iy;
    return hs[i] * (1 - u) * (1 - v) + hs[i + 1] * u * (1 - v) + hs[i + 2] * u * v + hs[i + 3] * (1 - u) * v;
  }

  /** Ground height for placing things: never −Infinity. */
  heightOr(x, y, fallback) {
    const h = this.height(x, y);
    return h === -Infinity ? fallback : h;
  }
}
