'use strict';
// Whole-map planning on live terrain: where buildings fit, where resources are, and a castle ring that suits the ground.
const bridge = require('./bridge-client.cjs'), { sizeOf } = require('./sites.cjs');
const DEPOSIT = { QUARRY: 'S', IRON_MINE: 'I', PITCH_WORKINGS: 'm' };

class Grid {
  constructor(t) { Object.assign(this, t); this.cells = t.kinds.map(r => [...r]); }
  static async read(session, size = 400) { return new Grid(await bridge.terrain(session, 400, 400, Math.max(100, size >> 1))); }
  // Refresh only the ground around one place; reading a whole 800 map takes the game a moment.
  async refresh(session, at, radius) { const t = await bridge.terrain(session, at.x, at.y, radius); t.kinds.forEach((row, j) => { const y = t.y0 + j - this.y0; if (y < 0 || y >= this.size) return; for (let i = 0; i < row.length; i++) { const x = t.x0 + i - this.x0; if (x >= 0 && x < this.size) { this.cells[y][x] = row[i]; this.heights[y][x] = t.heights[j][i]; } } }); return this; }
  clone() { const g = Object.create(Grid.prototype); Object.assign(g, this); g.cells = this.cells.map(r => [...r]); return g; }
  at(x, y) { return this.cells[y - this.y0]?.[x - this.x0] ?? '#'; }
  height(x, y) { return this.heights[y - this.y0]?.[x - this.x0] ?? -1; }
  mark(x1, y1, x2, y2, k) { for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) { const row = this.cells[y - this.y0]; if (row && row[x - this.x0] !== undefined && row[x - this.x0] !== '#') row[x - this.x0] = k; } }
  fits(left, top, size, want, pad = 1) {
    let low = 255, high = 0, ore = 0;
    for (let y = top - pad; y < top + size + pad; y++) for (let x = left - pad; x < left + size + pad; x++) {
      const k = this.at(x, y), inside = y >= top && y < top + size && x >= left && x < left + size;
      if (!inside) { if ('WBrLCZgMp'.includes(k)) return false; continue; } // keep a walkway around every building
      if (want === 'farm' ? k !== 'O' : want ? k !== want && k !== '.' && k !== 'O' : k !== '.' && k !== 'O') return false;
      if (k === want) ore++;
      const h = this.height(x, y); if (h < low) low = h; if (h > high) high = h;
    }
    return want && want !== 'farm' ? ore === size * size : high === low;
  }
  // Nearest site to a point, searching outward. Reserves it so the next call cannot overlap.
  take(name, size, from, max = 60, pad = 1, allow = () => true) {
    const want = DEPOSIT[name] ?? (/FARM$/.test(name) ? 'farm' : null), half = size >> 1;
    for (let r = 0; r <= max; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx += Math.abs(dy) === r ? 1 : Math.max(1, 2 * r)) {
      const left = from.x + dx - half, top = from.y + dy - half;
      if (allow(left, top, size) && this.fits(left, top, size, want, pad)) { this.mark(left, top, left + size - 1, top + size - 1, 'r'); const h = /^(BARRACKS|BEDOUIN_STOCKADE)/.test(name) ? 2 : half; return { x: left + h, y: top + h, left, top, size }; }
    }
    return null;
  }
  // Steps from a point to every tile, around rock, water and the castle as it will stand; people go through its gates.
  walk(from, fort) {
    const N = this.size, shut = new Uint8Array(N * N), at = (x, y) => (y - this.y0) * N + x - this.x0, D = new Int32Array(N * N).fill(-1); this.cells.forEach((row, j) => row.forEach((k, i) => { if ('#~WCB'.includes(k)) shut[j * N + i] = 1; })); const fill = (x1, y1, x2, y2, v) => { for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) if (x >= this.x0 && y >= this.y0 && x < this.x0 + N && y < this.y0 + N) shut[at(x, y)] = v; };
    if (fort) for (const r of [fort.inner, fort.outer]) { for (const w of [...r.walls, ...r.stairs]) { const o = w.orders[0]; fill(o[2], o[3], o[4], o[5], 1); } for (const w of r.works) fill(w.left, w.top, w.left + w.size - 1, w.top + w.size - 1, w.role === 'gate' ? 0 : 1); }
    let q = []; for (let y = from.y - 2; y <= from.y + 6; y++) for (let x = from.x - 2; x <= from.x + 6; x++) if (x >= this.x0 && y >= this.y0 && x < this.x0 + N && y < this.y0 + N) { D[at(x, y)] = 0; q.push(at(x, y)); }
    for (let d = 1; q.length; d++) { const n = []; for (const k of q) { const x = k % N; for (const m of [x < N - 1 ? k + 1 : -1, x ? k - 1 : -1, k + N, k - N]) if (m >= 0 && m < N * N && D[m] < 0 && !shut[m]) { D[m] = d; n.push(m); } } q = n; } return (x, y) => { const v = x >= this.x0 && y >= this.y0 && x < this.x0 + N && y < this.y0 + N ? D[at(x, y)] : -1; return v < 0 ? 9999 : v; };
  }
  // A woodcutter's hut among trees with the shortest way to the stockpile; huts share a wood until it gets thin.
  timber(size, steps, taken = []) {
    let best = null; const N = this.size, sum = new Int32Array((N + 1) * (N + 1)); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) sum[(j + 1) * (N + 1) + i + 1] = sum[j * (N + 1) + i + 1] + sum[(j + 1) * (N + 1) + i] - sum[j * (N + 1) + i] + (this.cells[j][i] === 'T' ? 1 : 0);
    const trees = (x1, y1, x2, y2) => { x1 = Math.max(0, x1); y1 = Math.max(0, y1); x2 = Math.min(N, x2); y2 = Math.min(N, y2); return sum[y2 * (N + 1) + x2] - sum[y1 * (N + 1) + x2] - sum[y2 * (N + 1) + x1] + sum[y1 * (N + 1) + x1]; };
    for (let j = 1; j < N - size - 1; j++) for (let i = 1; i < N - size - 1; i++) { const near = trees(i - 6, j - 6, i + size + 6, j + size + 6); if (near < 4) continue; const x = this.x0 + i, y = this.y0 + j, way = steps(x + 1, y - 1); if (way > 170) continue; const crowd = taken.filter(t => Math.hypot(t.x - x, t.y - y) < 14).length, v = way + 110 / near + Math.max(0, crowd * 9 - near) * 2; if (best && v >= best.v || !this.fits(x, y, size, null, 1)) continue; best = { v, x, y }; }
    if (!best) return null; this.mark(best.x, best.y, best.x + size - 1, best.y + size - 1, 'r'); return { x: best.x + (size >> 1), y: best.y + (size >> 1), left: best.x, top: best.y, size };
  }
  // Survey of the untouched ground: the set of sites that wins the most from a deposit, not the best single one that spoils the rest.
  pack(name, size, from, reach = 85, least = .38) {
    const K = DEPOSIT[name] ?? 'O', farm = K === 'O', L = [], half = size >> 1; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let y = Math.max(this.y0, from.y - reach); y < Math.min(this.y0 + this.size, from.y + reach) - size; y++) for (let x = Math.max(this.x0, from.x - reach); x < Math.min(this.x0 + this.size, from.x + reach) - size; x++) {
      const d = Math.hypot(x + half - from.x, y + half - from.y); if (d > reach) continue; let ore = 0, ok = true; const h = this.height(x, y); for (let j = 0; ok && j < size; j++) for (let i = 0; i < size; i++) { const k = this.at(x + i, y + j); if (k === K) ore++; else if (k !== '.' && k !== 'O' && !(k === 'T' && !farm)) { ok = false; break; } if (farm && this.height(x + i, y + j) !== h) { ok = false; break; } }
      const part = ore / size / size; if (ok && part >= (farm ? .2 : least)) L.push({ x: x + half, y: y + half, left: x, top: y, size, part, d, v: (.5 + part) * (1.25 - d / reach) });
    }
    let best = [], top = 0; for (let r = 0; r < 700; r++) { const set = [], order = L.map(q => [rnd() * (r % 5) * .25 - q.v, q]).sort((p, q) => p[0] - q[0]); for (const [, q] of order) if (!set.some(p => Math.abs(p.left - q.left) < size && Math.abs(p.top - q.top) < size)) set.push(q); const v = set.reduce((t, q) => t + q.v, 0); if (v > top) { top = v; best = set; } } return best.sort((p, q) => q.v - p.v);
  }
  // Measured live: mines and quarries were accepted on uneven ground with 50% ore, and refused where solid rock lay under them.
  // Farms belong on the valley floor (height 8); grass on a plateau is refused.
  // Measured live: farms were accepted on 18 to 37% grass and refused on 8 and 14%; richer ground is still preferred.
  // Farms and mines: the closest usable patch anywhere, not just the closest tile of it. Partly covered ground is allowed; the game decides.
  deposit(name, size, from, steps) {
    const kind = DEPOSIT[name] ?? 'O', share = kind === 'O' ? .2 : .5, half = size >> 1; let best = null, near = steps ? 330 : 220;
    for (let y = this.y0; y < this.y0 + this.size - size; y++) for (let x = this.x0; x < this.x0 + this.size - size; x++) {
      const d = steps ? Math.min(steps(x - 1, y + half), steps(x + size, y + half), steps(x + half, y - 1), steps(x + half, y + size)) : Math.hypot(x + half - from.x, y + half - from.y); if (d >= near) continue;
      let hits = 0, ok = true; const h = this.height(x, y);
      for (let j = 0; ok && j < size; j++) for (let i = 0; i < size; i++) { const k = this.at(x + i, y + j); if (k === kind) hits++; else if (k !== '.' && k !== 'O') { ok = false; break; } if (kind === 'O' && (this.height(x + i, y + j) !== h || h > 40)) { ok = false; break; } }
      const v = d + (1 - hits / size / size) * 45; if (ok && hits >= size * size * share && v < near) { near = v; best = { x: x + half, y: y + half, left: x, top: y, size }; }
    }
    if (best) this.mark(best.left, best.top, best.left + size - 1, best.top + size - 1, 'r');
    return best;
  }
  nearest(kind, from) {
    let best = null, d = Infinity;
    this.cells.forEach((row, j) => row.forEach((k, i) => { if (k !== kind) return; const q = Math.hypot(this.x0 + i - from.x, this.y0 + j - from.y); if (q < d) { d = q; best = { x: this.x0 + i, y: this.y0 + j, distance: Math.round(q) }; } }));
    return best;
  }
}

// Who fights whom: same team is a friend, everybody else is not. Team 0 stands alone.
const hostile = s => { const me = s.players.find(p => p.slot === s.ownSlot); return s.players.filter(p => p.slot !== s.ownSlot && !(p.team > 0 && p.team === me.team)); };
// Our keep and the hostile keep to deal with next: the one we already chose while its lord lives, otherwise the nearest.
function home(s, chosen) {
  const k = s.buildings.find(b => b.id === s.players.find(p => p.slot === s.ownSlot).keepId), c = { x: (k.x + k.x2) >> 1, y: (k.y + k.y2) >> 1 };
  const foes = hostile(s).map(p => { const b = s.buildings.find(q => q.id === p.keepId); return b && { slot: p.slot, x: (b.x + b.x2) >> 1, y: (b.y + b.y2) >> 1, lord: p.lord }; }).filter(Boolean).sort((p, q) => Math.hypot(p.x - c.x, p.y - c.y) - Math.hypot(q.x - c.x, q.y - c.y)), target = foes.find(f => f.slot === chosen) ?? foes[0];
  return { keep: k, centre: c, enemy: target ?? c, foes, target: target?.slot };
}

// A square ring around the keep, stockpile and campground: walls, a tower on each corner, a gate on the side away from the enemy.
function castle(grid, s, options = {}) {
  let best = null;
  for (let margin = 5; margin <= 16; margin++) { const c = ring(grid, s, { ...options, margin }); if (!best || c.blockedTiles < best.blockedTiles) best = c; if (!c.blockedTiles) break; }
  return best;
}
function ring(grid, s, { gate = null, tower = null, wall = 25, margin, moat = true }) {
  const { centre, enemy } = home(s), core = bridge.own(s).filter(b => Math.hypot(b.x - centre.x, b.y - centre.y) < 26 && /KEEP|CAMPGROUND|GOODS_YARD|ARMOURY|GRANARY/.test(b.type));
  let x1 = Math.min(...core.map(b => b.x)) - margin, y1 = Math.min(...core.map(b => b.y)) - margin, x2 = Math.max(...core.map(b => b.x2)) + margin, y2 = Math.max(...core.map(b => b.y2)) + margin;
  const dx = enemy.x - centre.x, dy = enemy.y - centre.y, side = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'W' : 'E') : dy > 0 ? 'N' : 'S';
  const orders = [], towerSize = tower ? sizeOf(tower) : 0, gateSize = gate ? sizeOf(gate) : 0, half = gateSize >> 1, mx = (x1 + x2) >> 1, my = (y1 + y2) >> 1;
  const gateAt = side === 'W' ? { x: x1, y: my } : side === 'E' ? { x: x2, y: my } : side === 'N' ? { x: mx, y: y1 } : { x: mx, y: y2 };
  if (tower) for (const [x, y] of [[x1, y1], [x2, y1], [x1, y2], [x2, y2]]) orders.push(['build', tower.id, x, y]);
  if (gate) orders.push(['build', gate.id, gateAt.x, gateAt.y]);
  const walls = [], run = (ax, ay, bx, by) => { if (ax <= bx && ay <= by) walls.push(['line', wall, ax, ay, bx, by]); }, t = towerSize >> 1;
  for (const y of [y1, y2]) { const here = side === (y === y1 ? 'N' : 'S'); if (here) { run(x1 + t + 1, y, gateAt.x - half - 1, y); run(gateAt.x + half + 1, y, x2 - t - 1, y); } else run(x1 + t + 1, y, x2 - t - 1, y); }
  for (const x of [x1, x2]) { const here = side === (x === x1 ? 'W' : 'E'); if (here) { run(x, y1 + t + 1, x, gateAt.y - half - 1); run(x, gateAt.y + half + 1, x, y2 - t - 1); } else run(x, y1 + t + 1, x, y2 - t - 1); }
  const m = Math.max(3, t + 2), ditch = [], dig = (n, ...l) => { if (n !== side) ditch.push(['line', 106, ...l]); };
  if (moat) { dig('N', x1 - m, y1 - m, x2 + m, y1 - m); dig('S', x1 - m, y2 + m, x2 + m, y2 + m); dig('W', x1 - m, y1 - m, x1 - m, y2 + m); dig('E', x2 + m, y1 - m, x2 + m, y2 + m); }
  const blocked = []; for (const [, id, x, y] of orders) { const size = id === tower?.id ? towerSize : gateSize; for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) if (!'.O'.includes(grid.at(x - (size >> 1) + i, y - (size >> 1) + j))) blocked.push([x, y]); }
  for (const [, , ax, ay, bx, by] of walls) for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) if (!'.OWCL'.includes(grid.at(x, y))) blocked.push([x, y]);
  return { box: { x1, y1, x2, y2 }, gateSide: side, gateAt, structures: orders, walls, moat: ditch, blockedTiles: blocked.length };
}
module.exports = { Grid, home, hostile, castle, DEPOSIT };
