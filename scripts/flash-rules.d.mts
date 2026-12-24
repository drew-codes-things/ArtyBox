export interface FlashReading {
  luminance: number;
  red: number;
  area: number;
  share: number;
  held?: number;
  frames?: number;
}
export function staysWithinLimits(name: string, report: FlashReading): boolean;
