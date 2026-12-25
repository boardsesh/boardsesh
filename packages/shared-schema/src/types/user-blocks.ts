/** Someone the signed-in climber blocks (`blockedUsers`). */
export type BlockedUser = {
  id: string;
  displayName: string | null;
  avatarUrl: string | null;
  /** ISO 8601. */
  blockedAt: string;
};
