'use strict';
// Wakes the operator when something needs a decision. node wake.cjs [max seconds]
const b = require('./bridge-client.cjs'), fs = require('node:fs'), path = require('node:path'), max = (+process.argv[2] || 240) * 1000, t0 = Date.now(), GEN = path.join(b.DIR, 'general.log');
const n = (l, r) => l.filter(u => r.test(u.type)).length, lines = () => { try { return fs.readFileSync(GEN, 'utf8').split('\n').filter(Boolean); } catch { return []; } }, seen = lines().length;
let first = null, stale = 0;
const look = () => {
  const s = b.state(); if (s.status !== 'PLAYING') { if (++stale > 4) end('GAME NOT PLAYING: ' + s.status); return; } stale = 0;
  let wall = 1; try { wall = JSON.parse(fs.readFileSync(path.join(b.DIR, 'strategy-memory.json'), 'utf8')).data.wall?.inner ?? 0; } catch { /* being written */ }
  const me = { min: +(s.stats.gameTime / 2400).toFixed(1), gold: s.gold, shooters: n(s.units, /ARCHER|XBOW|SLING|SKIRM/), swords: n(s.units, /SWORDSMAN/), wall, lords: s.enemies.filter(u => /_LORD$/.test(u.type) && s.players.find(p => p.slot === u.owner)?.team !== s.players.find(p => p.slot === s.ownSlot).team).length }; first ??= me; end.last = me;
  const fresh = lines().slice(seen).filter(l => /lane|ended|HOME|not running/.test(l)); if (fresh.length) return end('THE GENERAL ACTED: ' + fresh.join(' / ').slice(0, 500));
  if (me.lords < first.lords) return end('AN ENEMY LORD IS DEAD'); if (wall < .85 && first.wall >= .85) return end('WALL BROKEN'); if (me.shooters < first.shooters * .75) return end('HEAVY LOSSES');
  if (me.gold > 1e9) return end('GOLD LIES IDLE'); if (Date.now() - t0 > max) return end('TIME TO LOOK');
};
function end(why) { console.log(why, JSON.stringify(first), '->', JSON.stringify(end.last)); process.exit(); }
look(); setInterval(look, 3000);
