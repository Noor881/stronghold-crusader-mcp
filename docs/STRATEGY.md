# Commander playbook

`strategy.cjs` plays by this. The author's own playbook is the base. Every added rule says where it comes from:

- **[learned]**: seen in live matches or live tests.
- **[manual]**: the official Definitive Edition manual v1.02.
- **[castles]**: measured across the game's own 200 built-in AI castles.
- **[guides]**: advice from players' guides. Treated as opinion until a match confirms it.

## Earn first, spend by budget

The treasury (`budget.cjs`) splits every coin into four boxes: economy, walls, army, savings. No box pays for another. The shares follow the stage of the game, and shift to walls and army when the enemy is more than four times stronger.

1. **Settle**: wood, food, stone, houses, market.
2. **Growth**: more of the same, iron, the first ovens. Ten archers must stand, whatever else is planned.
3. **Keep wall**: the round inner keep. The town grows on beside it. Twenty archers.
4. **Prosperity**: ale, church, more ovens and mines. Thirty archers, forts at the mines and fields.
5. **Fortress**: the outer wall, tower engines.
6. **Garrison, army, siege.** Raids on his workers start as soon as the keep wall stands.

- What pays back first is built first, and nothing lesser may use up the wood it is waiting for.
- **[manual]** Tax and rations are calculated together. Extra rations (+4) carry an average tax (-4).
- **[learned]** Enemies who come closer raise the alarm. Parked engines do not. In a crisis every box pays, and spearmen are raised beside the archers.

## The fortress

- One castle in every match: the **Desert Rose** (`castle-design.json`, made by `node blueprint.cjs design`). Eight petals around a round keep, a round tower on every petal, gates in the hollows between petals so that two sides shoot at whoever stands there. 78 fixed building places, sorted by walking distance to the stockpile.
- **[learned]** Castle pieces can be built up to about 67 tiles east-west and north-south of the keep. Forts respect that. Their stairs need five steps; with three nobody gets up.
- **[learned]** Farms are accepted on about 18% grass, mines and quarries on slopes, but never on solid rock.
- The two gates face different sides, so attackers must cross the ground between the walls under fire.
- **[learned]** Each stretch between towers needs its own stairs, because towers cut the wall walk. With shared stairs only 6 of 23 archers reached their posts.
- **[learned]** The bridge's gate order is `1` to close and `0` to open. It was used the other way round for a whole night: people were locked in, and raids found the gate open. With the right value, 36 of 36 archers walked onto four towers and two gatehouses.
- **[castles]** Gate types 144 and 146 belong in walls that run left to right (239 of 239), 145 and 147 in walls that run up and down (129 of 131).
- **[castles]** The garrison stands on towers and gatehouses: 308 archer posts on towers, 81 on gates, 85 on plain wall. Gatehouses are manned first, because an enemy on top opens the gate **[manual]**.
- **[manual]** Soldiers enter a tower from the wall next to it, and stairs must lead up to that wall. Square and round towers carry engines and cannot be tunnelled.
- **[learned]** Ballistae and mangonels stand on the tower's centre and need two engineers each. Archers still fit beside them (6 of 6). Seated engineers move to tribe 0, so count crews by position.
- **[guides]** Against the Wolf, ballistae matter most, because he brings many siege engines. Two ballistae for each mangonel here.
- **[learned]** Oil: one engineer keeps the smelter, the next ones fetch pots, climb the gatehouse and pour. The pourer goes back for more by himself.
- **[manual]** A second gate shortens every worker's walk, so each wall has two. The game's own advice says the same.
- Close the gate for men at the gate, not for a lone rider in the distance, or the town starves.
- **[learned]** Regiments never wait on a wall line. The game refuses to build under their feet.
- **[learned]** The outer gate faces the farms, so workers walk less.
- **[learned]** A stockpile extension must share an edge with the first one, and stone for thick walls needs the extra room.

## Economy

- **[castles]** Order: stores, granary, market, houses, barracks and wells first; food chain next; walls and towers in layers; moat, pits and pitch last.
- **[castles]** One mill feeds 6 to 8 bakers. The strongest lords run 10 to 17 houses, 9 to 15 woodcutters and one farm for every four people.
- **[manual]** Popularity per month: rations none -8, half -4, full 0, extra +4, double +8. Each extra kind of food +1. Ale and religion up to +8 each, at full coverage. Tax: low -2, average -4, high -6, mean -8, extortionate -12, cruel -16, then -20 and -24.
- **[manual]** Soldiers need no housing and eat nothing from the granary.
- Reliable food first. Buy food only as a bridge. Sell only what is spare.
- **[learned]** Tax rate 3 is "no tax". Lower rates are bribes paid from the treasury, and one drained it to zero. Never go below 3.
- **[learned]** Follow the popularity trend, not only its level. People leave below 50.
- The town grows only while the kitchen keeps up.
- **[learned]** Count what stands, not what was once built. A burnt barracks went unnoticed and recruiting stopped with 4,400 gold in the chest.
- If people are idle while jobs are open, look for a blocked road before building more.

## Reading the enemy

| Observed | Response |
| --- | --- |
| Building up | Keep producing, scout, look for a safe raid. |
| Light infantry | Archers on the wall, guards behind the gate, production continues. |
| Fast raiders | Mobile reserve cuts them off from farms and mines. |
| Mobile archers | Wall archers answer. No chase on foot. |
| Heavy infantry | Walls and crossbows first, guards at the gate, inner wall as fallback. |
| Siege engines | Tower ballistae first. Reserve sorties at the engines if their escort is weaker, then comes home. |
| Breach or lord hurt | Everyone near defends the lord. Any offensive is suspended. |

After each defence: repair, replace losses, and enlarge the garrison if the attack was bigger than expected.

## Raids

Small, cheap, one target, one way home. Only while home is quiet. Stop at half losses, at interceptors, when home calls, or after 150 seconds. Change flank next time. Report damage only if the game showed it.

## Siege

- **[learned]** Trebuchets did 240 to 300 damage per shot to a Wolf tower from 66 tiles, with no return fire seen. Crews sent to 54 and 46 tiles died on the way.
- Batteries stand 64 to 68 tiles from every enemy tower, guarded by the army. Towers first, gate next, assault last.
- **[learned]** Never stop a column inside tower range, and never send reserves in small groups. Both cost an army against the Wolf.
- **[guides]** Clear the enemy's mangonels first, then one tower at a time. Horse archers in a group of about 80, or 50 crossbowmen behind shields, are the usual tools.
- **[guides]** The best moment is right after his failed attack. Attacking the Wolf before his castle is finished also pays.
- **[manual]** Trebuchets and catapults run out of rocks. Ten stone buys twenty more.
- After a failure, name the cause (towers, piecemeal, no breach, outnumbered) and change that before trying again.

## Acceptance test

A win alone proves nothing. `evidence.json` in the bridge folder records, from newer snapshots of the same match: an economy that sustains recruitment, troops at their posts, a defence and recovery, a raid with a measured outcome, and a coordinated siege or battle.

## Sources

- Stronghold Crusader: Definitive Edition manual v1.02 (chapters 3, 4, 6, 8, 9 and the tables in 10).
- The game's own files: `Assets/Text/crusader.txt`, 200 built-in castle layouts, the lords' configuration files.
- https://kosgames.com/stronghold-crusader-hd-all-16-ai-lords-guide-31413/
- https://www.stronghold-nation.com/article/550
- https://www.cyberly.org/game-cheats/pc-walkthroughs/stronghold-crusader-guide.html
- https://bloxodes.com/wiki/stronghold-crusader-definitive-edition/units
- https://zestico.pages.dev/posts/complete-guide-to-combat-units-in-stronghold-crusader-definitive-edition
- https://www.mejoress.com/stronghold-crusader-definitive-edition-economy-guide/

The guides disagree on some unit prices, so prices are read from the live game.
