'use strict';
// The first minute, in the right order: market, storage, armouries, then every recruiting post inside the inner castle. node opening.cjs
const b = require('./bridge-client.cjs'), { Grid } = require('./planner.cjs'), fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
(async () => {
  const s0 = b.state(), S = s0.session, w = JSON.parse(fs.readFileSync(path.join(b.DIR, 'castle-plan.json'), 'utf8')); if (w.session !== S) return console.log('the castle plan belongs to another match');
  const k = s0.buildings.find(q => q.id === s0.players.find(p => p.slot === s0.ownSlot).keepId), C = { x: k.x + 3, y: k.y + 3 }, id = n => s0.buildable.find(m => m.name === n).id, has = n => b.own(b.state()).filter(q => q.type === 'STRUCT_' + n).length, stock = i => b.amount(b.state(), i) ?? 0, say = t => console.log('min', (b.state().stats.gameTime / 2400).toFixed(1), t);
  // inside the cross: the north to south hall and the west to east hall
  const hall = (l, t, z) => l >= C.x - 11 && l + z <= C.x + 16 && t >= C.y - 35 && t + z <= C.y + 32 || l >= C.x - 41 && l + z <= C.x + 42 && t >= C.y - 10 && t + z <= C.y + 13;
  const place = async (name, size, from) => { if (has(name)) return true; for (let i = 0; i < 6; i++) { const g = new Grid(await b.terrain(S, C.x, C.y, 60)); for (const q of w.keepFree) if ('.O'.includes(g.at(q[0], q[1]))) g.mark(q[0], q[1], q[0], q[1], 'r'); const t = g.take(name, size, from, 45, i < 3 ? 1 : 0, (l, y) => hall(l, y, size)); if (!t) return say(name + ': no room inside'), false; const r = await b.batch(S, [['build', id(name), t.x, t.y]]); await b.sleep(700); if (has(name)) return say(name + ' stands at ' + t.x + ',' + t.y), true; if (i === 5) say(name + ' failed: ' + r.replies[0]); from = { x: from.x + 4, y: from.y + 3 }; } return false; };
  const buy = async (i, n) => { for (let t = 0; t < 12 && stock(i) < n; t++) { await b.batch(S, Array.from({ length: 8 }, () => ['buy', i, 0])); await b.sleep(400); } };
  await place('TRADEPOST', 5, { x: C.x + 9, y: C.y - 6 });
  const more = (y, a) => new Promise(r => spawn(process.execPath, ['stores.cjs', y, a], { cwd: __dirname, stdio: 'inherit' }).on('close', r));
  await more(24, 0); await buy(2, 80); await place('ARMOURY', 4, { x: C.x - 9, y: C.y + 2 }); await more(24, 4); await buy(4, 100);
  await place('BARRACKS_STONE', 10, { x: C.x, y: C.y + 20 }); await place('BEDOUIN_STOCKADE', 10, { x: C.x - 24, y: C.y }); await place('BARRACKS_WOOD', 10, { x: C.x + 26, y: C.y }); await place('ENGINEERS_GUILD', 10, { x: C.x, y: C.y - 24 });
  say('opening done: yards ' + has('GOODS_YARD') + ', armouries ' + has('ARMOURY') + ', wood ' + stock(2) + ', stone ' + stock(4) + ', gold ' + b.state().gold);
})();
