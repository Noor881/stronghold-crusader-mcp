'use strict';
// Skirmish planning and native lobby start.
const { randomInt } = require('node:crypto');
const bridge = require('./bridge-client.cjs');

// Position + 1 is the game's AILords value.
const LORDS = ['Rat', 'Snake', 'Pig', 'Wolf', 'Saladin', 'Caliph', 'Sultan', 'Richard', 'Frederick', 'Philip', 'Wazir', 'Emir', 'Nizar', 'Sheriff', 'Marshal', 'Abbot', 'Jewel', 'Sentinel', 'Nomad', 'Kahinah', 'Canary', 'Trader', 'Sergeant', 'Lioness', 'Crocodile'];
const GAME_NAMES = { SK_PHILLIP: 'Philip', SK_KAHIN: 'Kahinah' };
const norm = s => String(s).normalize('NFKC').trim().toLowerCase();
const lordFromGame = n => GAME_NAMES[n] ?? LORDS.find(l => 'SK_' + l.toUpperCase() === n) ?? n;

function catalog() {
  const maps = bridge.maps();
  return { maps, lords: LORDS, capacitySource: maps.length ? 'maxPlayers is read from the game.' : 'Open the game at the main menu once; the bridge then lists maps with their real capacity.' };
}
function findMap(maps, key) {
  const hit = maps.filter(m => norm(m.name) === norm(key) || norm(m.title) === norm(key));
  if (hit.length !== 1) throw Error(hit.length ? 'Map name is ambiguous: ' + key : 'Unknown map: ' + key);
  return hit[0];
}
function planMatch(args = {}, available = catalog(), random = randomInt) {
  const { mode, map: wantedMap, opponents, opponentCount, humanTeam = 1, startingGoods = 1, goldBalance = 3 } = args;
  if (![1, 2, 3].includes(startingGoods) || ![1, 2, 3, 4, 5].includes(goldBalance)) throw Error('startingGoods is 1–3 and goldBalance 1–5.');
  if (!['random', 'manual'].includes(mode)) throw Error('Choose random or manual setup.');
  if (!Number.isInteger(humanTeam) || humanTeam < 1 || humanTeam > 8) throw Error('Human team must be 1–8.');
  if (mode === 'manual' && (!wantedMap || !Array.isArray(opponents) || opponentCount !== undefined)) throw Error('Manual setup requires a map and exact AI roster.');
  if (mode === 'random' && opponents !== undefined) throw Error('Use manual setup for an exact AI roster.');
  const count = mode === 'manual' ? opponents.length : opponentCount ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 7) throw Error('Choose 1–7 AI participants.');
  if (!available.maps.length) throw Error(available.capacitySource);
  const fits = available.maps.filter(m => m.maxPlayers >= count + 1);
  const map = wantedMap ? findMap(available.maps, wantedMap) : fits[random(fits.length)];
  if (!map || map.maxPlayers < count + 1) throw Error((map ? map.title + ' holds only ' + map.maxPlayers : 'No map holds ' + (count + 1)) + ' players.');
  const pool = available.lords.slice(0, 20); // the last five need DLC, so random never picks them
  const teams = [1, 2, 3, 4, 5, 6, 7, 8].filter(t => t !== humanTeam);
  const ai = mode === 'manual' ? opponents.map(o => {
    const lord = LORDS.find(l => norm(l) === norm(o.lord)); if (!lord) throw Error('Unknown lord: ' + o.lord);
    if (!Number.isInteger(o.team) || o.team < 1 || o.team > 8) throw Error('Team must be 1–8');
    return { lord, team: o.team };
  }) : Array.from({ length: count }, (_, i) => ({ lord: pool.splice(random(pool.length), 1)[0], team: teams[i] }));
  if (ai.every(p => p.team === humanTeam)) throw Error('At least one AI must be on an opposing team.');
  return { status: 'PLANNED', map, humanTeam, opponents: ai, startingGoods, goldBalance, castles: 'The lobby assigns each lord its default castle and profile.', nextStep: 'Call player_start_match with this map, humanTeam and opponents.' };
}

function verifyRoster(s, plan) {
  const problems = [], local = s.players.filter(p => p.lord === 'local');
  if (local.length !== 1 || local[0].slot !== s.ownSlot) problems.push('human slot is not unique');
  if (s.stats.spectator !== 0) problems.push('spectator mode is on');
  const got = s.players.filter(p => p.lord !== 'local').map(p => lordFromGame(p.lord)).sort(), want = plan.opponents.map(p => p.lord).sort();
  if (got.join() !== want.join()) problems.push('AI roster is ' + got.join(', ') + ' instead of ' + want.join(', '));
  // The engine may renumber teams, so compare who is allied with whom.
  const mine = local[0]?.team, allied = s.players.filter(p => p.lord !== 'local' && p.team > 0 && p.team === mine).length;
  if (allied !== plan.opponents.filter(p => p.team === plan.humanTeam).length) problems.push('alliances differ from the plan');
  return problems;
}
async function startMatch(args = {}) {
  const plan = planMatch({ ...args, mode: args.opponents ? 'manual' : 'random' });
  const s = bridge.state();
  if (s.status !== 'MENU') throw Error('The game must be at the main menu to start a match; bridge status is ' + s.status + (s.detail ? ' (' + s.detail + ')' : '') + '.');
  if (!bridge.atLeast(s.bridgeVersion, bridge.MIN_VERSION)) throw Error('Player Bridge ' + bridge.MIN_VERSION + ' or newer is required.');
  const roster = plan.opponents.map(o => LORDS.indexOf(o.lord) + 1 + ':' + o.team).join(',');
  const ack = await bridge.send(s.session, 'start', Buffer.from(plan.map.name, 'utf8').toString('base64'), roster, plan.humanTeam, plan.startingGoods, plan.goldBalance);
  if (ack.reply !== 'accepted:start') return { status: ack.reply === null ? 'unconfirmed' : 'refused', reason: ack.reply ?? 'No reply from the game', plan };
  const live = await bridge.waitFor(x => x.status === 'PLAYING' || (x.status === 'MENU' && x.stamp > ack.stamp && /last start failed/.test(x.detail)) || x.status === 'ERROR', 55000);
  if (!live) return { status: 'loading', plan, note: 'The match has not reported yet. Poll player_state and check ownSlot and players before acting.' };
  if (live.status !== 'PLAYING') return { status: 'failed', reason: live.detail, plan };
  const problems = verifyRoster(live, plan);
  return { status: problems.length ? 'started-with-differences' : 'verified', problems, session: live.session, map: live.map, humanSlot: live.ownSlot, players: live.players.map(p => ({ ...p, lord: p.lord === 'local' ? 'human' : lordFromGame(p.lord) })), gold: live.gold };
}
module.exports = { LORDS, catalog, planMatch, startMatch, verifyRoster, lordFromGame };
