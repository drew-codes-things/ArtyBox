export interface RoomSituation {
  inRoom: boolean;
  photoActive: boolean;
  portraitOnly: boolean;
  mixedReality: boolean;
}

export function mayTouch(situation: RoomSituation): boolean {
  return situation.inRoom && !situation.photoActive && !situation.portraitOnly && !situation.mixedReality;
}

export function photoStageFor<Stage>(hasNoScreenView: boolean, stage: Stage | null): Stage | null {
  return hasNoScreenView ? null : stage;
}
