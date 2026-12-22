export interface RoomSituation {
  inRoom: boolean;
  photoActive: boolean;
  portraitOnly: boolean;
}

export function mayTouch(situation: RoomSituation): boolean {
  return situation.inRoom && !situation.photoActive && !situation.portraitOnly;
}

export function photoStageFor<Stage>(portraitOnly: boolean, stage: Stage | null): Stage | null {
  return portraitOnly ? null : stage;
}
