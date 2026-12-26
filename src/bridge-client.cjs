'use strict';
// Mailbox client for the in-game bridge: snapshot parsing, locked command delivery, effect checks.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');

const DIR = process.env.CRUSADER_BRIDGE_DIR || path.join(os.tmpdir(), 'CrusaderPlayerBridge-v1');
const MIN_VERSION = '2.6.0';
const STALE_MS = 8000;
// kind: the numbers it takes, in order. This table is also the tool documentation.
const ORDERS = {
  build: ['building', 'x', 'y', 'turns?'], line: ['piece', 'x1', 'y1', 'x2', 'y2'], delete: ['x', 'y'],
  buy: ['good', 'bulk?'], sell: ['good', 'bulk?'], autotrade: ['good', 'buyBelow', 'sellAbove', 'on'], recruit: ['unit', 'count 1|5'],
  tax: ['0-11, 3 is none'], rations: ['0-4, 2 is full'], sleep: ['ownBuilding'], repair: ['ownBuilding'], produce: ['ownWorkshop', 'good'], gate: ['ownGate', '1 closes|0 opens'], drawbridge: ['ownBridge', 'down 1|0'],
  move: ['tribe', 'x', 'y'], patrol: ['tribe', 'x1', 'y1', 'x2', 'y2'], stance: ['tribe', '0 hold|1 defensive|2 aggressive'], stop: ['tribe'], disband: ['tribe'],
  attack_unit: ['tribe', 'enemyUnit'], attack_building: ['tribe', 'enemyBuilding'], attack_wall: ['tribe', 'x', 'y'], attack_tile: ['tribe', 'x', 'y'], ladder: ['tribe', 'x', 'y'], tunnel: ['tribe', 'enemyBuilding'],
  dig_moat: ['tribe', 'x', 'y'], pour_oil: ['tribe', 'x', 'y'], man_building: ['tribe', 'ownBuilding'], man_siege: ['tribe', 'ownEngine'],
  siege: ['engineerTribe', '1014 catapult (2 engineers)|1015 trebuchet (3)|1016 tower (4)|1017 shield (1)|1018 ram (4)|1060 fire ballista (2)', 'x', 'y'], pause: ['1|0'], speed: ['20-90'], camera: ['x', 'y'], group: ['ownUnit', '...more units'], restart: [], menu: [], cheat_gold: [], trail: ['trail 11-16', 'mission from 0']
};
const KINDS = Object.keys(ORDERS);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function atLeast(version, minimum) {
  const a = String(version).split('.').map(Number), b = minimum.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i];
  return !a.some(Number.isNaN);
}

function parseState(raw, now = Date.now()) {
  const rows = raw.trim().split(/\r?\n/), h = rows[0].split('|'), [session, stamp, status] = h;
  if (!/^[a-f0-9]{32}$/.test(session) || !Number.isFinite(+stamp) || !status) throw Error('Malformed state header');
  if (Math.abs(now - +stamp) > STALE_MS) return { status: 'STALE', ageMs: now - +stamp, reason: 'The bridge is not reporting. The game is closed, loading or frozen.' };
  const s = { session, status, ageMs: now - +stamp, stamp: +stamp };
  if (status === 'MENU') return { ...s, bridgeVersion: h[3], detail: h.slice(4).join('|') || 'Main menu. player_start_match can start a skirmish.' };
  if (status !== 'PLAYING') return { ...s, detail: h.slice(3).join('|') };
  if (h.length !== 10) throw Error('Malformed state header');
  Object.assign(s, { sequence: +h[3], ownSlot: +h[4], map: h[5], mapSize: +h[6], gold: +h[7], popularityRaw: +h[8], bridgeVersion: h[9], players: [], stats: {}, goods: [], buildable: [], units: [], enemies: [], buildings: [] });
  for (const row of rows.slice(1)) {
    const [tag, ...f] = row.split('|'), n = i => Number(f[i]);
    if (tag === 'P') s.players.push({ slot: n(0), team: n(1), lord: f[2], keepId: n(3) });
    else if (tag === 'S') s.stats[f[0]] = n(1);
    else if (tag === 'G') s.goods.push({ id: n(0), name: f[1], amount: n(2), buyCost: n(3), buyAmount: n(4), sellPrice: n(5), sellAmount: n(6) });
    else if (tag === 'M') s.buildable.push({ id: n(0), name: f[1].replace(/^MAPPER_/, ''), order: f[2] === 'drag' ? 'line' : 'build', available: f[3] === '1', size: n(4), cost: { wood: n(5), stone: n(6), iron: n(7), pitch: n(8), gold: n(9) } });
    else if (tag === 'U') s.units.push({ id: n(0), tribe: n(1), type: f[2], x: n(3), y: n(4), health: n(5) });
    else if (tag === 'E' && (n(5) > 0 || !/BEDOUIN|ARCHER|BOWMAN|SPEARMAN|PIKEMAN|MACEMAN|SWORDSMAN|KNIGHT|MONK|ARAB_|LORD/.test(f[2]))) s.enemies.push({ id: n(0), owner: n(1), type: f[2], x: n(3), y: n(4), health: n(5) });
    else if (tag === 'B') { const size = Math.max(1, n(7) - n(4)); s.buildings.push({ id: n(0), owner: n(1), type: f[2], x: n(3), y: n(4), health: n(5), size, x2: n(3) + size - 1, y2: n(4) + size - 1, asleep: f[8] === '1' }); } // the engine's end y is start + size
  }
  if (![s.sequence, s.ownSlot, s.mapSize, s.gold, s.popularityRaw].every(Number.isFinite) || !s.players.some(p => p.slot === s.ownSlot && p.lord === 'local')) throw Error('Invalid player state');
  return s;
}

// The game swaps these files while we read, so retry briefly on sharing errors.
function readFile(name) {
  for (let i = 0; ; i++) {
    try { return fs.readFileSync(path.join(DIR, name), 'utf8'); }
    catch (e) { if (i >= 8) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); }
  }
}
function readState() {
  try { return parseState(readFile('state.txt')); }
  catch (e) { return { status: 'UNAVAILABLE', reason: e.code === 'ENOENT' ? 'No bridge state. Start the game with the Player Bridge installed.' : e.message }; }
}
async function waitFor(test, ms, every = 200) {
  const end = Date.now() + ms;
  for (;;) { const s = state(); if (test(s)) return s; if (Date.now() >= end) return null; await sleep(every); }
}

// Claude and Codex may both run this server; the mailbox holds one command, so take a cross-process lock.
async function lock() {
  const file = path.join(DIR, 'command.lock'), end = Date.now() + 15000;
  for (;;) {
    try { fs.writeFileSync(file, String(process.pid), { flag: 'wx' }); return () => { try { fs.unlinkSync(file); } catch {} }; }
    catch (e) {
      if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e;
      try { if (Date.now() - fs.statSync(file).mtimeMs > 12000) fs.unlinkSync(file); } catch {}
      if (Date.now() > end) throw Error('Another client is holding the command mailbox');
      await sleep(60);
    }
  }
}
// Sends any number of orders at once; the game runs them all in one frame. Returns one reply per order.
// Regrouping runs alone, the orders after it a moment later: three game crashes had a regrouping and other orders in one frame.
// The bridge works through placements a few frames at a time. The same wall stroke is not queued twice within 20 seconds.
const drawn = new Map();
function fresh(orders) { const now = Date.now(); return orders.map(o => { if (o[0] !== 'line') return true; const k = o.join(); if (now - (drawn.get(k) || 0) < 20000) return false; drawn.set(k, now); return true; }); }
async function batch(session, orders0, ...rest) {
  const keep = fresh(orders0), orders = orders0.filter((o, i) => keep[i]); if (orders.length < orders0.length) { if (!orders.length) return { replies: orders0.map(() => 'skipped:already-queued') }; const r = await batch(session, orders.map(o => o[0] === 'line' ? Object.assign([...o], {}) : o).map(o => { if (o[0] === 'line') drawn.delete(o.join()); return o; }), ...rest), a = [...(r.replies || [])]; return { ...r, replies: keep.map(k => k ? a.shift() : 'skipped:already-queued') }; }
  const g = orders.map(o => o[0] === 'group'); if (!g.includes(true) || !g.includes(false)) return batchOnce(session, orders, ...rest);
  const a = await batchOnce(session, orders.filter((o, i) => g[i]), ...rest); await sleep(160); const b = await batchOnce(session, orders.filter((o, i) => !g[i]), ...rest); const ra = [...(a.replies || [])], rb = [...(b.replies || [])]; return { ...b, replies: g.map(q => q ? ra.shift() ?? 'no reply' : rb.shift() ?? 'no reply') };
}
// Walls go up in one frame once the fast way has been proven to charge its stone (file quick-walls holds the kind of order).
let quick; function fast(orders) { if (quick === undefined || Date.now() - quick.at > 5000) { let k = null; try { k = fs.readFileSync(path.join(DIR, 'quick-walls'), 'utf8').trim(); } catch { /* the slow way */ } quick = { k: /^(wall|quick)$/.test(k || '') ? k : null, at: Date.now() }; } return quick.k ? orders.map(o => o[0] === 'line' && [25, 26].includes(o[1]) ? [quick.k, ...o.slice(1)] : o) : orders; }
async function batchOnce(session, orders1) {
  const orders = fast(orders1);
  const release = await lock();
  try {
    const id = crypto.randomUUID().replace(/-/g, ''), temp = path.join(DIR, 'command-' + id + '.tmp');
    fs.writeFileSync(temp, [[session, id, Date.now()].join('|'), ...orders.map(o => o.join('|'))].join('\n'), { flag: 'wx' });
    for (let i = 0; ; i++) { try { fs.renameSync(temp, path.join(DIR, 'command.txt')); break; } catch (e) { if (i >= 20) throw e; await sleep(20); } }
    const end = Date.now() + 6000;
    while (Date.now() < end) {
      await sleep(25);
      try {
        const [head, ...replies] = readFile('ack.txt').trim().split(/\r?\n/), [s, nonce, stamp] = head.split('|');
        if (s === session && nonce === id) return { commandId: id, stamp: +stamp, replies };
      } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    return { commandId: id, stamp: 0, replies: null };
  } finally { release(); }
}
async function send(session, ...order) { const r = await batch(session, [order]); return { ...r, reply: r.replies ? r.replies[0] : null }; }

const own = s => s.buildings.filter(b => b.owner === s.ownSlot);
const amount = (s, id) => s.goods.find(g => g.id === id)?.amount;
function centre(s, tribe) {
  const u = s.units.filter(x => x.tribe === tribe);
  return u.length ? { x: u.reduce((t, v) => t + v.x, 0) / u.length, y: u.reduce((t, v) => t + v.y, 0) / u.length, count: u.length } : null;
}
const near = (b, x, y) => Math.max(b.x - x, x - b.x2, b.y - y, y - b.y2, 0);
// Compare two snapshots of one session for one order. done=true only when its effect is visible.
function effect([kind, a = 0, b = 0, c = 0], before, after, reply) {
  if (kind === 'group') { const id = +(reply?.split(':')[2] ?? 0), units = after.units.filter(u => u.tribe === id).length; return { done: units > 0, tribe: id, units }; }
  const goldDelta = after.gold - before.gold, type = CHIMPS[a];
  const target = (list, id) => s => s[list].find(x => x.id === id)?.health ?? 0;
  const hit = (list, id) => { const f = target(list, id); return { done: f(after) < f(before), healthBefore: f(before), healthAfter: f(after) }; };
  const toward = (x, y) => {
    const p = centre(before, a), q = centre(after, a); if (!p || !q) return { done: false, reason: 'tribe not visible' };
    const d0 = Math.hypot(p.x - x, p.y - y), d1 = Math.hypot(q.x - x, q.y - y);
    return { done: d1 < d0 - 1 || d1 <= 3, distanceBefore: +d0.toFixed(1), distanceAfter: +d1.toFixed(1) };
  };
  switch (kind) {
    case 'buy': case 'sell': { const delta = amount(after, a) - amount(before, a), sign = kind === 'buy' ? 1 : -1; return { done: delta * sign > 0, goodDelta: delta, goldDelta }; }
    case 'build': {
      const known = new Set(before.buildings.map(x => x.id)), entry = before.buildable.find(m => m.id === a), spent = {};
      const made = own(after).filter(x => !known.has(x.id)).sort((p, q) => near(p, b, c) - near(q, b, c))[0], built = made && near(made, b, c) <= 1 ? made : null;
      for (const [name, id] of [['wood', 2], ['stone', 4], ['iron', 6], ['pitch', 8]]) { const v = amount(after, id) - amount(before, id); if (v) spent[name] = v; }
      return { done: !!built, building: built, listedCost: entry?.cost, stockDelta: spent, goldDelta };
    }
    case 'recruit': { const known = new Set(before.units.map(x => x.id + ':' + x.type)), units = after.units.filter(x => x.type === type && !known.has(x.id + ':' + x.type)); return { done: units.length > 0, newUnits: units, goldDelta }; }
    case 'move': case 'patrol': return toward(b, c);
    case 'tax': return { done: after.stats.taxRate === a, taxRate: after.stats.taxRate };
    case 'rations': return { done: after.stats.rations === a, rations: after.stats.rations };
    case 'pause': return { done: after.stats.paused === a };
    case 'speed': return { done: Math.abs(after.stats.speed - a) <= 2, speed: after.stats.speed };
    case 'sleep': { const f = s => s.buildings.find(x => x.id === a)?.asleep; return { done: f(before) !== f(after), asleep: f(after) }; }
    case 'disband': return { done: !after.units.some(u => u.tribe === a) };
    case 'attack_building': case 'tunnel': return hit('buildings', b);
    case 'attack_unit': return hit('enemies', b);
    default: return { done: false, reason: 'No snapshot value shows this order' };
  }
}
const CHIMPS = Object.fromEntries(Object.entries({
  22: 'ARCHER', 23: 'XBOWMAN', 24: 'SPEARMAN', 25: 'PIKEMAN', 26: 'MACEMAN', 27: 'SWORDSMAN', 28: 'KNIGHT', 29: 'LADDERMAN', 30: 'ENGINEER',
  5: 'TUNNELER', 37: 'MONK', 70: 'ARAB_BOW', 71: 'ARAB_SLAVE', 72: 'ARAB_SLINGER', 73: 'ARAB_ASSASIN', 74: 'ARAB_HORSEMAN', 75: 'ARAB_SWORDSMAN', 76: 'ARAB_GRENADIER', 77: 'ARAB_BALLISTA',
  78: 'BEDOUIN_CAMEL_LANCER', 79: 'BEDOUIN_HEALER', 80: 'BEDOUIN_EUNUCH', 81: 'BEDOUIN_AMBUSHER', 82: 'BEDOUIN_SKIRMISHER', 83: 'BEDOUIN_HEAVY_CAMEL', 84: 'BEDOUIN_SAPPER', 85: 'BEDOUIN_DEMOLISHER'
}).map(([k, v]) => [k, 'CHIMP_TYPE_' + v]));

function validate(session, orders) {
  if (!/^[a-f0-9]{32}$/.test(session) || !Array.isArray(orders) || !orders.length || orders.length > 200) throw Error('Invalid orders: give 1 to 200 of them and a session');
  for (const o of orders) {
    if (!Array.isArray(o) || !Object.hasOwn(ORDERS, o[0])) throw Error('Unknown order: ' + JSON.stringify(o));
    const need = ORDERS[o[0]].filter(x => !x.endsWith('?') && !x.startsWith('...')).length;
    if (o.length - 1 < need || o.length > (o[0] === 'group' ? 200 : 7) || !o.slice(1).every(v => Number.isSafeInteger(v) && v >= 0 && v <= 65535)) throw Error(o[0] + ' takes [' + ORDERS[o[0]].join(', ') + ']');
  }
}
const WAIT = { recruit: 5000, move: 5000, patrol: 5000, attack_unit: 5000, attack_building: 5000, tunnel: 5000, build: 3000, stance: 0, stop: 0 };

// Issue many orders together, then watch newer snapshots until every measurable effect is visible or time runs out.
async function command({ session, orders, wait = true }) {
  validate(session, orders);
  const before = state();
  if (before.status !== 'PLAYING' || before.session !== session) throw Error('Session is not current. Read player_state again; status is ' + before.status + '.');
  if (!atLeast(before.bridgeVersion, MIN_VERSION)) throw Error('Player Bridge ' + MIN_VERSION + ' or newer is required; the game loaded ' + before.bridgeVersion + '.');
  const ack = await batch(session, orders);
  if (!ack.replies) return { status: 'unconfirmed', commandId: ack.commandId, note: 'No reply from the game. Read player_state before deciding whether to repeat anything.' };
  const results = orders.map((order, i) => /^(issued|ok):/.test(ack.replies[i] ?? '') ? { order, status: 'issued', engine: ack.replies[i] } : { order, status: 'refused', reason: ack.replies[i] });
  const open = () => results.filter(r => r.status === 'issued'), limit = wait ? Math.max(0, ...open().map(r => WAIT[r.order[0]] ?? 3000)) : 0, end = Date.now() + limit;
  let seq = before.sequence;
  while (open().length && Date.now() < end) {
    await sleep(120); const now = state();
    if (now.status !== 'PLAYING' || now.session !== session || now.stamp <= ack.stamp || now.sequence <= seq) continue;
    seq = now.sequence;
    for (const r of open()) { const { done, ...evidence } = effect(r.order, before, now, r.engine); r.evidence = evidence; if (done) r.status = 'verified'; }
  }
  if (wait) for (const r of open()) r.status = 'issued-not-observed';
  const totals = results.reduce((t, r) => ({ ...t, [r.status]: (t[r.status] || 0) + 1 }), {});
  return { totals, snapshotBefore: before.sequence, snapshotAfter: seq, results, ...(open().length || totals['issued-not-observed'] ? { note: 'Only "verified" orders had a visible effect.' } : {}) };
}

function maps() {
  let raw; try { raw = readFile('maps.txt'); } catch { return []; }
  return raw.trim().split(/\r?\n/).slice(1).map(l => { const [name, title, players, size, balanced, source] = l.split('|'); return { name, title, maxPlayers: +players, size: +size, balanced: balanced === '1', source }; });
}
async function terrain(session, x, y, radius) {
  const ack = await send(session, 'terrain', x, y, radius);
  if (ack.reply !== 'ok:terrain') throw Error('Terrain read failed: ' + (ack.reply ?? 'no reply'));
  const [head, ...rows] = readFile('terrain.txt').trim().split(/\r?\n/), [s, , x0, y0, n] = head.split('|');
  if (s !== session || rows.length !== 2 * +n) throw Error('Terrain reply does not match the request');
  return { x0: +x0, y0: +y0, size: +n, kinds: rows.slice(0, +n), heights: rows.slice(+n).map(r => r.match(/../g).map(h => h === '--' ? -1 : parseInt(h, 16))) };
}

// An ally is no enemy: his men and buildings go into friends and allyBuildings (the same split the commander makes), so no tool ever counts or attacks them.
function splitAllies(s) { if (s.status !== 'PLAYING' || s.friends || !s.players) return s; const me = s.players.find(p => p.slot === s.ownSlot), foe = new Set(s.players.filter(p => p.slot !== s.ownSlot && p.team !== me?.team).map(p => p.slot)); s.friends = s.enemies.filter(u => !foe.has(u.owner)); s.enemies = s.enemies.filter(u => foe.has(u.owner)); s.allyBuildings = s.buildings.filter(b => b.owner !== s.ownSlot && !foe.has(b.owner)); s.buildings = s.buildings.filter(b => b.owner === s.ownSlot || foe.has(b.owner)); return s; }
// The game rewrites the state file all the time: a read that fails is tried again before anyone acts on it.
function state(...a) { let s; for (let i = 0; i < 12; i++) { s = readState(...a); if (s.status !== 'UNAVAILABLE') return splitAllies(s); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40); } return s; }
module.exports = { DIR, MIN_VERSION, ORDERS, KINDS, batch, CHIMPS, atLeast, parseState, validate, effect, state, waitFor, send, command, maps, terrain, sleep, own, amount, centre };
