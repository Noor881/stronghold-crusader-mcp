'use strict';
// Which soldiers beat this enemy for the least gold? Worked out from the engine's own tables (order unit_table writes units.txt),
// for all three posts: barracks, mercenary post and Bedouin stockade. Nothing here is a matter of taste.
const fs = require('node:fs'), path = require('node:path'), bridge = require('./bridge-client.cjs');
const KEEP = path.join(__dirname, 'units.json');
// Weapon goods each barracks soldier needs. Everyone else costs gold only.
const ARMS = { 22: [17], 23: [18, 23], 24: [19], 25: [20, 24], 26: [21, 23], 27: [22, 24], 28: [22, 24] };
const SHOOTS = { 22: 'arrow', 70: 'arrow', 74: 'arrow', 23: 'bolt', 72: 'stone', 82: 'javelin', 83: 'arrow' }; // whose missile table applies
const POST = id => id >= 78 ? 'BEDOUIN_STOCKADE' : id >= 70 ? 'BARRACKS_WOOD' : 'BARRACKS_STONE';
const NOT_FIGHTERS = new Set([5, 29, 30, 37, 55]);

function parse(text) {
  const lines = text.trim().split(/\r?\n/).filter(l => !/^[0-9a-f]{32}\|/.test(l)), ids = lines.find(l => l.startsWith('ids|')).slice(4).split(',').map(Number), units = {};
  for (const l of lines) { const f = l.split('|'); if (f[0] === 'ids' || f[1] === 'error' || f.length < 10) continue; const melee = f[9].split(',').map(Number); units[f[0]] = { id: +f[0], name: f[1].replace(/^CHIMP_TYPE_/, ''), gold: +f[2], health: +f[3], speed: +f[4], from: { arrow: +f[5], bolt: +f[6], stone: +f[7], javelin: +f[8] }, melee: Object.fromEntries(ids.map((id, i) => [id, melee[i]])) }; }
  return units;
}
async function read(session) {
  try { return JSON.parse(fs.readFileSync(KEEP, 'utf8')); } catch { /* first time */ }
  const ack = await bridge.send(session, 'unit_table'); if (!/^issued/.test(ack.reply ?? '')) throw Error('unit table: ' + ack.reply); await bridge.sleep(300);
  const units = parse(fs.readFileSync(path.join(bridge.DIR, 'units.txt'), 'utf8')); fs.writeFileSync(KEEP, JSON.stringify(units)); return units;
}
// Full price of one soldier. A weapon we make ourselves costs what its material would have sold for.
function price(u, goods, made = new Set()) {
  const good = id => goods.find(g => g.id === id), MATERIAL = { 17: [2, 2], 18: [2, 3], 19: [2, 1], 20: [2, 2], 21: [6, 1], 22: [6, 1], 24: [6, 1] };
  return u.gold + (ARMS[u.id] || []).reduce((t, id) => { const g = good(id); if (made.has(id) && MATERIAL[id]) { const [m, n] = MATERIAL[id], q = good(m); return t + n * (q?.sellPrice || 0) / Math.max(1, q?.sellAmount || 1); } return t + (g ? g.buyCost / Math.max(1, g.buyAmount || 1) : 999); }, 0);
}
// Hits to kill, both ways. enemies: { type name or id: how many }.
function judge(units, enemies, goods, made) {
  const byName = Object.fromEntries(Object.values(units).map(u => [u.name, u])), foes = Object.entries(enemies).map(([k, n]) => [units[k] ?? byName[k], n]).filter(([u]) => u), all = foes.reduce((t, [, n]) => t + n, 0) || 1;
  return Object.values(units).filter(u => !NOT_FIGHTERS.has(u.id) && u.gold >= 0).map(u => {
    let deal = 0, take = 0; for (const [e, n] of foes) { const w = n / all, shot = SHOOTS[u.id]; deal += w * (shot ? e.from[shot] : u.melee[e.id] ?? 0) / Math.max(1, e.health); const back = SHOOTS[e.id] ? u.from[SHOOTS[e.id]] : e.melee[u.id] ?? 0; take += w * back / Math.max(1, u.health); }
    const cost = price(u, goods, made); return { id: u.id, name: u.name, post: POST(u.id), cost: Math.round(cost), shoots: SHOOTS[u.id] ?? null, hitsToKill: deal > 0 ? +(1 / deal).toFixed(1) : null, tough: +((take > 0 ? 1 / take : 0) / Math.max(1, cost)).toFixed(2), hitsToDie: take > 0 ? +(1 / take).toFixed(1) : null, value: deal > 0 ? +(1e4 * deal / Math.max(take, 1e-3) / (cost * cost)).toFixed(3) : 0, killPerGold: +(1e4 * deal / Math.max(1, cost)).toFixed(2), speed: u.speed };
  }).sort((p, q) => q.value - p.value);
}
// The mix for this enemy. Melee and missile hits come at different speeds, so shooters are only compared with shooters and shields with shields.
// Bolts count half: the manual calls crossbowmen slow to reload; how slow has not been measured.
const RATE = { arrow: 1, bolt: .5, stone: 1, javelin: 1 };
function mix(units, enemies, goods, made) {
  const l = judge(units, enemies, goods, made), shooters = l.filter(r => r.shoots && r.id !== 74).map(r => ({ ...r, worth: +(r.killPerGold * RATE[r.shoots]).toFixed(1) })).sort((p, q) => q.worth - p.worth);
  const shields = l.filter(r => !r.shoots && r.hitsToKill && [25, 26, 27, 75, 80].includes(r.id)).map(r => ({ ...r, worth: +((r.hitsToDie ?? 0) / r.cost).toFixed(2) })).sort((p, q) => q.worth - p.worth); return { shooters, shields };
}
module.exports = { mix, parse, read, price, judge, ARMS, SHOOTS, POST };
