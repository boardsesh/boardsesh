export interface RefreshPull {
  number: number;
  headRef: string;
  headSha: string;
  headRepository: string | null;
  baseRef: string;
}

export function comparisonChangesApp(diff: unknown): boolean;
export function previewPull(input: unknown): RefreshPull;
export function mainPreviewStacks(pulls: readonly RefreshPull[], repository: string): Map<number, number[]>;
