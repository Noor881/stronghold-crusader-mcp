'use strict';
// Named companies keep a stretch of road free: together against whoever comes near, then back to the post. node roadguard.cjs <x> <y> <radius> <seconds> <tribe,tribe>
const b = require('./bridge-client.cjs'), [X, Y, R, secs] = process.argv.slice(2).map(Number), T = process.argv[6].split(',').map(Number), end = Date.now() + secs * 1000, D = (a, c) => Math.hypot(a.x - c.x, a.y - c.y), P = { x: X, y: Y }, FOE = /BEDOUIN|ARAB_|ARCHER|XBOW|SPEARMAN|PIKEMAN|MACEMAN|SWORDSMAN|KNIGHT|MONK|ENGINEER$|CATAPULT|TREBUCHET|BALLISTA/;
(async () => {
  const S = b.state().session, told = {}; let aim = null, kills = 0, at = 0;
  while (Date.now() < end) {
    const s = b.state(); if (s.status !== 'PLAYING') { await b.sleep(800); continue; } if (s.session !== S) break; const men = s.units.filter(u => u.health > 0 && T.includes(u.tribe)); if (!men.length) { console.log('road guard is gone'); break; }
    const c = { x: men.reduce((t, u) => t + u.x, 0) / men.length, y: men.reduce((t, u) => t + u.y, 0) / men.length }, foes = s.enemies.filter(u => u.health > 0 && FOE.test(u.type) && D(u, P) < R), strong = foes.length < men.length * 2.2; if (aim && !foes.some(u => u.id === aim)) { if (!s.enemies.some(u => u.id === aim)) kills++; aim = null; } if (!aim && strong && foes.length) aim = foes.sort((p, q) => D(p, c) - D(q, c))[0].id;
    const o = []; for (const t of T) { const l = men.filter(u => u.tribe === t); if (!l.length) continue; const key = aim ? 'a' + aim : 'p'; if (told[t]?.key === key && Date.now() - told[t].at < 27000 || !aim && D(l[0], P) < 9) continue; told[t] = { key, at: Date.now() }; o.push(aim ? ['attack_unit', t, aim] : ['move', t, X, Y]); } if (o.length) await b.batch(S, o);
    if (Date.now() - at > 20000) { at = Date.now(); console.log('min', (s.stats.gameTime / 2400).toFixed(1), 'road guard', men.length, 'at', Math.round(c.x) + ',' + Math.round(c.y), 'enemies near', foes.length, strong ? '' : 'TOO MANY', 'targets down', kills); } await b.sleep(1200);
  }
})();
