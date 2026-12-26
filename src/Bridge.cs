// Crusader Player Bridge - local human player only, native game commands only.
// Build with build-bridge.ps1 (C# 5 compiler: no string interpolation or expression bodies).
using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using BepInEx;
using CrusaderDE;
using HarmonyLib;
using R3;
using SHCDESE.API;
using SHCDESE.EventAPI;
using UnityEngine;
using Goods = SHCDESE.Interop.eGoods;
using Structs = SHCDESE.Interop.eStructs;
using Chimps = SHCDESE.Interop.eChimps;
using TileFlag = SHCDESE.Interop.Enums.TilePropertyFlag;

namespace CrusaderPlayerBridge {
 [BepInPlugin("noor.crusader.nativeprobe", "Crusader Player Bridge", Version)]
 [BepInDependency("000shcdese", "1.16.1")]
 public sealed class Bridge : BaseUnityPlugin {
  private const string Version = "2.9.10";
  private const BindingFlags Any = BindingFlags.Instance | BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic;
  private static Bridge current;
  private static readonly object[] NoArgs = new object[0];
  private readonly string dir = Path.Combine(Path.GetTempPath(), "CrusaderPlayerBridge-v1");
  private readonly HashSet<string> processed = new HashSet<string>();
  private readonly List<IDisposable> subscriptions = new List<IDisposable>();
  private Harmony harmony;
  private bool pumpLogged, hadScope, mapsWritten;
  private volatile bool active;
  private string lastMap = "", scopeReason = "waiting for map-start event", lastStartFailure = "";
  private string session = Guid.NewGuid().ToString("N");
  private float nextState, nextCommand;
  private int sequence, errorCount;
  private StartRequest pending;

  // Everything the in-game build menus can offer. Availability and cost are asked from the game at run time.
  private static readonly int[] Menu = Range(25,27).Concat(new[]{44,46}).Concat(Range(50,56)).Concat(new[]{65}).Concat(Range(70,93)).Concat(Range(95,99)).Concat(Range(105,107)).Concat(Range(110,114))
   .Concat(Range(144,148)).Concat(Range(160,171)).Concat(Range(175,180)).Concat(new[]{210,211}).Concat(Range(301,328)).Concat(new[]{330,342}).ToArray();
  // Drawn by dragging, like the mouse does; everything else is a single click.
  private static readonly int[] Dragged = {25,26,27,44,46,99,106,107};
  private static IEnumerable<int> Range(int a, int b) { return Enumerable.Range(a, b - a + 1); }
  private readonly Queue<Action> jobs = new Queue<Action>(); // one step per frame

  private sealed class StartRequest {
   public string Map; public int HumanTeam, Goods, Fairness; public int[] Lords; public int[] Teams;
   public int Step, Added; public float NextAt, Deadline, Shown; public object Header;
  }

  private static long Now() { return (long)(DateTime.UtcNow - new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc)).TotalMilliseconds; }
  private static string Safe(string s) { return (s ?? "").Replace('|','_').Replace('\r',' ').Replace('\n',' '); }
  private static int Int(string s) { return int.Parse(s, CultureInfo.InvariantCulture); }
  private void Log(string s) { Logger.LogInfo("CRUSADER_PLAYER|" + s); }

  private void Write(string name, string data) {
   string dst = Path.Combine(dir,name), tmp = dst + "." + Guid.NewGuid().ToString("N") + ".tmp";
   File.WriteAllText(tmp, data, new UTF8Encoding(false));
   try { if (File.Exists(dst)) File.Replace(tmp, dst, null); else File.Move(tmp, dst); }
   catch { try { File.Delete(tmp); } catch { } throw; }
  }
  private void Status(string text) { Write("state.txt", session + "|" + Now() + "|" + text); }
  // Flight recorder: what the game was asked to do, flushed before it is done. If the game dies, the last line names the order.
  private StreamWriter recorder; private int recorded;
  private void Record(string text) {
   try {
    if (recorder == null || recorded > 20000) {
     string file = Path.Combine(dir, "flight.txt"); if (recorder != null) recorder.Dispose(); if (File.Exists(file)) { File.Copy(file, Path.Combine(dir, "flight-previous.txt"), true); }
     recorder = new StreamWriter(file, false, new UTF8Encoding(false)); recorder.AutoFlush = true; recorded = 0;
    }
    recorded++; recorder.WriteLine(Now() + " " + text);
   } catch (IOException) { recorder = null; }
  }

  private void NewSession() { session = Guid.NewGuid().ToString("N"); sequence = 0; processed.Clear(); nextState = 0; }

  private void Awake() {
   try {
    Directory.CreateDirectory(dir); Status("READY");
    subscriptions.Add(MapLoaderR3EventHooks.OnStartMap.Observable.Subscribe(e => {
     if (e.Phase != EventHookPhase.Post) return;
     active = e.bMultiplayerSave == 0; hadScope = false; Log("MAP_START_POST|" + active);
    }));
    subscriptions.Add(MapLoaderR3EventHooks.OnUnloadMap.Observable.Subscribe(e => { active = false; }));
    subscriptions.Add(MapLoaderR3EventHooks.OnLoadMap.Observable.Subscribe(e => { if (e.Phase == EventHookPhase.Pre) active = false; }));
    subscriptions.Add(MapLoaderR3EventHooks.OnLoadSave.Observable.Subscribe(e => { active = false; }));
    current = this; harmony = new Harmony("noor.crusader.player.frame");
    var frame = AccessTools.Method(typeof(Director), "Update");
    if (frame == null) throw new Exception("Game frame callback not found");
    harmony.Patch(frame, postfix: new HarmonyMethod(typeof(Bridge), "FramePostfix"));
    harmony.Patch(AccessTools.Method(typeof(EditorDirector), "preDLLCallActions"), postfix: new HarmonyMethod(typeof(Bridge), "PointerPostfix"));
    harmony.Patch(AccessTools.Method(typeof(EngineInterface), "TroopSelection"), prefix: new HarmonyMethod(typeof(Bridge), "SelectionPrefix"));
    Log("READY|" + Version);
   } catch (Exception ex) {
    active = false; current = null; if (harmony != null) harmony.UnpatchSelf();
    Logger.LogError("CRUSADER_PLAYER|INIT_ERROR|" + ex);
   }
  }
  private void OnDestroy() { Log("UNITY_COMPONENT_DESTROYED|process-lifetime bridge retained"); }

  private static void FramePostfix() { var b = current; if (!ReferenceEquals(b, null)) b.Pump(); }

  private void RunJob() {
   if (jobs.Count == 0) return;
   if (!hadScope) { jobs.Clear(); return; }
   try { Record("JOB left=" + jobs.Count); jobs.Dequeue()(); } catch (Exception e) { jobs.Clear(); Logger.LogError("CRUSADER_PLAYER|JOB_ERROR|" + Root(e)); }
  }

  private bool Scope(out int own, out int[] ids) {
   own = 0; ids = new int[0];
   var d = Director.instance;
   if (!active || d == null || !d.SimRunning || !d.SkirmishModeGame) { scopeReason = "waiting for running skirmish simulation"; return false; }
   var p = GamePlayerManagerAPI.Instance;
   if (p == null) { scopeReason = "player API unavailable"; return false; }
   if (Platform_Multiplayer.MPGameActive || d.MultiplayerGame) { scopeReason = "networked game"; return false; }
   if (p.IsInMapEditor()) { scopeReason = "map editor"; return false; }
   if (FRONT_Multiplayer.spectatorMode) { scopeReason = "spectator mode"; return false; }
   own = p.GetLocalPlayerId(); int local = own;
   var ps = GameData.Instance.lastGameState;
   if (ps == null || ps.player_register == null || ps.computer_register == null || ps.lord_alive == null || ps.player_register.Length < 9 || ps.computer_register.Length < 9 || ps.lord_alive.Length < 9) { scopeReason = "managed roster not initialized"; return false; }
   if (own < 1 || own > 8 || !ps.is_valid_player(own) || ps.is_skirmish_player(own)) { scopeReason = "managed local slot not human: " + own; return false; }
   var registered = Enumerable.Range(1,8).Where(i => ps.is_human_or_skirmish_player(i)).ToArray();
   if (registered.Any(i => i != local && (!ps.is_skirmish_player(i) || ps.is_valid_player(i)))) { scopeReason = "other human or unknown roster"; return false; }
   ids = registered.Where(i => ps.lord_alive[i] != 0 && p.GetPlayerKeepId(i) > 0).ToArray();
   if (!ids.Contains(own) || ids.Length < 2) { scopeReason = "living lords: " + String.Join(",", ids.Select(i => i.ToString()).ToArray()) + "; match over or still loading"; return false; }
   scopeReason = "ok"; return true;
  }

  private void Pump() {
   if (!pumpLogged) { pumpLogged = true; Log("FRAME_PUMP_ACTIVE"); }
   RunJob();
   float now = Time.realtimeSinceStartup;
   if (now < nextCommand) return;
   nextCommand = now + 0.05f;
   try {
    int own; int[] ids;
    if (Scope(out own, out ids)) {
     pending = null;
     string map = GamePlayerManagerAPI.Instance.GetCurrentMapName();
     if (!hadScope || map != lastMap) { NewSession(); lastMap = map; hadScope = true; Log("PLAYER_SCOPE_ACTIVE|" + own + "|" + Safe(map)); ShowWindowToUser(); }
     if (now >= nextState) { nextState = now + 0.4f; Snapshot(own, ids); }
     if (ReadCommand(f => Act(own, f[0], f.Skip(1).Select(Int).Concat(new int[6]).ToArray()))) nextState = now + 0.15f;
    } else {
     hadScope = false;
     if (pending != null) { AdvanceStart(now); return; }
     string menu = MenuState(); bool versus = active && menu != "ok" && OnVersusScreen();
     if (now >= nextState) {
      nextState = now + 1f;
      if (menu == "ok") { WriteMaps(); Status("MENU|" + Version + (lastStartFailure == "" ? "" : "|last start failed: " + Safe(lastStartFailure))); }
      else if (versus) Status("VERSUS_SCREEN|the match is loaded and waits for Next");
      else Status("WAITING_FOR_LOCAL_SKIRMISH|" + scopeReason + "; " + menu);
     }
     ReadCommand(f => f[0] == "quit" ? Quit() : f[0] == "start" ? BeginStart(f, menu) : f[0] == "trail" ? StartTrail(f, menu) : f[0] == "restart" ? Restart() : f[0] == "menu" ? ToMenu() : f[0] == "continue" && versus ? Continue() : "refused:no-active-skirmish");
    }
    errorCount = 0;
   } catch (Exception e) {
    // Back off and retry: one transient error must not disable the bridge for the rest of the match.
    errorCount++; nextCommand = now + Math.Min(10f, errorCount);
    if (pending != null) { lastStartFailure = "step " + pending.Step + ": " + Root(e).Message; pending = null; }
    try { Status("ERROR|" + Safe(Root(e).Message)); } catch { }
    Logger.LogError("CRUSADER_PLAYER|ERROR|" + Root(e));
   }
  }
  private static Exception Root(Exception e) { return e is TargetInvocationException && e.InnerException != null ? e.InnerException : e; }

  // command.txt: "session|nonce|stamp" and then one order per line: "kind|n|n|...". All orders run in the same frame.
  private bool ReadCommand(Func<string[], string> run) {
   string path = Path.Combine(dir, "command.txt"), raw;
   if (!File.Exists(path)) return false;
   try { if (new FileInfo(path).Length > 65536) return false; raw = File.ReadAllText(path); } catch (IOException) { return false; }
   var lines = raw.Trim().Replace("\r", "").Split('\n'); var h = lines[0].Split('|'); Guid nonce; long stamp;
   if (h.Length != 3 || lines.Length < 2 || h[0] != session || !Guid.TryParseExact(h[1], "N", out nonce) || !long.TryParse(h[2], out stamp) || Math.Abs(Now() - stamp) > 10000 || !processed.Add(h[1])) return false;
   Record("BATCH " + h[1] + "\n" + String.Join("\n", lines.Skip(1).ToArray()));
   var replies = new List<string>();
   foreach (string line in lines.Skip(1)) {
    Record("RUN " + line);
    string reply;
    try { reply = run(line.Split('|')); } catch (Exception e) { reply = "error:" + Safe(Root(e).Message); Logger.LogError("CRUSADER_PLAYER|COMMAND_ERROR|" + line + "|" + Root(e)); }
    replies.Add(reply);
   }
   Record("DONE " + h[1]);
   Write("ack.txt", h[0] + "|" + h[1] + "|" + Now() + "\n" + String.Join("\n", replies.ToArray()));
   Log("ACK|" + (lines.Length - 1) + "|" + (lines.Length == 2 ? lines[1] + "|" + replies[0] : replies.Count(r => r.StartsWith("issued")) + " issued"));
   return true;
  }

  // ---------------------------------------------------------------- lobby
  private static object Get(object target, string name) {
   var f = AccessTools.Field(target.GetType(), name); if (f == null) throw new Exception("Game field missing: " + name); return f.GetValue(target);
  }
  private static object Call(object target, string name, params object[] args) {
   var m = target.GetType().GetMethods(Any).FirstOrDefault(x => x.Name == name && x.GetParameters().Length == args.Length);
   if (m == null) throw new Exception("Game method missing: " + name); return m.Invoke(target, args);
  }

  private static string MenuState() {
   if (!MainViewModel.viewModelLoaded || FatControler.instance == null) return "front end loading";
   if (FatControler.currentScene != Enums.SceneIDS.FrontEnd) return "scene " + FatControler.currentScene;
   var vm = MainViewModel.Instance;
   if (vm.Show_IntroSequence) return "intro sequence";
   if (vm.FrontEndMenu == null || vm.FRONTMultiplayer == null) return "menu loading";
   if (!vm.Show_Frontend_MainMenu) return "main menu not showing";
   if (Platform_Multiplayer.MPGameActive) return "multiplayer session";
   return "ok";
  }

  private static bool OnVersusScreen() {
   return FatControler.currentScene == Enums.SceneIDS.ActualMainGame && Director.instance != null && Director.instance.SimRunning && Director.instance.SkirmishModeGame && MainViewModel.Instance.Show_HUD_Briefing;
  }
  private void ContinueVersus() { Call(MainViewModel.Instance, "ButtonBriefingResume", new object[] { null }); Log("VERSUS_SCREEN_CONTINUED"); }

  private void WriteMaps() {
   if (mapsWritten) return;
   var list = MapFileManager.Instance.GetMultiplayerMaps(0, true, 0, true, true, true);
   if (list == null || list.Count == 0) return;
   var sb = new StringBuilder(Version + "|" + Now() + "\n");
   foreach (var h in list) sb.Append(Safe(h.fileName)).Append('|').Append(Safe(h.display_filename)).Append('|').Append(h.maxPlayers).Append('|').Append(h.world_size).Append('|').Append(h.balanced ? 1 : 0).Append('|').Append(h.builtinMap ? "built-in" : h.workshopMap ? "workshop" : "custom").Append('\n');
   Write("maps.txt", sb.ToString()); mapsWritten = true; Log("MAPS|" + list.Count);
  }

  private string BeginStart(string[] f, string menu) {
   if (menu != "ok") return "refused:" + Safe(menu);
   var pairs = f[2].Split(',').Select(x => x.Split(':')).ToArray();
   var r = new StartRequest { Map = Encoding.UTF8.GetString(Convert.FromBase64String(f[1])), HumanTeam = Int(f[3]), Goods = Int(f[4]), Fairness = Int(f[5]), Lords = pairs.Select(x => Int(x[0])).ToArray(), Teams = pairs.Select(x => Int(x[1])).ToArray() };
   if (r.Lords.Length < 1 || r.Lords.Length > 7 || r.Lords.Any(l => l < 1 || l > 25) || r.HumanTeam < 1 || r.HumanTeam > 8 || r.Teams.Any(t => t < 1 || t > 8) || r.Goods < 1 || r.Goods > 3 || r.Fairness < 1 || r.Fairness > 5) return "refused:roster";
   // The lobby opens the Steam store for lords the user does not own, so refuse before touching it.
   if (r.Lords.Any(l => l == 21 || l == 22) && !FrontendMenus.DLC1Owned) return "refused:lord-dlc1-not-owned";
   if (r.Lords.Any(l => l == 23 || l == 24) && !FrontendMenus.DLC2Owned) return "refused:lord-dlc2-not-owned";
   if (r.Teams.All(t => t == r.HumanTeam)) return "refused:no-opponent";
   float now = Time.realtimeSinceStartup; r.NextAt = now; r.Deadline = now + 90f;
   lastStartFailure = ""; pending = r; return "accepted:start";
  }

  // Lets a restart close the game from inside. During a match it needs the explicit "abandon" value.
  private string Quit() { Application.Quit(); return "accepted:quit"; }
  private string Continue() { ContinueVersus(); return "accepted:continue"; }

  // The same call as "Restart mission" in the game's own menu; also works on the victory and defeat screen.
  private string Restart() {
   var menu = MainViewModel.Instance.HUDIngameMenu; var info = menu == null ? null : Get(menu, "restartSkirmishMapInfo");
   if (info == null || FatControler.currentScene != Enums.SceneIDS.ActualMainGame) return "refused:no-skirmish-to-restart";
   active = false; hadScope = false; jobs.Clear(); MainViewModel.Instance.Show_HUD_MissionOver = false;
   Call(MainViewModel.Instance.FRONTMultiplayer, "RestartSkirmishGame", info);
   pending = new StartRequest { Step = 6, Deadline = Time.realtimeSinceStartup + 90f }; return "accepted:restart";
  }
  // The mission button of the trail map: the same call FrontendMenus.StartTrailMission makes, then "Next" on the briefing. Only missions the player has unlocked.
  private string StartTrail(string[] f, string menu) {
   if (menu != "ok") return "refused:not-at-the-main-menu:" + menu; if (f.Length < 3) return "refused:value";
   int trail = Int(f[1]), mission = Int(f[2]); int[] count = { 5, 7, 9, 11, 9, 9 }; if (trail < 11 || trail > 16 || mission < 0 || mission >= count[trail - 11]) return "refused:no-such-mission";
   int done = trail == 11 ? ConfigSettings.Settings_Progress_Trail_Sands1 : trail == 12 ? ConfigSettings.Settings_Progress_Trail_Sands2 : trail == 13 ? ConfigSettings.Settings_Progress_Trail_Sands3 : trail == 14 ? ConfigSettings.Settings_Progress_Trail_Sands4 : trail == 15 ? ConfigSettings.Settings_Progress_Trail_Sands5 : ConfigSettings.Settings_Progress_Trail_Sands6;
   if (mission + 1 > done) return "refused:mission-locked:progress " + done;
   active = false; hadScope = false; jobs.Clear(); lastStartFailure = ""; FrontendMenus.CurrentSelectedTrail = trail; MainViewModel.Instance.StartSkirmishTrailMission(trail, mission, 1);
   pending = new StartRequest { Step = 6, Deadline = Time.realtimeSinceStartup + 90f }; return "accepted:trail";
  }
  private string ToMenu() { active = false; hadScope = false; jobs.Clear(); MainViewModel.Instance.InitNewScene((Enums.SceneIDS)99); return "accepted:menu"; }

  [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr h, int command);
  [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr h);
  // The user wants to watch: bring our own window up once per match, never again during it.
  private void ShowWindowToUser() {
   try { var h = System.Diagnostics.Process.GetCurrentProcess().MainWindowHandle; if (h == IntPtr.Zero) return; if (IsIconic(h)) ShowWindow(h, 9); SetForegroundWindow(h); } catch (Exception e) { Log("WINDOW|" + e.Message); }
  }

  // Centre the view on a map tile the way the game does when it points the camera at an event.
  private static void Look(int x, int y) {
   var ps = GameData.Instance.lastGameState; short a = ps.camera_target_x, b = ps.camera_target_y, c = ps.camera_target_z;
   try { ps.camera_target_x = (short)x; ps.camera_target_y = (short)y; ps.camera_target_z = -123; Call(GameData.Instance, "SetCameraFromGameState", ps); }
   finally { ps.camera_target_x = a; ps.camera_target_y = b; ps.camera_target_z = c; }
  }

  // While set, the engine is told the pointer is over this tile with this button state (no real mouse involved).
  private static int pointX = -1, pointY = -1, pointState = -1;
  private static bool deselect; // a right click, which drops the current selection
  private static int[] boxed; // units inside a replayed selection box
  private static void PointerPostfix(ref int mouseOverX, ref int mouseOverY) { if (pointX >= 0) { mouseOverX = pointX; mouseOverY = pointY; } }
  private static void SelectionPrefix(ref int mouseState, ref bool rightDown, ref int[] selectedChimps, ref bool selection_on, ref bool selection_established, ref int[] onScreenChimps) {
   if (pointState >= 0) mouseState = pointState;
   if (deselect) { deselect = false; rightDown = true; }
   if (boxed != null) { selectedChimps = (int[])boxed.Clone(); onScreenChimps = (int[])boxed.Clone(); selection_on = true; selection_established = true; }
  }
  private static void KeepSelected(int[] units) {
   var d = EditorDirector.instance; foreach (string f in new[] { "selectedChimpList", "lastSelectedChimpList" }) AccessTools.Field(typeof(EditorDirector), f).SetValue(d, units);
   AccessTools.Field(typeof(EditorDirector), "gotNewSelectionInfo").SetValue(d, true);
  }
  private static int Selected() { return GameData.Instance.lastGameState.numSelectedChimps; }
  // Tries the ways the UI can hand over a selection and logs which one the engine accepts.
  private void SelectUnits(int[] ids, int x, int y) {
   for (int v = 0; v < 4; v++) {
    int way = v; var list = way % 2 == 0 ? ids : ids.Select(i => i - 1).ToArray();
    jobs.Enqueue(() => { if (Selected() > 0) return; pointX = x; pointY = y; boxed = list; pointState = way < 2 ? 2 : 1; });
    jobs.Enqueue(() => { if (boxed != null) pointState = 2; }); Wait(1);
    jobs.Enqueue(() => { if (boxed != null) { pointState = 3; KeepSelected(list); } });
    jobs.Enqueue(() => { boxed = null; pointState = -1; pointX = pointY = -1; }); Wait(3);
    jobs.Enqueue(() => Log("SELECT|way " + way + "|" + Mode()));
   }
  }
  // Open one of our buildings as a click on it does, act on it through the engine's own "current building", and close the panel.
  private void InBuilding(int x, int y, string what, Action<int> act) {
   jobs.Enqueue(() => { KeepSelected(new int[0]); deselect = true; }); Wait(3);
   jobs.Enqueue(() => { pointX = x; pointY = y; pointState = 0; }); Wait(1);
   jobs.Enqueue(() => { pointState = 1; }); jobs.Enqueue(() => { pointState = 3; }); jobs.Enqueue(() => { pointState = 0; }); Wait(3);
   jobs.Enqueue(() => { pointX = pointY = pointState = -1; var ps = GameData.Instance.lastGameState; Log("BUILDING|" + what + "|in=" + ps.in_structure + "|type=" + ps.in_structure_type + "|" + Mode()); if (ps.in_structure > 0) act(ps.in_structure); }); Wait(4);
   jobs.Enqueue(() => EditorDirector.instance.directSetAppMode(14, 0));
  }
  private void Wait(int frames) { for (int i = 0; i < frames; i++) jobs.Enqueue(() => { }); }
  private static string Mode() { var ps = GameData.Instance.lastGameState; return ps.app_mode + "/" + ps.app_sub_mode + " selected=" + ps.numSelectedChimps + " action=" + MainControls.instance.CurrentAction + "/" + MainControls.instance.CurrentSubAction; }

  private void Need(bool ok, string why) { if (!ok) throw new Exception(why); }

  private void AdvanceStart(float now) {
   var r = pending;
   if (now >= r.Deadline) throw new Exception("start timed out");
   if (now < r.NextAt) return;
   r.NextAt = now + 0.6f;
   Status("STARTING|step " + r.Step);
   var vm = MainViewModel.Instance; var front = vm.FRONTMultiplayer;
   if (r.Step == 0) { vm.FrontEndMenu.ButtonClicked("Custom"); r.NextAt = now + 1.5f; r.Step = 1; return; }
   if (r.Step == 6) { // Play was pressed. The game loads, then waits on the versus screen for its Next button.
    if (OnVersusScreen()) { if (r.Shown == 0f) { r.Shown = now; return; } if (now - r.Shown < 5f) return; ContinueVersus(); r.Step = 7; } // the user reads the pre-match screen
    return;
   }
   if (r.Step == 7) return; // Scope() takes over once both lords are alive.

   Need(FRONT_Multiplayer.skirmishGame && !FRONT_Multiplayer.coopGame && !Platform_Multiplayer.MPGameActive, "local skirmish lobby did not open");
   Need(!FRONT_Multiplayer.spectatorMode, "lobby is in spectator mode");
   var lobby = (Platform_Multiplayer.MPLobby)Get(front, "currentLobby");
   Need(lobby != null, "no lobby");
   var human = lobby.members.FirstOrDefault(m => m.SkirmishHumanMember);
   Need(human != null, "lobby has no human member");

   if (r.Step == 1) {
    Need(lobby.members.Count == 1, "lobby did not open empty");
    var rows = (ObservableCollection<FileRow>)Get(front, "fileRows");
    var row = rows.FirstOrDefault(x => x.fileHeader != null && String.Equals(x.fileHeader.fileName, r.Map, StringComparison.OrdinalIgnoreCase));
    Need(row != null, "map not in lobby list: " + r.Map);
    Need(row.fileHeader.maxPlayers >= r.Lords.Length + 1, "map holds only " + row.fileHeader.maxPlayers + " players");
    r.Header = row.fileHeader;
    ((Noesis.ListView)Get(front, "RefFileLists")).SelectedItem = row;
    r.Step = 2; return;
   }
   Need(ReferenceEquals(Get(front, "selectedMPHeader"), r.Header), "lobby did not select the requested map");
   if (r.Step == 2) {
    if (r.Added < r.Lords.Length) {
     front.SkirmishAIAddClick((r.Lords[r.Added] - 1).ToString(CultureInfo.InvariantCulture)); r.Added++;
     Need(lobby.members.Count == r.Added + 1, "lobby refused an AI lord");
     return;
    }
    r.Step = 3;
   }
   var ai = lobby.members.Where(m => !m.SkirmishHumanMember).ToList();
   if (r.Step == 3) {
    var free = Enumerable.Range(0, ai.Count).ToList();
    for (int i = 0; i < r.Lords.Length; i++) {
     int k = free.First(j => ai[j].GetLordType() == r.Lords[i] - 1); free.Remove(k); lobby.setTeam(ai[k], r.Teams[i]);
    }
    lobby.setTeam(human, r.HumanTeam);
    front.ButtonClicked("GameType" + r.Goods); front.ButtonClicked("Fairness" + r.Fairness);
    Call(front, "ReSortTeamInfo"); Call(front, "CreateTeamShields"); Call(front, "UpdateRadarShieldPositions");
    r.Step = 4; return;
   }
   Need(ai.Count == r.Lords.Length && ai.Select(m => m.GetLordType() + 1).OrderBy(x => x).SequenceEqual(r.Lords.OrderBy(x => x)), "lobby roster differs from the request");
   Need(lobby.CountAIPlayers() == lobby.members.Count - 1, "lobby is not one human plus AI");
   if (r.Step == 4) { r.Step = 5; return; } // One lobby refresh so the Play button state is current.
   Need((bool)Get(front, "lastCanStart"), "the lobby's Play button is disabled");
   var setup = (EngineInterface.MultiplayerSetupData)Get(front, "MPsetupData");
   Need(setup.starting_goods_level == r.Goods && setup.fairness == r.Fairness, "lobby did not take the starting options");
   Log("LOBBY_START|" + Safe(r.Map) + "|human team " + lobby.getTeam(human) + "|" + String.Join(",", ai.Select(m => (m.GetLordType() + 1) + ":" + lobby.getTeam(m)).ToArray()) + "|extreme_powers=" + setup.extreme_powers + "|extreme_troops=" + setup.extreme_troops + "|goods=" + setup.starting_goods_level + "|fairness=" + setup.fairness + "|gold human=" + GameData.starting_gold_table[r.Goods - 1, r.Fairness - 1, 0] + "|gold ai=" + GameData.starting_gold_table[r.Goods - 1, r.Fairness - 1, 1]);
   // Seats: the lobby deals the starting places at random. seats.txt holds the wanted order, so allies can sit side by side. The array is changed in place.
   Log("OPTIONS|" + String.Join("|", setup.GetType().GetFields(Any).Where(x => x.FieldType == typeof(int)).Select(x => x.Name + "=" + x.GetValue(setup)).ToArray()));
   var seats = setup.start_keep_location_order; string wanted = Path.Combine(dir, "seats.txt");
   Log("SEATS|dealt|" + (seats == null ? "none" : String.Join(",", seats.Select(v => v.ToString()).ToArray())));
   if (seats != null && File.Exists(wanted)) { var o = File.ReadAllText(wanted).Trim().Split(',').Select(v => Int(v)).ToArray(); if (o.Length <= seats.Length && o.Distinct().Count() == o.Length) { for (int i = 0; i < o.Length; i++) seats[i] = o[i]; Log("SEATS|set|" + String.Join(",", seats.Select(v => v.ToString()).ToArray())); } }
   r.Step = 6; r.Deadline = now + 90f; front.ButtonClicked("Play");
  }

  // ---------------------------------------------------------------- live state
  private static void Row(StringBuilder sb, params object[] values) {
   sb.Append(String.Join("|", values.Select(v => Convert.ToString(v, CultureInfo.InvariantCulture)).ToArray())).Append('\n');
  }
  private static int At(short[] a, int i) { return a != null && i < a.Length ? a[i] : -1; }

  private void Snapshot(int own, int[] ids) {
   var p = GamePlayerManagerAPI.Instance; var u = GameUnitManagerAPI.Instance; var b = GameBuildingManagerAPI.Instance; var map = GameTileManagerAPI.Instance;
   var ps = GameData.Instance.lastGameState; var sb = new StringBuilder();
   Row(sb, session, Now(), "PLAYING", ++sequence, own, Safe(p.GetCurrentMapName()), map.GetCurrentMapSize(), p.GetPlayerGold(own), p.GetPlayerPopularity(own), Version);
   foreach (int i in ids) Row(sb, "P", i, ps.teams[i], i == own ? "local" : ((Enums.AILords)ps.computer_register[i]).ToString(), p.GetPlayerKeepId(i));
   Row(sb, "S", "population", ps.population); Row(sb, "S", "housingCapacity", ps.housing_cap);
   Row(sb, "S", "peasantsAvailable", ps.peasants_available_for_troops); Row(sb, "S", "popularityTrend", ps.upcoming_total_popularity);
   Row(sb, "S", "taxRate", ps.tax_rate); Row(sb, "S", "rations", ps.rationing); Row(sb, "S", "totalFood", ps.total_food);
   Row(sb, "S", "monthsOfFood", ps.months_of_food); Row(sb, "S", "month", ps.month); Row(sb, "S", "year", ps.year);
   Row(sb, "S", "gameTime", ps.game_time); Row(sb, "S", "hasMarket", ps.gotMarket); Row(sb, "S", "keepEnclosed", ps.keep_enclosed);
   Row(sb, "S", "paused", Director.instance.Paused ? 1 : 0); Row(sb, "S", "spectator", FRONT_Multiplayer.spectatorMode ? 1 : 0);
   Row(sb, "S", "extremePowers", p.IsLocalPlayerExtremePowersEnabled() ? 1 : 0);
   foreach (Goods good in Enum.GetValues(typeof(Goods))) {
    int v = (int)good; if (v < 1 || v > 24) continue;
    Row(sb, "G", v, good, p.GetGoodAmount(own, good), At(ps.trade_buy_costs, v), At(ps.trade_buy_amounts, v), At(ps.trade_sell_costs, v), At(ps.trade_sell_amounts, v));
   }
   Row(sb, "S", "sands", GameData.Instance.IsSandsOfTime() ? 1 : 0); if (GameData.Instance.IsSandsOfTime()) Row(sb, "S", "sandsTrail", GameData.Instance.SkirmishTrailType);
   Row(sb, "S", "appMode", ps.app_mode); Row(sb, "S", "appSubMode", ps.app_sub_mode); Row(sb, "S", "speed", Director.instance.EngineFrameRate); Row(sb, "S", "jobs", jobs.Count);
   foreach (int m in Menu) {
    int wood = 0, stone = 0, iron = 0, pitch = 0, gold = 0; bool ok = EngineInterface.IsMapperAvailable(m); if (!ok) continue;
    GameData.getStructureMapperCosts(m, ref wood, ref stone, ref iron, ref pitch, ref gold);
    Row(sb, "M", m, ((Enums.eMappers)m).ToString(), Dragged.Contains(m) ? "drag" : "click", 1, EngineInterface.DLL_GetMapperSize(m), wood, stone, iron, pitch, gold);
   }
   foreach (int id in u.GetAllAliveUnits().Select(i => i + 1).Where(i => u.IsValid(i))) {
    int owner = u.GetOwner(id); if (owner != own && !ids.Contains(owner)) continue;
    var pos = u.GetCurrentLocalTilePosition(id);
    if (owner == own) Row(sb, "U", id, u.GetTribe(id), u.GetType(id), pos.X, pos.Y, u.GetCurrentHealth(id));
    else Row(sb, "E", id, owner, u.GetType(id), pos.X, pos.Y, u.GetCurrentHealth(id));
   }
   foreach (int id in b.GetAllAliveBuildings().Select(i => i + 1).Where(i => b.IsValid(i))) {
    int owner = b.GetOwner(id); if (!ids.Contains(owner)) continue;
    var pos = b.GetBeginPosition(id); var end = b.GetEndPosition(id); Row(sb, "B", id, owner, b.GetType(id), pos.X, pos.Y, b.GetHealth(id), end.X, end.Y, owner == own && b.IsSleeping(id) ? 1 : 0);
   }
   Write("state.txt", sb.ToString());
  }

  private static string Purses() { var p = GamePlayerManagerAPI.Instance; var t = GameData.Instance.lastGameState; var sb = new StringBuilder(); for (int i = 1; i <= 8; i++) if (p.GetPlayerKeepId(i) > 0) sb.Append(i).Append('=').Append(p.GetPlayerGold(i)).Append(' '); return sb.ToString().Trim(); }

  private string Terrain(int cx, int cy, int radius) {
   var t = GameTileManagerAPI.Instance;
   if (radius < 1 || radius > 400 || !t.IsTileInsideMapBounds(cx, cy)) return "refused:bounds";
   var kinds = new StringBuilder(); var heights = new StringBuilder(); int n = radius * 2 + 1;
   for (int y = cy - radius; y <= cy + radius; y++) {
    for (int x = cx - radius; x <= cx + radius; x++) {
     if (!t.IsTileInsideMapBounds(x, y)) { kinds.Append('#'); heights.Append("--"); continue; }
     int id = t.GetTileId(x, y); var f = t.GetTilePropertyFlag(id); char k;
     if ((f & (TileFlag.Sea | TileFlag.River | TileFlag.Ford)) != 0) k = '~';
     else if (t.GetTileBuildingId(id) != 0 || (f & TileFlag.IsBuilding) != 0) k = 'B';
     else if ((f & TileFlag.IsMoat) != 0) k = 'M';
     else if ((f & TileFlag.PlannedMoat) != 0) k = 'g';
     else if ((f & TileFlag.IsStairs) != 0) k = 'Z';
     else if ((f & TileFlag.IsLowWall) != 0) k = 'L';
     else if ((f & TileFlag.IsWall) != 0) k = (f & TileFlag.CrenelationModifier) != 0 ? 'C' : 'W';
     else if ((f & TileFlag.PitchTrap) != 0) k = 'p';
     else if ((f & (TileFlag.RealityEdge | TileFlag.MapBorder | TileFlag.ImpassableEdge)) != 0) k = '#';
     else if ((f & TileFlag.HasStone) != 0) k = 'S';
     else if ((f & TileFlag.HasIron) != 0) k = 'I';
     else if ((f & TileFlag.IsPitch) != 0) k = 'P';
     else if ((f & TileFlag.IsSwamp) != 0) k = 'm';
     else if ((f & TileFlag.IsTree) != 0) k = 'T';
     else if ((t.GetTileType(id) & SHCDESE.Interop.Enums.TileType.OasisGrass) != 0) k = 'O';
     else k = t.IsTileWalkableAndUnoccupied(id) ? '.' : 'x';
     kinds.Append(k); heights.Append(t.GetTileHeight(id).ToString("x2"));
    }
    kinds.Append('\n'); heights.Append('\n');
   }
   Write("terrain.txt", session + "|" + Now() + "|" + (cx - radius) + "|" + (cy - radius) + "|" + n + "\n" + kinds + heights);
   return "ok:terrain";
  }

  // ---------------------------------------------------------------- commands
  private static string TradeError(int code) {
   switch (code) {
    case 9: return "not enough gold"; case 10: return "not enough goods"; case 13: return "no granary built";
    case 14: return "no stockpile built"; case 15: return "no armoury built"; case 16: return "no space in granary";
    case 17: return "no space in stockpile"; case 18: return "no space in armoury"; default: return "engine error";
   }
  }
  private static readonly System.Collections.Generic.Dictionary<int, DateTime> splitAt = new System.Collections.Generic.Dictionary<int, DateTime>();
  private static bool OwnTribe(int own, int tribe) {
   var u = GameUnitManagerAPI.Instance;
   if (tribe < 1 || !GameTribeManagerAPI.Instance.IsValidId(tribe)) return false;
   var members = u.GetAllAliveUnits().Select(i => i + 1).Where(i => u.IsValid(i) && u.GetTribe(i) == tribe).ToArray();
   return members.Any(i => u.GetOwner(i) == own) && !members.Any(i => u.GetOwner(i) >= 1 && u.GetOwner(i) <= 8 && u.GetOwner(i) != own); // animals and the dying can linger in a regiment
  }
  private sealed class Standing { public string Order; public DateTime At; public bool Refused; }
  private static readonly Dictionary<int, Standing> standing = new Dictionary<int, Standing>(); private static Standing underway;
  private static string Issued(bool ok, string what) { if (underway != null) { underway.Refused = !ok; underway = null; } return ok ? "issued:" + what : "refused:engine"; }

  private void Place(int item, int x, int y, int own, bool preview, int mouse) { EngineInterface.PlaceMapperItem(item, x, y, 0, own, true, preview, mouse); }

  // The engine recruits without checking for the building a player needs; the bridge checks it.
  private static Structs[] RecruitedAt(int unit) {
   if (unit == 5) return new[] { Structs.STRUCT_TUNNELLERS_GUILD };
   if (unit == 29 || unit == 30) return new[] { Structs.STRUCT_ENGINEERS_GUILD };
   if (unit == 37) return new[] { Structs.STRUCT_CHURCH3, Structs.STRUCT_CHURCH2 };
   if (unit >= 78) return new[] { Structs.STRUCT_BEDOUIN_STOCKADE };
   return unit >= 70 ? new[] { Structs.STRUCT_BARRACKS_WOOD } : new[] { Structs.STRUCT_BARRACKS_STONE };
  }
  private static bool Owns(int own, params Structs[] types) {
   var b = GameBuildingManagerAPI.Instance;
   return b.GetAllAliveBuildings().Select(i => i + 1).Any(i => b.IsValid(i) && b.GetOwner(i) == own && types.Contains(b.GetType(i)));
  }

  // Press at the first tile, hold over the last, release there: one step per frame, as a real drag arrives.
  private void Drag(int item, int own, int x1, int y1, int x2, int y2) {
   int selected = 0;
   jobs.Enqueue(() => { selected = EngineInterface.StartMapperItem(item); if (selected > 0) Place(selected, x1, y1, own, true, 0); else Log("DRAG_REFUSED|" + item + "|" + selected); });
   jobs.Enqueue(() => { if (selected > 0) Place(selected, x1, y1, own, true, 1); });
   if (item == 99 || item == 106 || item == 107 || item == 44) {
    int steps = Math.Max(Math.Abs(x2 - x1), Math.Abs(y2 - y1));
    for (int i = 0; i <= steps; i += 2) { int px = x1 + (x2 - x1) * i / Math.Max(1, steps), py = y1 + (y2 - y1) * i / Math.Max(1, steps); jobs.Enqueue(() => { if (selected > 0) Place(selected, px, py, own, true, 2); }); }
   }
   jobs.Enqueue(() => { if (selected > 0) Place(selected, x2, y2, own, true, 2); });
   jobs.Enqueue(() => { if (selected > 0) Place(selected, x2, y2, own, true, 3); });
   jobs.Enqueue(() => { MainControls.instance.StopAllPlacement(); });
  }

  private string Act(int own, string kind, int[] n) {
   var raw = n;
   int a = n[0], b = n[1], c = n[2], d = n[3], e = n[4], code;
   var p = GamePlayerManagerAPI.Instance; var u = GameUnitManagerAPI.Instance; var buildings = GameBuildingManagerAPI.Instance;
   var tribes = GameTribeManagerAPI.Instance; var tiles = GameTileManagerAPI.Instance;
   if (kind == "terrain") return Terrain(a, b, c);
   if (kind == "quit") { if (a != 4242) return "refused:match-in-progress"; Application.Quit(); return "accepted:quit"; }
   if (kind == "pause") { if (a != 0 && a != 1) return "refused:value"; Director.instance.SetPausedState(a == 1); return "issued:pause"; }
   if (kind == "camera") { if (!tiles.IsTileInsideMapBounds(a, b)) return "refused:bounds"; Look(a, b); return "issued:camera"; }
   if (kind == "restart") return Restart();
   if (kind == "menu") return ToMenu();
   if (kind == "speed") { if (a < 20 || a > 90) return "refused:value"; Director.instance.SetEngineFrameRate(a); return "issued:speed"; }
   if (Director.instance.Paused) return "refused:paused";
   if (kind == "cheat_gold") {
    // The game's own Alt+X, asked for by the user: the same two engine calls as KeyManager.Update, achievements off. Opening only, own chest only, never above 40000.
    if (GameData.Instance.IsSandsOfTime()) return "refused:never-in-a-ranked-mission"; if (GameData.Instance.lastGameState.game_time > 9000) return "refused:only-in-the-opening";
    if (p.GetPlayerGold(own) >= 40000) return "refused:enough|" + Purses();
    EngineInterface.GameAction((Enums.GameActionCommand)1044, 3, 0, 0); EngineInterface.GameAction((Enums.GameActionCommand)1044, 2, 0, 0); ConfigSettings.AchievementsDisabled = true;
    return "issued:cheat_gold|" + Purses();
   }
   switch (kind) {
    case "lord_files": GameAIManagerAPI.DumpEmbeddedAICs(); return "issued:lord_files"; // the script extender's own export: writes copies of the lords' behaviour files to _EXPORT beside the game, changes nothing
    case "unit_table": { // read only: what every soldier costs, stands and does to every other, from the engine's own tables
     var ut = GameUnitManagerAPI.Instance; var ids = new[] { 5, 22, 23, 24, 25, 26, 27, 28, 29, 30, 37, 70, 71, 72, 73, 74, 75, 76, 78, 79, 80, 81, 82, 83, 84, 85, 55 }; var text = new StringBuilder(); text.Append("ids|").Append(string.Join(",", ids)).Append('\n');
     foreach (int id in ids) { var kindOf = (SHCDESE.Interop.eChimps)id; try { text.Append(id).Append('|').Append(kindOf).Append('|').Append(GameData.getChimpGoldCost(id)).Append('|').Append(ut.GetDefaultHealth(kindOf)).Append('|').Append(ut.GetDefaultSpeed(kindOf)).Append('|').Append(ut.GetRangedArrowDamageTo(kindOf)).Append('|').Append(ut.GetRangedBoltDamageTo(kindOf)).Append('|').Append(ut.GetRangedSlingerDamageTo(kindOf)).Append('|').Append(ut.GetRangedJavelinDamageTo(kindOf)).Append('|').Append(string.Join(",", ids.Select(t => ut.GetMeleeDamageFromTo(kindOf, (SHCDESE.Interop.eChimps)t).ToString()).ToArray())).Append('\n'); } catch (Exception bad) { text.Append(id).Append("|error|").Append(bad.Message).Append('\n'); } }
     Write("units.txt", text.ToString()); return "issued:unit_table";
    }
    case "recruit": {
     if (!(a == 5 || a == 37 || (a >= 22 && a <= 30) || (a >= 70 && a <= 77) || (a >= 78 && a <= 85)) || (b != 1 && b != 5)) return "refused:unit-or-count";
     if (!Owns(own, RecruitedAt(a))) return "refused:recruit:needs " + RecruitedAt(a)[0].ToString().Substring(7);
     int cost = GameData.getChimpGoldCost(a);
     if (cost < 0 || p.GetPlayerGold(own) < (long)cost * b) return "refused:gold";
     code = EngineInterface.GameAction(Enums.GameActionCommand.MakeTroop, b, a, 0);
     return code > 0 ? "refused:recruit:engine-code=" + code : "issued:recruit";
    }
    case "buy": case "sell": {
     // The engine itself accepts trades without a market; a player cannot do that, so neither can the bridge.
     if (!Owns(own, Structs.STRUCT_TRADEPOST)) return "refused:trade:no market built";
     if (a < 1 || a > 24 || a == 15 || (b != 0 && b != 1) || !p.IsTradeGoodAllowed((Goods)a)) return "refused:good-or-trade-mode";
     code = EngineInterface.GameAction(kind == "buy" ? Enums.GameActionCommand.BuyGoods : Enums.GameActionCommand.SellGoods, b, a, 0);
     return code > 0 ? "refused:trade:" + TradeError(code) + " (code " + code + ")" : "issued:trade";
    }
    case "wall": case "quick": { // whole wall strokes in one frame: "wall" through the extender's CreateWall, "quick" as a complete drag
     if (!Dragged.Contains(a) || !tiles.IsTileInsideMapBounds(b, c) || !tiles.IsTileInsideMapBounds(d, e)) return "refused:bounds-or-type"; if (!EngineInterface.IsMapperAvailable(a)) return "refused:building-not-available";
     if (kind == "wall") {
      // Never wall a soldier in: tiles without a wall on which somebody stands are left out, the next round closes them.
      if (b != d && c != e) return "refused:not-straight"; int sx = Math.Sign(d - b), sy = Math.Sign(e - c), len = Math.Max(Math.Abs(d - b), Math.Abs(e - c)); if (len > 60) return "refused:too-long";
      int x1 = Math.Min(b, d), x2 = Math.Max(b, d), y1 = Math.Min(c, e), y2 = Math.Max(c, e); var taken = new HashSet<long>();
      foreach (int i in u.GetAllAliveUnits().Select(z => z + 1).Where(z => u.IsValid(z))) { var at = u.GetCurrentLocalTilePosition(i); if (at.X >= x1 && at.X <= x2 && at.Y >= y1 && at.Y <= y2 && (tiles.GetTilePropertyFlag(tiles.GetTileId((int)at.X, (int)at.Y)) & TileFlag.IsWall) == 0) taken.Add((long)at.X * 100000 + (long)at.Y); }
      int from = -1; for (int i = 0; i <= len + 1; i++) { bool open = i <= len && !taken.Contains((long)(b + sx * i) * 100000 + (c + sy * i)); if (open && from < 0) from = i; if (!open && from >= 0) { buildings.CreateWall(own, b + sx * from, c + sy * from, b + sx * (i - 1), c + sy * (i - 1), (SHCDESE.Interop.eMappers)a, 100); from = -1; } }
      return taken.Count == 0 ? "issued:wall" : taken.Count > len ? "refused:men-on-the-line" : "issued:wall:without-" + taken.Count + "-manned-tiles";
     }
     int picked = EngineInterface.StartMapperItem(a); if (picked <= 0) return "refused:not-ready"; Place(picked, b, c, own, true, 0); Place(picked, b, c, own, true, 1); Place(picked, d, e, own, true, 2); Place(picked, d, e, own, true, 3); MainControls.instance.StopAllPlacement(); return "issued:quick";
    }
    case "build": case "line": {
     bool drag = Dragged.Contains(a);
     if (!Menu.Contains(a) || drag != (kind == "line")) return "refused:building-type";
     if (!tiles.IsTileInsideMapBounds(b, c) || (drag && !tiles.IsTileInsideMapBounds(d, e))) return "refused:bounds";
     if (!EngineInterface.IsMapperAvailable(a)) return "refused:building-not-available";
     if (drag) { Drag(a, own, b, c, d, e); return "issued:line"; }
     for (int turn = 0; turn < d % 4; turn++) EngineInterface.GameAction(Enums.GameActionCommand.RotateBuilding, 0, 0, 0);
     int selected = EngineInterface.StartMapperItem(a);
     if (selected <= 0) return "refused:not-ready:" + selected + " (the starting goods may still be arriving)";
     try { Place(selected, b, c, own, true, 0); Place(selected, b, c, own, false, 1); } // hover, then press; the building appears a tick later
     finally { MainControls.instance.StopAllPlacement(); }
     return "issued:build";
    }
    case "delete": {
     int id = tiles.IsTileInsideMapBounds(a, b) ? tiles.GetTileBuildingId(tiles.GetTileId(a, b)) : 0;
     if (id > 0 && buildings.IsValid(id) && buildings.GetOwner(id) != own) return "refused:not-own-building";
     jobs.Enqueue(() => EngineInterface.StartMapperItem(39));
     jobs.Enqueue(() => EngineInterface.DeleteBuilding(a, b, own, true, 1));
     jobs.Enqueue(() => MainControls.instance.StopAllPlacement());
     return "issued:delete";
    }
    case "tax":
     // The UI sets this through the open keep panel; the extender writes the same per-player tax setting.
     if (a < 0 || a > 11) return "refused:value";
     p.SetTaxesMode(own, (SHCDESE.Interop.Enums.TaxesMode)a); return "issued:tax";
    case "rations":
     if (a < 0 || a > 4) return "refused:value";
     EngineInterface.GameAction(Enums.GameActionCommand.SetRationing, 0, a, 0); return "issued:rations";
    case "autotrade":
     if (a < 1 || a > 24 || a == 15 || b < 0 || c < 0 || b > 9999 || c > 9999) return "refused:value";
     EngineInterface.SetAutoTrade(a, d == 1, b, c); return "issued:autotrade";
    case "gate": case "drawbridge": case "repair": case "sleep": case "produce": {
     if (!buildings.IsValid(a) || buildings.GetOwner(a) != own) return "refused:not-own-building";
     var action = kind == "gate" ? Enums.GameActionCommand.GateHouseState : kind == "drawbridge" ? Enums.GameActionCommand.DrawbridgeState : kind == "repair" ? Enums.GameActionCommand.RepairBuilding : kind == "sleep" ? Enums.GameActionCommand.ToggleSleep : Enums.GameActionCommand.SetNextWeaponMade;
     int value = kind == "gate" || kind == "drawbridge" ? (b == 1 ? 10 : 11) : b; var from = buildings.GetBeginPosition(a); int half = Math.Max(1, buildings.GetEndPosition(a).Y - from.Y) / 2;
     InBuilding(from.X + half, from.Y + half, kind + " " + a, id => EngineInterface.GameAction(action, id, value, 0));
     return "issued:" + kind;
    }
   }
   if (kind == "group") { // Split units off into a regiment of their own, as selecting them and giving an order does.
    var chosen = raw.Where(i => i > 0 && u.IsValid(i) && u.GetOwner(i) == own && u.GetTribe(i) < 400 && u.GetCurrentHealth(i) > 0 && (u.GetTribe(i) > 0 || (int)u.GetType(i) >= 70 || (int)u.GetType(i) >= 22 && (int)u.GetType(i) <= 28)).Distinct().ToArray(); if (chosen.Length == 0) return "refused:no-own-units";
    int current = u.GetTribe(chosen[0]); // a complete regiment keeps its ID, so no empty one is left behind
    if (chosen.All(i => u.GetTribe(i) == current) && u.GetAllAliveUnits().Select(i => i + 1).Count(i => u.IsValid(i) && u.GetTribe(i) == current) == chosen.Length) return "issued:group:" + current + ":" + chosen.Length;
    if (Selected() > 0) return "refused:units-selected"; // never re-assign units the engine holds as selected
    int fresh = (int)tribes.Create(own, false); if (fresh <= 0 || !tribes.IsValid(fresh)) return "refused:no-regiment:" + fresh;
    splitAt[fresh] = DateTime.UtcNow; // Leave the old regiment properly first: it gets a new leader when its leader goes. Without this it kept a leader who was no longer in it, and the game died on a later order.
    foreach (var i in chosen) { int old = u.GetTribe(i); if (old > 0) { splitAt[old] = DateTime.UtcNow; tribes.UnassignUnit(old, i, true); } }
    int moved = chosen.Count(i => tribes.AssignUnit(fresh, i)); return "issued:group:" + fresh + ":" + moved;
   }
   if (!OwnTribe(own, a)) return "refused:tribe-or-ownership";
   if (!tribes.IsValid(a)) return "refused:regiment-dissolved";
   if (splitAt.ContainsKey(a) && (DateTime.UtcNow - splitAt[a]).TotalMilliseconds < 1200) return "refused:regiment-changing"; // 26 Dec 2026: the game died on a march order given in the instant the company was split
   var members = u.GetAllAliveUnits().Select(i => i + 1).Where(i => u.IsValid(i) && u.GetTribe(i) == a).ToArray();
   underway = null; bool inside = tiles.IsTileInsideMapBounds(b, c);
   // One march order: the same order to the same men within 25 s never reaches the engine again. 26 Dec 2026: three of eight crashes ended inside a march order, more than half of those orders were repeats.
   if (kind == "move" || kind == "attack_unit" || kind == "attack_building" || kind == "attack_tile" || kind == "attack_wall") {
    string order = kind + "|" + b + "|" + c + "|" + String.Join(",", members.Select(i => i.ToString()).ToArray()); Standing was; if (standing.TryGetValue(a, out was) && was.Order == order && (DateTime.UtcNow - was.At).TotalSeconds < 25) return was.Refused ? "refused:engine:already-tried" : "issued:already-ordered";
    standing[a] = underway = new Standing { Order = order, At = DateTime.UtcNow, Refused = true };
   } else standing.Remove(a);
   switch (kind) {
    case "stop": return Issued(tribes.Stop(a), kind);
    case "disband": return Issued(tribes.Dissolve(a), kind);
    case "stance": return b < 0 || b > 2 ? "refused:value" : Issued(tribes.SetStance(a, (SHCDESE.Interop.Enums.TribeStance)b), kind);
    case "move": return !inside ? "refused:bounds" : Issued(tribes.MoveTo(a, b, c), kind);
    case "attack_tile": return !inside ? "refused:bounds" : Issued(tribes.AttackTile(a, b, c), kind);
    case "attack_wall": return !inside ? "refused:bounds" : Issued(tribes.AttackWall(a, tiles.GetTileId(b, c)), kind);
    case "ladder": return !inside ? "refused:bounds" : Issued(tribes.AttachLadderToWall(a, tiles.GetTileId(b, c)), kind);
    case "dig_moat": return !inside ? "refused:bounds" : Issued(tribes.DigMoat(a, b, c), kind);
    case "pour_oil": return !inside ? "refused:bounds" : Issued(tribes.ThrowLava(a, b, c), kind);
    case "patrol": {
     if (!inside || !tiles.IsTileInsideMapBounds(d, e)) return "refused:bounds";
     var path = new[] { new SHCDESE.Interop.UnmanagedVector2<ushort> { X = (ushort)b, Y = (ushort)c }, new SHCDESE.Interop.UnmanagedVector2<ushort> { X = (ushort)d, Y = (ushort)e } };
     return Issued(tribes.SetPatrolPath(a, path, SHCDESE.Interop.Enums.TribePatrolMode.PatrolInfinite, 0, SHCDESE.Interop.Enums.TribeMoveType.DefaultInSync), kind);
    }
    case "man_building":
     if (!buildings.IsValid(b) || buildings.GetOwner(b) != own) return "refused:target"; return Issued(tribes.ManPitchCauldronOrBuildTent(a, b), kind);
    case "man_siege":
     if (!u.IsValid(b) || u.GetOwner(b) != own) return "refused:target"; return Issued(tribes.ManSiegeEquipment(a, b), kind);
    case "siege": {
     // Engineers: b = 1014 catapult, 1015 trebuchet, 1016 tower, 1017 shield, 1018 ram, 1060 fire ballista; c, d = tent tile.
     if (!((b >= 1014 && b <= 1018) || b == 1060) || !tiles.IsTileInsideMapBounds(c, d)) return "refused:value";
     int item = b == 1014 ? 190 : b == 1015 ? 191 : b == 1016 ? 192 : b == 1017 ? 194 : b == 1018 ? 193 : 358, selected = 0;
     var at = u.GetCurrentLocalTilePosition(members[0]); SelectUnits(members, at.X, at.Y);
     jobs.Enqueue(() => { Log("SIEGE|" + b + "|selected|" + Mode()); int r = EngineInterface.GameAction((Enums.GameActionCommand)b, 0, 0, 0); Log("SIEGE|action=" + r); }); Wait(3);
     jobs.Enqueue(() => { Log("SIEGE|after action|" + Mode()); selected = EngineInterface.StartMapperItem(item); Log("SIEGE|item " + item + "=" + selected); if (selected > 0) Place(selected, c, d, own, true, 0); else { pointX = c; pointY = d; pointState = 0; } }); Wait(2);
     jobs.Enqueue(() => { if (selected > 0) Place(selected, c, d, own, false, 1); else pointState = 1; }); Wait(1);
     jobs.Enqueue(() => { if (selected <= 0) pointState = 3; }); Wait(2);
     jobs.Enqueue(() => { Log("SIEGE|placed|" + Mode()); pointX = pointY = pointState = -1; if (selected > 0) MainControls.instance.StopAllPlacement(); KeepSelected(new int[0]); deselect = true; });
     return "issued:siege";
    }
    case "attack_unit": case "attack_building": case "tunnel": {
     bool unit = kind == "attack_unit";
     if (unit ? !u.IsValid(b) : !buildings.IsValid(b)) return "refused:target";
     if (unit && u.GetCurrentHealth(b) <= 0) return "refused:target-dying";
     int owner = unit ? u.GetOwner(b) : buildings.GetOwner(b);
     if (owner < 1 || owner > 8 || owner == own || p.IsPlayerAlliedTo(own, owner)) return "refused:allied-or-unowned";
     return Issued(unit ? tribes.AttackUnit(a, b) : kind == "tunnel" ? tribes.BuildTunnel(a, b) : tribes.AttackBuilding(a, b), kind);
    }
    default: return "refused:unknown-command";
   }
  }
 }
}
