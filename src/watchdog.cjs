'use strict';
// Looks over our own camp every few seconds and asks what a person watching would ask: does this make sense?
// inspect() names what is wrong; the commander repairs what it can and reports the rest in the feed as WATCHDOG.
const RANGED = /^(ARCHER|XBOWMAN|ARAB_BOW|ARAB_SLINGER|BEDOUIN_SKIRMISHER|BEDOUIN_HEAVY_CAMEL)$/, kind = u => u.type.replace('CHIMP_TYPE_', ''), dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const RIGHT = [[/^wall:/, RANGED, 9], [/^(harass|ranger):/, /^ARAB_HORSEMAN$/, 14], [/^(crew:|smelter|oil|battery|engineers)/, /^ENGINEER$/, 12], [/^raiders|^diggers/, /^(ARAB_SLAVE|MACEMAN)$/, 60], [/^archers/, RANGED, 60], [/^(infantry|guard|reserve)/, /^(?!ARCHER|XBOWMAN|ARAB_BOW|ENGINEER|ARAB_HORSEMAN|ARAB_SLAVE)/, 60]];
function inspect(c, now = Date.now()) {
  const s = c.s, w = c.dog ??= { since: {}, at: {}, refused: [] }, found = [], home = c.h.centre, byTribe = {}; for (const u of c.mine) (byTribe[u.tribe] ??= []).push(u);
  // A thing must stay wrong for a while before it counts; everything needs a moment to settle.
  const lasts = (key, wrong, ms, data = {}) => { if (!wrong) { delete w.since[key]; return; } const t = w.since[key] ??= now; if (now - t >= ms) found.push({ key, seconds: Math.round((now - t) / 1000), ...data }); };
  for (const id in byTribe) {
    const l = byTribe[id], job = c.regiments[id], rule = job && RIGHT.find(r => r[0].test(job)), wrong = rule ? l.filter(u => !rule[1].test(kind(u))) : [];
    lasts('wrong men ' + id, wrong.length > 1, 9000, { fix: 'regroup', tribe: +id, job, men: wrong.length, kinds: [...new Set(wrong.map(kind))].join(' ') }); lasts('crowded ' + id, !!rule && l.length > rule[2] + 3, 9000, { fix: 'regroup', tribe: +id, job, men: l.length });
    lasts('no job ' + id, !job && l.length > 3 && !l.some(u => /ENGINEER|LADDER|TUNNEL|CATAPULT|TREBUCHET|RAM|TOWER|SHIELD|BALLISTA/.test(kind(u))), 20000, { fix: 'regroup', tribe: +id, men: l.length });
    // Ordered to go somewhere and still on the same spot.
    const o = c.orders[id], p = { x: Math.round(l.reduce((t, u) => t + u.x, 0) / l.length), y: Math.round(l.reduce((t, u) => t + u.y, 0) / l.length) }, was = w.at[id]; if (!was || dist(was, p) > 4) w.at[id] = { ...p, t: now }; const goal = o && /^move,/.test(o.key) && o.key.split(',').slice(1).map(Number); lasts('stuck ' + id, !!goal && dist({ x: goal[0], y: goal[1] }, p) > 14 && now - (w.at[id]?.t ?? now) > 15000, 1000, { fix: 'unstick', tribe: +id, job, men: l.length, at: [p.x, p.y], goal });
  }
  const st = s.stats, bows = c.mine.filter(u => RANGED.test(kind(u))).length, posts = c.fort ? c.postList().length : 0, held = new Set(Object.values(c.regiments).filter(j => /^wall:/.test(j))).size, quiet = !c.near.length;
  lasts('idle people', st.peasantsAvailable > 18 && s.gold > 1500, 25000, { idle: st.peasantsAvailable, gold: s.gold, fix: 'put to work' });
  lasts('idle gold', s.gold > 6000 && c.budget && c.budget.boxes.army > 5000 && c.phase > 3, 40000, { gold: s.gold, fix: 'recruit' });
  lasts('empty towers', posts > held + 2 && bows > held * 6 + 11, 25000, { posts, held, bows });
  lasts('engines without crew', (c.guns || []).filter(g => !c.crewed.has(g.id)).length > 1 && c.count('ENGINEERS_GUILD') > 0, 45000, { engines: c.guns?.length, crewed: c.crewed?.size });
  lasts('gates shut for nothing', c.shut === true && quiet && !c.alert, 15000, { fix: 'open' }); lasts('gates open to the enemy', c.shut === false && c.near.filter(f => dist(f, home) < 40).length > 5, 4000, { fix: 'shut' });
  lasts('phase stands still', now - c.phaseAt > 200000 && !c.plan.attack, 1000, { phase: c.plan.name, fix: 'move on' }); lasts('hunger', st.totalFood < 20, 8000, { food: st.totalFood }); lasts('people leave', s.popularityRaw < 4800, 10000, { popularity: Math.round(s.popularityRaw / 100) });
  // The same refusal over and over is a decision made wrongly, not bad luck.
  w.refused = w.refused.filter(r => now - r.t < 20000); const same = {}; for (const r of w.refused) same[r.k] = (same[r.k] || 0) + 1; for (const k in same) if (same[k] >= 6) found.push({ key: 'refused again and again', order: k, times: same[k], fix: 'pause', seconds: 20 });
  return found;
}
module.exports = { inspect, RIGHT };
