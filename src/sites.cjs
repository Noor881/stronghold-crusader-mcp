'use strict';
// Legal building sites from live terrain. x, y is the tile to pass to a build order; left, top is the footprint's corner.
const bridge = require('./bridge-client.cjs');
const DEPOSIT = { QUARRY: 'S', IRON_MINE: 'I', PITCH_WORKINGS: 'm' };
const FARM = /FARM$/;
// The engine reports -1 for ordinary buildings. Footprints in tiles; live tests replace any that prove wrong.
const SIZES = {
  WOODSMAN: 3, HOVEL: 4, STORES: 5, GRANARY: 4, ARMOURY: 4, TRADEPOST: 5, BARRACKS_WOOD: 10, BARRACKS_STONE: 10, BEDOUIN_STOCKADE: 10,
  WHEATFARM: 9, HOPSFARM: 9, APPLEFARM: 11, CATTLEFARM: 10, MILL: 3, BAKER: 4, BREWER: 4, HUNTER: 3, QUARRY: 6, OXENBASE: 3, IRON_MINE: 4, PITCH_WORKINGS: 4,
  FLETCHER: 4, POLETURNER: 4, BLACKSMITH: 4, ARMOURER: 4, TANNER: 4, ENGINEERS_GUILD: 5, TUNNELERS_GUILD: 5, INN: 5, HEALER: 6, CHURCH1: 6, CHURCH2: 9, CHURCH3: 13,
  STABLES: 6, WELL: 3, WATERPOT: 4, MAYPOLE: 3, GALLOWS: 2, STOCKS: 3, OIL_SMELTER: 4, KILLING_PIT: 1, BRAZIER: 1, MANGONEL: 3, BALLISTA: 3, GATE_MAIN: 7, GATE_INNER: 5, GATE_POSTERN: 5,
  CESS_PIT1: 5, CESS_PIT2: 5, CESS_PIT3: 5, CESS_PIT4: 5, BURNING_STAKE: 3, GIBBET: 2, DUNGEON: 5, RACK_STRETCHING: 3, RACK_FLOGGING: 3, CHOPPING_BLOCK: 3, DUNKING_STOOL: 5, DOG_CAGE: 3, DANCING_BEAR: 5, BEE_HIVE: 3,
  GARDEN1: 2, GARDEN2: 2, GARDEN3: 2, GARDEN4: 2, GARDEN5: 2, GARDEN6: 2, GARDEN7: 3, GARDEN8: 3, GARDEN9: 3, GARDEN10: 4, GARDEN11: 4, GARDEN12: 4, STATUE1: 2, STATUE2: 2, STATUE3: 2, STATUE4: 2, STATUE5: 2, SHRINE1: 2, SHRINE2: 2, SHRINE3: 2, SHRINE4: 2, SHRINE5: 2,
  GATE_WOOD1A: 5, GATE_WOOD1B: 5, GATE_WOOD1C: 5, GATE_WOOD1D: 5, GATE_STONE1A: 5, GATE_STONE1B: 5, GATE_STONE2A: 7, GATE_STONE2B: 7, DRAWBRIDGE: 5, TOWER1: 3, TOWER2: 4, TOWER3: 5, TOWER4: 6, TOWER5: 6
};
const sizeOf = m => m.size > 0 ? m.size : SIZES[m.name] ?? 6;

function scan(t, size, name, near, limit, taken = []) {
  const ground = FARM.test(name) ? 'O' : '.O', deposit = DEPOSIT[name], out = [];
  for (let r = 0; r + size <= t.size; r++) for (let c = 0; c + size <= t.size; c++) {
    let ok = true, ore = 0, low = 255, high = 0;
    for (let j = r; ok && j < r + size; j++) for (let i = c; i < c + size; i++) {
      const k = t.kinds[j][i], h = t.heights[j][i];
      if (k === deposit) ore++; else if (deposit ? !'.O'.includes(k) : !ground.includes(k)) { ok = false; break; }
      if (h < low) low = h; if (h > high) high = h;
    }
    if (!ok || high - low > 0 && !deposit || deposit && ore < size * size) continue;
    const x = t.x0 + c, y = t.y0 + r;
    if (taken.some(q => x < q.x + q.size && q.x < x + size && y < q.y + q.size && q.y < y + size)) continue;
    // The engine centres the footprint on the clicked tile (measured live for sizes 3 to 5).
    out.push({ x: x + (size >> 1), y: y + (size >> 1), left: x, top: y, distance: +Math.hypot(x + size / 2 - near.x, y + size / 2 - near.y).toFixed(1) });
  }
  return out.sort((a, b) => a.distance - b.distance).slice(0, limit);
}
async function findSites(s, a) {
  const m = s.buildable.find(x => x.id === a.building); if (!m) throw Error('Unknown building ID. See buildable in player_state.');
  const keep = s.buildings.find(b => b.id === s.players.find(p => p.slot === s.ownSlot).keepId);
  const near = { x: a.x ?? keep.x, y: a.y ?? keep.y };
  const t = await bridge.terrain(s.session, near.x, near.y, a.radius ?? 40);
  return { building: m.name, available: m.available, size: sizeOf(m), cost: m.cost, near, sites: scan(t, sizeOf(m), m.name, near, a.limit ?? 8, a.taken) };
}
module.exports = { scan, findSites, sizeOf, SIZES };
