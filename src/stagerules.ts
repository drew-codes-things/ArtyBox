export interface RoomSituation {
  inRoom: boolean;
  photoActive: boolean;
  portraitOnly: boolean;
  mixedReality: boolean;
}

export function mayTouch(situation: RoomSituation): boolean {
  return situation.inRoom && !situation.photoActive && !situation.portraitOnly && !situation.mixedReality;
}

export interface MemorySituation {
  inRoom: boolean;
  photoActive: boolean;
  streaming: boolean;
}

export function whyMemoryStaysClosed({ inRoom, photoActive, streaming }: MemorySituation): string | null {
  if (!inRoom) return "Memory cannot be opened after Exit.";
  if (photoActive) return "Memory cannot be opened in photo mode.";
  return streaming ? "Memory cannot be opened while stream output is on." : null;
}

export function photoStageFor<Stage>(hasNoScreenView: boolean, stage: Stage | null): Stage | null {
  return hasNoScreenView ? null : stage;
}
