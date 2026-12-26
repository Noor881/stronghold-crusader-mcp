'use strict';
// One castle, designed once, stored in castle-design.json and used in every match.
//   node blueprint.cjs design   works the design out again and writes the file (only when the design itself is to change)
//   node blueprint.cjs show     draws it
// Coordinates are relative to the top-left tile of the keep. place() moves it onto a real map and drops what the ground refuses.
const fs = require('node:fs'), path = require('node:path'), fortress = require('./fortress.cjs'), { SIZES } = require('./sites.cjs');
const DIR = path.join(__dirname, 'castles'), FILE = n => path.join(DIR, n + '.json'),
  // Finished castles. Each match gets another one, never one made up on the spot. plan = how that castle wants to be played.
  DESIGNS = {
    scorpion: { title: 'The Scorpion', family: 'beast', inner: [[0, 33], [45, 26], [90, 33], [135, 26], [180, 33], [225, 26], [270, 33], [315, 26]], outer: [[20, 47], [48, 46], [68, 37], [76, 59], [104, 59], [112, 37], [132, 46], [160, 47], [200, 50], [226, 62], [246, 62], [262, 41], [278, 41], [294, 62], [314, 62], [340, 50]],
      towers: [[226, 5], [246, 5], [294, 5], [314, 5], [20, 4], [160, 4], [48, 5], [132, 5], [340, 4], [200, 4], [70, 4], [110, 4]], keepTowers: [45, 135, 225, 315], plan: { idea: 'the pincers: let them walk between the claws and shut them; riders sting his fields all the time, then the tail strikes', siege: 'battery', riders: 5, torches: 25, guns: 12 } },
    templar: { title: 'The Templar', family: 'cross', inner: [[45, 36], [135, 36], [225, 36], [315, 36]], outer: [[-22, 60], [22, 60], [30, 47], [60, 47], [68, 60], [112, 60], [120, 47], [150, 47], [158, 60], [202, 60], [210, 47], [240, 47], [248, 60], [292, 60], [300, 47], [330, 47]].map(p => [(p[0] + 360) % 360, p[1]]).sort((p, q) => p[0] - q[0]),
      towers: [[22, 5], [338, 5], [68, 5], [112, 5], [158, 5], [202, 5], [248, 5], [292, 5], [45, 4], [135, 4], [225, 4], [315, 4]], keepTowers: [45, 135, 225, 315], plan: { idea: 'four strong arms, each a fortress of its own: hold everywhere, then march out through all four gates at once', siege: 'battery', riders: 3, torches: 20, guns: 12, field: 1.5 } },
    'desert-rose': { family: 'round', title: 'Desert Rose', inner: [27, 0, 8], outer: [49, 6, 8], tip: 'TOWER5', tips: 8, plan: { idea: 'starve him: riders and torches first, the siege when his stone and bread run out', siege: 'starve', riders: 4, torches: 24, guns: 10 } },
    'morning-star': { family: 'round', title: 'Morning Star', inner: [27, 0, 8], outer: [49, 8, 8, 'star'], tip: 'TOWER5', tips: 8, plan: { idea: 'strike early: a field army from the first minutes, raids on three sides, trebuchets close behind', siege: 'battery', riders: 5, torches: 30, guns: 8, field: 1.35 } },
    'four-winds': { family: 'lobes', title: 'Four Winds', inner: [27, 0, 8], outer: [49, 8, 4], tip: 'TOWER5', tips: 4, shoulders: true, plan: { idea: 'grow large: four towns in four lobes, the richest economy, then an army nobody can match', siege: 'starve', riders: 3, torches: 15, guns: 10, growth: 1.3 } },
    'sun-wheel': { family: 'round', title: 'Sun Wheel', inner: [27, 0, 8], outer: [51, 4, 12], tip: 'TOWER4', tips: 12, plan: { idea: 'the gun platform: an engine on every ray, let them come and break on it, then follow them home', siege: 'battery', riders: 3, torches: 15, guns: 14 } }
  }, KEEP = 7, YARD = { x: 7, y: 2, w: 5, h: 5 }, CAMP = { x: 0, y: 7, w: 7, h: 8 };
// Guilds and the smelter have a yard of their own under them (measured): 5 wide, 10 deep, clicked on the building.
const TALL = { ENGINEERS_GUILD: [5, 10], TUNNELERS_GUILD: [5, 10], OIL_SMELTER: [5, 10] }, footprint = n => TALL[n] ?? [SIZES[n], SIZES[n]], click = (n, x, y) => TALL[n] || /^(BARRACKS|BEDOUIN_STOCKADE)/.test(n) ? [x + 2, y + 2] : [x + (SIZES[n] >> 1), y + (SIZES[n] >> 1)];
// haul: carries goods, so closest to the stockpile first, in order of traffic. calm: nobody carries anything there, so as far out as the walls allow.
const HAUL = ['GRANARY', 'MILL', 'BAKER', 'BAKER', 'BAKER', 'BAKER', 'BREWER', 'BAKER', 'BAKER', 'INN', 'BAKER', 'BAKER', 'MILL', 'ARMOURY', 'BAKER', 'BAKER', 'BREWER', 'INN', 'FLETCHER', 'BLACKSMITH', 'BAKER', 'BAKER', 'ARMOURER', 'MILL', 'BAKER', 'BAKER', 'FLETCHER', 'TANNER', 'POLETURNER', 'BLACKSMITH', 'ARMOURER', 'INN', 'OIL_SMELTER', 'BREWER'];
const NEAR = ['WELL', 'BARRACKS_STONE', 'BARRACKS_WOOD', 'TRADEPOST', 'ENGINEERS_GUILD', 'WELL', 'WATERPOT', 'WELL', 'STABLES'];
const CALM = [...Array(20).fill('HOVEL'), 'CHURCH2', 'CHURCH1', 'HEALER', 'BEDOUIN_STOCKADE', 'TUNNELERS_GUILD', 'MAYPOLE', 'DANCING_BEAR', 'GARDEN7', 'GARDEN1', 'STATUE1', 'SHRINE1'];

function design(name) {
  const D = DESIGNS[name];
  const make = o => Array.isArray(o[0]) ? fortress.shapeBox(6, 5, o) : fortress.roseBox(6, 5, ...o), inner = make(D.inner), outer = make(D.outer), rad = d => d * Math.PI / 180;
  const m = n => ({ name: n, id: { GATE_STONE1A: 144, GATE_STONE1B: 145, GATE_STONE2A: 146, GATE_STONE2B: 147, TOWER3: 112, TOWER4: 113, TOWER5: 114 }[n], size: SIZES[n], cost: { stone: { GATE_STONE1A: 10, GATE_STONE1B: 10, GATE_STONE2A: 20, GATE_STONE2B: 20, TOWER3: 15, TOWER4: 35, TOWER5: 40 }[n] } });
  const turned = side => /[WE]/.test(side), q = Math.PI / 4, four = [1, 3, 5, 7].map(i => i * q), tips = Array.from({ length: D.tips ?? 0 }, (_, i) => (2 * i + 1) * Math.PI / D.tips), more = D.shoulders ? tips.flatMap(a => [a - .34, a + .34]) : D.tips === 8 ? four : [];
  const a = fortress.rose(inner, { gate: side => m(turned(side) ? 'GATE_STONE1B' : 'GATE_STONE1A'), hollows: D.keepTowers ? D.keepTowers.map(rad) : four, hollow: m('TOWER4') });
  const b = fortress.rose(outer, { gate: side => m(turned(side) ? 'GATE_STONE2B' : 'GATE_STONE2A'), flank: m('TOWER3'), ...(D.towers ? { tips: D.towers.filter(t => t[1] === 5).map(t => rad(t[0])), tip: m('TOWER5'), hollows: D.towers.filter(t => t[1] === 4).map(t => rad(t[0])) } : { tips, tip: m(D.tip), hollows: more }), hollow: m('TOWER4') });
  // What is taken: the walls, a lane behind them, stairs and the roads through the gates.
  const R = 70, taken = new Set(), solid = new Set(), key = (x, y) => x + ',' + y, mark = (set, x, y, w = 1, h = 1) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set.add(key(x + i, y + j)); };
  for (const q of [{ x: 0, y: 0, w: KEEP, h: KEEP }, YARD, CAMP]) { mark(taken, q.x - 1, q.y - 1, q.w + 2, q.h + 2); } mark(solid, 0, 0, KEEP, KEEP);
  for (const r of [a, b]) {
    for (const w of r.works) { mark(taken, w.left - 1, w.top - 1, w.size + 2, w.size + 2); if (w.role !== 'gate') mark(solid, w.left, w.top, w.size, w.size); }
    for (const w of [...r.walls, ...r.teeth]) { const [, , x1, y1, x2, y2] = w.orders[0]; mark(taken, x1 - 1, y1 - 1, x2 - x1 + 3, y2 - y1 + 3); mark(solid, x1, y1, x2 - x1 + 1, y2 - y1 + 1); }
    for (const w of r.stairs) { const [, , x1, y1, x2, y2] = w.orders[0]; mark(taken, x1, y1, x2 - x1 + 1, y2 - y1 + 1); mark(solid, x1, y1, x2 - x1 + 1, y2 - y1 + 1); }
    for (const w of r.works) if (w.role === 'gate') for (let j = 0; j < w.size; j++) for (let i = 0; i < w.size; i++) solid.delete(key(w.left + i, w.top + j));
    for (const g of r.gates) { const [ox, oy] = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] }[g.side]; for (let k = -9; k <= 9; k++) for (let w = -1; w <= 1; w++) taken.add(key(g.x + ox * k + (ox ? 0 : w), g.y + oy * k + (oy ? 0 : w))); }
  }
  // Walking distance from the stockpile, through the gates and around everything that stands.
  const flood = () => { const d = new Map(); let q = []; for (let y = YARD.y - 1; y <= YARD.y + YARD.h; y++) for (let x = YARD.x - 1; x <= YARD.x + YARD.w; x++) if (!solid.has(key(x, y))) { d.set(key(x, y), 0); q.push([x, y]); } for (let n = 1; q.length; n++) { const next = []; for (const [x, y] of q) for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const u = x + i, v = y + j, k = key(u, v); if (Math.abs(u) > R || Math.abs(v) > R || d.has(k) || solid.has(k)) continue; d.set(k, n); next.push([u, v]); } q = next; } return d; };
  const slots = [], add = (name, x, y) => { const [w, h] = footprint(name), [cx, cy] = click(name, x, y); slots.push({ name, x: cx, y: cy, left: x, top: y, w, h }); mark(taken, x, y, w, h); mark(solid, x, y, w, h); };
  const stores = [[12, 2], [7, 7], [12, 7], [12, -3]]; for (const [x, y] of stores) { const [cx, cy] = click('STORES', x, y); slots.push({ name: 'STORES', x: cx, y: cy, left: x, top: y, w: 5, h: 5 }); mark(taken, x - 1, y - 1, 7, 7); }
  const inBox = (box, x, y, w, h, pad) => fortress.inside(box, { x, y }, pad) && fortress.inside(box, { x: x + w - 1, y: y + h - 1 }, pad) && fortress.inside(box, { x: x + w - 1, y }, pad) && fortress.inside(box, { x, y: y + h - 1 }, pad);
  const fits = (x, y, w, h) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (taken.has(key(x + i, y + j))) return false; for (let j = -1; j <= h; j++) for (let i = -1; i <= w; i++) if (solid.has(key(x + i, y + j))) return false; return true; }; // a lane on every side
  const seat = (name, want, optional) => { const [w, h] = footprint(name), d = flood(); let best = null; for (let y = outer.y1; y <= outer.y2; y++) for (let x = outer.x1; x <= outer.x2; x++) { if (!inBox(outer, x, y, w, h, 4) || !fits(x, y, w, h)) continue; let near = Infinity; for (let i = 0; i < w; i++) for (const k of [key(x + i, y - 1), key(x + i, y + h)]) near = Math.min(near, d.get(k) ?? Infinity); if (near === Infinity) continue; const core = inBox(inner, x, y, w, h, 2), v = want(near, core, x, y); if (v !== null && (!best || v < best.v)) best = { v, x, y }; } if (!best) { if (optional) return; throw Error('no room for ' + name); } add(name, best.x, best.y); };
  for (const n of HAUL) seat(n, near => near);
  for (const n of NEAR) seat(n, (near, core, x, y) => near + (n === 'WELL' ? slots.filter(s => s.name === 'WELL').reduce((t, s) => t + 40 / Math.max(1, Math.hypot(s.x - x, s.y - y) / 10), 0) : 0));
  CALM.forEach((n, i) => seat(n, (near, core) => core ? null : -near, i > 13));
  const d = flood(), walks = slots.map(s => { let v = Infinity; for (let i = 0; i < s.w; i++) for (const k of [key(s.left + i, s.top - 1), key(s.left + i, s.top + s.h)]) v = Math.min(v, d.get(k) ?? Infinity); return v; });
  slots.forEach((s, i) => { s.walk = s.name === 'STORES' ? 0 : walks[i]; }); const lost = slots.filter(s => s.walk === Infinity); if (lost.length) throw Error('cannot be reached: ' + lost.map(s => s.name));
  return { version: 3, name, title: D.title, plan: D.plan, note: 'Finished castle. Change it only by running node blueprint.cjs design.', inner: a, outer: b, slots };
}

function load(name = 'desert-rose') { return JSON.parse(fs.readFileSync(FILE(name), 'utf8')); }
const names = () => Object.keys(DESIGNS);
// The castle used longest ago, and never one of the same family as last time: the next match must look different at a glance.
function pick(seed, used = []) { const l = [].concat(used ?? []), last = DESIGNS[l.at(-1)]?.family, fresh = names().filter(n => DESIGNS[n].family !== last), age = n => l.lastIndexOf(n), low = Math.min(...fresh.map(age)), best = fresh.filter(n => age(n) === low), n = [...String(seed)].reduce((t, c) => (t * 33 + c.charCodeAt(0)) >>> 0, 11); return best[n % best.length]; }
// Put the stored castle on the map: shift it to the keep, drop pieces on rock, water or ore, and close the holes with wall where the ground allows.
function place(grid, s, keep, enemy, name) {
  const D = load(name), kx = keep.x, ky = keep.y, ok = (x, y) => !'#~SIT'.includes(grid.at(x, y)), P = p => ({ ...p, x: p.x + kx, y: p.y + ky, ...(p.left !== undefined ? { left: p.left + kx, top: p.top + ky } : {}) });
  const O = o => o[0] === 'build' ? [o[0], o[1], o[2] + kx, o[3] + ky] : [o[0], o[1], o[2] + kx, o[3] + ky, o[4] + kx, o[5] + ky], B = b => ({ ...b, ...(b.R ? { cx: b.cx + kx, cy: b.cy + ky } : {}), x1: b.x1 + kx, y1: b.y1 + ky, x2: b.x2 + kx, y2: b.y2 + ky });
  const far = p => Math.hypot(p.x - enemy.x, p.y - enemy.y), dropped = [];
  const ring = r => {
    const works = r.works.map(w => ({ ...P(w), orders: w.orders.map(O) })), stand = works.filter(w => { for (let j = 0; j < w.size; j++) for (let i = 0; i < w.size; i++) if (!ok(w.left + i, w.top + j)) { dropped.push(w); return false; } return true; }), has = q => stand.some(w => Math.abs(w.left - q.left) < 1 && Math.abs(w.top - q.top) < 1);
    const cut = (list, role) => list.flatMap(p => { const [k, id, x1, y1, x2, y2] = O(p.orders[0]), out = []; const wide = x2 - x1 >= y2 - y1; let from = null; const end = wide ? x2 : y2, start = wide ? x1 : y1; for (let i = start; i <= end + 1; i++) { const free = i <= end && (wide ? ok(i, y1) : ok(x1, i)); if (free && from === null) from = i; if (!free && from !== null) { out.push({ ...p, orders: [wide ? [k, id, from, y1, i - 1, y2] : [k, id, x1, from, x2, i - 1]] }); from = null; } } return role === 'stairs' ? out.filter(q => q.orders[0].join() === O(p.orders[0]).join()) : out; });
    const patch = works.filter(w => !has(w)).flatMap(w => Array.from({ length: w.size }, (_, j) => ({ role: 'wall', side: 'patch', row: 0, cost: 3, orders: [['line', 25, w.left, w.top + j, w.left + w.size - 1, w.top + j]] })).filter(p => { const [, , x1, y1, x2] = p.orders[0]; for (let x = x1; x <= x2; x++) if (!ok(x, y1)) return false; return true; }));
    const decks = r.decks.map(P).filter(has).sort((p, q) => (q.on === 'gate') - (p.on === 'gate') || far(p) - far(q)), gates = r.gates.map(P).filter(g => stand.some(w => w.role === 'gate' && w.x === g.x && w.y === g.y)), stairs = cut(r.stairs, 'stairs'), posts = r.posts.filter(p => !p.on).map(P).filter(p => ok(p.x, p.y)).sort((p, q) => far(p) - far(q));
    return { box: B(r.box), gateSide: r.gateSide, gate: gates[0] ?? P({ ...r.gate }), gates, works: stand, decks, walls: [...cut(r.walls), ...patch], teeth: cut(r.teeth), stairs, posts: [...decks, ...posts] };
  };
  const inner = ring(D.inner), outer = ring(D.outer), b = outer.box, free = (x, y) => '.O'.includes(grid.at(x, y)), out = (x, y, pad) => !fortress.inside(b, { x, y }, -pad), traps = [], taken = new Set(), pit = (x, y) => { const k = x + ',' + y; if (free(x, y) && out(x, y, 2) && !taken.has(k)) { taken.add(k); traps.push({ role: 'pit', orders: [['build', 98, x, y]] }); } };
  // Pits around the towers the enemy meets first, never on a road out of a gate.
  const road = (x, y) => outer.gates.some(g => /[WE]/.test(g.side) ? Math.abs(y - g.y) < 5 : Math.abs(x - g.x) < 5); for (const w of outer.decks.filter(d => d.on === 'tower').sort((p, q) => far(p) - far(q)).slice(0, 7)) for (let i = -2; i < w.size + 2; i += 2) for (const [x, y] of [[w.left + i, w.top - 3], [w.left + i + 1, w.top - 5], [w.left + i, w.top + w.size + 2], [w.left + i + 1, w.top + w.size + 4], [w.left - 3, w.top + i], [w.left + w.size + 2, w.top + i]]) if (!road(x, y)) pit(x, y);
  const slots = D.slots.map(P).map(q => { for (let j = 0; j < q.h; j++) for (let i = 0; i < q.w; i++) if (!ok(q.left + i, q.top + j)) return null; return q; }).filter(Boolean);
  return { inner, outer, moat: [], traps, outposts: [], slots, passage: outer.gates.some(g => g.front), style: D.name, title: D.title, plan: D.plan, blocked: { pieces: dropped.length, slots: D.slots.length - slots.length } };
}
function show(D = load()) {
  const M = new Map(), set = (x, y, c) => M.set(x + ',' + y, c), L = { HOVEL: 'h', BAKER: 'b', MILL: 'm', BREWER: 'e', INN: 'i', GRANARY: 'g', ARMOURY: 'a', STORES: 's', WELL: 'w', WATERPOT: 'w', FLETCHER: 'f', POLETURNER: 'f', BLACKSMITH: 'f', ARMOURER: 'f', TANNER: 'f', BARRACKS_WOOD: 'B', BARRACKS_STONE: 'B', BEDOUIN_STOCKADE: 'B', TRADEPOST: '$', OIL_SMELTER: 'o' };
  for (const r of [D.inner, D.outer]) { for (const [l, c] of [[r.teeth, "'"], [r.walls, '#'], [r.stairs, '/']]) for (const p of l) { const [, , x1, y1, x2, y2] = p.orders[0]; for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) set(x, y, c); } for (const w of r.works) for (let j = 0; j < w.size; j++) for (let i = 0; i < w.size; i++) set(w.left + i, w.top + j, w.role === 'gate' ? 'G' : 'T'); }
  for (const q of D.slots) for (let j = 0; j < q.h; j++) for (let i = 0; i < q.w; i++) set(q.left + i, q.top + j, L[q.name] ?? 'c'); for (let j = 0; j < 7; j++) for (let i = 0; i < 7; i++) set(i, j, 'K'); for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) set(7 + i, 2 + j, 'S');
  const b = D.outer.box, rows = []; for (let y = b.y1 - 18; y <= b.y2 + 4; y++) { let l = ''; for (let x = b.x1 - 4; x <= b.x2 + 4; x++) l += M.get(x + ',' + y) ?? ' '; rows.push(l.trimEnd()); } return rows.join('\n');
}
module.exports = { design, load, place, show, names, pick, DESIGNS, FILE };
if (require.main === module) {
  const [what, only] = process.argv.slice(2), list = only ? [only] : names(); fs.mkdirSync(DIR, { recursive: true });
  for (const n of list) { if (what === 'design') { const D = design(n); fs.writeFileSync(FILE(n), JSON.stringify(D)); console.log(n, 'written:', D.slots.length, 'places,', D.outer.decks.length + D.inner.decks.length, 'towers and gates, bakeries', D.slots.filter(s => s.name === 'BAKER').map(s => s.walk).join(' ')); } else console.log(show(load(n))); }
}
