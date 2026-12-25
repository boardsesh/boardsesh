/** Read-only questions about the checked-out history. */
export type CommitHistory = {
  commitExists(commitSha: string): boolean;
  /** Also true for a commit and itself. */
  isAncestor(ancestorSha: string, descendantSha: string): boolean;
  changedFiles(baseSha: string, headSha: string): string[];
};

export function createCliGit(options?: { cwd?: string }): CommitHistory;
