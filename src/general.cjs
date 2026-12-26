'use strict';
// The general's look: can each side of the castle hold against what the enemy can send? node general.cjs
const b = require('./bridge-client.cjs'), fs = require('node:fs'), path = require('node:path'), s = b.state(); if (s.status !== 'PLAYING') { console.log(s.status); process.exit(); }
const d = JSON.parse(fs.readFileSync(path.join(b.DIR, 'strategy-memory.json'))).data, SH = /ARCHER|XBOW|ARAB_BOW|SLINGER|SKIRMISHER/, MEN = /BEDOUIN|ARAB_|ARCHER|XBOW|SPEARMAN|PIKEMAN|MACEMAN|SWORDSMAN|KNIGHT|MONK/, K = s.buildings.find(q => q.id === s.players.find(p => p.slot === s.ownSlot).keepId), D = (a, c) => Math.hypot(a.x - c.x, a.y - c.y);
const mine = s.units.filter(u => SH.test(u.type)), foes = s.enemies.filter(u => MEN.test(u.type)), biggest = Math.max(0, ...s.players.filter(p => p.slot !== s.ownSlot).map(p => foes.filter(u => u.owner === p.slot).length)), near = foes.filter(u => D(u, K) < 90);
const order = [], posts = (d.fort?.inner.posts || []).map((p, i) => ({ i, x: p.x, y: p.y, own: mine.filter(u => d.regiments[u.tribe] === 'wall:i' + i).length, there: mine.filter(u => D(u, p) < 12).length }));
// one lord attacks one side with about half of his men; one shooter on a wall holds about two of them
const need = Math.min(10, Math.max(6, Math.ceil(biggest * .5 / 2 / 4)));
for (const p of posts) { const threat = near.filter(u => D(u, p) < 45).length; p.need = Math.max(need, Math.ceil(threat / 3)); if (p.own < p.need) order.push('post i' + p.i + ' at ' + p.x + ',' + p.y + ': ' + p.own + ' of ' + p.need + (threat ? ' and ' + threat + ' enemies in front' : '')); }
console.log('minute', (s.stats.gameTime / 2400).toFixed(1), '| shooters', mine.length, '| strongest enemy', biggest, 'men |', near.length, 'within 90 | need', need, 'per post |', 'people idle', s.stats.peasantsAvailable, 'gold', s.gold, 'bows', b.amount(s, 17));
console.log('posts', posts.map(p => 'i' + p.i + ':' + p.own + '/' + p.need).join(' ')); console.log(order.length ? 'WEAK: ' + order.join(' | ') : 'every post is strong enough');
