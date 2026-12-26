'use strict';
// Few shooters: strong crews on the posts that matter instead of one man everywhere. Never touches companies the user selected. node manposts.cjs <men per post> <post numbers, comma separated>
const b = require('./bridge-client.cjs'), fs = require('node:fs'), path = require('node:path'), n = +process.argv[2] || 6, D = (a, c) => Math.hypot(a.x - c.x, a.y - c.y), F = path.join(b.DIR, 'campaign.json');
(async () => {
  const s = b.state(), S = s.session, w = JSON.parse(fs.readFileSync(path.join(b.DIR, 'castle-plan.json'), 'utf8')), q = s.buildings.find(z => z.id === s.players.find(p => p.slot === s.ownSlot).keepId), K = { x: q.x + 3, y: q.y + 3 }, list = process.argv[3].split(',').map(i => w.posts[+i]).filter(Boolean), pool = s.units.filter(u => u.health > 0 && u.tribe > 0 && u.tribe < 400 && D(u, K) < 72 && /XBOWMAN|SKIRMISHER|_ARCHER$/.test(u.type)), T = [], to = [];
  for (const p of list) { const crew = pool.sort((x, y) => D(x, p) - D(y, p)).splice(0, n); if (crew.length < 2) break; const r = await b.batch(S, [['group', ...crew.map(u => u.id)]]), t = +(/^issued:group:(\d+)/.exec(r.replies[0])?.[1] || 0); if (t) { T.push(t); to.push(p); fs.writeFileSync(F, JSON.stringify({ t: Date.now() + 1800000, tribes: T })); } await b.sleep(150); }
  await b.sleep(1300); const r = await b.batch(S, T.map((t, i) => ['move', t, to[i].x, to[i].y])); console.log('crews', T.length, 'refused', r.replies.filter(x => /^refused/.test(x)).length); await b.sleep(20000);
  const v = b.state(); console.log(T.map((t, i) => (to[i].on || 'wall') + ' ' + to[i].x + ',' + to[i].y + ': ' + v.units.filter(u => u.tribe === t && u.health > 0 && D(u, to[i]) < 6).length + '/' + v.units.filter(u => u.tribe === t && u.health > 0).length).join(' | '));
})();
