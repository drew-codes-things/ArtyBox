export interface AddonFile {
  path: string;
  size: number;
  blob(stop?: AbortSignal): Promise<Blob>;
}
