export const HELPER_GAP_PX = 8;
export const FULL_HELPER_PX = 210;
export const SMALL_HELPER_PX = 110;

export type HelperSize = "full" | "small" | "none";

export interface HelperPlacement {
  size: HelperSize;
  room: number;
}

export function placeHelper(headerBottom: number, stackTop: number, heightOf: (size: HelperSize) => number = () => 0): HelperPlacement {
  const room = Math.max(0, Math.floor(stackTop - headerBottom - 2 * HELPER_GAP_PX));
  const fits = (size: HelperSize, least: number): boolean => room >= least && heightOf(size) <= room;
  if (fits("full", FULL_HELPER_PX)) return { size: "full", room };
  return { size: fits("small", SMALL_HELPER_PX) ? "small" : "none", room };
}
