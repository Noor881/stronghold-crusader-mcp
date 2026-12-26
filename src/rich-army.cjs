'use strict';
// Plenty of gold, few people: every man becomes the best soldier. Arms are bought ahead. node rich-army.cjs <crossbowmen> <swordsmen> <engineers> <seconds> [gold to keep]
const b = require('./bridge-client.cjs'), [wantX, wantS, wantE, secs, keep = 1500] = process.argv.slice(2).map(Number), end = Date.now() + secs * 1000;
(async () => {
  const S = b.state().session, n = (s, r) => s.units.filter(u => u.health > 0 && r.test(u.type)).length; let s, said = {}, turn = 0, lot = {}; require('node:fs').writeFileSync(require('node:path').join(b.DIR, 'no-resale.json'), JSON.stringify({ session: S, ids: [2, 4, 7, 10, 18, 20, 22, 23, 24] }));
  while (Date.now() < end) { s = b.state(); if (s.status !== 'PLAYING') { await b.sleep(700); continue; } if (s.session !== S) break; const x = n(s, /XBOWMAN/), w = n(s, /_SWORDSMAN$/) - n(s, /ARAB_SWORDSMAN/), e = n(s, /ENGINEER$/); if (x >= wantX && w >= wantS && e >= wantE) break;
    const have = i => b.amount(s, i) ?? 0, idle = s.stats.peasantsAvailable, rich = s.gold > keep, o = []; let left = idle;
    if (rich) for (const [id, min] of [[18, x < wantX ? 10 : 0], [23, x < wantX ? 10 : 0], [22, w < wantS ? 10 : 0], [24, w < wantS ? 10 : 0]]) if (have(id) < min && Date.now() - (lot[id] || 0) > 2500) { lot[id] = Date.now(); o.push(['buy', id, 0]); }
    if (e < wantE && left > 0 && b.own(s).some(q => /ENGINEER/.test(q.type))) { o.push(['recruit', 30, 1]); left--; }
    while (left > 0 && rich) { const bolt = x < wantX && (w >= wantS || turn % 2 === 0), k = left >= 5 ? 5 : 1; turn++; if (bolt && have(18) >= k && have(23) >= k) o.push(['recruit', 23, k]); else if (w < wantS && have(22) >= k && have(24) >= k) o.push(['recruit', 27, k]); else if (x < wantX && have(18) >= k && have(23) >= k) o.push(['recruit', 23, k]); else break; left -= k; if (o.length > 8) break; }
    if (o.length) { const r = await b.batch(S, o); r.replies.forEach((q, i) => { if (/^refused/.test(q) && !said[o[i][1] + q]) { said[o[i][1] + q] = 1; console.log(o[i].join('|'), q); } }); } await b.sleep(700); }
  s = b.state(); console.log('crossbowmen', n(s, /XBOWMAN/), 'swordsmen', n(s, /_SWORDSMAN$/) - n(s, /ARAB_SWORDSMAN/), 'engineers', n(s, /ENGINEER$/), 'gold', s.gold, 'minute', (s.stats.gameTime / 2400).toFixed(1));
})();
