export const NAP_AFTER_SECONDS = 300;
export const FADE_START_PIXELS = 120;
export const FADED_OPACITY = 0.25;
export const PET_HABITS = Object.freeze({
  walks: "Walk along the taskbar",
  naps: "Nap when the computer is left alone",
  letsClicksThrough: "Let clicks pass through",
  fades: "Fade when the mouse comes near",
});
export const PET_SWITCHES = ["isOpen", ...Object.keys(PET_HABITS)];

export const WAYLAND_LIMITS = Object.freeze([
  "On Wayland the desktop decides where the pet stands. ArtyBox cannot put it back in its old place.",
  "On Wayland the pet cannot walk along the taskbar.",
  "On Wayland the pet cannot stay above other windows by itself.",
  "On Wayland the pet has an entry in the taskbar like any other window.",
  "On Wayland the pet cannot see the mouse outside its own window, so it does not fade or let clicks through.",
  "On Wayland the desktop may not say how long the computer was left alone. The pet then never naps.",
]);
export const FULL_SCREEN_LIMIT = "This computer does not tell ArtyBox when a program fills the screen, so the pet does not stay above other windows.";

export function parsePetSwitches(value) {
  const saved = value !== null && typeof value === "object" ? value : {};
  return Object.fromEntries(PET_SWITCHES.map((name) => [name, saved[name] === true]));
}

export function sessionWindowSystem({ XDG_SESSION_TYPE, WAYLAND_DISPLAY }) {
  return XDG_SESSION_TYPE === "x11" && !WAYLAND_DISPLAY ? "x11" : "wayland";
}

export function petSupport({ platform, windowSystem }) {
  const isFree = platform !== "linux" || windowSystem === "x11";
  return { canPlaceItself: isFree, canStayOnTop: isFree, canFollowMouse: isFree, limits: isFree ? [] : WAYLAND_LIMITS };
}

export function petLimits(support, fullScreen) {
  return support.canStayOnTop && fullScreen === "unknown" ? [...support.limits, FULL_SCREEN_LIMIT] : [...support.limits];
}

export function unavailableHabits(support) {
  return [...(support.canPlaceItself ? [] : ["walks"]), ...(support.canFollowMouse ? [] : ["letsClicksThrough", "fades"])];
}

export function petWindowState({ switches, isHidden, fullScreen, support }) {
  const isShown = switches.isOpen && !isHidden && fullScreen !== "yes";
  return { isShown, isOnTop: isShown && support.canStayOnTop && fullScreen === "no", draws: isShown };
}

export function petActivity({ switches, support, reducedMotion, isTalking, idleSeconds, secondsSinceSpokenTo }) {
  if (isTalking) return "stand";
  if (switches.naps && Math.min(idleSeconds, secondsSinceSpokenTo) >= NAP_AFTER_SECONDS) return "nap";
  return switches.walks && support.canPlaceItself && !reducedMotion ? "walk" : "stand";
}

function gapOutside(value, start, length) {
  return Math.max(start - value, 0, value - (start + length));
}

function distanceTo(box, point) {
  return Math.hypot(gapOutside(point.x, box.x, box.width), gapOutside(point.y, box.y, box.height));
}

export function petOpacity({ switches, support, bounds, mouse }) {
  if (!switches.fades || !support.canFollowMouse) return 1;
  const nearness = Math.max(0, 1 - distanceTo(bounds, mouse) / FADE_START_PIXELS);
  return 1 - nearness * (1 - FADED_OPACITY);
}

export function clicksPassThrough({ switches, support, solid, mouse }) {
  if (!switches.letsClicksThrough || !support.canFollowMouse || solid.length === 0) return false;
  return solid.every((box) => distanceTo(box, mouse) > 0);
}
