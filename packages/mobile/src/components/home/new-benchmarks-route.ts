/**
 * The New benchmarks See all list, pushed in Home's stack so the tab bar stays
 * and Back lands on Home. `boardUuid` is Home's selected board in gym mode;
 * crew mode leaves it out and the list covers every board.
 */
export function newBenchmarksListHref(boardUuid: string | null) {
  return boardUuid
    ? ({ pathname: '/(tabs)/home/new-benchmarks', params: { boardUuid } } as const)
    : ({ pathname: '/(tabs)/home/new-benchmarks' } as const);
}
