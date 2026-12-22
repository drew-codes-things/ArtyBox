import type { Move } from "./format";

const looseArm = { raise: 35, forward: 40, elbow: 85 };
const liftedArm = { raise: 55, forward: 40, elbow: 95 };
const dipLeft = { seconds: 0.5, sway: 1, knees: 0.5, torso: { lean: 0, turn: 0, side: -6 }, head: { turn: 0, nod: 0, tilt: -8 } };
const dipRight = { seconds: 0.5, sway: -1, knees: 0.5, torso: { lean: 0, turn: 0, side: 6 }, head: { turn: 0, nod: 0, tilt: 8 } };
const rise = { seconds: 0.45, sway: 0, knees: 0, torso: { lean: 0, turn: 0, side: 0 } };

export const EXAMPLE_MOVES: readonly (Move & { name: string })[] = [
  {
    name: "Thinking nod",
    steps: [
      { seconds: 0.9, rightHand: "chin", head: { turn: 0, nod: -4, tilt: 7 } },
      { seconds: 0.45, head: { turn: 0, nod: 16, tilt: 4 } },
      { seconds: 0.4, head: { turn: 0, nod: -2, tilt: 5 } },
      { seconds: 0.45, head: { turn: 0, nod: 13, tilt: 4 } },
      { seconds: 0.5, head: { turn: 0, nod: 0, tilt: 6 } },
      { seconds: 0.6 },
    ],
  },
  {
    name: "Shrug",
    steps: [
      { seconds: 0.7, shoulders: 1, leftHand: "open", rightHand: "open", head: { turn: 0, nod: -3, tilt: 11 } },
      { seconds: 0.9 },
      { seconds: 0.4, shoulders: 0.3 },
    ],
  },
  {
    name: "Big stretch",
    steps: [
      { seconds: 1.4, leftHand: "up", rightHand: "up", torso: { lean: -8, turn: 0, side: 0 }, head: { turn: 0, nod: -18, tilt: 0 } },
      { seconds: 0.9, torso: { lean: -5, turn: 0, side: 13 }, head: { turn: 0, nod: -10, tilt: 8 } },
      { seconds: 1.3, torso: { lean: -5, turn: 0, side: -13 }, head: { turn: 0, nod: -10, tilt: -8 } },
      { seconds: 0.8, torso: { lean: -10, turn: 0, side: 0 }, head: { turn: 0, nod: -16, tilt: 0 } },
      { seconds: 0.9, leftHand: "side", rightHand: "side", torso: { lean: 0, turn: 0, side: 0 }, head: { turn: 0, nod: 4, tilt: 0 } },
    ],
  },
  {
    name: "Point at you",
    steps: [
      { seconds: 0.7, rightHand: "point", leftHand: "hip", torso: { lean: 6, turn: 6, side: 0 }, head: { turn: -5, nod: 4, tilt: 0 } },
      { seconds: 0.4, torso: { lean: 9, turn: 6, side: 0 } },
      { seconds: 0.9 },
    ],
  },
  {
    name: "Bow",
    steps: [
      { seconds: 0.6, rightHand: "belly", leftArm: { raise: 40, forward: -10, elbow: 15 } },
      { seconds: 1, torso: { lean: 45, turn: 0, side: 0 }, head: { turn: 0, nod: 18, tilt: 0 } },
      { seconds: 0.7 },
      { seconds: 1, torso: { lean: 0, turn: 0, side: 0 }, head: { turn: 0, nod: 0, tilt: 0 } },
    ],
  },
  {
    name: "Little dance step",
    steps: [
      { seconds: 0.6, leftArm: looseArm, rightArm: looseArm },
      { ...dipLeft, leftArm: liftedArm },
      { ...rise, leftArm: looseArm },
      { ...dipRight, rightArm: liftedArm },
      { ...rise, rightArm: looseArm },
      { ...dipLeft, leftArm: liftedArm },
      { ...rise, leftArm: looseArm },
      { ...dipRight, rightArm: liftedArm },
      { ...rise, rightArm: looseArm, head: { turn: 0, nod: 0, tilt: 0 } },
    ],
  },
];
