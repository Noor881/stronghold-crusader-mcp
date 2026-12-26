'use strict';
// What to build and how to fight, chosen by opponent. Ideas come from the lords' own files; the numbers here are higher.
// The castle itself never changes: it is the blueprint in castle-design.json. Only garrison, raids and siege follow the opponent.
// Ways to take his castle. battery: trebuchets out of his reach, then the assault. starve: raids and riders cut stone, food and gold first, the battery comes later.
// storm: against weak castles, infantry behind archers straight at the gate before he is established.
const SIEGES = { battery: { wait: 0 }, starve: { wait: 1, riders: 1 }, storm: { wait: 0, direct: true } };
// bows: wall archers in order of preference. guns: ballistae per mangonel. riders: horse-archer squads. raider: 71 slaves with torches, 26 macemen.
// patience: how many times the enemy's strength the field army needs before it marches.
const siege = { sieges: ['battery', 'starve'], bows: [22, 23, 70], guns: 3, riders: 3, raider: 71, patience: 2 };
const light = { sieges: ['storm', 'battery'], bows: [22, 70, 23], guns: 1, riders: 2, raider: 26, patience: 1.4 };
const fire = { sieges: ['starve', 'battery'], bows: [22, 70, 23], guns: 2, riders: 3, raider: 71, patience: 1.8, wells: 5 };
const LORDS = {
  WOLF: { ...siege, why: 'trebuchets, catapults and horse archers: ballistae and crossbows; his quarries lie open' },
  FREDERICK: { ...siege, why: 'seven trebuchets and knights: kill the engines, burn the camps' }, RICHARD: { ...siege, why: 'mixed siege train and tunnellers: square and round towers cannot be tunnelled' },
  EMIR: { ...siege, why: 'swordsmen in raids, catapults: crossbows' }, SERGEANT: { ...siege, patience: 2.3, why: 'strongest garrison: cut his stone and bread first' }, JEWEL: { ...siege, why: 'knights raid, trebuchets besiege' },
  MARSHAL: { ...siege, why: 'knights and trebuchets' }, ABBOT: { ...siege, why: 'monks and many catapults' }, SENTINEL: { ...siege, why: 'macemen and catapults behind crossbows' },
  RAT: { ...light, why: 'early spearmen, no engines' }, SNAKE: { ...light, raider: 71, why: 'slaves and slingers: wells and archers' }, SULTAN: { ...light, why: 'slingers: outrange them' }, CANARY: { ...light, why: 'spearmen and archers' },
  PIG: { ...light, guns: 2, bows: [22, 23, 70], why: 'macemen and rams' }, NOMAD: { ...light, why: 'skirmishers, no engines' }, PHILIP: { ...light, bows: [22, 23, 70], why: 'knight raids: closed wall early' },
  SALADIN: { ...fire, why: 'horse archers, fire ballistae' }, CALIPH: { ...fire, why: 'slaves and fire ballistae: wells, archers forward' }, WAZIR: { ...fire, why: 'horse archers and four fire ballistae in his raids' },
  SHERIFF: { ...fire, why: 'macemen, assassins, fire ballistae' }, LIONESS: { ...fire, why: 'lancers and fire ballistae' }, KAHINAH: { ...fire, why: 'heavy camels, fire ballistae, traps' }, TRADER: { ...fire, patience: 1.6, why: 'economy first: starve it' },
  NIZAR: { ...fire, guards: 12, why: 'assassins climb walls: more guards inside' }, CROCODILE: { ...fire, why: 'traps and ambushers: probe with slaves first' }
};
// last = what was used against this lord before; the next match gets another siege.
function choose(players, own, seed, last = {}) {
  const foes = players.filter(p => p.slot !== own).map(p => p.lord.replace(/^SK_/, '').toUpperCase()), lord = foes.find(n => LORDS[n]) ?? foes[0] ?? '', d = LORDS[lord] ?? { ...siege, why: 'unknown lord' }, n = [...String(seed)].reduce((t, c) => (t * 31 + c.charCodeAt(0)) >>> 0, 7), was = last[lord] ?? {};
  const fresh = d.sieges.filter(x => x !== was.siege), way = (fresh.length ? fresh : d.sieges)[(n >>> 3) % (fresh.length || d.sieges.length)];
  return { ...d, lord, siege: way, riders: d.riders + (SIEGES[way].riders || 0) };
}
module.exports = { SIEGES, LORDS, choose };
