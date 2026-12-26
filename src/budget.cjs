'use strict';
// The treasury. Every coin belongs to one box and only that box may spend it, so walls cannot eat the bakery's money and
// riders cannot eat the walls'. New income is shared out by the stage of the game: earn first, protect second, fight last.
const STAGES = { // economy, walls, army, savings
  start: { economy: .78, walls: .02, army: .12, savings: .08 }, // hands, wood, food, stone
  growth: { economy: .62, walls: .12, army: .14, savings: .12 },
  secure: { economy: .38, walls: .34, army: .16, savings: .12 },
  prosper: { economy: .52, walls: .14, army: .22, savings: .12 },
  fortress: { economy: .27, walls: .36, army: .23, savings: .14 },
  lean: { economy: .55, walls: .03, army: .4, savings: .02 }, // stone comes from the quarry, never from the market
  earn: { economy: .5, walls: .04, army: .42, savings: .04 }, // two thousand gold: hands and soldiers, stone comes from the quarry
  alarm: { economy: .3, walls: .3, army: .34, savings: .06 }, // he is far stronger: walls and men before comfort
  war: { economy: .26, walls: .1, army: .48, savings: .16 }
};
const BOXES = ['economy', 'walls', 'army', 'savings'], CAP = 2000; // savings above the cap go back to work
class Budget {
  constructor(saved) { Object.assign(this, { boxes: { economy: 0, walls: 0, army: 0, savings: 0 }, pending: [], earned: [], spent: { economy: 0, walls: 0, army: 0, savings: 0 }, started: false }, saved); }
  get total() { return BOXES.reduce((t, b) => t + this.boxes[b], 0); }
  // Compare the chest with the books. More than expected is income, less is a cost nobody booked.
  observe(gold, stage, now = Date.now()) {
    this.stage = stage; this.pending = this.pending.filter(p => now - p.at < 900); const real = gold - this.pending.reduce((t, p) => t + p.cost, 0), diff = real - this.total, share = STAGES[stage] ?? STAGES.growth;
    if (diff > 0) { for (const b of BOXES) this.boxes[b] += diff * share[b]; if (this.started && diff < 5000) this.earned.push({ t: now, gold: diff }); }
    else if (diff < 0) { let owe = -diff; for (const b of ['savings', 'economy', 'army', 'walls']) { const pay = Math.min(owe, Math.max(0, this.boxes[b])); this.boxes[b] -= pay; owe -= pay; } }
    if (this.boxes.savings > CAP) { const extra = this.boxes.savings - CAP; this.boxes.savings = CAP; const work = 1 - share.savings; for (const b of ['economy', 'walls', 'army']) this.boxes[b] += extra * share[b] / work; }
    this.started = true; this.earned = this.earned.filter(e => now - e.t < 60000);
  }
  // Gold per minute, whatever it came from: taxes and sales.
  income(now = Date.now()) { const e = this.earned.filter(q => now - q.t < 60000); if (!e.length) return 0; const span = Math.max(20000, now - e[0].t); return Math.round(e.reduce((t, q) => t + q.gold, 0) * 60000 / span); }
  // need: an emergency (hunger, an attack) may also use the savings.
  // need 'all': the town itself is at stake, so every box pays.
  can(box, cost, need = false) { return (need === 'all' ? this.total : this.boxes[box] + (need ? this.boxes.savings : 0)) >= cost; }
  spend(box, cost, need = false, now = Date.now()) {
    if (!this.can(box, cost, need)) return false; const own = Math.min(cost, Math.max(0, this.boxes[box])); this.boxes[box] -= own; let owe = cost - own; for (const b of need === 'all' ? ['savings', 'economy', 'walls', 'army'] : ['savings']) { const pay = Math.min(owe, Math.max(0, this.boxes[b])); this.boxes[b] -= pay; owe -= pay; } this.spent[box] += cost; this.pending.push({ at: now, cost }); return true;
  }
  overflow(to, keep = 300, from = 'economy') { const move = Math.max(0, this.boxes[from] - keep) * .5; this.boxes[from] -= move; this.boxes[to] += move; return Math.round(move); }
  refund(box, cost) { this.boxes[box] += cost; this.spent[box] -= cost; const i = this.pending.findIndex(p => p.cost === cost); if (i >= 0) this.pending.splice(i, 1); }
  toJSON() { return { boxes: this.boxes, spent: this.spent, started: this.started, earned: this.earned.slice(-60) }; }
  summary() { return { ...Object.fromEntries(BOXES.map(b => [b, Math.round(this.boxes[b])])), perMinute: this.income() }; }
}
// The manual's tables. Popularity a month for each tax and ration step, and gold a month from each head.
const TAX = [7, 5, 3, 0, -2, -4, -6, -8, -12, -16, -20, -24], GOLD = [-1, -.8, -.6, 0, .6, .8, 1, 1.2, 1.4, 1.6, 1.8, 2], RATION = [-8, -4, 0, 4, 8];
// Choose tax and rations together: the most gold that keeps the people where we want them. trend is the game's own forecast
// for the coming month (25 to a point); taking out today's tax and rations leaves what ale, church, crowding and gardens do.
function policy({ popularity, trend, tax, rations, food, foodTrend = 0, people, growing = false, poor = false, hands = false }) {
  const base = trend / 25 - TAX[tax] - RATION[rations], aim = hands && popularity < 92 ? (popularity < 75 ? 9 : 5) : popularity < 52 ? 4 : popularity < 58 ? 2 : poor ? (popularity > 80 ? -20 : popularity > 70 ? -12 : popularity > 62 ? -6 : 0) : growing ? (popularity > 85 ? 0 : 3) : popularity > 90 ? -6 : popularity > 78 ? -3 : popularity > 66 ? -1 : 0;
  const best = hands && food > 26 ? 4 : food < 15 ? 1 : poor && (globalThis.POORFOOD ?? 1) ? (food > 60 + people * .4 ? 4 : food > 18 + people * .25 ? 3 : 2) : food > 90 + people && foodTrend > -40 ? 4 : food > 40 + people * .5 && foodTrend > -60 ? 3 : 2; let choice = null;
  for (let r = Math.min(2, best); r <= best; r++) for (let t = hands ? 1 : 3; t < TAX.length; t++) { const sum = base + TAX[t] + RATION[r]; if (sum < aim) continue; const value = GOLD[t] * people - (r - 2) * people * (poor ? .12 : .2); if (!choice || value > choice.value || value === choice.value && sum > choice.sum) choice = { tax: t, rations: r, value, sum }; }
  return choice ?? { tax: hands ? 1 : 3, rations: best, value: 0, sum: base + RATION[best] };
}
module.exports = { policy, TAX, Budget, STAGES, CAP };
