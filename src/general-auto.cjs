'use strict';
// The general: no fixed order of moves. Every few seconds he looks at the whole war, weighs his options against each other and takes the best one.
// The commander (strategy.cjs) runs the castle; the general decides war and peace: whom to attack, when, with what is spare, and when home comes first.
// node general-auto.cjs [seconds]
const b = require('./bridge-client.cjs'), fs = require('node:fs'), path = require('node:path'), { spawn, execFile } = require('node:child_process'), { forecast } = require('./forecast.cjs');
const MEN = /BEDOUIN|ARAB_|ARCHER|XBOW|SPEARMAN|PIKEMAN|MACEMAN|SWORDSMAN|KNIGHT|MONK/, SHOOT = /ARCHER|XBOW|ARAB_BOW|SLINGER|SKIRMISHER/, D = (a, c) => Math.hypot(a.x - c.x, a.y - c.y), k = u => u.type.slice(11), LOG = path.join(b.DIR, 'general.log');

// Weigh the options. Pure: a picture of the war in, the options with their worth out, best first.
function weigh(w) {
  const o = [], thin = w.posts.filter(p => p.own < p.need * .75).length, strain = w.near / Math.max(1, w.homeShooters), sound = 1 - Math.min(1, thin / Math.max(1, w.posts.length) + (w.wall < .95 ? .5 : 0) + Math.max(0, strain - .5));
  o.push({ act: 'hold', worth: .35 + (w.attacking ? 0 : 1 - sound), why: thin + ' thin posts, wall ' + w.wall + ', ' + w.near + ' enemies near' });
  if (w.attacking) o.push({ act: 'home', worth: w.posts.length && strain > 1.5 && w.near > 40 ? 1.2 : 0, why: 'home is being overrun' });
  if (!w.attacking) for (const f of w.foes) {
    // neighbours come to help: the closer their castle, the more of them
    const help = w.foes.filter(q => q !== f).reduce((t, q) => t + q.men * Math.max(0, .6 - D(q, f) / 200), 0), r = forecast(w.spare, Math.round(f.men + help)), kept = r.win ? r.share : 0;
    // waiting pays only while we grow faster than he does
    const patience = w.growth > f.growth && kept < .85 ? .25 : 0, road = Math.min(.25, D(f, w.home) / 1200);
    o.push({ act: 'attack', slot: f.slot, worth: r.win ? kept * sound + (f.men < 40 ? .15 : 0) - patience - road : 0, why: 'he has ' + f.men + ' + ' + Math.round(help) + ' helpers, we keep ' + Math.round(kept * 100) + '%' });
  }
  return o.sort((p, q) => q.worth - p.worth);
}

function picture(s, d, memo) {
  const K = s.buildings.find(q => q.id === s.players.find(p => p.slot === s.ownSlot).keepId), home = { x: K.x + 3, y: K.y + 3 }, team = s.players.find(p => p.slot === s.ownSlot).team, foesAll = s.enemies.filter(u => MEN.test(u.type)), reg = d.regiments || {}, mine = s.units.filter(u => MEN.test(u.type) || SHOOT.test(u.type));
  const biggest = Math.max(0, ...s.players.filter(p => p.team !== team).map(p => foesAll.filter(u => u.owner === p.slot).length));
  const posts = (d.big && d.fort?.inner.manned ? d.fort.inner.posts : []).map((p, i) => ({ own: mine.filter(u => reg[u.tribe] === 'wall:i' + i).length, need: Math.max(6, Math.min(16, Math.ceil(biggest / 16))) }));
  const spareMen = mine.filter(u => /^(strike|bolts|field|wall:k([6-9]|1\d))$/.test(reg[u.tribe] || '') || k(u) === 'ARAB_SWORDSMAN' || /XBOW|_ARCHER$/.test(u.type) && !/^(wall|hunters)/.test(reg[u.tribe] || '') && D(u, home) > 65), spare = {}; for (const u of spareMen) spare[k(u)] = (spare[k(u)] || 0) + 1;
  const rate = (key, n) => { const h = (memo[key] ??= []); h.push([Date.now(), n]); while (h.length > 40) h.shift(); return h.length < 4 ? 0 : (n - h[0][1]) / Math.max(1, (Date.now() - h[0][0]) / 60000); };
  return { home, posts, spare, spareN: spareMen.length, wall: d.big ? d.wall?.inner ?? 0 : 0, near: foesAll.filter(u => D(u, home) < 75).length, homeShooters: mine.filter(u => SHOOT.test(u.type) && D(u, home) < 75).length, growth: rate('us', spareMen.length), attacking: null,
    foes: s.players.filter(p => p.team !== team && s.enemies.some(u => u.owner === p.slot && /LORD/.test(u.type))).map(p => { const L = s.enemies.find(u => u.owner === p.slot && /LORD/.test(u.type)), men = foesAll.filter(u => u.owner === p.slot).length; return { slot: p.slot, x: L.x, y: L.y, men, growth: rate('f' + p.slot, men) }; }) };
}

async function main(secs) {
  const say = t => { const line = new Date().toISOString().slice(11, 19) + ' ' + t; console.log(line); fs.appendFileSync(LOG, line + '\n'); }, memo = {}, end = Date.now() + secs * 1000; let siege = null, target = 0, last = '', twice = 0, blind = 0;
  while (Date.now() < end) {
    const s = b.state(); if (s.status !== 'PLAYING') { if (blind++ > 45) { say('the match is not running: ' + s.status); break; } await b.sleep(1000); continue; } blind = 0;
    let d; try { d = JSON.parse(fs.readFileSync(path.join(b.DIR, 'strategy-memory.json'), 'utf8')); } catch { await b.sleep(500); continue; } if (d.session !== s.session) { await b.sleep(2000); continue; }
    const w = picture(s, d.data, memo); w.attacking = siege ? target : null; const best = weigh(w)[0], key = best.act + (best.slot || ''); twice = key === last ? twice + 1 : 0;
    if (key !== last || twice % 20 === 0) say('min ' + (s.stats.gameTime / 2400).toFixed(1) + (siege ? ' [siege of ' + target + ']' : '') + ' ' + best.act + (best.slot ? ' ' + best.slot : '') + ' ' + best.worth.toFixed(2) + ': ' + best.why + ' | spare ' + JSON.stringify(w.spare) + ' | they ' + w.foes.map(f => f.slot + ':' + f.men).join(' ')); last = key;
    if (best.act === 'attack' && !siege && twice >= 2) { // seen three times running: not a flicker
      target = best.slot; const lane = await new Promise(done => execFile(process.execPath, [path.join(__dirname, 'siege.cjs'), String(target), 'look'], { timeout: 15000 }, (e, out) => done(String(out || '')))); say(lane.trim().slice(0, 260));
      if (/lane/.test(lane) && !/NOT YET/.test(lane)) { siege = spawn(process.execPath, [path.join(__dirname, 'siege.cjs'), String(target), '3600'], { stdio: ['ignore', fs.openSync(path.join(b.DIR, 'siege.log'), 'a'), 'ignore'] }); siege.on('exit', c => { say('siege of ' + target + ' ended, code ' + c); siege = null; }); }
    }
    if (best.act === 'home' && siege && twice >= 2) { say('THE ARMY COMES HOME'); siege.kill(); await b.sleep(500); fs.writeFileSync(path.join(b.DIR, 'campaign.json'), JSON.stringify({ t: 0, tribes: [] })); try { fs.unlinkSync(path.join(b.DIR, 'siege-plan.json')); } catch { /* none */ } }
    await b.sleep(3000);
  }
  siege?.kill();
}
module.exports = { weigh, picture };
if (require.main === module) main(+process.argv[2] || 7200);
