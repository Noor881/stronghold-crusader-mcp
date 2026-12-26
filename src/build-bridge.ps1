# Compiles Bridge.cs. Pass -Install to copy the DLL into BepInEx (the game must be closed).
param([switch]$Install, [string]$Game = $env:SHC_GAME_DIR)
$ErrorActionPreference = 'Stop'
if (-not $Game -or -not (Test-Path $Game)) { throw 'Set the environment variable SHC_GAME_DIR to the game folder, or pass -Game "<folder>".' }
$managed = "$Game\Stronghold Crusader Definitive Edition_Data\Managed"
$ext = "$Game\BepInEx\plugins\000shcdese"
$refs = @("$managed\mscorlib.dll", "$managed\System.dll", "$managed\System.Core.dll", "$managed\Assembly-CSharp.dll", "$managed\Noesis.NoesisGUI.dll",
  "$managed\com.rlabrecque.steamworks.net.dll", "$managed\UnityEngine.dll", "$managed\UnityEngine.CoreModule.dll", "$ext\netstandard.dll", "$ext\SHCDESE.dll", "$ext\R3.dll", "$ext\Microsoft.Bcl.TimeProvider.dll", "$ext\Zhuqiaomon.dll",
  "$Game\BepInEx\core\BepInEx.dll", "$Game\BepInEx\core\0Harmony.dll") | ForEach-Object { "/r:$_" }
$out = "$PSScriptRoot\CrusaderCommandProbe.dll"
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /noconfig /nostdlib+ /target:library /optimize+ "/out:$out" $refs "$PSScriptRoot\Bridge.cs"
if ($LASTEXITCODE) { throw "Compile failed ($LASTEXITCODE)" }
if ($Install) {
  if (Get-Process 'Stronghold Crusader Definitive Edition' -ErrorAction SilentlyContinue) { throw 'Close the game first; the loaded DLL cannot be replaced.' }
  Copy-Item $out "$Game\BepInEx\plugins\CrusaderCommandProbe.dll" -Force
}
Get-FileHash $out | Select-Object Hash
