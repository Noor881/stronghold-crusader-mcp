'use strict';
// Offline checks with a fake bridge. Live play is proved by player_command results, not by this file.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crusader-test-')); process.env.CRUSADER_BRIDGE_DIR = dir;
const bridge = require('./bridge-client.cjs'), match = require('./player-match.cjs'), { scan } = require('./sites.cjs'), { rpc, tools } = require('./player-server.cjs');
const S = 'a'.repeat(32); let seq = 1, gold = 1000, wood = 50, huts = [], version = '2.6.0', session = S;
const snap = () => fs.writeFileSync(path.join(dir, 'state.txt'), [[session, Date.now(), 'PLAYING', ++seq, 1, 'Test', 300, gold, 9000, version].join('|'),
  'P|1|1|local|10', 'P|2|2|SK_RAT|20', 'S|taxRate|3', 'S|spectator|0', 'S|paused|0', 'G|1|STORED_WOOD_LOGS|0|0|0|0|0', `G|2|STORED_WOOD_PLANKS|${wood}|4|5|1|5`, 'G|4|STORED_STONE_BLOCKS|0|0|0|0|0', 'G|6|STORED_IRON_INGOTS|0|0|0|0|0', 'G|8|STORED_PITCH_REFINED|0|0|0|0|0',
  'M|51|MAPPER_WOODSMAN|click|1|-1|3|0|0|0|0', 'U|5|7|CHIMP_TYPE_ARCHER|40|40|100', 'E|6|2|CHIMP_TYPE_SPEARMAN|90|90|100',
  'B|10|1|STRUCT_KEEP_ONE|30|30|100|32|32|0', 'B|20|2|STRUCT_KEEP_ONE|130|30|100|132|32|0', ...huts].join('\n'));
let reply = () => 'issued:x', seen = '';
const loop = setInterval(() => {
  snap();
  try { const [h, ...o] = fs.readFileSync(path.join(dir, 'command.txt'), 'utf8').split('\n'), f = h.split('|'); if (f[1] !== seen) { seen = f[1]; const r = o.map(reply); fs.writeFileSync(path.join(dir, 'ack.txt'), [[f[0], f[1], Date.now()].join('|'), ...r].join('\n')); } } catch {}
}, 80);
const tests = {
  async 'refusals from the engine are not reported as success'() { reply = () => 'refused:trade:no armoury built (code 15)'; const r = await bridge.command({ session: S, orders: [['buy', 2, 0]] }); assert.equal(r.results[0].status, 'refused'); },
  async 'a trade is verified only when goods and gold both move'() {
    reply = () => { wood += 5; gold -= 20; return 'issued:trade'; }; const r = await bridge.command({ session: S, orders: [['buy', 2, 0]] });
    assert.equal(r.results[0].status, 'verified'); assert.deepEqual([r.results[0].evidence.goodDelta, r.results[0].evidence.goldDelta], [5, -20]);
  },
  async 'an accepted build with no new building is not verified'() { reply = () => 'issued:build'; const r = await bridge.command({ session: S, orders: [['build', 51, 40, 40]] }); assert.equal(r.results[0].status, 'issued-not-observed'); },
  async 'a build is verified with its real cost'() {
    reply = () => { wood -= 3; huts.push('B|30|1|STRUCT_WOODCUTTERS_HUT|40|40|100|42|42|0'); return 'issued:build'; }; const r = await bridge.command({ session: S, orders: [['build', 51, 40, 40]] });
    assert.equal(r.results[0].status, 'verified'); assert.equal(r.results[0].evidence.stockDelta.wood, -3); assert.equal(r.results[0].evidence.building.id, 30);
  },
  async 'one batch reports each order separately'() { reply = o => o.startsWith('buy') ? (wood += 5, gold -= 20, 'issued:trade') : 'refused:x'; const r = await bridge.command({ session: S, orders: [['buy', 2, 0], ['tax', 3]] }); assert.deepEqual(r.totals, { verified: 1, refused: 1 }); },
  async 'malformed orders never reach the game'() { for (const o of [['hack', 1], ['build', 51, 4], ['move', 1, 2, -3]]) await assert.rejects(bridge.command({ session: S, orders: [o] })); },
  async 'parallel commands take turns'() { let n = 0; reply = () => { n++; return 'refused:x'; }; await Promise.all([1, 2, 3].map(() => bridge.command({ session: S, orders: [['buy', 2, 0]] }))); assert.equal(n, 3); },
  async 'wrong session and old bridge are rejected'() {
    await assert.rejects(bridge.command({ session: 'b'.repeat(32), orders: [['buy', 2, 0]] }), /Session/);
    version = '2.0.5'; snap(); await assert.rejects(bridge.command({ session: S, orders: [['buy', 2, 0]] }), /2\.6\.0/); version = '2.10.0'; snap(); assert.ok(bridge.atLeast('2.10.0', '2.6.0')); version = '2.6.0';
  },
  async 'stale state is reported'() { assert.equal(bridge.parseState(`${S}|1|MENU|2.1.0`).status, 'STALE'); },
  async 'plans respect real map capacity'() {
    fs.writeFileSync(path.join(dir, 'maps.txt'), '2.1.0|1\nSmall|Small|2|200|1|built-in\nBig_One|Big One|4|400|1|built-in');
    assert.equal(match.planMatch({ mode: 'random', opponentCount: 3 }).map.name, 'Big_One');
    assert.throws(() => match.planMatch({ mode: 'manual', map: 'small', opponents: [{ lord: 'Rat', team: 2 }, { lord: 'Pig', team: 3 }] }), /holds only 2/);
    assert.throws(() => match.planMatch({ mode: 'manual', map: 'small', opponents: [{ lord: 'Rat', team: 1 }] }), /opposing/);
  },
  async 'roster check finds spectator mode'() { const s = bridge.state(); s.stats.spectator = 1; assert.ok(match.verifyRoster(s, { humanTeam: 1, opponents: [{ lord: 'Rat', team: 2 }] }).includes('spectator mode is on')); },
  async 'sites avoid obstacles and slopes'() {
    const t = { x0: 10, y0: 10, size: 5, kinds: ['.....', '.T...', '.....', '.....', '.....'], heights: Array.from({ length: 5 }, () => [8, 8, 8, 8, 9]) };
    const r = scan(t, 3, 'HOVEL', { x: 12, y: 12 }, 50); assert.deepEqual(r.map(p => p.left + ',' + p.top).sort(), ['10,12', '11,12']);
  },
  async 'the commander orders a defence when raiders reach the keep'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'c'.repeat(32) }), s = bridge.state();
    s.units.push(...Array.from({ length: 8 }, (_, i) => ({ id: 100 + i, tribe: 9, type: 'CHIMP_TYPE_ARAB_SWORDSMAN', x: 32, y: 40, health: 100 }))); s.enemies = Array.from({ length: 5 }, (_, i) => ({ id: 200 + i, owner: 2, type: 'CHIMP_TYPE_SPEARMAN', x: 34, y: 44, health: 100 })); s.stats = { ...s.stats, jobs: 0 };
    c.regiments = { 9: 'guard' }; c.fort = null; c.say = () => {}; c.look(s); const o = c.war(); assert.equal(c.mode, 'defend'); assert.ok(o.some(x => x[0] === 'attack_unit' && x[1] === 9 && x[2] >= 200));
  },
  async 'a failed assault asks for a stronger army next time'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'c'.repeat(32) }), s = bridge.state(); s.stats = { ...s.stats, jobs: 0 };
    s.enemies = Array.from({ length: 30 }, (_, i) => ({ id: 200 + i, owner: 2, type: 'CHIMP_TYPE_ARCHER', x: 130, y: 34, health: 100 })); c.phase = 7; c.mode = 'attack'; c.stage = { name: 'storm', at: 0 }; c.attackStart = 300; c.say = () => {}; c.look(s); c.war();
    assert.equal(c.mode, 'muster'); assert.ok(c.need > 300);
  },
  async 'no attack without walls, food and money, however large the army'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'c'.repeat(32) }), s = bridge.state(); s.stats = { ...s.stats, jobs: 0, population: 100, totalFood: 5 }; s.enemies = [];
    s.units = Array.from({ length: 200 }, (_, i) => ({ id: 300 + i, tribe: i < 100 ? 9 : 10, type: 'CHIMP_TYPE_' + (i < 100 ? 'ARAB_SWORDSMAN' : 'ARAB_BOW'), x: 33, y: 45, health: 100 })); c.regiments = { 9: 'infantry', 10: 'archers' }; c.phase = 7; c.mode = 'muster'; c.say = () => {}; c.look(s); c.war();
    assert.equal(c.mode, 'muster'); assert.ok(c.notReady().includes('food store') && c.notReady().includes('outer wall'));
  },
  async 'every wall post has stairs and gates face the right way'() {
    const F = require('./fortress.cjs'), { Grid } = require('./planner.cjs'), s = bridge.state(); s.buildable = [['GATE_STONE1A', 144, 5], ['GATE_STONE1B', 145, 5], ['GATE_STONE2A', 146, 7], ['GATE_STONE2B', 147, 7], ['TOWER3', 112, 5], ['TOWER4', 113, 6], ['TOWER5', 114, 6]].map(([name, id, size]) => ({ name, id, size, cost: { stone: 10 } }));
    const row = '.'.repeat(300), g = new Grid({ x0: -120, y0: -120, size: 300, kinds: Array(300).fill(row), heights: Array(300).fill(Array(300).fill(8)) }), f = F.plan(g, s);
    for (const r of [f.inner, f.outer]) { assert.equal(r.stairs.length - (r === f.outer && f.passage ? 1 : 0), r.posts.length - r.decks.length); assert.equal(r.posts[0].on, 'gate'); assert.equal(r.gates.length, r === f.outer && f.passage ? 3 : 2); const g = r.works.filter(w => w.role === 'gate'); r.gates.forEach((d, i) => assert.equal(g[i].orders[0][1] % 2, /[WE]/.test(d.side) ? 1 : 0)); }
    assert.notEqual(f.inner.gateSide, f.outer.gateSide); assert.ok(f.outer.decks.length > 10);
  },
  async 'gates close (1) only for enemies at the gate and open (0) again after'() {
    const { Commander } = require('./strategy.cjs'), F = require('./fortress.cjs'), { Grid } = require('./planner.cjs'), s = bridge.state(); s.stats = { ...s.stats, jobs: 0 }; s.buildable = [['GATE_STONE1A', 144, 5], ['GATE_STONE1B', 145, 5], ['GATE_STONE2A', 146, 7], ['GATE_STONE2B', 147, 7], ['TOWER3', 112, 5], ['TOWER4', 113, 6], ['TOWER5', 114, 6]].map(([name, id, size]) => ({ name, id, size, cost: { stone: 10 } }));
    const row = '.'.repeat(300), f = F.plan(new Grid({ x0: -120, y0: -120, size: 300, kinds: Array(300).fill(row), heights: Array(300).fill(Array(300).fill(8)) }), s), g = f.outer.gates[0], raid = (x, y) => Array.from({ length: 6 }, (_, i) => ({ id: 400 + i, owner: 2, type: 'CHIMP_TYPE_SWORDSMAN', x, y, health: 100 }));
    s.buildings.push({ id: 77, owner: 1, type: 'STRUCT_GATE_MAIN', x: g.x - 3, y: g.y - 3, x2: g.x + 3, y2: g.y + 3, health: 100, size: 7 });
    const run = (foes, was) => { const c = new Commander({ session: 'c'.repeat(32) }); c.fort = f; c.say = () => {}; c.shut = was; c.doors = 1; s.enemies = foes; c.look(s); return c.war().find(o => o[0] === 'gate'); };
    assert.deepEqual(run(raid(g.x, g.y), false), ['gate', 77, 1]); assert.equal(run(raid(g.x + 85, g.y + 85), false), undefined); assert.deepEqual(run([], true), ['gate', 77, 0]);
  },
  async 'every tower engine gets a crew of two and then is manned'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'c'.repeat(32) }), s = bridge.state(); s.stats = { ...s.stats, jobs: 0 }; s.enemies = [];
    s.units = [{ id: 900, tribe: 0, type: 'CHIMP_TYPE_BALLISTA', x: 50, y: 50, health: 100 }, ...[901, 902, 903].map(id => ({ id, tribe: 20, type: 'CHIMP_TYPE_ENGINEER', x: 33, y: 40, health: 100 }))]; c.say = () => {}; c.look(s);
    const o = c.war().find(q => q[0] === 'group'); assert.equal(o.length, 3); assert.equal(c.expect[0].job, 'crew:900'); c.regiments[21] = 'crew:900'; for (const u of s.units.slice(1, 3)) u.tribe = 21; c.look(s); assert.ok(c.war().some(q => q[0] === 'man_siege' && q[1] === 21 && q[2] === 900));
    s.units[3].tribe = 21; c.cool = {}; c.orders = {}; c.expect = []; c.look(s); const split = c.war(); assert.ok(split.some(q => q[0] === 'group' && q.length === 3) && !split.some(q => q[0] === 'man_siege')); s.units[3].tribe = 23; // a third man who joined the crew is split off first
    for (const u of s.units.slice(1, 3)) Object.assign(u, { tribe: 0, x: 50, y: 51 }); s.units.push(...[904, 905].map(id => ({ id, tribe: 22, type: 'CHIMP_TYPE_ENGINEER', x: 33, y: 40, health: 100 }))); c.cool = {}; c.orders = {}; delete c.regiments[21]; c.look(s); assert.ok(c.crewed.has(900) && !c.war().some(q => q[0] === 'group')); // seated men have tribe 0 and still count
  },
  async 'riders hunt exposed workers and leave when his men come'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'c'.repeat(32) }), s = bridge.state(); s.stats = { ...s.stats, jobs: 0 }; c.say = () => {}; c.fort = { outer: { gateSide: 'N', gate: { x: 32, y: 0 } } };
    s.units = Array.from({ length: 8 }, (_, i) => ({ id: 500 + i, tribe: 40, type: 'CHIMP_TYPE_ARAB_HORSEMAN', x: 60, y: 90, health: 100 })); s.buildings.push({ id: 88, owner: 2, type: 'STRUCT_TOWER4', x: 130, y: 40, x2: 135, y2: 45, health: 100, size: 6 });
    const worker = (id, x, y) => ({ id, owner: 2, type: 'CHIMP_TYPE_QUARRY_MASON', x, y, health: 100 }); s.enemies = [worker(600, 80, 100), worker(601, 125, 45)]; c.look(s); const run = () => { c.orders = {}; return c.harass(40, s.units, { x: 60, y: 90 }, 'harass:a')[0]; };
    assert.deepEqual(run(), ['attack_unit', 40, 600]); // the one beyond his tower, not the one under it
    s.enemies.push(...Array.from({ length: 6 }, (_, i) => ({ id: 700 + i, owner: 2, type: 'CHIMP_TYPE_SWORDSMAN', x: 70, y: 92, health: 100 }))); c.look(s); assert.equal(run()[0], 'move');
  },
  async 'every lord has a doctrine and never the same siege twice in a row'() {
    const D = require('./doctrine.cjs'); assert.equal(Object.keys(D.LORDS).length, 25); assert.equal(D.choose([{ slot: 1, lord: 'local' }, { slot: 2, lord: 'SK_RAT' }], 1, 'x').raider, 26);
    for (const lord of Object.keys(D.LORDS)) { const who = [{ slot: 1, lord: 'local' }, { slot: 2, lord: 'SK_' + lord }], a = D.choose(who, 1, 'q'), b = D.choose(who, 1, 'q', { [lord]: { siege: a.siege } }); assert.notEqual(a.siege, b.siege); }
  },
  async 'every finished castle is closed, reachable and different, and no castle comes twice in a row'() {
    const B = require('./blueprint.cjs'); assert.ok(B.names().length >= 4); { const l = []; for (let i = 0; i < 24; i++) { const n = B.pick('match' + i, l); if (l.length) assert.notEqual(B.DESIGNS[n].family, B.DESIGNS[l.at(-1)].family); l.push(n); } assert.equal(new Set(l).size, B.names().length, 'every castle gets its turn'); } const seenShapes = new Set(); for (const name of B.names()) {
    const { Grid } = require('./planner.cjs'), F = require('./fortress.cjs'), flat = () => new Grid({ x0: -120, y0: -120, size: 300, kinds: Array(300).fill('.'.repeat(300)), heights: Array(300).fill(Array(300).fill(8)) }), foe = { x: 130, y: 30 }, keep = { x: 30, y: 30 };
    const g = flat(), f = B.place(g, null, keep, foe, name); assert.deepEqual(B.place(flat(), null, keep, foe, name), f); assert.equal(f.slots.length, B.load(name).slots.length); seenShapes.add(JSON.stringify(f.outer.walls)); assert.ok(f.plan.idea); assert.deepEqual(f.blocked, { pieces: 0, slots: 0 }); assert.ok(f.outer.gates.length === 4 && f.inner.gates.length === 4 && f.outer.decks.length >= 22); for (const r of [f.inner, f.outer]) assert.ok(r.stairs.length >= r.breaks - 1 || r.stairs.length >= 8);
    const solid = new Set(), put = (x, y, w, h) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) solid.add((x + i) + ',' + (y + j)); }; for (const w of f.outer.works) put(w.left, w.top, w.size, w.size); for (const w of f.outer.walls) { const [, , x1, y1, x2, y2] = w.orders[0]; put(x1, y1, x2 - x1 + 1, y2 - y1 + 1); }
    const b = f.outer.box, seen = new Set(), q = [[b.x1 - 30, b.y1 - 30]]; while (q.length) { const [x, y] = q.pop(), k = x + ',' + y; if (seen.has(k) || solid.has(k) || x < b.x1 - 31 || x > b.x2 + 31 || y < b.y1 - 31 || y > b.y2 + 31) continue; seen.add(k); for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (i || j) q.push([x + i, y + j]); } assert.ok(!seen.has('33,33'), 'a diagonal step gets in');
    const steps = g.walk({ x: 37, y: 32 }, f), used = new Set(); for (const s of f.slots) { assert.ok(steps(s.left, s.top - 1) < 200 || steps(s.left, s.top + s.h) < 200, s.name); for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) { const k = (s.left + i) + ',' + (s.top + j); assert.ok(!used.has(k) && !solid.has(k), s.name + ' overlaps'); used.add(k); } }
    assert.ok(Math.max(...f.slots.filter(s => s.name === 'BAKER').map(s => s.walk)) < 25); assert.ok(steps(b.x1 - 20, 40) < 200); // out through a gate
    const rock = flat(); for (let y = -20; y < 0; y++) for (let x = 0; x < 40; x++) rock.mark(x, y, x, y, '#'); const h = B.place(rock, null, keep, foe, name); assert.ok(h.blocked.pieces > 0 && h.outer.walls.every(w => { const [, , x1, y1, x2, y2] = w.orders[0]; for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) if (rock.at(x, y) === '#') return false; return true; })); } assert.equal(seenShapes.size, B.names().length);
  },
  async 'woodcutters go where the walk is short, not where the tree is near as the crow flies'() {
    const { Grid } = require('./planner.cjs'), rows = Array.from({ length: 60 }, (_, y) => Array.from({ length: 60 }, (_, x) => x === 30 && y < 55 ? '#' : x > 33 && x < 39 && y > 3 && y < 9 ? 'T' : x > 4 && x < 10 && y > 40 && y < 47 ? 'T' : '.').join('')), g = new Grid({ x0: 0, y0: 0, size: 60, kinds: rows, heights: Array(60).fill(Array(60).fill(8)) });
    const p = g.timber(3, g.walk({ x: 22, y: 6 })); assert.ok(p.x < 30, 'went around the rock'); // the wood behind the rock is 12 tiles away but 100 steps
  },
  async 'a fort stands within building range, near the workers, with stairs to its tower'() {
    const F = require('./fortress.cjs'), { Grid } = require('./planner.cjs'), g = () => new Grid({ x0: -120, y0: -120, size: 300, kinds: Array(300).fill('.'.repeat(300)), heights: Array(300).fill(Array(300).fill(8)) }), s = { buildable: [{ name: 'TOWER3', id: 112, cost: { stone: 15 } }] }, keep = { x: 30, y: 30 }, foe = { x: 170, y: 150 };
    const o = F.outpost(g(), s, { x: 120, y: 60 }, foe, keep); assert.ok(o && Math.abs(o.x - 30) <= 66 && Math.abs(o.y - 30) <= 66 && Math.hypot(o.x - 120, o.y - 60) < 48); assert.equal(o.stairs[0].orders[0][1], 27); { const [, , , y1, , y2] = o.stairs[0].orders[0]; assert.equal(y2 - y1, 4, 'five steps reach the ground, three leave the fort empty'); } assert.equal(o.deck.on, 'tower'); assert.equal(F.outpost(g(), s, { x: 175, y: 60 }, foe, keep), null);
  },
  async 'march orders stay few: no turning on the spot, refused marches wait'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'c'.repeat(32) }); c.near = []; c.orders = {}; assert.equal(c.calm([['move', 9, 1, 1]]).length, 1); assert.equal(c.calm([['move', 9, 5, 5]]).length, 0); assert.equal(c.calm([['build', 1, 2, 3], ['tax', 4]]).length, 2);
    assert.equal(c.calm(Array.from({ length: 40 }, (_, i) => ['move', 100 + i, 1, 1])).length, 12); c.traffic[9] = { at: Date.now() - 6000, fails: 3 }; assert.equal(c.calm([['move', 9, 1, 1]]).length, 0); c.traffic[9].fails = 0; assert.equal(c.calm([['move', 9, 1, 1]]).length, 1);
  },
  async 'mines may stand on a slope but not on rock, farms take thin grass but not a slope'() {
    const { Grid } = require('./planner.cjs'), make = (kinds, slope) => new Grid({ x0: 0, y0: 0, size: 20, kinds, heights: Array.from({ length: 20 }, (_, y) => Array.from({ length: 20 }, (_, x) => slope ? 8 + x : 8)) }), field = (c, x1, x2, rock) => Array.from({ length: 20 }, (_, y) => Array.from({ length: 20 }, (_, x) => rock && x === 6 ? '#' : x >= x1 && x <= x2 && y > 3 && y < 14 ? c : '.').join('')), at = { x: 10, y: 10 };
    assert.ok(make(field('I', 4, 9), true).deposit('IRON_MINE', 4, at)); assert.equal(make(field('S', 4, 8, true), true).deposit('QUARRY', 6, at), null); assert.ok(make(field('O', 4, 6), false).deposit('WHEATFARM', 9, at)); assert.equal(make(field('O', 4, 6), true).deposit('WHEATFARM', 9, at), null); assert.equal(make(field('O', 4, 4), false).deposit('WHEATFARM', 9, at), null);
  },
  async 'soldiers without a job far from home are called back'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'c'.repeat(32) }), s = bridge.state(); s.stats = { ...s.stats, jobs: 0 }; s.enemies = []; c.say = () => {}; c.fort = require('./blueprint.cjs').place(new (require('./planner.cjs').Grid)({ x0: -120, y0: -120, size: 300, kinds: Array(300).fill('.'.repeat(300)), heights: Array(300).fill(Array(300).fill(8)) }), null, { x: 30, y: 30 }, { x: 130, y: 30 });
    s.units = Array.from({ length: 12 }, (_, i) => ({ id: 800 + i, tribe: 55, type: 'CHIMP_TYPE_ARAB_SWORDSMAN', x: 110, y: 31, health: 100 })); c.look(s); assert.ok(c.war().some(o => o[0] === 'move' && o[1] === 55));
  },
  async 'gold that no order earned is noticed, even across a restart of the commander'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'c'.repeat(32) }), s = bridge.state(), heard = []; c.say = (e, d) => heard.push(e); s.stats = { ...s.stats, gameTime: 20000 }; s.gold = 500; c.look(s); assert.ok(!heard.includes('GOLD_FROM_OUTSIDE')); c.prev = null; const n = { ...s, gold: 40500 }; c.look(n); assert.ok(heard.includes('GOLD_FROM_OUTSIDE') && c.gift === 40000);
  },
  async 'the treasury: every coin in one box, no box pays for another'() {
    const { Budget } = require('./budget.cjs'), b = new Budget(), at = Date.now(); b.observe(3000, 'start', at); assert.ok(Math.abs(b.total - 3000) < 1); assert.ok(b.boxes.economy > 2200 && b.boxes.walls < 100);
    assert.equal(b.can('walls', 500), false); assert.equal(b.spend('walls', 500, false, at), false); assert.equal(b.spend('economy', 400, false, at), true); b.observe(3000, 'start', at + 300); assert.ok(Math.abs(b.total - 2600) < 1, 'a late snapshot is not income'); b.observe(2600, 'start', at + 2000); assert.ok(Math.abs(b.total - 2600) < 1); assert.equal(b.income(at + 2000), 0);
    b.observe(2720, 'growth', at + 4000); assert.ok(b.income(at + 4000) > 0); const army = b.boxes.army; assert.equal(b.can('army', army + 50), false); assert.equal(b.can('army', army + 50, true), true); // an attack may use the savings
    b.spend('army', 100, false, at + 5000); b.refund('army', 100); assert.ok(Math.abs(b.boxes.army - army) < 1); { const e = b.boxes.economy, w = b.boxes.walls, m = b.overflow("walls"); assert.ok(m > 0 && Math.abs(b.boxes.economy + b.boxes.walls - e - w) < 1 && b.boxes.economy >= 300); } const c = new Budget(JSON.parse(JSON.stringify(b))); assert.ok(Math.abs(c.total - b.total) < 1);
  },
  async 'a full chest is not emptied in the opening'() {
    const { Budget } = require('./budget.cjs'), b = new Budget(); let gold = 10000, now = Date.now(); for (let i = 0; i < 300; i++) { now += 400; b.observe(gold, 'start', now); for (const [box, cost] of [['walls', 70], ['army', 80], ['army', 155]]) if (b.spend(box, cost, false, now)) gold -= cost; } // two minutes of walls and soldiers asking for everything
    assert.ok(gold > 8000 && b.boxes.economy > 7500, 'left ' + gold);
  },
  async 'the next useful building is not starved by lesser ones'() { const src = fs.readFileSync(path.join(__dirname, 'strategy.cjs'), 'utf8'); assert.ok(/=== 'short' && rank\(n\) < 20\) break;/.test(src)); const order = src.match(/const PAYBACK = \[([^\]]*)\]/)[1]; assert.ok(order.indexOf('WOODSMAN') < order.indexOf('QUARRY') && order.indexOf('APPLEFARM') < order.indexOf('BARRACKS')); },
  async 'a town never stands without a guard, and an approaching raid opens every box'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'c'.repeat(32) }), s = bridge.state(), heard = []; c.say = e => heard.push(e); c.phase = 1; s.gold = 700; s.enemies = []; s.units = []; s.stats = { ...s.stats, jobs: 0, peasantsAvailable: 12, gameTime: 5000 };
    s.buildings.push({ id: 90, owner: 1, type: 'STRUCT_BARRACKS_STONE', x: 40, y: 40, x2: 44, y2: 44, health: 100, size: 5 }); s.goods.push({ id: 17, name: 'STORED_BOWS', amount: 10, buyCost: 155 }, { id: 19, name: 'STORED_SPEARS', amount: 10, buyCost: 100 }); c.look(s); c.budget.boxes.army = 0; c.budget.boxes.economy = 700;
    const guard = c.recruits(0); assert.ok(guard.some(o => o[0] === 'recruit' && o[1] === 22), 'archers although the army box is empty');
    s.enemies = Array.from({ length: 20 }, (_, i) => ({ id: 300 + i, owner: 2, type: 'CHIMP_TYPE_SWORDSMAN', x: 75, y: 80, health: 100 })); c.cool = {}; const far = s.enemies; s.enemies = [{ id: 390, owner: 2, type: 'CHIMP_TYPE_CATAPULT', x: 75, y: 80, health: 100 }]; const way = c.h.enemy; c.look(s); c.tracks[390].coming = false; c.look(s); assert.equal(c.alert, false, 'a parked catapult is no raid'); void way; s.enemies = far; c.look(s); assert.ok(c.alert && heard.includes('RAID_ON_THE_WAY')); const o = c.recruits(0); assert.ok(o.some(q => q[1] === 24), 'spearmen in a crisis');
  },
  async 'tax and rations are chosen together from the manual tables'() {
    const { policy } = require('./budget.cjs'), at = o => policy({ popularity: 62, trend: 0, tax: 3, rations: 2, food: 200, foodTrend: 10, people: 120, ...o });
    const c = at({}); assert.ok(c.rations >= 3 && c.tax >= 5 && c.sum >= 0, JSON.stringify(c)); assert.equal(at({ food: 60, foodTrend: 0 }).rations, 2); assert.equal(at({ food: 60 }).tax, 3); assert.ok(at({ trend: 200 }).tax > c.tax, 'ale and church pay in taxes');
    assert.ok(at({ popularity: 45 }).sum >= 4 || at({ popularity: 45 }).tax === 3); assert.ok(at({ popularity: 95 }).tax > c.tax); assert.equal(at({ food: 5 }).rations, 1);
  },
  async 'the watchdog sees what a watching player sees'() {
    const { inspect } = require('./watchdog.cjs'), men = (tribe, kind, n, x = 30) => Array.from({ length: n }, (_, i) => ({ id: tribe * 100 + i, tribe, type: 'CHIMP_TYPE_' + kind, x, y: 30 })), now = Date.now();
    const c = { s: { gold: 39000, popularityRaw: 9000, stats: { peasantsAvailable: 22, totalFood: 200 } }, h: { centre: { x: 30, y: 30 } }, mine: [...men(1, 'ARCHER', 6), ...men(1, 'ARAB_SWORDSMAN', 32), ...men(2, 'XBOWMAN', 6), ...men(3, 'SWORDSMAN', 8, 90)], regiments: { 1: 'wall:o1', 2: 'wall:o2' }, orders: { 2: { key: 'move,200,200', at: now } }, near: [], alert: false, shut: false, guns: [], crewed: new Set(), count: () => 1, fort: {}, postList: () => [1, 2, 3], phase: 5, phaseAt: now, plan: { name: 'GARRISON' }, budget: { boxes: { army: 30000 } } };
    inspect(c, now); c.dog.refused = Array.from({ length: 8 }, () => ({ t: now + 45000, k: 'buy 19' })); inspect(c, now + 20000); const seen = inspect(c, now + 46000).map(p => p.key); for (const k of ['wrong men 1', 'crowded 1', 'no job 3', 'stuck 2', 'idle people', 'idle gold', 'refused again and again']) assert.ok(seen.includes(k), k + ' not seen: ' + seen);
    c.mine = men(2, 'XBOWMAN', 6); c.orders = {}; c.s.gold = 500; c.budget.boxes.army = 100; c.s.stats.peasantsAvailable = 2; c.dog = null; delete c.dog; inspect(c, now); assert.deepEqual(inspect(c, now + 60000), [], 'a healthy camp is left alone');
  },
  async 'an ally is never a target, and the nearest enemy comes first'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'c'.repeat(32) }), s = bridge.state(); c.say = () => {}; s.stats = { ...s.stats, jobs: 0 }; s.players = [{ slot: 1, team: 1, lord: 'local', keepId: 10 }, { slot: 2, team: 2, lord: 'SK_WOLF', keepId: 20 }, { slot: 3, team: 1, lord: 'SK_SERGEANT', keepId: 21 }, { slot: 4, team: 2, lord: 'SK_SALADIN', keepId: 22 }];
    s.buildings.push({ id: 21, owner: 3, type: 'STRUCT_KEEP_ONE', x: 50, y: 60, x2: 52, y2: 62, health: 100, size: 3 }, { id: 22, owner: 4, type: 'STRUCT_KEEP_ONE', x: 260, y: 30, x2: 262, y2: 32, health: 100, size: 3 }); const men = (o, x) => Array.from({ length: 10 }, (_, i) => ({ id: o * 1000 + i, owner: o, type: 'CHIMP_TYPE_SWORDSMAN', x, y: 40, health: 100 })); s.enemies = [...men(3, 36), ...men(2, 125)];
    c.look(s); assert.equal(c.near.length, 0, 'the ally beside our keep is no attack'); assert.equal(s.friends.length, 10); assert.equal(c.h.target, 2); assert.equal(c.h.foes.length, 2); assert.ok(s.buildings.every(b => b.owner !== 3));
    const n = bridge.state(); Object.assign(n, { players: s.players.filter(p => p.slot !== 2), enemies: [], stats: s.stats }); n.buildings = [...n.buildings.filter(b => b.owner !== 2), { id: 22, owner: 4, type: 'STRUCT_KEEP_ONE', x: 260, y: 30, x2: 262, y2: 32, health: 100, size: 3 }]; c.mode = 'attack'; c.look(n); assert.equal(c.h.target, 4); assert.equal(c.mode, 'muster', 'a new enemy means a new plan');
  },
  async 'a farm counts as built although the game lists only its house'() { const src = fs.readFileSync(path.join(__dirname, 'strategy.cjs'), 'utf8'); assert.ok(/b\.x \+ reach\) \+ 1/.test(src) && /z \? b\.x \+ z - 1/.test(src)); const F = JSON.parse(src.match(/const FIELDS = (\{[^}]*\})/)[1].replace(/(\w+):/g, '"$1":')), { SIZES } = require('./sites.cjs'); for (const k in F) assert.equal(F[k], SIZES[k]); },
  async 'sands of time: fifty missions, exact ranks, real starting gold'() {
    const S = require('./sands.cjs'); assert.equal(S.missions.length, 50); assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => S.missions.filter(m => m.trail === n + 10).length), [5, 7, 9, 11, 9, 9]); const b = S.brief(1, 1); assert.deepEqual([b.name, b.allies, b.enemies, b.ourGold, b.enemyGold], ['A Noble Ally', ['Rat'], ['Nomad', 'Nomad', 'Nomad'], 2000, 4000]);
    assert.equal(S.rank(25 * 60, 50), 'Prince of the Sands'); assert.equal(S.rank(25 * 60 + 1, 50), 'Champion'); assert.equal(S.rank(50 * 60 + 1, 50), 'Tribesman'); assert.equal(S.seconds(85920), 2148); assert.throws(() => S.brief(1, 6)); assert.ok(S.missions.every(m => m.enemies.length && !m.enemies.join().includes('#')));
  },
  async 'the stockade is closed on every side and has two gates'() {
    const F = require('./fortress.cjs'), grid = { at: () => '.', nearest: k => k === 'S' ? { x: 110, y: 20 } : k === 'T' ? { x: 20, y: 110 } : null }, s = { buildable: [{ name: 'GATE_STONE1A', id: 144, size: 5, cost: { stone: 10 } }, { name: 'GATE_STONE1B', id: 145, size: 5, cost: { stone: 10 } }] }, r = F.stockade(grid, s, { x: 100, y: 100 });
    const M = new Set(); for (const w of r.walls) { const [, , x1, y1, x2, y2] = w.orders[0]; for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) M.add(x + ',' + y); } for (const w of r.works) for (let j = 0; j < w.size; j++) for (let i = 0; i < w.size; i++) M.add((w.left + i) + ',' + (w.top + j));
    const q = [[103, 103]], seen = new Set(['103,103']); while (q.length) { const [x, y] = q.pop(); assert.ok(x >= r.box.x1 && x <= r.box.x2 && y >= r.box.y1 && y <= r.box.y2, 'a gap in the ring near ' + x + ',' + y); for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const k = (x + i) + ',' + (y + j); if (!seen.has(k) && !M.has(k)) { seen.add(k); q.push([x + i, y + j]); } } }
    assert.equal(r.gates.length, 2); assert.ok(r.stone < 110, 'affordable: ' + r.stone); assert.ok(seen.size > 900);
  },
  async 'the army is chosen by calculation from the engine tables'() {
    const army = require('./army.cjs'), units = require('./units.json'), goods = [{ id: 17, buyCost: 155, buyAmount: 5 }, { id: 18, buyCost: 290, buyAmount: 5 }, { id: 23, buyCost: 125, buyAmount: 5 }, { id: 22, buyCost: 290, buyAmount: 5 }, { id: 24, buyCost: 290, buyAmount: 5 }, { id: 2, sellPrice: 20, sellAmount: 20 }];
    const own = army.mix(units, { BEDOUIN_SKIRMISHER: 100 }, goods, new Set([17, 18])), bought = army.mix(units, { BEDOUIN_SKIRMISHER: 100 }, goods, new Set()); assert.equal(own.shooters[0].name, 'ARCHER'); assert.equal(own.shooters.length, 6); assert.equal(own.shooters[1].name, 'BEDOUIN_SKIRMISHER'); assert.equal(bought.shooters[0].name, 'BEDOUIN_SKIRMISHER'); assert.equal(own.shields[0].name, 'ARAB_SWORDSMAN');
    const steel = army.mix(units, { SWORDSMAN: 30 }, goods, new Set([17, 18])); assert.equal(steel.shooters[0].name, 'XBOWMAN', 'bolts go through armour');
  },
  async 'rehearsal: castle first, then garrison, then army'() {
    const out = require('node:child_process').execFileSync(process.execPath, ['-e', "require('./rehearse.cjs').rehearse(14,{marks:[5,9,13]}).then(r=>console.log(JSON.stringify({t:r.table.map(t=>({m:t.minute,wall:t.ring,shots:(t.men.ARCHER||0)+(t.men.ARAB_SLINGER||0)+(t.men.BEDOUIN_SKIRMISHER||0)+(t.men.XBOWMAN||0),swords:t.men.ARAB_SWORDSMAN||0,shops:t.fletchers})),failed:r.said.filter(e=>/FAILED$/.test(e.event)).length})))"], { cwd: __dirname, encoding: 'utf8', timeout: 60000 }), r = JSON.parse(out), [a, b, c] = r.t; await bridge.sleep(400);
    assert.equal(r.failed, 0); assert.ok(a.shots >= 65, 'guards at the first raid: ' + a.shots); assert.ok(b.swords <= 4, 'no field army before the castle: ' + b.swords); assert.ok(c.wall > .7, 'wall at minute 13: ' + c.wall); assert.ok(b.shots >= 85, 'shooters before the first joint attack: ' + b.shots); assert.ok(c.shots >= 110, 'garrison: ' + c.shots); assert.ok(c.shops >= 12);
  },
  async 'a dying soldier is no target'() {
    const raw = fs.readFileSync(path.join(__dirname, 'crash-2026-12-26-afternoon', 'state.txt'), 'utf8'), s = bridge.parseState(raw, +raw.split('|')[1]); assert.ok(/^E\|16\|4\|CHIMP_TYPE_BEDOUIN_SAPPER\|\d+\|\d+\|0\r?$/m.test(raw)); assert.ok(!s.enemies.some(u => u.id === 16)); assert.ok(s.enemies.length > 300);
  },
  async 'two oxen for a near quarry, three for a far one'() {
    const src = fs.readFileSync(path.join(__dirname, 'strategy.cjs'), 'utf8'), dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y), body = src.match(/^  oxFor[^]*?(?=^  ox\(name, yard\))/m)[0], o = new Function('dist', 'return ({' + body.trim().replace(/\}\s*oxNeed/, '}, oxNeed') + '})')(dist);
    const yard = { type: 'STRUCT_GOODS_YARD', x: 392, y: 284 }, near = { type: 'STRUCT_QUARRY', x: 406, y: 258 }, far = { type: 'STRUCT_QUARRY', x: 470, y: 302 };
    o.own = [yard, near]; assert.equal(o.oxNeed(), 2); o.own = [yard, far]; assert.equal(o.oxNeed(), 3); o.own = [yard, near, near, far]; assert.equal(o.oxNeed(), 7);
  },
  async 'the general weighs the situation instead of following an order'() {
    const { weigh } = require('./general-auto.cjs'), ok = Array.from({ length: 12 }, () => ({ own: 8, need: 8 })), base = { home: { x: 388, y: 285 }, posts: ok, wall: 1, near: 0, homeShooters: 120, growth: 5, attacking: null, spare: { ARAB_SWORDSMAN: 70, XBOWMAN: 40, ARCHER: 40 }, foes: [{ slot: 3, x: 272, y: 423, men: 120, growth: 5 }, { slot: 4, x: 361, y: 508, men: 28, growth: 5 }, { slot: 5, x: 423, y: 530, men: 14, growth: 5 }] };
    let r = weigh(base)[0]; assert.equal(r.act, 'attack'); assert.notEqual(r.slot, 3, 'the weak ones first');
    assert.equal(weigh({ ...base, posts: ok.map(p => ({ own: 3, need: 8 })) })[0].act, 'hold', 'three men on a post: no march'); assert.equal(weigh({ ...base, wall: .6 })[0].act, 'hold', 'an open wall: no march'); assert.equal(weigh({ ...base, spare: { ARAB_SWORDSMAN: 10 } })[0].act, 'hold', 'a weak army: no march');
    assert.equal(weigh({ ...base, attacking: 4, near: 200, homeShooters: 90 })[0].act, 'home', 'home overrun');
  },
  async 'the castle never calls the army home from the field'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'd'.repeat(32) }), man = (id, tribe, x, y) => ({ id, tribe, x, y, type: 'CHIMP_TYPE_ARAB_SWORDSMAN', health: 20000 }); c.lean = true; c.big = true; c.h = { centre: { x: 388, y: 285 }, foes: [{ slot: 3 }] }; c.mine = [man(1, 463, 300, 440), man(2, 463, 302, 441), man(3, 7, 390, 290)];
    assert.deepEqual(c.keepField([['move', 463, 434, 296], ['move', 7, 384, 290], ['group', 1, 2], ['tax', 5]]), [['move', 7, 384, 290], ['tax', 5]]); c.h.foes = []; assert.equal(c.keepField([['move', 463, 434, 296]]).length, 1);
  },
  async 'what was bought is not sold back'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'e'.repeat(32) }); assert.deepEqual(c.noResale([['buy', 22, 0], ['sell', 22, 0], ['sell', 4, 0]]), [['buy', 22, 0], ['sell', 4, 0]]); assert.deepEqual(c.noResale([['sell', 22, 0], ['sell', 6, 0]]), [['sell', 6, 0]]); c.noTrees = true; assert.equal(c.noResale([['sell', 2, 0]]).length, 0);
  },
  async 'no two regiments are sent to the same tile'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'c'.repeat(32) }); const o = c.apart([['move', 5, 384, 282], ['move', 6, 384, 282], ['move', 7, 384, 282], ['tax', 5]]); const k = o.filter(q => q[0] === 'move').map(q => q[2] + ',' + q[3]); assert.equal(new Set(k).size, 3, k.join(' ')); assert.deepEqual(o[3], ['tax', 5]);
  },
  async 'a poor start is played lean: cheap soldiers, no outer wall, no unlock tricks'() {
    const { Commander } = require('./strategy.cjs'), c = new Commander({ session: 'c'.repeat(32) }), s = bridge.state(); c.say = () => {}; s.gold = 2000; s.enemies = []; s.units = []; s.stats = { ...s.stats, jobs: 0, gameTime: 1200, peasantsAvailable: 20 }; c.look(s); assert.equal(c.lean, true); { const first = c.table[0].build.map(q => q[0]); for (const n of ['FLETCHER', 'ARMOURY', 'BARRACKS_STONE', 'WOODSMAN', 'APPLEFARM']) assert.ok(first.includes(n), n + ' from the first minute'); assert.equal(c.table.length, 8); assert.ok(c.table[7].attack && c.table[6].army); } c.start = 20000; c.look(s); assert.equal(c.lean, false); c.start = 2000;
    s.buildings.push({ id: 91, owner: 1, type: 'STRUCT_BARRACKS_WOOD', x: 40, y: 40, x2: 44, y2: 44, health: 100, size: 5 }, { id: 92, owner: 1, type: 'STRUCT_BARRACKS_STONE', x: 50, y: 40, x2: 54, y2: 44, health: 100, size: 5 }); for (const id of [17, 18, 22, 23, 24]) s.goods.push({ id, name: 'X', amount: 20, buyCost: 100 }); s.stats.gameTime = 5000; c.phase = 3; c.wall = { inner: .5 }; c.look(s); c.budget.boxes.army = 1500; c.cool = {}; const kinds = new Set(c.recruits(1500).filter(o => o[0] === 'recruit').map(o => o[1])); assert.ok(kinds.has(22) && !kinds.has(23) && !kinds.has(27), [...kinds].join());
    { const w = c.budget.boxes; w.walls = 100; c.grand = false; c.size = 'camp'; c.wall = { inner: 0 }; const four = s.goods.find(g => g.id === 4); four.amount = 10; assert.equal(c.castleSize(s), 'keep'); four.amount = 80; c.sizeAt = 0; assert.equal(c.castleSize(s), 'keep'); c.sizeAt = 0; c.wall = { inner: 1 }; w.walls = 6000; assert.equal(c.castleSize(s), 'fortress'); } c.lean = true; c.grand = false; c.phase = 6; assert.ok(!c.notReady().includes('outer wall'));
  },
  async 'the server lists tools and rejects unknown ones'() { assert.equal((await rpc({ method: 'tools/list' })).tools.length, tools.length); assert.equal((await rpc({ method: 'tools/call', params: { name: 'toString' } })).isError, true); }
};
(async () => {
  snap(); let failed = 0, skipped = 0;
  for (const [name, run] of Object.entries(tests)) try { await run(); console.log('PASS', name); } catch (e) { if (/units\.json|[\\/]rehearsal[\\/]|crash-2026/.test(e.message)) { skipped++; console.log('SKIP', name, '(needs data recorded from your own game)'); continue; } failed++; console.log('FAIL', name, '\n', e.message); }
  clearInterval(loop); fs.rmSync(dir, { recursive: true, force: true }); console.log(failed ? failed + ' failed' : Object.keys(tests).length - skipped + ' passed, ' + skipped + ' skipped'); process.exitCode = failed ? 1 : 0;
})();
