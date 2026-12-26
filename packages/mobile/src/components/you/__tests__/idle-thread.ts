const nothing = () => {};

/** For a test of the comment sheet that is not about what the server has: a log without comments. */
export const idleThread = {
  useCommentThread: () => ({
    rows: [],
    status: 'ready',
    hasMore: false,
    isLoadingMore: false,
    isAsking: false,
    hasFailed: false,
    loadMore: nothing,
    tryAgain: nothing,
    openReplies: nothing,
    loadReplies: nothing,
    toggleReplies: nothing,
  }),
};
