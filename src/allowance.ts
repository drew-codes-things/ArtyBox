import { LARGE_MODEL_LIMITS, STANDARD_MODEL_LIMITS, type ModelLimits } from "./addons/modelguard";
import type { AuthMode } from "./hosted";
import { DESKTOP_VRM_BYTES, MAX_VRM_BYTES } from "./vrmfile";

export const DESKTOP_BRIDGE_NAME = "ArtyBoxDesktop";

export interface AvatarAllowance {
  readonly maxBytes: number;
  readonly model: Readonly<ModelLimits>;
}

export const STANDARD_ALLOWANCE: AvatarAllowance = Object.freeze({ maxBytes: MAX_VRM_BYTES, model: STANDARD_MODEL_LIMITS });
export const DESKTOP_ALLOWANCE: AvatarAllowance = Object.freeze({ maxBytes: DESKTOP_VRM_BYTES, model: LARGE_MODEL_LIMITS });

function isDesktopBridge(candidate: unknown): boolean {
  return typeof candidate === "object" && candidate !== null && (candidate as { desktop?: unknown }).desktop === true;
}

export function ownAvatarAllowance(mode: AuthMode, scope: Record<string, unknown>): AvatarAllowance {
  return mode === "native" && isDesktopBridge(scope[DESKTOP_BRIDGE_NAME]) ? DESKTOP_ALLOWANCE : STANDARD_ALLOWANCE;
}
