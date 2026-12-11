export interface AddonFile {
  path: string;
  size: number;
  blob(): Promise<Blob>;
}
