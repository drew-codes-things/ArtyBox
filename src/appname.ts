import { nativeBridge, type AuthMode } from "./hosted";
import { shellBridge } from "./shell";

export type AppName = "web" | "desktop" | "android" | "iphone";

const IOS_DEVICE = /iPhone|iPad|iPod/;
const ANDROID_DEVICE = /Android/;

export function appNameOf(mode: AuthMode, scope: Record<string, unknown>): AppName {
  const userAgent = (scope.navigator as { userAgent?: string } | undefined)?.userAgent ?? "";
  const isIos = IOS_DEVICE.test(userAgent);
  if (mode === "standalone") return shellBridge(scope) ? "desktop" : "web";
  if (mode === "hosted") return isIos ? "iphone" : "web";
  if (nativeBridge(scope) || ANDROID_DEVICE.test(userAgent)) return "android";
  return isIos ? "iphone" : "desktop";
}
