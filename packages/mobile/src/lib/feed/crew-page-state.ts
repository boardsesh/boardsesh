/** Empty visibility-filtered pages need one explicit continuation, never a drain loop. */
export function requiresCrewPageTap(page: { items: readonly unknown[]; hasMore: boolean } | undefined): boolean {
  return page?.items.length === 0 && page.hasMore;
}

/** One page request at a time: an end-reach that fires twice claims once. */
export function createFeedPageGate() {
  let loading = false;
  return {
    claim(): boolean {
      if (loading) {
        return false;
      }
      loading = true;
      return true;
    },
    release() {
      loading = false;
    },
  };
}
