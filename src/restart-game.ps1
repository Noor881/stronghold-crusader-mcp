# Asks the game to quit from the menu or versus screen, compiles and installs the bridge, and starts the game again.
# -AbandonMatch also ends a match in progress. The game runs elevated (Windows "Run as administrator" flag), so this script cannot kill it; during a match, close it by hand.
param([int]$WaitForCloseSeconds = 15, [switch]$AbandonMatch)
$ErrorActionPreference = 'Stop'
$game = $env:SHC_GAME_DIR; if (-not $game -or -not (Test-Path $game)) { throw 'Set the environment variable SHC_GAME_DIR to the game folder.' }; $name = 'Stronghold Crusader Definitive Edition'
$mail = "$env:TEMP\CrusaderPlayerBridge-v1"; $state = "$mail\state.txt"
function Read-Head { try { Get-Content $state -TotalCount 1 -ErrorAction Stop } catch { '' } }
if (Get-Process $name -ErrorAction SilentlyContinue) {
  $stamp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  [IO.File]::WriteAllText("$mail\command.txt", "$((Read-Head).Split('|')[0])|$([guid]::NewGuid().ToString('N'))|$stamp`nquit|$(if ($AbandonMatch) { 4242 } else { 0 })")
  $end = (Get-Date).AddSeconds($WaitForCloseSeconds)
  while (Get-Process $name -ErrorAction SilentlyContinue) { if ((Get-Date) -gt $end) { 'The game is still open. Close it by hand, then run this again.'; exit 1 }; Start-Sleep 1 }
  Start-Sleep 2
}
& "$PSScriptRoot\build-bridge.ps1" -Install -Game $game | Where-Object { $_ -notmatch 'CS1685' }
$begin = Get-Date
Start-Process "$game\$name.exe" -ArgumentList '-screen-fullscreen', '1' -WorkingDirectory $game
while (((Get-Date) - $begin).TotalSeconds -lt 75) {
  Start-Sleep 2; $line = Read-Head
  if ($line -match '\|MENU\|' -and (Get-Item $state).LastWriteTime -gt $begin) { "READY $line"; exit 0 }
}
"NOT READY: $line"; exit 1
