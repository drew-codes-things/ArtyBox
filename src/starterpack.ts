import type { AddonAnimation } from "./addons/library";
import type { ClipPlayback } from "./avatar";

export interface StarterClip extends AddonAnimation {
  playback: ClipPlayback;
}

const PACK_DIRECTORY = "animations";

const GESTURE: ClipPlayback = { loop: false, holdsStill: false, calm: false };
const IDLE: ClipPlayback = { loop: true, holdsStill: false, calm: true };
const DANCE: ClipPlayback = { loop: true, holdsStill: true, calm: false };

async function fetchClip(path: string): Promise<Blob> {
  const response = await fetch(`${import.meta.env.BASE_URL}${path}`);
  if (!response.ok) throw new Error(`${path} answered HTTP ${response.status}`);
  return response.blob();
}

function starterClip(id: string, name: string, playback: ClipPlayback): StarterClip {
  const path = `${PACK_DIRECTORY}/${id}.vrma`;
  return { id: `starter:${id}`, name, playback, file: { path, size: 0, blob: () => fetchClip(path) } };
}

export const STARTER_CLIPS: readonly StarterClip[] = [
  starterClip("idle-breathe", "Breathing idle", IDLE),
  starterClip("idle-shift", "Weight shift idle", IDLE),
  starterClip("idle-look", "Look around idle", IDLE),
  starterClip("wave", "Wave", GESTURE),
  starterClip("bow", "Bow", GESTURE),
  starterClip("thumbs-up", "Thumbs up", GESTURE),
  starterClip("clap", "Clap", GESTURE),
  starterClip("laugh", "Laugh", GESTURE),
  starterClip("think", "Thinking", GESTURE),
  starterClip("shrug", "Shrug", GESTURE),
  starterClip("stretch", "Stretch", GESTURE),
  starterClip("sit-stand", "Sit and stand", GESTURE),
  starterClip("dance-sway", "Sway dance", DANCE),
  starterClip("dance-step", "Step dance", DANCE),
  starterClip("dance-twist", "Twist dance", DANCE),
];

export function starterClipById(id: string): StarterClip | null {
  return STARTER_CLIPS.find((clip) => clip.id === id) ?? null;
}

export function isStarterId(id: string): boolean {
  return starterClipById(id) !== null;
}

function nameKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function isStarterClip(entry: AddonAnimation): entry is StarterClip {
  return "playback" in entry;
}

export function withStarterClips(own: readonly AddonAnimation[]): AddonAnimation[] {
  const taken = new Set(own.flatMap((entry) => [nameKey(entry.id), nameKey(entry.name)]));
  const free = STARTER_CLIPS.filter((clip) => !taken.has(nameKey(clip.file.path.slice(PACK_DIRECTORY.length + 1, -".vrma".length))) && !taken.has(nameKey(clip.name)));
  return [...own, ...free];
}
