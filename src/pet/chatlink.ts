import type { ChatCommand, MovedChat, PetBridge } from "./bridge";

export const SHOW_WAIT_MS = 3000;

export interface ChatHome {
  take(): MovedChat;
  give(chat: MovedChat, isShown: boolean): Promise<void>;
  carryOn(): void;
}

export function connectChat(bridge: Pick<PetBridge, "answer" | "onChat">, home: ChatHome): void {
  const answer = async (command: ChatCommand): Promise<void> => {
    if (command.kind === "carry-on") return home.carryOn();
    try {
      if (command.kind === "take") return await bridge.answer(command.id, { chat: home.take() });
      await home.give(command.chat, command.isShown);
      await bridge.answer(command.id, {});
    } catch (error) {
      await bridge.answer(command.id, { problem: (error as Error).message });
    }
  };
  bridge.onChat((command) => void answer(command));
}

export async function untilShown(page: Pick<Document, "hidden" | "addEventListener" | "removeEventListener">, waitMs = SHOW_WAIT_MS): Promise<boolean> {
  if (!page.hidden) return true;
  return new Promise((resolve) => {
    const finish = (): void => {
      if (page.hidden) return;
      settle(true);
    };
    const settle = (isShown: boolean): void => {
      clearTimeout(timer);
      page.removeEventListener("visibilitychange", finish);
      resolve(isShown);
    };
    const timer = setTimeout(() => settle(false), waitMs);
    page.addEventListener("visibilitychange", finish);
  });
}
