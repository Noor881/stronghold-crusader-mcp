'use strict';
// Castles planned on live ground. Shapes follow what the strongest lords build: cut corners with a tower at every angle,
// a fortified passage before the main gate, traps where attackers must walk, and small forts at the mines and fields.
// Measured in the game: thick walls work, battlements go outside the outer row, stairs run from the wall inward.
const { home } = require('./planner.cjs'), bridge = require('./bridge-client.cjs'), { sizeOf } = require('./sites.cjs');
const THICK = 3, SIDES = ['N', 'E', 'S', 'W'], OUT = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] }, BARBICAN = 14;
const DEFAULT = { reach: [13, 24], thick: 3, corner: 'TOWER5', middle: 'TOWER4', spacing: 26, cut: 10, barbican: true, ditch: [-7], traps: 1 };

// Tile on a side of a box: along = position on the side, row = distance inward from the outer face (negative is outside).
const tile = (b, side, along, row) => side === 'N' ? [along, b.y1 + row] : side === 'S' ? [along, b.y2 - row] : side === 'W' ? [b.x1 + row, along] : [b.x2 - row, along];
const span = (b, side) => side === 'N' || side === 'S' ? [b.x1, b.x2] : [b.y1, b.y2];
const line = (piece, a, b) => ['line', piece, Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
const CORNERS = b => [[b.x1, b.y1, 1, 1], [b.x2, b.y1, -1, 1], [b.x1, b.y2, 1, -1], [b.x2, b.y2, -1, -1]]; // x, y, and the direction to the inside
const turned = side => /[WE]/.test(side);

function ring(box, o) {
  const T = o.thick ?? THICK, cut = box.cut || 0, grid = o.grid, bad = (x, y) => !!grid && '#~SIT'.includes(grid.at(x, y));
  const works = [], covers = (x, y) => works.some(w => x >= w.left && x < w.left + w.size && y >= w.top && y < w.top + w.size);
  const put = (m, x, y, role) => {
    if (!m) return false; const size = sizeOf(m), left = x - (size >> 1), top = y - (size >> 1);
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) if (bad(left + i, top + j)) return false;
    if (works.some(w => left <= w.left + w.size && w.left <= left + size && top <= w.top + w.size && w.top <= top + size)) return false;
    works.push({ role, size, left, top, x, y, stone: m.cost?.stone ?? 0, orders: [['build', m.id, x, y]] }); return true;
  };
  const walls = [], teeth = [], stairs = [], posts = [], [a0, a1] = span(box, o.gateSide), gateAt = Math.round((a0 + a1) / 2) + (o.gateShift || 0), g = tile(box, o.gateSide, gateAt, 0);
  put(o.gate, g[0], g[1], 'gate'); const gates = [{ side: o.gateSide, x: g[0], y: g[1] }];
  for (const q of o.more ?? (o.second?.gate ? [o.second] : [])) { const [s0, s1] = span(box, q.side), p = tile(box, q.side, Math.round((s0 + s1) / 2), 0); if (put(q.gate, p[0], p[1], 'gate')) gates.push({ side: q.side, x: p[0], y: p[1] }); } // a second gate shortens the walk to the fields and mines
  if (cut) for (const [x, y, dx, dy] of CORNERS(box)) { put(o.corner, x + dx * cut, y, 'tower'); put(o.corner, x, y + dy * cut, 'tower'); } else for (const [x, y] of CORNERS(box)) put(o.corner, x, y, 'tower');
  if (o.flank && o.gate) for (const d of [-1, 1]) { const p = tile(box, o.gateSide, gateAt + d * ((sizeOf(o.gate) >> 1) + (sizeOf(o.flank) >> 1) + 3), 0); put(o.flank, p[0], p[1], 'tower'); }
  if (o.middle) for (const side of SIDES) { const [s0, s1] = span(box, side).map((v, i) => v + (i ? -cut : cut)), n = Math.floor((s1 - s0) / o.spacing); for (let i = 1; i <= n; i++) { const p = tile(box, side, Math.round(s0 + (s1 - s0) * i / (n + 1)), 0); put(o.middle, p[0], p[1], 'tower'); } }
  // The fortified passage: a front gate with two towers, side walls back to the main gate, and stairs from the courtyard.
  if (o.barbican && o.flank && o.gate) {
    const at = (along, row) => tile(box, o.gateSide, gateAt + along, row), front = at(0, -BARBICAN), half = (sizeOf(o.gate) >> 1) + (sizeOf(o.flank) >> 1) + 3;
    if (put(o.gate, front[0], front[1], 'gate')) {
      gates.push({ side: o.gateSide, x: front[0], y: front[1], front: true }); works.at(-1).front = true;
      for (const d of [-1, 1]) {
        const p = at(d * half, -BARBICAN); if (put(o.flank, p[0], p[1], 'tower')) works.at(-1).front = true;
        for (const row of [0, 1]) walls.push({ role: 'wall', side: 'front', row, cost: 3, orders: [line(25, at(d * 4, row - BARBICAN), at(d * (half - 3), row - BARBICAN))] });
        for (const w of [0, 1]) walls.push({ role: 'wall', side: 'front', row: w, cost: 6, orders: [line(25, at(d * (half - w), 3 - BARBICAN), at(d * (half - w), -3))] });
        teeth.push({ role: 'battlement', side: 'front', orders: [line(26, at(d * (half + 1), 3 - BARBICAN), at(d * (half + 1), -3))] });
      }
      const from = at(half - 2, -8), to = at(3, -8); stairs.push({ role: 'stairs', side: 'front', flip: from[0] > to[0] || from[1] > to[1], orders: [line(27, from, to)] });
    }
  }
  const runs = (side, row) => { const [s0, s1] = span(box, side), trim = cut || Math.max(0, row), r = []; let from = null; for (let i = s0 + trim; i <= s1 - trim + 1; i++) { const p = i <= s1 - trim && !covers(...tile(box, side, i, row)) && !bad(...tile(box, side, i, row)); if (p && from === null) from = i; if (!p && from !== null) { r.push([from, i - 1]); from = null; } } return r; };
  for (const side of SIDES) {
    for (let row = 0; row < T; row++) for (const [p, q] of runs(side, row)) walls.push({ role: 'wall', side, row, orders: [line(25, tile(box, side, p, row), tile(box, side, q, row))] });
    for (const [p, q] of runs(side, -1)) if (q > p) teeth.push({ role: 'battlement', side, orders: [line(26, tile(box, side, p, -1), tile(box, side, q, -1))] });
    const long = runs(side, T - 1).sort((p, q) => q[1] - q[0] - p[1] + p[0]);
    for (const [p, q] of long.slice(0, 3)) { if (q - p < 6) continue; const at = Math.round((p + q) / 2), [x, y] = tile(box, side, at + 2, 1); stairs.push({ role: 'stairs', side, flip: /[ES]/.test(side), orders: [line(27, tile(box, side, at, T), tile(box, side, at, T + 4))] }); posts.push({ side, x, y }); }
  }
  // Cut corners: one short run per step, each overlapping the next so nobody slips through and the wall walk stays whole.
  if (cut) for (const [x, y, dx, dy] of CORNERS(box)) for (let k = 1; k < cut; k++) {
    const px = x + dx * (cut - k), py = y + dy * k; let run = []; const flush = () => { if (run.length) walls.push({ role: 'wall', side: 'cut', cost: 2, orders: [line(25, [run[0], py], [run.at(-1), py])] }); run = []; };
    for (let i = 0; i <= T; i++) { const q = px + dx * i; if (covers(q, py) || bad(q, py)) flush(); else run.push(q); } flush();
    if (!covers(px - dx, py) && !bad(px - dx, py)) teeth.push({ role: 'battlement', side: 'cut', cost: 1, orders: [line(26, [px - dx, py], [px - dx, py])] });
  }
  // The garrison lives on gatehouses and towers, as in every castle the game's own lords build; plain wall comes last.
  const decks = works.filter(w => w.size >= 5).map(w => ({ on: w.role, front: w.front, x: w.left + 2, y: w.top + 2, left: w.left, top: w.top, size: w.size }));
  return { box, gateSide: o.gateSide, gate: { x: g[0], y: g[1] }, gates, decks, works, walls, teeth, stairs, posts };
}

// The Desert Rose: a wall whose distance from the centre swings in and out, forming petals. Round towers crown the petals,
// gates lie in the hollows between them, where two petals shoot at whoever stands there. With swing 0 it is a round keep.
const wave = (b, a) => { const c = Math.cos(b.n * a); return b.wave === 'star' ? 1 - 2 * Math.acos(Math.max(-1, Math.min(1, c))) / Math.PI : c; }; // round petals, or the straight edges of a star
const rimAt = (b, a) => {
  if (!b.points) return b.R - b.A * wave(b, a); const d = ((a * 180 / Math.PI) % 360 + 360) % 360, P = b.points; let i = P.findIndex(p => p[0] > d); if (i < 0) i = 0; const q = P[i], p = P[(i + P.length - 1) % P.length], from = p[0] > q[0] ? (d >= p[0] ? p[0] : p[0] - 360) : p[0], to = p[0] > q[0] && d >= p[0] ? q[0] + 360 : q[0];
  const A = from * Math.PI / 180, B = to * Math.PI / 180, x1 = Math.cos(A) * p[1], y1 = Math.sin(A) * p[1], x2 = Math.cos(B) * q[1], y2 = Math.sin(B) * q[1], ux = Math.cos(a), uy = Math.sin(a), k = ux * (y2 - y1) - uy * (x2 - x1); return Math.abs(k) < 1e-9 ? p[1] : (x1 * (y2 - y1) - y1 * (x2 - x1)) / k; // where the ray meets the edge
}, rim = (b, x, y) => rimAt(b, Math.atan2(y - b.cy, x - b.cx));
const shapeBox = (cx, cy, points) => { const r = Math.ceil(Math.max(...points.map(p => p[1]))) + 1; return { cx, cy, R: r, A: 0, n: 1, points, x1: cx - r, y1: cy - r, x2: cx + r, y2: cy + r }; };
const roseBox = (cx, cy, R, A, n, wave) => ({ cx, cy, R, A, n, ...(wave ? { wave } : {}), x1: Math.floor(cx - R - A), y1: Math.floor(cy - R - A), x2: Math.ceil(cx + R + A), y2: Math.ceil(cy + R + A) });
function rose(box, o) {
  const { cx, cy } = box, T = box.points ? 4.2 : 3.3, key = (x, y) => x + ',' + y, un = k => k.split(',').map(Number), wall = new Set(), works = [], covers = (x, y) => works.some(w => x >= w.left && x < w.left + w.size && y >= w.top && y < w.top + w.size);
  const put = (m, x, y, role) => { const size = sizeOf(m), left = Math.round(x) - (size >> 1), top = Math.round(y) - (size >> 1); if (works.some(w => left <= w.left + w.size && w.left <= left + size && top <= w.top + w.size && w.top <= top + size)) return false; works.push({ role, size, left, top, x: Math.round(x), y: Math.round(y), stone: m.cost?.stone ?? 0, orders: [['build', m.id, Math.round(x), Math.round(y)]] }); return true; };
  for (let y = box.y1 - 1; y <= box.y2 + 1; y++) for (let x = box.x1 - 1; x <= box.x2 + 1; x++) { const d = Math.hypot(x - cx, y - cy), r = rim(box, x, y); if (d < r && d >= r - T) wall.add(key(x, y)); }
  const gates = [], breaks = []; // the hollows lie north, east, south and west
  for (const side of ['N', 'E', 'S', 'W']) {
    const [ox, oy] = OUT[side], m = o.gate(side), half = sizeOf(m) >> 1, mid = Math.round(rimAt(box, Math.atan2(oy, ox)) - 2), x = cx + ox * mid, y = cy + oy * mid; put(m, x, y, 'gate'); gates.push({ side, x, y }); breaks.push(Math.atan2(oy, ox));
    const across = o.flank ? half + (sizeOf(o.flank) >> 1) + 3 : half + 3; for (let i = -across; i <= across; i++) for (let row = -1; row <= 1; row++) wall.add(key(x + (ox ? row : i), y + (ox ? i : row)));
    for (const d of [-1, 1]) for (let w = 0; w < 3; w++) { for (const way of [1, -1]) { const legs = []; let met = false; for (let q = 0; q <= 26; q++) { const k = q * way; const u = x + (ox ? ox * k : d * (across - w)), v = y + (ox ? d * (across - w) : oy * k); if (q > 1 && wall.has(key(u, v))) { met = true; break; } legs.push(key(u, v)); } if (met) for (const q of legs) wall.add(q); } }
    if (o.flank) for (const d of [-1, 1]) put(o.flank, x + (ox ? ox * 1 : d * across), y + (ox ? d * across : oy * 1), 'tower');
  }
  for (const [list, m, back] of [[o.tips ?? [], o.tip, 1], [o.hollows ?? [], o.hollow, 1]]) for (const a of list) { const r = rimAt(box, a) - back; if (put(m, cx + Math.cos(a) * r, cy + Math.sin(a) * r, 'tower')) breaks.push(a); }
  for (const k of [...wall]) if (covers(...un(k))) wall.delete(k);
  const runs = set => { const left = new Set(set), out = []; while (left.size) { let best = null; for (const k of left) { const [x, y] = un(k); for (const [i, j] of [[1, 0], [0, 1]]) { if (left.has(key(x - i, y - j))) continue; let n = 1; while (left.has(key(x + i * n, y + j * n))) n++; if (!best || n > best.n) best = { x, y, i, j, n }; } } for (let k = 0; k < best.n; k++) left.delete(key(best.x + best.i * k, best.y + best.j * k)); out.push([best.x, best.y, best.x + best.i * (best.n - 1), best.y + best.j * (best.n - 1), best.n]); } return out; };
  const walls = runs(wall).map(([x1, y1, x2, y2, n]) => ({ role: 'wall', side: 'rose', cost: Math.ceil(n / 2), orders: [['line', 25, x1, y1, x2, y2]] }));
  const edge = new Set(); for (const k of wall) { const [x, y] = un(k); for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const u = x + i, v = y + j; if (!wall.has(key(u, v)) && !covers(u, v) && Math.hypot(u - cx, v - cy) >= rim(box, u, v)) edge.add(key(u, v)); } }
  const teeth = runs(edge).filter(q => q[4] > 1).map(([x1, y1, x2, y2, n]) => ({ role: 'battlement', side: 'rose', cost: Math.ceil(n / 2), orders: [['line', 26, x1, y1, x2, y2]] }));
  // One staircase and one post for every stretch of wall between two towers or gates.
  const stairs = [], posts = [], turn = Math.PI * 2, at = breaks.map(a => (a + turn) % turn).sort((p, q) => p - q);
  at.forEach((a, i) => { const next = at[(i + 1) % at.length] + (i + 1 === at.length ? turn : 0); for (const f of [.5, .42, .58, .34, .66, .28, .72]) {
    const v = a + (next - a) * f, c = Math.cos(v), s = Math.sin(v), dx = Math.abs(c) >= Math.abs(s) ? -Math.sign(c) : 0, dy = dx ? 0 : -Math.sign(s); let x = 0, y = Math.round(cy + s * (rimAt(box, v) - T - 14)); if (dx) y = Math.round(cy + s * (rimAt(box, v) - 2)); else x = Math.round(cx + c * (rimAt(box, v) - 2)); if (dx) x = Math.round(cx + c * (rimAt(box, v) - 2)); else y = Math.round(cy + s * (rimAt(box, v) - 2));
    while (wall.has(key(x, y))) { x += dx; y += dy; } if (!wall.has(key(x - dx, y - dy))) continue; const steps = [0, 1, 2, 3, 4].map(k => [x + dx * k, y + dy * k]); if (steps.some(([u, w]) => wall.has(key(u, w)) || covers(u, w))) continue;
    const from = steps[0], to = steps[4]; stairs.push({ role: 'stairs', side: 'rose', flip: from[0] > to[0] || from[1] > to[1], orders: [line(27, from, to)] }); posts.push({ side: 'rose', x: x - dx * 2, y: y - dy * 2 }); break; } });
  const decks = works.map(w => ({ on: w.role, x: w.left + 2, y: w.top + 2, left: w.left, top: w.top, size: w.size }));
  return { box, gateSide: 'N', gate: { x: gates[0].x, y: gates[0].y }, gates, decks, works, walls, teeth, stairs, posts: [...decks, ...posts], breaks: at.length };
}

function blocked(grid, box, from, to, sides = SIDES) {
  let n = 0; for (const side of sides) { const [a, b] = span(box, side); for (let row = from; row <= to; row++) for (let i = a - 2; i <= b + 2; i++) if (!'.O'.includes(grid.at(...tile(box, side, i, row)))) n++; } return n;
}

function plan(grid, s, style = DEFAULT) {
  style = { ...DEFAULT, ...style }; const [least, most] = style.reach, start = Math.min(most, Math.max(least, 15));
  const { centre: c, enemy: e } = home(s), pick = n => s.buildable.find(m => m.name === n), core = bridge.own(s).filter(b => Math.hypot(b.x - c.x, b.y - c.y) < 24 && /KEEP|CAMPGROUND|GOODS_YARD/.test(b.type));
  const base = { x1: Math.min(...core.map(b => b.x)), y1: Math.min(...core.map(b => b.y)), x2: Math.max(...core.map(b => b.x2)), y2: Math.max(...core.map(b => b.y2)) }, grow = (b, w, n, e2, s2) => ({ x1: b.x1 - w, y1: b.y1 - n, x2: b.x2 + e2, y2: b.y2 + s2 });
  let inner = null, best = Infinity; for (let m = 13; m >= 9; m--) { const b = grow(base, m, m, m, m), n = blocked(grid, b, -1, 2); if (n < best) { best = n; inner = b; } } // room for stores, granary, mills and ovens beside the keep
  // Push every side of the outer wall out as far as the ground allows, one side at a time.
  const d = { W: start, N: start, E: start, S: start }, box = () => ({ ...grow(inner, d.W, d.N, d.E, d.S), cut: style.cut });
  for (let pass = 0; pass < 2; pass++) for (const side of SIDES) { let top = Infinity, keep = d[side]; for (let k = most; k >= least; k--) { d[side] = k; const n = blocked(grid, box(), -4, 3, [side]); if (n < top) { top = n; keep = k; } if (!n) break; } d[side] = keep; }
  const dx = e.x - c.x, dy = e.y - c.y, away = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'W' : 'E') : dy > 0 ? 'N' : 'S', outerBox = box();
  // The outer gate is a quarter turn away from the inner one, on the flank with the shorter walk to the farms.
  const flanks = /[WE]/.test(away) ? ['N', 'S'] : ['W', 'E'], mid = side => { const [a, b] = span(outerBox, side); return tile(outerBox, side, (a + b) / 2, 0); }, food = grid.nearest('O', c), walk = p => food ? Math.hypot(mid(p)[0] - food.x, mid(p)[1] - food.y) : -Math.hypot(mid(p)[0] - e.x, mid(p)[1] - e.y);
  const outerGate = flanks.sort((p, q) => walk(p) + blocked(grid, outerBox, -20, -5, [p]) - walk(q) - blocked(grid, outerBox, -20, -5, [q]))[0];
  // The game's own 200 castles: A gates sit in walls running left-right (239 of 239), B gates in walls running up-down (129 of 131).
  const small = side => pick(turned(side) ? 'GATE_STONE1B' : 'GATE_STONE1A'), big = side => pick(turned(side) ? 'GATE_STONE2B' : 'GATE_STONE2A'), square = pick('TOWER4'), light = pick('TOWER3'), corner = pick(style.corner) ?? square, middle = pick(style.middle) ?? square ?? light;
  const front = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'E' : 'W') : dy > 0 ? 'S' : 'N', mines = ['S', 'I', 'T'].map(k => grid.nearest(k, c)).filter(Boolean), haul = side => mines.reduce((t, m) => t + Math.hypot(mid(side)[0] - m.x, mid(side)[1] - m.y), 0);
  const back = SIDES.filter(q => q !== outerGate && q !== front).sort((p, q) => haul(p) + blocked(grid, outerBox, -12, -1, [p]) - haul(q) - blocked(grid, outerBox, -12, -1, [q]))[0];
  // Slide the main gate along its side to clear ground for the passage in front of it.
  const [g0, g1] = span(outerBox, outerGate), centre = Math.round((g0 + g1) / 2), room = shift => { let n = 0; for (let row = -BARBICAN - 5; row <= -4; row++) for (let i = -12; i <= 12; i++) if (!'.O'.includes(grid.at(...tile(outerBox, outerGate, centre + shift + i, row)))) n++; return n; };
  const reach = Math.max(0, ((g1 - g0) >> 1) - style.cut - 15), shift = [0, 4, -4, 8, -8, 12, -12].filter(v => Math.abs(v) <= reach).map(v => [v, room(v)]).sort((p, q) => p[1] - q[1] || Math.abs(p[0]) - Math.abs(q[0]))[0] ?? [0, 1];
  const a = ring(inner, { grid, gateSide: away, gate: small(away) ?? big(away), second: { side: outerGate, gate: small(outerGate) }, corner: square ?? light, spacing: 999 });
  const b = ring(outerBox, { grid, gateSide: outerGate, gateShift: shift[0], gate: big(outerGate) ?? small(outerGate), second: { side: back, gate: small(back) }, thick: style.thick, corner, flank: light, middle, spacing: style.spacing, barbican: style.barbican && shift[1] === 0 });
  const passage = b.gates.some(q => q.front), open = passage ? 13 : 9, along = q => turned(q.side) ? q.y : q.x, moat = [], traps = [], free = (x, y) => '.O'.includes(grid.at(x, y)), cut = style.cut;
  for (const row of style.ditch) {
    for (const side of SIDES) { const [s0, s1] = span(outerBox, side), k = cut ? cut - 4 : row, door = b.gates.find(q => q.side === side && !q.front), at = door && along(door), wide = side === outerGate ? open : 7, parts = door ? [[s0 + k, at - wide], [at + wide, s1 - k]] : [[s0 + k, s1 - k]]; for (const [p, q] of parts) for (let i = p; i < q; i += 14) if ([i, Math.min(q, i + 13)].every(z => grid.at(...tile(outerBox, side, z, row)) !== '#')) moat.push({ role: 'moat', side, orders: [line(106, tile(outerBox, side, i, row), tile(outerBox, side, Math.min(q, i + 13), row))] }); }
    if (cut) for (const [x, y, px, py] of CORNERS(outerBox)) for (let k = row; k <= cut - 4; k++) { const a0 = x + px * (cut - 4 + row - k), y0 = y + py * k; if (free(a0, y0) && free(a0 + px, y0)) moat.push({ role: 'moat', side: 'cut', orders: [line(106, [a0, y0], [a0 + px, y0])] }); }
  }
  // Pits before the gate and around the towers that face the enemy, as the Wolf lays them: attackers go where the gate and the ladders are.
  const main = along(b.gates[0]), lead = passage ? -BARBICAN : 0;
  for (const lateral of [-13, -10, -7, 7, 10, 13]) for (const far of style.traps > 1 ? [-12, -15, -18, -21] : [-12, -15, -18]) { const p = tile(outerBox, outerGate, main + lateral + (far === -15 ? 1 : 0), far + (passage ? -8 : 0)); if (free(...p)) traps.push({ role: 'pit', orders: [['build', 98, ...p]] }); }
  const facing = p => Math.hypot(p.x - e.x, p.y - e.y); for (const w of b.decks.filter(q => q.on === 'tower').sort((p, q) => facing(p) - facing(q)).slice(0, 3 + 2 * style.traps)) for (let i = -2; i < w.size + 2; i += 3) for (const p of [[w.left + i, w.top - 3], [w.left + i, w.top + w.size + 2], [w.left - 3, w.top + i], [w.left + w.size + 2, w.top + i]]) if (free(...p) && !inside(outerBox, { x: p[0], y: p[1] }, -3)) traps.push({ role: 'pit', orders: [['build', 98, ...p]] });
  for (const lateral of [-1, 1]) traps.push({ role: 'pitch', orders: [line(99, tile(outerBox, outerGate, main + lateral * 6, -22 + lead), tile(outerBox, outerGate, main + lateral * 14, -22 + lead))] });
  for (const r of [a, b]) { r.decks.sort((p, q) => (q.on === 'gate') - (p.on === 'gate') || facing(p) - facing(q)); r.posts = [...r.decks, ...r.posts.sort((p, q) => facing(p) - facing(q))]; } // gates first, then the towers that face the enemy
  return { inner: a, outer: b, moat, traps, outposts: [], style: style.name, passage, blocked: { inner: best, outer: blocked(grid, outerBox, -1, 2) } };
}

// A small fort for a mine or a field: one tower, a piece of wall to climb it from, and stairs (built live at 75 tiles from the keep; 177 was refused).
// Measured: the game takes castle pieces up to about 67 tiles east-west and north-south of the keep, and refuses them at 71.
const LIMIT = 66;
function outpost(grid, s, near, away, keep) {
  const m = s.buildable.find(b => b.name === 'TOWER3'); if (!m) return null; const l = Math.max(1, Math.hypot(near.x - away.x, near.y - away.y)), hold = (v, k) => keep ? Math.max(k - LIMIT, Math.min(k + LIMIT, v)) : v, aim = { x: hold(Math.round(near.x + (away.x - near.x) / l * 9), keep?.x), y: hold(Math.round(near.y + (away.y - near.y) / l * 9), keep?.y) };
  const q = grid.take('OUTPOST', 13, aim, 26, 1, (x, y) => !keep || Math.max(Math.abs(x + 5 - keep.x), Math.abs(y + 5 - keep.y)) <= LIMIT); if (!q || Math.hypot(q.x - near.x, q.y - near.y) > 48) return null; const x = q.x, y = q.y - 1, left = x - 2, top = y - 4;
  return { x, y, guards: near, deck: { on: 'tower', x, y: y - 2, left, top, size: 5 }, works: [{ role: 'tower', size: 5, left, top, x, y: y - 2, stone: m.cost?.stone ?? 0, orders: [['build', m.id, x, y - 2]] }], walls: [1, 2].map(k => ({ role: 'wall', side: 'N', cost: 3, orders: [['line', 25, x - 2, y + k, x + 2, y + k]] })), stairs: [{ role: 'stairs', side: 'N', flip: false, orders: [['line', 27, x, y + 3, x, y + 7]] }], teeth: [] };
}

// Keep the wall lines, stairs, moat and gate roads free of houses. Every tile more is ground the town cannot use.
function reserve(grid, f) {
  for (const q of f.inner?.keepFree || []) if ('.O'.includes(grid.at(q[0], q[1]))) grid.mark(q[0], q[1], q[0], q[1], 'r');
  const hold = (x, y) => { if ('.O'.includes(grid.at(x, y))) grid.mark(x, y, x, y, 'r'); };
  const strip = (box, from, to) => { for (const side of SIDES) { const [a, b] = span(box, side), pad = Math.max(0, -from); for (let row = from; row <= to; row++) for (let i = a - pad; i <= b + pad; i++) hold(...tile(box, side, i, row)); }
    if (box.cut) for (let y = box.y1; y <= box.y2; y++) for (let x = box.x1; x <= box.x2; x++) if (Math.min(x - box.x1, box.x2 - x) + Math.min(y - box.y1, box.y2 - y) <= box.cut + to + 1) hold(x, y); };
  for (const [b, out] of [[f.inner.box, 2], [f.outer.box, 4]]) if (b.R) { for (let y = b.y1 - out; y <= b.y2 + out; y++) for (let x = b.x1 - out; x <= b.x2 + out; x++) { const d = Math.hypot(x - b.cx, y - b.cy), r = rim(b, x, y); if (d < r + out && d >= r - 4.5) hold(x, y); } } else if (b.thin) strip(b, -1, 1); else strip(b, b === f.inner.box ? -2 : -9, THICK);
  for (const r of [f.inner, f.outer]) for (const w of r.works) for (let y = w.top - 1; y <= w.top + w.size; y++) for (let x = w.left - 1; x <= w.left + w.size; x++) hold(x, y);
  if (f.passage) for (let row = -BARBICAN - 3; row <= 0; row++) for (let i = -12; i <= 12; i++) hold(...tile(f.outer.box, f.outer.gateSide, (turned(f.outer.gateSide) ? f.outer.gate.y : f.outer.gate.x) + i, row));
  for (const o of f.outposts || []) for (let y = o.y - 5; y <= o.y + 8; y++) for (let x = o.x - 4; x <= o.x + 4; x++) hold(x, y);
  for (const r of [f.inner, f.outer]) { for (const q of r.stairs) { const [, , x1, y1, x2, y2] = q.orders[0]; for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) hold(x, y); } for (const d of r.gates) { const [ox, oy] = OUT[d.side]; for (let k = -7; k <= 7; k++) for (let w = -2; w <= 2; w++) hold(d.x + ox * k + (ox ? 0 : w), d.y + oy * k + (oy ? 0 : w)); } }
}
// The stockade of a poor lord: one closed line of high wall around keep, stores, workshops and barracks. One stone builds two tiles.
// Eight sides cost no more than four. Two small gates look towards the quarry and the woods; archers stand on the keep and over the gates.
function stockade(grid, s, keep, enemy, W = 38, H = 36, cut = 8) {
  const pick = n => s.buildable.find(m => m.name === n), bad = (x, y) => !'.OBrp'.includes(grid.at(x, y)), core = { x1: keep.x - 3, y1: keep.y - 3, x2: keep.x + 19, y2: keep.y + 17 };
  const cells = b => { const out = []; for (let x = b.x1; x <= b.x2; x++) for (let y = b.y1; y <= b.y2; y++) { const u = Math.min(x - b.x1, b.x2 - x), v = Math.min(y - b.y1, b.y2 - y); if (u === 0 && v >= cut || v === 0 && u >= cut || u + v === cut || u + v === cut + 1 && u && v) out.push([x, y]); } return out; };
  let box = null, low = Infinity; for (let x1 = core.x2 - W + 1; x1 <= core.x1; x1 += 2) for (let y1 = core.y2 - H + 1; y1 <= core.y1; y1 += 2) { const b = { x1, y1, x2: x1 + W - 1, y2: y1 + H - 1, cut, thin: true }; let n = 0; for (const [x, y] of cells(b)) if (bad(x, y)) n += '#~'.includes(grid.at(x, y)) ? 1 : 3; n += (Math.abs((b.x1 + b.x2) / 2 - keep.x - 8) + Math.abs((b.y1 + b.y2) / 2 - keep.y - 6)) * .15; if (n < low) { low = n; box = b; } }
  const mid = { x: (box.x1 + box.x2) / 2, y: (box.y1 + box.y2) / 2 }, works = [], gates = [], roads = ['S', 'T', 'O', 'I'].map(k => grid.nearest(k, mid)).filter(Boolean);
  const door = (side, p) => { if (gates.length > 1 || gates.some(g => g.side === side)) return; const m = pick(turned(side) ? 'GATE_STONE1B' : 'GATE_STONE1A'); if (!m) return; const z = sizeOf(m), h = z >> 1, [a, b] = span(box, side), lo = a + cut + h + 2, hi = b - cut - h - 2, aim = Math.max(lo, Math.min(hi, turned(side) ? p.y : p.x));
    const at = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).sort((q, r) => Math.abs(q - aim) - Math.abs(r - aim)).find(q => { const [x, y] = tile(box, side, q, 0), [ox, oy] = OUT[side]; for (let j = -h - 1; j <= h + 1; j++) for (let i = -h - 1; i <= h + 1; i++) if (!'.Or'.includes(grid.at(x + i, y + j))) return false; for (let k = h; k < h + 6; k++) if ('#~'.includes(grid.at(x + ox * k, y + oy * k))) return false; return true; }); if (at === undefined) return;
    const [x, y] = tile(box, side, at, 0); works.push({ role: 'gate', size: z, left: x - h, top: y - h, x, y, stone: m.cost?.stone ?? 10, orders: [['build', m.id, x, y]] }); gates.push({ side, x, y }); };
  for (const p of roads) { const dx = p.x - mid.x, dy = p.y - mid.y; door(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'E' : 'W') : dy > 0 ? 'S' : 'N', p); } for (const side of SIDES) door(side, mid);
  const covered = (x, y) => works.some(w => x >= w.left && x < w.left + w.size && y >= w.top && y < w.top + w.size), left = new Set(cells(box).filter(([x, y]) => !bad(x, y) && !covered(x, y)).map(q => q.join())), walls = [];
  while (left.size) { let best = null; for (const k of left) { const [x, y] = k.split(',').map(Number); for (const [i, j] of [[1, 0], [0, 1]]) { if (left.has([x - i, y - j].join())) continue; let n = 1; while (n < 12 && left.has([x + i * n, y + j * n].join())) n++; if (!best || n > best.n) best = { x, y, i, j, n }; } } for (let k = 0; k < best.n; k++) left.delete([best.x + best.i * k, best.y + best.j * k].join()); walls.push({ role: 'wall', side: 'stockade', cost: Math.ceil(best.n / 2), orders: [['line', 25, best.x, best.y, best.x + best.i * (best.n - 1), best.y + best.j * (best.n - 1)]] }); }
  if (enemy) walls.sort((p, q) => Math.hypot(p.orders[0][2] - enemy.x, p.orders[0][3] - enemy.y) - Math.hypot(q.orders[0][2] - enemy.x, q.orders[0][3] - enemy.y));
  const decks = works.map(w => ({ on: 'gate', x: w.left + (w.size >> 1), y: w.top + (w.size >> 1), left: w.left, top: w.top, size: w.size }));
  return { box, gateSide: gates[0]?.side ?? 'N', gate: gates[0] ? { x: gates[0].x, y: gates[0].y } : { x: Math.round(mid.x), y: box.y1 }, gates, decks, works, walls, teeth: [], stairs: [], posts: decks, stone: works.reduce((t, w) => t + w.stone, 0) + walls.reduce((t, w) => t + w.cost, 0), holes: Math.round(low) };
}
// The castle of a town that has become stable: one wall around everything that costs money, using rock and water wherever they do the work.
function townWall(grid, s, keep, enemy) {
  const own = bridge.own(s), val = own.filter(x => /FLETCH|TRADE|GRAN|ARMOURY|GOODS|BARR|STOCKADE|QUARRY|IRON|HOVEL|INN/.test(x.type) && Math.hypot(x.x - keep.x, x.y - keep.y) < 62), g = grid.clone(); for (const x of own) g.mark(x.x, x.y, x.x2, x.y2, 'B'); const pick = n => s.buildable.find(m => m.name === n); let best = null;
  for (const [W, H] of [[60, 56], [72, 64], [84, 72], [96, 80]]) for (let x1 = keep.x - W + 22; x1 <= keep.x - 6; x1 += 2) for (let y1 = keep.y - H + 22; y1 <= keep.y - 6; y1 += 2) { const x2 = x1 + W - 1, y2 = y1 + H - 1; if (Math.max(keep.x - x1, x2 - keep.x, keep.y - y1, y2 - keep.y) > 66) continue; let wall = 0, stop = 0; const cell = (x, y) => { const k = g.at(x, y); if ('~#'.includes(k)) return; if (k === 'B') stop++; else { wall++; if ('TSI'.includes(k)) stop += .3; } }; for (let x = x1; x <= x2; x++) { cell(x, y1); cell(x, y2); } for (let y = y1 + 1; y < y2; y++) { cell(x1, y); cell(x2, y); } const safe = val.filter(q => q.x > x1 + 1 && q.x2 < x2 - 1 && q.y > y1 + 1 && q.y2 < y2 - 1).length, v = safe * 3 - wall * .12 - stop * 1.2; if (!best || v > best.v) best = { v, x1, y1, x2, y2, safe, of: val.length }; }
  if (!best) return null; const box = { x1: best.x1, y1: best.y1, x2: best.x2, y2: best.y2, thin: true }, c = { x: (box.x1 + box.x2) / 2, y: (box.y1 + box.y2) / 2 }, works = [], gates = [];
  for (const side of [...SIDES].sort((p, q) => { const f = z => { const t = tile(box, z, turned(z) ? keep.y : keep.x, 0); return -Math.hypot(t[0] - enemy.x, t[1] - enemy.y); }; return f(p) - f(q); }).slice(0, 3)) { if (gates.length >= 3) break; const m = pick(turned(side) ? 'GATE_STONE1B' : 'GATE_STONE1A'); if (!m) break; const [a, b] = span(box, side), aim = turned(side) ? keep.y + 3 : keep.x + 8; const at = Array.from({ length: b - a - 16 }, (_, i) => a + 8 + i).sort((q, r) => Math.abs(q - aim) - Math.abs(r - aim)).find(q => { const [x, y] = tile(box, side, q, 0), [ox, oy] = OUT[side]; for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if (!'.O'.includes(g.at(x + i, y + j))) return false; for (let k = 3; k < 9; k++) if ('#~B'.includes(g.at(x + ox * k, y + oy * k))) return false; return true; }); if (at === undefined) continue; const [x, y] = tile(box, side, at, 0); works.push({ role: 'gate', size: 5, left: x - 2, top: y - 2, x, y, stone: m.cost?.stone ?? 10, orders: [['build', m.id, x, y]] }); gates.push({ side, x, y }); }
  const covered = (x, y) => works.some(w => x >= w.left && x < w.left + w.size && y >= w.top && y < w.top + w.size), walls = [], run = (cells) => { let part = []; const flush = () => { if (part.length) { const [p, q] = [part[0], part.at(-1)]; walls.push({ role: 'wall', side: 'town', cost: Math.ceil(part.length / 2), orders: [['line', 25, p[0], p[1], q[0], q[1]]] }); } part = []; }; for (const [x, y] of cells) { if ('~#B'.includes(g.at(x, y)) || covered(x, y)) { flush(); continue; } part.push([x, y]); if (part.length === 10) flush(); } flush(); }, xs = Array.from({ length: box.x2 - box.x1 + 1 }, (_, i) => box.x1 + i), ys = Array.from({ length: box.y2 - box.y1 - 1 }, (_, i) => box.y1 + 1 + i);
  run(xs.map(x => [x, box.y1])); run(xs.map(x => [x, box.y2])); run(ys.map(y => [box.x1, y])); run(ys.map(y => [box.x2, y])); walls.sort((p, q) => Math.hypot(p.orders[0][2] - enemy.x, p.orders[0][3] - enemy.y) - Math.hypot(q.orders[0][2] - enemy.x, q.orders[0][3] - enemy.y));
  const decks = works.map(w => ({ on: 'gate', x: w.left + 2, y: w.top + 2, left: w.left, top: w.top, size: 5 })); return { box, gateSide: gates[0]?.side ?? 'N', gate: gates[0] ? { x: gates[0].x, y: gates[0].y } : { x: Math.round(c.x), y: box.y1 }, gates, decks, works, walls, teeth: [], stairs: [], posts: decks, stone: works.length * 10 + walls.reduce((t, w) => t + w.cost, 0), protects: best.safe + ' of ' + best.of };
}
// Stairs up to the town wall and six archers beside each: the side the enemy comes from gets a post every sixteen tiles, the others every thirty.
function manWall(w, grid, enemy) {
  const b = w.box, c = { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 }, stairs = [], posts = [], gate = (x, y) => w.works.some(q => x >= q.left - 2 && x <= q.left + q.size + 1 && y >= q.top - 2 && y <= q.top + q.size + 1);
  const front = [...SIDES].sort((p, q) => { const f = z => { const t = tile(b, z, turned(z) ? c.y : c.x, 0); return Math.hypot(t[0] - enemy.x, t[1] - enemy.y); }; return f(p) - f(q); });
  front.forEach((side, n) => { const [a, z] = span(b, side), step = n === 0 ? 16 : 30, [ox, oy] = OUT[side]; for (let i = a + 9; i < z - 8; i += step) for (const j of [0, 2, -2, 4, -4, 6, -6]) { const [x, y] = tile(b, side, i + j, 0); if (gate(x, y) || !'WCB.O'.includes(grid.at(x, y))) continue; const s = [1, 2, 3, 4, 5].map(k => [x - ox * k, y - oy * k]); if (s.some(([u, v]) => !'.OZ'.includes(grid.at(u, v)) || gate(u, v))) continue; if ([-3, -2, -1, 1, 2, 3].some(k => { const t = tile(b, side, i + j + k, 0); return '#~T'.includes(grid.at(...t)); })) continue; stairs.push({ role: 'stairs', side, flip: s[0][0] > s[4][0] || s[0][1] > s[4][1], orders: [line(27, s[0], s[4])] }); posts.push({ side, x, y, wall: 1 }); break; } });
  return { stairs, posts };
}
const GOOD = { wall: 'WCZB', battlement: 'CW', stairs: 'Z', moat: 'gM', pit: 'Bp', pitch: 'p' };
// How much of one piece stands on the ground, 0 to 1.
function built(grid, piece) {
  if (piece.left !== undefined) return grid.at(piece.x, piece.y) === 'B' || grid.at(piece.left, piece.top) === 'B' ? 1 : 0;
  const o = piece.orders[0]; if (o[0] === 'build') return GOOD[piece.role].includes(grid.at(o[2], o[3])) ? 1 : 0;
  let all = 0, ok = 0; for (let y = o[3]; y <= o[5]; y++) for (let x = o[2]; x <= o[4]; x++) { all++; if (GOOD[piece.role].includes(grid.at(x, y))) ok++; } return ok / Math.max(1, all);
}
const inside = (b, p, pad = 0) => b.R ? Math.hypot(p.x - b.cx, p.y - b.cy) < rim(b, p.x, p.y) - pad * 1.15 : p.x > b.x1 + pad && p.x < b.x2 - pad && p.y > b.y1 + pad && p.y < b.y2 - pad && (!b.cut || Math.min(p.x - b.x1, b.x2 - p.x) + Math.min(p.y - b.y1, b.y2 - p.y) > b.cut + pad * 1.5);
// Close to a wall line, on either side of it.
const onLine = (b, p, w) => b.R ? Math.abs(Math.hypot(p.x - b.cx, p.y - b.cy) - rim(b, p.x, p.y) + 1.5) < w : p.x > b.x1 - w && p.x < b.x2 + w && p.y > b.y1 - w && p.y < b.y2 + w && (Math.min(Math.abs(p.x - b.x1), Math.abs(p.x - b.x2), Math.abs(p.y - b.y1), Math.abs(p.y - b.y2)) <= w || !!b.cut && Math.abs(Math.min(p.x - b.x1, b.x2 - p.x) + Math.min(p.y - b.y1, b.y2 - p.y) - b.cut) < w);
module.exports = { manWall, townWall, stockade, ring, rose, roseBox, shapeBox, onLine, plan, outpost, reserve, built, inside, THICK, tile };
