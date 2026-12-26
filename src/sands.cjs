'use strict';
// Sands of Time: missions from the engine's own table, the mission clock and the rank it stands for.
const path = require('node:path'), bridge = require('./bridge-client.cjs'), missions = require(path.join(__dirname, 'sands', 'missions.json'));
const NAMES = [...new Set(missions.map(m => m.trailName))], RANKS = [['Prince of the Sands', .5], ['Champion', .75], ['Warrior', 1], ['Tribesman', 2], ['Peasant', 4]]; // share of the target time
// Starting gold, us and each enemy, by goods level and balance.
const GOLD = { 1: [[8000, 2000], [4000, 2000], [2000, 2000], [2000, 4000], [2000, 8000]], 2: [[8000, 2000], [4000, 2000], [2000, 2000], [2000, 4000], [2000, 8000]], 3: [[40000, 3000], [20000, 7000], [10000, 10000], [7000, 20000], [3000, 40000]] };
const find = (trail, mission) => { const m = missions.find(q => q.trail === trail + 10 && q.id === mission - 1); if (!m) throw Error('No such mission. Trails 1 to 6: ' + NAMES.map((n, i) => n + ' ' + missions.filter(q => q.trail === i + 11).length).join(', ')); return m; };
const seconds = gameTime => Math.floor(gameTime / 40), rank = (sec, target) => (RANKS.find(([, k]) => sec <= target * 60 * k) ?? ['no rank'])[0];
function brief(trail, mission) { const m = find(trail, mission), g = GOLD[m.goods][m.fairness - 1]; return { ...m, ourGold: g[0], enemyGold: g[1], times: Object.fromEntries(RANKS.map(([n, k]) => [n, m.target * k + ' game minutes'])) }; }
async function start(trail, mission) {
  const plan = brief(trail, mission), s = bridge.state(); if (s.status !== 'MENU') throw Error('The game must be at the main menu; it is ' + s.status + '.'); if (!bridge.atLeast(s.bridgeVersion, '2.9.0')) throw Error('Player Bridge 2.9.0 or newer is required.');
  const ack = await bridge.send(s.session, 'trail', trail + 10, mission - 1); if (ack.reply !== 'accepted:trail') return { status: 'refused', reason: ack.reply };
  const live = await bridge.waitFor(q => q.status === 'PLAYING' || q.status === 'ERROR', 70000); if (!live || live.status !== 'PLAYING') return { status: 'failed', reason: live?.detail ?? 'the mission did not start' };
  return { status: live.stats.sands === 1 && live.stats.sandsTrail === trail + 10 ? 'verified' : 'started-but-not-a-trail-mission', session: live.session, map: live.map, slot: live.ownSlot, gold: live.gold, plan };
}
module.exports = { missions, brief, start, seconds, rank, GOLD, RANKS };
