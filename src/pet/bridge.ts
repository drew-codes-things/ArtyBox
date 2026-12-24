import type { ChatMessage } from "../brain";

export const PET_BRIDGE_NAME = "ArtyBoxPet";
export const MAX_MOVED_DRAFT = 20_000;
const PET_VIEW = "pet";
const BRIDGE_FUNCTIONS = ["isChatHere", "ready", "answer", "report", "read", "change", "onChat", "onLook", "onSettings"] as const;

export interface MovedChat {
  messages: ChatMessage[];
  listens: boolean;
  isMuted: boolean;
  model: string;
  key: string | null;
  draft: string;
  isDraftCut: boolean;
}

export type ChatCommand = { kind: "take"; id: number } | { kind: "give"; id: number; chat: MovedChat; isShown: boolean } | { kind: "carry-on" };

export interface PetLook {
  activity: "stand" | "walk" | "nap";
  direction: -1 | 0 | 1;
  opacity: number;
}

export interface SolidBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PetReport {
  isTalking: boolean;
  isMotionReduced: boolean;
  isDraftSent: boolean;
  solid: SolidBox[];
}

export type PetHabit = "walks" | "naps" | "letsClicksThrough" | "fades";
export type PetSwitch = "isOpen" | PetHabit;

export interface PetSettings {
  switches: Record<PetSwitch, boolean>;
  size: string;
  limits: string[];
  unavailable: PetHabit[];
  problem: string;
}

export interface PetBridge {
  isChatHere(): Promise<boolean>;
  ready(): Promise<void>;
  answer(id: number, result: { chat?: MovedChat; problem?: string }): Promise<void>;
  report(report: PetReport): Promise<void>;
  read(): Promise<PetSettings>;
  change(name: PetSwitch | "size", value: boolean | string): Promise<PetSettings>;
  onChat(listener: (command: ChatCommand) => void): void;
  onLook(listener: (look: PetLook) => void): void;
  onSettings(listener: (settings: PetSettings) => void): void;
}

export function petBridge(scope: Record<string, unknown>): PetBridge | null {
  const candidate = scope[PET_BRIDGE_NAME] as Record<string, unknown> | null | undefined;
  return candidate && BRIDGE_FUNCTIONS.every((name) => typeof candidate[name] === "function") ? (candidate as unknown as PetBridge) : null;
}

export function isPetView(bridge: PetBridge | null, search: string): boolean {
  return bridge !== null && new URLSearchParams(search).get("view") === PET_VIEW;
}
