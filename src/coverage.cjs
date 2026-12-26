'use strict';
// Live feature coverage: tries every building, castle piece, good, unit and order the game offers, and reports only observed effects.
// Usage: node coverage.cjs [phase ...]   phases: economy castle buildings troops orders siege
const fs = require('node:fs'), path = require('node:path'), bridge = require('./bridge-client.cjs'), { Grid, home, castle } = require('./planner.cjs'), { sizeOf } = require('./sites.cjs');
const FILE = path.join(__dirname, 'coverage-report.json'), want = process.argv.slice(2), report = fs.existsSync(FILE) && want.length ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { features: {} };
const now = () => bridge.state(), session = now().session, short = JSON.stringify;
if (now().status !== 'PLAYING') { console.log('No match is running:', short(now())); process.exit(1); }
const note = (name, status, detail) => { const old = report.features[name]; if (old?.status !== 'verified' || status === 'verified') report.features[name] = { status, detail }; };
async function run(label, orders, names) {
  if (!orders.length) return [];
  orders = orders.map(o => o[0] === 'build' && o.length === 4 && !/castle/.test(label) ? [...o, 0, 25] : o); // let the engine shift a rejected site
  const r = await bridge.command({ session, orders });
  if (!r.results) { console.log(label, r.status); return []; }
  r.results.forEach((x, i) => note(names?.[i] ?? x.order[0], x.status, x.reason ?? x.evidence));
  console.log(label, short(r.totals)); return r.results;
}
const has = t => bridge.own(now()).some(b => b.type === 'STRUCT_' + t), stock = id => bridge.amount(now(), id);
async function buy(targets) { // {good: amount}
  for (let round = 0; round < 12; round++) {
    const orders = []; let gold = now().gold;
    for (const [id, n] of Object.entries(targets)) { const g = now().goods.find(x => x.id === +id); let left = n - g.amount; while (left > 0 && orders.length < 150 && g.buyAmount > 0 && gold > g.buyCost + 200) { orders.push(['buy', +id, 0]); left -= g.buyAmount; gold -= g.buyCost; } }
    if (!orders.length) return; const before = short(Object.keys(targets).map(stock)); await run('buy', orders, orders.map(o => 'buy ' + now().goods.find(g => g.id === o[1]).name)); if (short(Object.keys(targets).map(stock)) === before) return;
  }
}
// The stockpile holds one kind of good per square, so a wide stock needs several of them side by side.
async function stores(n) {
  const s = now(), g = await Grid.read(session), y = bridge.own(s).filter(b => b.type === 'STRUCT_GOODS_YARD'), o = []; if (y.length >= 4 * (n + 1)) return;
  for (let i = 0; i < n; i++) { const p = g.take('STORES', 5, y[0], 40, 0); if (p) o.push(['build', 52, p.x, p.y]); }
  await run('stockpiles', o, o.map(() => 'build STORES'));
}
const phases = {
  async economy() {
    const s = now(), g = await Grid.read(session), h = home(s), first = [];
    for (const [id, n] of [[80, 'GRANARY'], [81, 'ARMOURY'], [77, 'TRADEPOST'], [54, 'HOVEL'], [54, 'HOVEL'], [54, 'HOVEL']]) { const m = s.buildable.find(x => x.id === id); if (!m || n !== 'HOVEL' && has(n)) continue; const p = g.take(n, sizeOf(m), { x: h.centre.x, y: h.centre.y + 16 }, 50); if (p) first.push(['build', id, p.x, p.y]); }
    await run('essentials', first, first.map(o => 'build ' + s.buildable.find(m => m.id === o[1]).name));
    await stores(5);
    await run('settings', [['rations', 3], ['tax', 4]]); await run('settings back', [['rations', 2]]);
    await buy({ 2: 220, 4: 250, 6: 20, 8: 40, 10: 80 });
    const arm = bridge.own(now()).find(b => b.type === 'STRUCT_ARMOURY'); if (arm) await run('armoury extension', [['build', 81, arm.x - 2, arm.y + 2], ['build', 81, arm.x + 6, arm.y + 2]], ['extend ARMOURY', 'extend ARMOURY']); // it must touch the first one
    await run('sell', [['sell', 2, 0], ['sell', 4, 0]], ['sell wood', 'sell stone']);
  },
  async castle() {
    await buy({ 2: 80, 4: 400, 8: 30 });
    let s = now(); const g = await Grid.read(session), pick = n => s.buildable.find(m => n.test(m.name));
    const c = castle(g, s, { gate: pick(/^GATE_STONE2A/) ?? pick(/^GATE_MAIN|^GATEHOUSE/), tower: pick(/^TOWER3$/) }), before = g;
    console.log('castle', short(c.box), 'gate side', c.gateSide, 'blocked', c.blockedTiles);
    await run('castle towers and gate', c.structures, c.structures.map(o => 'build ' + s.buildable.find(m => m.id === o[1]).name));
    const drags = async (name, lines, kinds) => {
      lines = lines.map(([k, id, a, b, c, d]) => [k, id, Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)]); if (!lines.length) return; const a = await Grid.read(session); await run(name, lines, lines.map(() => name)); await bridge.waitFor(x => x.stats?.jobs === 0, 15000); await bridge.sleep(1200); const b = await Grid.read(session);
      let hit = 0, all = 0; for (const [, , ax, ay, bx, by] of lines) for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) { all++; if (kinds.test(b.at(x, y)) && !kinds.test(a.at(x, y))) hit++; }
      note(name, hit ? 'verified' : 'issued-not-observed', { changedTiles: hit, plannedTiles: all }); console.log(name, hit + '/' + all, 'tiles; stone', stock(4));
    };
    await drags('wall', c.walls, /[WC]/);
    await buy({ 4: 150 });
    const w = c.walls[0], q = c.walls[1]; if (w) await drags('crenel', [['line', 26, w[2], w[3], w[4], w[5]]], /C/);
    if (q) { const inX = q[2] === q[4] ? (q[2] === c.box.x1 ? 1 : -1) : 0, inY = inX ? 0 : q[3] === c.box.y1 ? 1 : -1, mx = (q[2] + q[4]) >> 1, my = (q[3] + q[5]) >> 1; await drags('stairs', [['line', 27, mx + inX, my + inY, mx + inX * 5, my + inY * 5]], /Z/); }
    await drags('low wall', [['line', 46, c.box.x1 + 2, c.box.y2 - 3, c.box.x1 + 7, c.box.y2 - 3]], /L/);
    await drags('moat', c.moat, /[Mg]/);
    await drags('pitch ditch', [['line', 99, c.box.x2 + 9, c.box.y1, c.box.x2 + 9, c.box.y1 + 6]], /p/);
    s = now(); const rest = s.buildable.filter(m => m.order === 'build' && /^(TOWER|GATE|DRAWBRIDGE|BRAZIER|KILLING)/.test(m.name)), g2 = await Grid.read(session), h = home(s), more = [];
    for (const m of rest) { const p = g2.take(m.name, sizeOf(m), { x: h.centre.x, y: c.box.y1 - 16 }, 60); if (p) more.push([m, ['build', m.id, p.x, p.y]]); }
    await buy({ 4: 250, 2: 80, 8: 30 }); await run('every tower and gate', more.map(x => x[1]), more.map(([m]) => 'build ' + m.name));
    s = now(); const big = bridge.own(s).filter(b => /TOWER[345]$/.test(b.type)), eng = s.buildable.filter(m => /^(MANGONEL|BALLISTA)$/.test(m.name)), top = big.length ? eng.map((m, i) => ['build', m.id, (big[i % big.length].x + big[i % big.length].x2) >> 1, (big[i % big.length].y + big[i % big.length].y2) >> 1]) : [];
    await run('tower engines', top, eng.map(m => 'build ' + m.name));
    const gates = bridge.own(s).filter(b => /GATE/.test(b.type)); if (gates.length) await run('gates', [['gate', gates[0].id, 0]]), await run('gates', [['gate', gates[0].id, 1]]);
  },
  async buildings() {
    let s = now(); const g = await Grid.read(session), h = home(s), c = castle(g, s), list = s.buildable.filter(m => m.order === 'build' && !/^(TOWER|GATE|DRAWBRIDGE|MANGONEL|BALLISTA|BRAZIER|KILLING|STAIR)/.test(m.name));
    g.mark(c.box.x1 - 6, c.box.y1 - 6, c.box.x2 + 6, c.box.y2 + 6, 'r'); // leave the castle footprint free
    const todo = [], skipped = [];
    for (const m of list.sort((a, b) => sizeOf(b) - sizeOf(a))) {
      const dep = { QUARRY: 'S', IRON_MINE: 'I', PITCH_WORKINGS: 'm' }[m.name] ?? (/FARM$/.test(m.name) ? 'O' : null), from = dep ? g.nearest(dep, h.centre) : { x: h.centre.x + (h.centre.x - h.enemy.x > 0 ? 24 : -24), y: h.centre.y };
      const p = from && g.take(m.name, sizeOf(m), { x: Math.round(from.x), y: Math.round(from.y) }, dep ? 90 : 75);
      if (p) todo.push([m, ['build', m.id, p.x, p.y]]); else { skipped.push(m.name); note('build ' + m.name, 'no-site', dep ? 'The map has no usable ' + { S: 'stone', I: 'iron', m: 'pitch swamp', O: 'oasis grass' }[dep] : 'No free level ground'); }
    }
    console.log('planned', todo.length, 'skipped', short(skipped));
    todo.sort((a, b) => a[0].cost.gold - b[0].cost.gold);
    for (let i = 0; i < todo.length; i += 20) {
      const part = todo.slice(i, i + 20), sum = k => part.reduce((t, [m]) => t + m.cost[k], 0);
      await buy({ 2: Math.min(sum('wood') + 10, 400), 4: Math.min(sum('stone') + 5, 200), 6: sum('iron'), 8: sum('pitch') });
      await run('buildings ' + i, part.map(x => x[1]), part.map(([m]) => 'build ' + m.name));
    }
  },
  async troops() {
    await buy({ 17: 15, 18: 10, 19: 10, 20: 10, 21: 10, 22: 10, 23: 20, 24: 20, 10: 100, 2: 80 });
    const s = now(), g = await Grid.read(session), h = home(s), o = []; for (let i = 0; i < 6; i++) { const p = g.take('HOVEL', 4, { x: h.centre.x, y: h.centre.y + 45 }, 60); if (p) o.push(['build', 54, p.x, p.y]); }
    await run('hovels', o, o.map(() => 'build HOVEL'));
    for (let round = 0; round < 6; round++) { // as many as there are peasants, all in one batch
      const left = Object.entries(bridge.CHIMPS).filter(([, n]) => report.features['recruit ' + n.slice(11)]?.status !== 'verified'); if (!left.length) break;
      const free = await bridge.waitFor(x => x.stats?.peasantsAvailable > 0, 8000); if (!free) break; const part = left.slice(0, free.stats.peasantsAvailable);
      await run('recruit ' + part.length, part.map(([id]) => ['recruit', +id, 1]), part.map(([, n]) => 'recruit ' + n.slice(11)));
    }
  },
  async orders() {
    let s = now(); const h = home(s), army = [...new Set(s.units.filter(u => u.tribe > 0 && Object.values(bridge.CHIMPS).includes(u.type)).map(u => u.tribe))], spot = { x: h.centre.x + 14, y: h.centre.y + 22 };
    await run('all move', army.map(t => ['move', t, spot.x, spot.y])); await run('stance', army.slice(0, 3).map((t, i) => ['stance', t, i])); await run('stop', army.slice(0, 1).map(t => ['stop', t]));
    if (army[0]) await run('patrol', [['patrol', army[0], spot.x, spot.y, spot.x + 20, spot.y]]);
    const w = bridge.own(s).filter(b => /WORKSHOP|WOODCUTTER|MINE/.test(b.type)); if (w[0]) await run('sleep', [['sleep', w[0].id]]), await run('sleep back', [['sleep', w[0].id]]);
    const hurt = bridge.own(s).find(b => /TOWER|GATE/.test(b.type)); if (hurt) await run('repair', [['repair', hurt.id]]);
    const smith = bridge.own(s).find(b => /FLETCHER/.test(b.type)); if (smith) await run('produce', [['produce', smith.id, 18]]);
    await run('autotrade', [['autotrade', 2, 20, 200, 1]]); await run('autotrade off', [['autotrade', 2, 0, 0, 0]]); await run('speed', [['speed', 80]]);
    const junk = bridge.own(s).find(b => /POND|GARDEN|STATUE|MAYPOLE|GALLOWS/.test(b.type)); if (junk) { await run('delete', [['delete', (junk.x + junk.x2) >> 1, (junk.y + junk.y2) >> 1]]); const gone = await bridge.waitFor(x => x.buildings && !x.buildings.some(b => b.id === junk.id), 4000); note('delete', gone ? 'verified' : 'issued-not-observed', junk); console.log('delete', gone ? 'verified' : 'not observed'); }
  },
  async siege() {
    let s = now(); const h = home(s), g = await Grid.read(session), tribe = s.units.find(u => u.type === 'CHIMP_TYPE_ENGINEER' && u.tribe > 0)?.tribe; if (!tribe) return note('siege', 'blocked', 'no engineers');
    for (const [code, name] of [[1014, 'CATAPULT'], [1015, 'TREBUCHET'], [1016, 'SIEGE_TOWER'], [1017, 'PORTABLE_SHIELD'], [1018, 'BATTERING_RAM'], [1060, 'ARAB_BALLISTA']]) {
      const p = g.take('TENT', 5, { x: h.centre.x + 20, y: h.centre.y + 28 }, 40); if (!p) continue; const known = new Set(now().buildings.map(b => b.id));
      await run('siege ' + name, [['siege', tribe, code, p.x, p.y]], ['siege ' + name]); const ok = await bridge.waitFor(x => x.buildings?.some(b => !known.has(b.id) && /SIEGE_TENT/.test(b.type)), 4000); note('siege ' + name, ok ? 'verified' : 'issued-not-observed', ok ? 'tent placed' : 'no tent'); console.log(name, ok ? 'tent placed' : 'no tent');
    }
  }
};
(async () => {
  for (const p of want.length ? want : Object.keys(phases)) { console.log('=== ' + p, 'gold', now().gold); try { await phases[p](); } catch (e) { note('phase ' + p, 'error', e.message); console.log('ERROR', e.stack); } fs.writeFileSync(FILE, JSON.stringify(report, null, 1)); }
  const all = Object.entries(report.features), by = {}; for (const [k, v] of all) (by[v.status] ??= []).push(k);
  for (const [k, v] of Object.entries(by)) console.log(k, v.length + ':', v.join(', '));
})();
