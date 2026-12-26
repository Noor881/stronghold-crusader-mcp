'use strict';
const fs = require('node:fs'), path = require('node:path'), readline = require('node:readline');
const bridge = require('./bridge-client.cjs');
const { LORDS, catalog, planMatch, startMatch, lordFromGame } = require('./player-match.cjs');
const { castle } = require('./castle-draft.cjs');
const { findSites, sizeOf } = require('./sites.cjs');
const strategy = require('./strategy.cjs'), doctrine = require('./doctrine.cjs');
const { spawn } = require('node:child_process');
const VERSION = '1.2.0', base = path.dirname(__dirname);

const instructions = 'Plays Stronghold Crusader Definitive Edition as the local human player through native game commands. Start with player_state. MENU: call player_start_match. PLAYING: use its session for every command. player_command waits for a newer snapshot and returns verified, refused, issued-not-observed or unconfirmed; only verified means the effect happened. Before building, call player_find_site for a legal spot. Never repeat an unconfirmed command without reading player_state first. For real-time play call player_strategy start: a local commander settles, builds a castle and industry, mans the walls, raises regiments and besieges the enemy without waiting for you. Follow it with player_events and step in with player_command when needed.';
const sands = require('./sands.cjs');
const int = (minimum, maximum) => ({ type: 'integer', minimum, maximum }), string = { type: 'string' };
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const point = object({ x: int(0, 2000), y: int(0, 2000) }, ['x', 'y']);
const rect = object({ ...point.properties, width: int(1, 2000), height: int(1, 2000) }, ['x', 'y', 'width', 'height']);
const compass = { enum: ['N', 'E', 'S', 'W'] }, session = { type: 'string', pattern: '^[0-9a-f]{32}$' };
const opponents = { type: 'array', minItems: 1, maxItems: 7, items: object({ lord: string, team: int(1, 8) }, ['lord', 'team']) };

const handlers = {
  player_state: ['Read the live state. summary (default) groups units by tribe; full lists every unit, building and enemy.', object({ detail: { enum: ['summary', 'full'] } }), a => view(bridge.state(), a.detail)],
  player_start_match: ['Start a new local human-player skirmish from the main menu and verify the human slot after loading. Omit opponents for a random roster.', object({ map: string, humanTeam: int(1, 8), opponents, opponentCount: int(1, 7), startingGoods: { ...int(1, 3), description: 'Lobby goods level: 1 normal, 2 more, 3 most' }, goldBalance: { ...int(1, 5), description: 'Lobby gold balance between human and AI; 3 is equal' } }), startMatch],
  player_command: ['Issue any number of native orders at once, like the game AI does, and check each effect in newer snapshots. Each order is [kind, numbers...]. Kinds: ' + Object.entries(bridge.ORDERS).map(([k, v]) => k + '(' + v.join(', ') + ')').join('; ') + '. IDs come from player_state. wait=false returns right after the game accepts them.', object({ session, orders: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'array', minItems: 1, maxItems: 200 } }, wait: { type: 'boolean' } }, ['session', 'orders']), bridge.command],
  player_sands: ['Sands of Time trails: read a mission (enemies, gold, target times) or start it from the main menu. Results may be sent to the public leaderboard, so start only when the user asked for it.', object({ trail: int(1, 6), mission: int(1, 11), start: { type: 'boolean' } }, ['trail', 'mission']), a => a.start ? sands.start(a.trail, a.mission) : sands.brief(a.trail, a.mission)],
  player_strategy: ['Start, stop or inspect the real-time commander for the human slot. It reacts to every snapshot, survives this session ending, and resumes the same match after a restart.', object({ action: { enum: ['start', 'stop', 'status'] } }, ['action']), commander],
  player_events: ['Read the live feed: attacks on the lord, enemies near home, casualties, finished buildings, phases, assaults, victory or defeat. Pass the returned cursor to get only newer events; wait up to 25 s for something to happen.', object({ cursor: int(0, 1e9), waitSeconds: int(0, 25), limit: int(1, 200) }), events],
  player_terrain: ['Read live terrain around a tile. Legend: . free, O oasis grass, T tree, S stone, I iron, P pitch, m swamp, M moat, ~ water, W wall, B building, x blocked, # edge.', object({ session, x: int(0, 2000), y: int(0, 2000), radius: int(1, 60) }, ['session', 'x', 'y']), terrain],
  player_find_site: ['Find level, unobstructed sites for a building ID, nearest first to the given point (default: own keep). Farms use oasis grass; quarries, iron and pitch use their deposit.', object({ session, building: int(1, 400), x: int(0, 2000), y: int(0, 2000), radius: int(5, 60), limit: int(1, 20) }, ['session', 'building']), sites],
  player_map_summary: ['Summarize keep positions, teams and straight-line distances from the human keep.', object({}), () => mapSummary()],
  player_guide: ['Read the strategy reference, or one enemy lord. Advisory only.', object({ lord: string }), guide],
  player_castle_plan: ['Draft layered defenses on caller-verified buildable terrain. Advisory only.', object({
    mapWidth: int(16, 2000), mapHeight: int(16, 2000), keep: point, buildable: rect, blocked: { type: 'array', maxItems: 50, items: rect },
    enemyDirections: { type: 'array', maxItems: 8, items: compass }, resourceAccessSide: compass, enemyLords: { type: 'array', maxItems: 8, items: string }, stoneBudget: int(0, 1000000), wallStoneCost: int(1, 10000)
  }, ['mapWidth', 'mapHeight', 'keep', 'buildable']), castle],
  player_match_options: ['List maps with the capacity reported by the game, and AI lords.', object({}), () => catalog()],
  player_match_plan: ['Draft a skirmish without starting it.', object({ mode: { enum: ['random', 'manual'] }, map: string, humanTeam: int(1, 8), opponentCount: int(1, 7), opponents }, ['mode']), a => planMatch(a)]
};
const acts = new Set(['player_command', 'player_start_match', 'player_strategy', 'player_sands']);
const tools = Object.entries(handlers).map(([name, [description, inputSchema]]) => ({ name, description, inputSchema, annotations: { readOnlyHint: !acts.has(name), destructiveHint: false, openWorldHint: false } }));

function running() { try { const pid = +fs.readFileSync(strategy.PID, 'utf8'); process.kill(pid, 0); return pid; } catch { return null; } }
async function commander({ action }) {
  const pid = running();
  if (action === 'start' && !pid) { fs.rmSync(strategy.STOP, { force: true }); spawn(process.execPath, [path.join(__dirname, 'strategy.cjs')], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); await bridge.sleep(1500); }
  if (action === 'stop' && pid) { fs.writeFileSync(strategy.STOP, ''); await bridge.sleep(800); }
  let last = null; try { last = JSON.parse(fs.readFileSync(strategy.STATUS, 'utf8')); } catch {}
  return { running: !!running(), last, lastUpdateSeconds: last ? Math.round((Date.now() - last.t) / 1000) : null };
}
async function events({ cursor = 0, waitSeconds = 0, limit = 60 }) {
  const read = () => { try { return fs.readFileSync(strategy.FEED, 'utf8').split('\n').filter(Boolean); } catch { return []; } }, end = Date.now() + waitSeconds * 1000;
  let l = read(); if (cursor > l.length) cursor = 0; while (l.length <= cursor && Date.now() < end) { await bridge.sleep(250); l = read(); }
  const from = Math.max(cursor, l.length - limit); return { cursor: l.length, skipped: from - cursor, events: l.slice(from).map(x => JSON.parse(x)) };
}
function playing(id) {
  const s = bridge.state();
  if (s.status !== 'PLAYING' || (id && s.session !== id)) throw Error('Session is not current. Read player_state again; status is ' + s.status + '.');
  return s;
}
function view(s, detail) {
  if (s.status !== 'PLAYING') return s;
  const { stamp, units, enemies, buildings, buildable, goods, players, ...head } = s, short = t => t.replace(/^(CHIMP_TYPE|STRUCT)_/, '');
  const out = { ...head, players: players.map(p => ({ ...p, lord: p.lord === 'local' ? 'human' : lordFromGame(p.lord) })) };
  if (detail === 'full') return { ...out, goods, buildable, units, enemies, buildings };
  const count = list => list.reduce((r, x) => ({ ...r, [short(x.type)]: (r[short(x.type)] || 0) + 1 }), {});
  const tribes = [...new Set(units.filter(u => u.tribe > 0).map(u => u.tribe))].map(id => {
    const c = bridge.centre(s, id); return { tribe: id, units: count(units.filter(u => u.tribe === id)), x: Math.round(c.x), y: Math.round(c.y) };
  });
  return {
    ...out, goods: goods.filter(g => g.amount).map(g => ({ id: g.id, name: g.name, amount: g.amount })), ownUnits: count(units), tribes,
    ownBuildings: bridge.own(s).map(b => ({ id: b.id, type: short(b.type), x: b.x, y: b.y, health: b.health })),
    enemies: players.filter(p => p.slot !== s.ownSlot).map(p => ({ slot: p.slot, units: count(enemies.filter(e => e.owner === p.slot)), buildings: buildings.filter(b => b.owner === p.slot).length })),
    buildable: buildable.filter(m => m.available).map(m => ({ id: m.id, name: m.name, order: m.order, ...(m.order === 'build' ? { size: sizeOf(m) } : {}), cost: Object.fromEntries(Object.entries(m.cost).filter(([, v]) => v)) }))
  };
}
function mapSummary(s = playing()) {
  const at = new Map(s.buildings.map(b => [b.id, b])), human = s.players.find(p => p.slot === s.ownSlot), home = at.get(human.keepId);
  if (!home) throw Error('Local keep unavailable in the current snapshot');
  return {
    session: s.session, sequence: s.sequence, map: s.map, mapSize: s.mapSize,
    players: s.players.map(p => {
      const k = at.get(p.keepId);
      return { ...p, relation: p.slot === s.ownSlot ? 'human' : p.team > 0 && p.team === human.team ? 'ally' : 'opponent', keep: k ? { x: k.x, y: k.y } : null, distanceTiles: k ? Math.round(Math.hypot(k.x - home.x, k.y - home.y)) : null };
    }), distance: 'Straight line between keep anchors, not a walking route.'
  };
}
async function terrain(a) { playing(a.session); return bridge.terrain(a.session, a.x, a.y, a.radius ?? 20).then(({ heights, ...t }) => t); }
async function sites(a) { return findSites(playing(a.session), a); }
function guide(a) {
  if (!a.lord) return { instructions, guide: fs.readFileSync(path.join(base, 'docs', 'STRATEGY.md'), 'utf8'), lords: LORDS };
  const lord = LORDS.find(x => x.toLowerCase() === a.lord.toLowerCase()); if (!lord) throw Error('Unknown lord');
  return { lord, doctrine: doctrine.LORDS[lord.toUpperCase()] ?? 'none recorded' };
}

const text = x => ({ content: [{ type: 'text', text: JSON.stringify(x) }] });
async function rpc(r) {
  const p = r.params || {};
  switch (r.method) {
    case 'initialize': return { protocolVersion: p.protocolVersion || '2024-11-05', serverInfo: { name: 'crusader-player', version: VERSION }, capabilities: { tools: {} }, instructions };
    case 'ping': return {};
    case 'tools/list': return { tools };
    case 'tools/call': {
      const h = Object.hasOwn(handlers, p.name) && handlers[p.name];
      try { if (!h) throw Error('Unknown tool'); return text(await h[2](p.arguments || {})); }
      catch (e) { return { ...text({ error: e.message }), isError: true }; }
    }
    default: throw Object.assign(Error('Method not found'), { code: -32601 });
  }
}
if (require.main === module) {
  let queue = Promise.resolve();
  readline.createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', line => {
    let r; try { r = JSON.parse(line); } catch { return; }
    if (r.id === undefined) return;
    const reply = async () => {
      let out; try { out = { result: await rpc(r) }; } catch (e) { out = { error: { code: e.code ?? -32603, message: e.message } }; }
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: r.id, ...out }) + '\n');
    };
    // Orders run one at a time; reads and pings answer immediately.
    if (r.method === 'tools/call' && acts.has(r.params?.name)) queue = queue.then(reply); else reply();
  });
}
module.exports = { rpc, view, mapSummary, tools };
