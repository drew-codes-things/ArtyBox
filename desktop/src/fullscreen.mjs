import { execFile, spawn } from "node:child_process";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

export const LOOK_EVERY_MS = 1000;
const ANSWER_WAIT_MS = 2000;
const WINDOWS_FULL_SCREEN_STATES = ["2", "3", "4"];
const WINDOWS_ANSWER = /^0 (\d+)$/;
const X11_WINDOW_ID = /0x[0-9a-f]+/g;
const X11_NO_WINDOW = "0x0";
const POWERSHELL = ["System32", "WindowsPowerShell", "v1.0", "powershell.exe"];

export function windowsFullScreen(line) {
  const state = WINDOWS_ANSWER.exec(line.trim())?.[1];
  if (state === undefined) return "unknown";
  return WINDOWS_FULL_SCREEN_STATES.includes(state) ? "yes" : "no";
}

export function windowsQuestion(ownPid) {
  return [
    `$shell = Add-Type -Namespace ArtyBox -Name Shell -PassThru -MemberDefinition '[DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int state);'`,
    `while (Get-Process -Id ${ownPid} -ErrorAction SilentlyContinue) {`,
    "$state = 0",
    "$result = $shell::SHQueryUserNotificationState([ref]$state)",
    '[Console]::Out.WriteLine("$result $state")',
    `Start-Sleep -Milliseconds ${LOOK_EVERY_MS}`,
    "}",
  ].join("\n");
}

export function x11WindowIds(text) {
  return [...new Set(text.match(X11_WINDOW_ID) ?? [])].filter((id) => id !== X11_NO_WINDOW);
}

export function x11FillsScreen(text) {
  return text.includes("_NET_WM_STATE_FULLSCREEN") && !text.includes("_NET_WM_STATE_HIDDEN");
}

export function createX11Look(run) {
  let filling = null;
  const ask = async (...given) => (await run("xprop", given, { timeout: ANSWER_WAIT_MS })).stdout;
  const fills = (id) => ask("-id", id, "_NET_WM_STATE").then(x11FillsScreen, () => false);
  return async () => {
    try {
      const active = x11WindowIds(await ask("-root", filling === null ? "_NET_CLIENT_LIST" : "_NET_ACTIVE_WINDOW"));
      const ids = [...new Set([...active, ...(filling ?? [])])];
      const answers = await Promise.all(ids.map(fills));
      filling = ids.filter((_id, index) => answers[index]);
      return filling.length > 0 ? "yes" : "no";
    } catch {
      return "unknown";
    }
  };
}

function lookAgainAndAgain(look, tell) {
  let isStopped = false;
  let timer;
  const next = async () => {
    const answer = await look();
    if (isStopped) return;
    tell(answer);
    timer = setTimeout(next, LOOK_EVERY_MS);
  };
  void next();
  return () => {
    isStopped = true;
    clearTimeout(timer);
  };
}

function listenToWindows(tell, start) {
  const program = join(process.env.SystemRoot ?? "C:\\Windows", ...POWERSHELL);
  const child = start(program, ["-NoProfile", "-NonInteractive", "-Command", windowsQuestion(process.pid)], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  createInterface({ input: child.stdout }).on("line", (line) => tell(windowsFullScreen(line)));
  child.once("error", () => tell("unknown"));
  child.once("exit", () => tell("unknown"));
  return () => child.kill();
}

export function watchFullScreen({ platform, windowSystem, onChange, start = spawn, run = promisify(execFile) }) {
  const known = Promise.withResolvers();
  let state = "unknown";
  let isStopped = false;
  const tell = (answer) => {
    if (isStopped) return;
    known.resolve();
    if (answer === state) return;
    state = answer;
    onChange();
  };
  let stop = () => undefined;
  if (platform === "win32") stop = listenToWindows(tell, start);
  else if (platform === "linux" && windowSystem === "x11") stop = lookAgainAndAgain(createX11Look(run), tell);
  else tell(platform === "darwin" ? "no" : "unknown");
  return {
    state: () => state,
    known: known.promise,
    stop: () => {
      isStopped = true;
      known.resolve();
      stop();
    },
  };
}
