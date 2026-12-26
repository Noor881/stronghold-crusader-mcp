'use strict';
// Lead the men who stand in the field, man by man: soldiers are known by their own number, never by the number of their company.
// node assault.cjs <slot> <seconds> [hands-off]   hands-off: the swordsmen follow the user's own orders and are left alone
const b = require('./bridge-client.cjs'), fs = require('node:fs'), path = require('node:path'), slot = +process.argv[2], end = Date.now() + (+process.argv[3] || 300) * 1000, free = process.argv[4] === 'hands-off';
const D = (a, c) => Math.hypot(a.x - c.x, a.y - c.y), FOE = /BEDOUIN|ARAB_|ARCHER|XBOW|SPEARMAN|PIKEMAN|MACEMAN|SWORDSMAN|KNIGHT|MONK/, mid = l => ({ x: l.reduce((t, u) => t + u.x, 0) / l.length, y: l.reduce((t, u) => t + u.y, 0) / l.length });
(async () => {
  const S = b.state().session, told = {}, walk = {}, K = (s0 => { const q = s0.buildings.find(z => z.id === s0.players.find(p => p.slot === s0.ownSlot).keepId); return { x: q.x + 3, y: q.y + 3 }; })(b.state()); let turn = 0, spot = process.argv[5] ? { x: +process.argv[5], y: +process.argv[6] } : null, gathered = !spot; const REACH = spot ? 64 : 110, storm = process.argv[7] === 'storm'; if (storm) gathered = true;
  while (Date.now() < end) {
    const s = b.state(); if (s.status !== 'PLAYING') { await b.sleep(500); if (Date.now() > end) break; continue; } if (s.session !== S) break;
    const lord = s.enemies.find(u => u.owner === slot && /_LORD$/.test(u.type)); if (!lord) { console.log('*** THE LORD OF SLOT', slot, 'IS DEAD *** minute', (s.stats.gameTime / 2400).toFixed(1)); break; }
    const near = s.units.filter(u => u.health > 0 && u.tribe && D(u, lord) < REACH), sword = near.filter(u => /SWORDSMAN/.test(u.type)), bow = near.filter(u => /XBOWMAN|_ARCHER$/.test(u.type)), foes = s.enemies.filter(u => FOE.test(u.type)), his = foes.filter(u => u.owner === slot), guard = foes.filter(u => D(u, lord) < 32).length;
    // Every swordsman and crossbowman belongs to the attack, wherever he is: those at home march to the men in the field.
    let reg = {}; try { reg = JSON.parse(fs.readFileSync(path.join(b.DIR, 'strategy-memory.json'), 'utf8')).data.regiments || {}; } catch { /* being written */ }
    const wave = s.units.filter(u => u.health > 0 && (process.argv[7] !== 'field' || D(u, K) > 65) && u.tribe && D(u, lord) >= REACH && !/^wall/.test(reg[u.tribe] || '') && (/ARAB_SWORDSMAN|XBOWMAN|ENGINEER/.test(u.type) || /_ARCHER$/.test(u.type) && D(u, K) > 65));
    // first gather at the mouth of the lane, then strike with everything at once
    if (!gathered) { const field = [...near, ...wave], there = field.filter(u => D(u, spot) < 16); if (there.length >= field.length * .7 || foes.filter(u => there.some(z => D(z, u) < 16)).length > 8) { gathered = true; console.log('GATHERED', there.length, 'of', field.length); } }
    const companies = l => Object.values(l.reduce((t, u) => ((t[u.tribe] ??= []).push(u), t), {})), out = [], order = (t, ...o) => { const key = o.join(); if (told[t]?.key === key && Date.now() - told[t].at < 5000) return; if (told[t] && Date.now() - told[t].at < (o[0] === 'move' && key.split(',').length === 3 && told[t].key.startsWith('move') ? 6000 : 1300)) return; told[t] = { key, at: Date.now() }; out.push([o[0], t, ...o.slice(1)]); };
    fs.writeFileSync(path.join(b.DIR, 'campaign.json'), JSON.stringify({ t: Date.now(), tribes: [...new Set([...near, ...wave].map(u => u.tribe))] }));
    const open = guard <= Math.max(10, sword.length * .6) || !bow.length || storm; // armour alone goes straight for the lord
    if (!gathered) wave.push(...near); else for (const l of companies(bow)) { const m = mid(l), t = l[0].tribe, close = foes.filter(u => D(u, m) < 12), reach = foes.filter(u => D(u, m) < 40).sort((p, q) => D(p, m) - D(q, m)); if (close.length > l.length * .5) { const c = mid(close), d = Math.max(1, D(m, c)); order(t, 'move', Math.round(m.x + (m.x - c.x) / d * 12), Math.round(m.y + (m.y - c.y) / d * 12)); } else if (reach.length) order(t, 'attack_unit', reach[0].id); else order(t, 'attack_unit', lord.id); }
    if (!free && gathered) for (const l of companies(sword)) { const m = mid(l), t = l[0].tribe, c = foes.filter(u => D(u, m) < 10).sort((p, q) => D(p, m) - D(q, m))[0]; if (open) order(t, 'attack_unit', lord.id); else if (c) order(t, 'attack_unit', c.id); else if (bow.length) { const q = mid(bow), d = Math.max(1, D(q, lord)); order(t, 'move', Math.round(q.x + (lord.x - q.x) / d * 9), Math.round(q.y + (lord.y - q.y) / d * 9)); } }
    // One order to one fixed place; again only when a company has really stood still, for every new order makes it halt and form up.
    if (!spot && bow.length) { const q = bow.reduce((p, z) => D(z, lord) > D(p, lord) ? z : p); spot = { x: Math.round(q.x), y: Math.round(q.y) }; } const camp = spot || { x: 408, y: 474 };
    for (const l of companies(wave)) { if (l.length < 3 || D(mid(l), K) < 65 && (storm || gathered && l.length < 12) || !gathered && D(mid(l), camp) < 7) continue; const t = l[0].tribe, m = mid(l), w = walk[t]; if (!w || w.n !== l.length && Math.abs(w.n - l.length) > 3) { walk[t] = { n: l.length, x: m.x, y: m.y, at: Date.now() }; out.push(['move', t, camp.x, camp.y]); } else if (Date.now() - w.at > 7000) { if (D(m, w) < 2) out.push(['move', t, camp.x, camp.y]); Object.assign(w, { x: m.x, y: m.y, at: Date.now() }); } }
    if (out.length) await b.batch(S, out);
    if (turn++ % 7 === 0) console.log('min', (s.stats.gameTime / 2400).toFixed(1), 'swords', sword.length, sword.length ? 'nearest ' + Math.round(Math.min(...sword.map(u => D(u, lord)))) : '', 'bows', bow.length, bow.length ? 'nearest ' + Math.round(Math.min(...bow.map(u => D(u, lord)))) : '', '| on the way', wave.length, '| his men', his.length, 'guard', guard, '| LORD', lord.health);
    await b.sleep(900);
  }
})();
