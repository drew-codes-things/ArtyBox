export class OutOfTime extends Error {}
export function withinSeconds<Result>(work: () => Promise<Result>, seconds: number): Promise<Result>;
export interface Job {
  label: string;
  run(): Promise<void>;
}
export interface Limits {
  jobSeconds: number;
  totalSeconds: number;
  now(): number;
  restart(): Promise<void>;
}
export function runInTime(jobs: readonly Job[], limits: Limits): Promise<{ label: string; reason: string }[]>;
