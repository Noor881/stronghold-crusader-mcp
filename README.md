# Stronghold Crusader MCP

Connects an AI assistant to **Stronghold Crusader: Definitive Edition** (SHC) through the Model Context Protocol. The AI plays as the local human player: it builds, trades, recruits, defends and besieges with the game's own commands. No mouse, no keyboard, no screenshots.

```
Claude or another MCP client
        |  stdio (MCP)
src/player-server.cjs          the MCP server, Node.js
        |  small text files in %TEMP%\CrusaderPlayerBridge-v1
src/Bridge.cs                  BepInEx plugin inside the game
        |  SHCDE Script Extender
Stronghold Crusader: Definitive Edition
```

This is an unofficial fan project for **offline single-player** games. It is not affiliated with Firefly Studios. No game files are included; you need your own copy of the game.

## What you need

| | Version it was built against |
|---|---|
| Windows 10 or 11 | |
| Stronghold Crusader: Definitive Edition | 2.5 |
| [BepInEx 5](https://github.com/BepInEx/BepInEx/releases) | 5.4.23.4 |
| [SHCDE Script Extender](https://www.nexusmods.com/strongholdcrusaderdefinitiveedition/mods/35) | 1.16.1 |
| [Node.js](https://nodejs.org) | 18 or newer |

Other versions may work but have not been tested. The server has no npm dependencies.

## Connect it

**1. Prepare the game.** Install BepInEx 5 into the game folder and start the game once. Then install the Script Extender. It must end up in `BepInEx\plugins\000shcdese`.

**2. Get this project.**

```powershell
git clone https://github.com/Noor881/stronghold-crusader-mcp.git
cd stronghold-crusader-mcp
```

**3. Tell it where the game is.** Use your own path, then open a new terminal.

```powershell
setx SHC_GAME_DIR "C:\Program Files (x86)\Steam\steamapps\common\Stronghold Crusader Definitive Edition"
```

**4. Build and install the bridge.** The game must be closed. This uses the C# compiler that comes with Windows.

```powershell
powershell -ExecutionPolicy Bypass -File src\build-bridge.ps1 -Install
```

**5. Connect your AI client.**

*Claude Code:* open this folder. The included `.mcp.json` offers the server `crusader-player`; approve it. To have it in every folder:

```powershell
claude mcp add --scope user crusader-player -- node "C:\path\to\stronghold-crusader-mcp\src\player-server.cjs"
```

*Claude Desktop* and most other clients: add this to the MCP configuration and restart the client.

```json
{
  "mcpServers": {
    "crusader-player": {
      "command": "node",
      "args": ["C:\\path\\to\\stronghold-crusader-mcp\\src\\player-server.cjs"]
    }
  }
}
```

**6. Check it.** Start the game, wait for the main menu and ask your assistant: *"Read the player state."* It should answer `MENU`. Without an AI client:

```powershell
node src\call.cjs player_state "{}"
```

## Play

Ask for example: *"Start a skirmish against the Rat and play it."*

1. `player_start_match` starts a skirmish from the main menu.
2. `player_strategy` with `start` runs the real-time commander. It builds and fights without waiting for the AI's next message.
3. `player_events` reports what happens. `player_command` lets the AI step in with its own orders.

## Tools

| Tool | What it does |
|---|---|
| `player_state` | Reads the live game: gold, goods, units, buildings, enemies |
| `player_start_match` | Starts a skirmish and checks the human slot after loading |
| `player_command` | Sends up to 200 orders and checks their effect |
| `player_strategy` | Starts, stops or inspects the commander |
| `player_events` | Live feed of attacks, losses, buildings and results |
| `player_terrain`, `player_find_site`, `player_map_summary` | Ground, legal building sites, keeps and distances |
| `player_match_options`, `player_match_plan` | Maps, lords and a match draft |
| `player_guide`, `player_castle_plan` | Strategy notes and a castle draft |
| `player_sands` | Reads or starts a Sands of Time mission. Results may go to the public leaderboard |

An order is reported as `verified` only when a newer snapshot of the game shows its effect.

## The code

| File in `src/` | Role |
|---|---|
| `Bridge.cs` | The plugin inside the game |
| `player-server.cjs`, `bridge-client.cjs` | MCP server, and the link to the plugin |
| `strategy.cjs`, `budget.cjs`, `doctrine.cjs`, `army.cjs` | The commander: phases, treasury, opponents, choice of troops |
| `fortress.cjs`, `blueprint.cjs`, `courts.cjs`, `castles/` | Castle designs |
| `planner.cjs`, `sites.cjs` | Terrain and building sites |
| `route.cjs`, `march.cjs`, `column.cjs`, `siege.cjs`, `breach.cjs`, `engines.cjs` | Field army and siege tools, run by hand during a match |
| `restart-game.ps1` | Closes the game, rebuilds and installs the bridge, starts the game again |

The strategy rules and where each comes from are in [docs/STRATEGY.md](docs/STRATEGY.md).

```powershell
node src\test-player.cjs
```

runs the offline tests against a simulated game. Four of them need data recorded from your own game and are skipped.

## Known limits

- **The game can crash.** Several crashes happened during march and attack orders. Bridge 2.9.10 blocks repeated orders, which may help; that is not proven.
- The commander has beaten single weak lords by itself. Against several strong lords it still needs an AI or a person to lead it.
- The siege tools were written during live matches and are rougher than the core.
- One controller at a time: the link holds a single command.

## If something fails

| Problem | Check |
|---|---|
| Status is not `MENU` or `PLAYING` | Is the game running? Does `BepInEx\LogOutput.log` mention "Crusader Player Bridge"? |
| The build stops with "Set the environment variable" | Open a new terminal after step 3 |
| The build cannot find `SHCDESE.dll` | The Script Extender is not in `BepInEx\plugins\000shcdese` |
| "Close the game first" | Windows locks the plugin while the game runs |
| Trades are refused | A market must stand, and the stockpile needs free space |

## Licence

The code in this repository is under the [MIT licence](LICENSE). The game, BepInEx and the Script Extender belong to their owners and have their own terms.
