'use strict';
// Form the army the operator has decided on and hand it to siege.cjs. node muster.cjs <slot> <archers>
const b = require('./bridge-client.cjs'), fs = require('node:fs'), path = require('node:path'), slot = +process.argv[2], want = +process.argv[3] || 80;
(async () => {
  const s = b.state(), reg = JSON.parse(fs.readFileSync(path.join(b.DIR, 'strategy-memory.json'), 'utf8')).data.regiments || {}, job = u => reg[u.tribe] || '';
  const alive = s.units.filter(u => u.health > 0), swords = alive.filter(u => /ARAB_SWORDSMAN/.test(u.type)), bows = alive.filter(u => /XBOWMAN|_ARCHER$/.test(u.type)), size = {}; for (const u of alive) size[job(u)] = (size[job(u)] || 0) + 1;
  // free men first, then the keep roof, then one by one from the fullest wall post, never below six
  const take = bows.filter(u => !/^wall/.test(job(u))), roof = bows.filter(u => /^wall:k([1-9]|1\d)$/.test(job(u))); take.push(...roof); const posts = bows.filter(u => /^wall:i/.test(job(u)));
  while (take.length < want) { posts.sort((p, q) => size[job(q)] - size[job(p)]); const u = posts[0]; if (!u || size[job(u)] <= 6) break; posts.shift(); size[job(u)]--; take.push(u); }
  const archers = take.slice(0, want), cut = (l, n) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, i * n + n)), G = [...cut(swords, 15).map(l => ['front', l]), ...cut(archers, 17).map(l => ['back', l])];
  const r = await b.batch(s.session, G.map(([, l]) => ['group', ...l.map(u => u.id)])), plan = { session: s.session, slot, front: [], back: [], stage: 'march' };
  r.replies.forEach((x, i) => { const m = /^issued:group:(\d+)/.exec(x); if (m) plan[G[i][0]].push(+m[1]); else console.log('refused', x); });
  fs.writeFileSync(path.join(b.DIR, 'campaign.json'), JSON.stringify({ t: Date.now(), tribes: [...plan.front, ...plan.back] })); fs.writeFileSync(path.join(b.DIR, 'siege-plan.json'), JSON.stringify(plan));
  console.log('army for Nomad', slot, ':', swords.length, 'swordsmen,', archers.length, 'archers | home keeps', alive.filter(u => /ARCHER|XBOW|SLING|SKIRM/.test(u.type)).length - archers.length, 'shooters | companies', plan.front.join(','), '+', plan.back.join(','));
})();
