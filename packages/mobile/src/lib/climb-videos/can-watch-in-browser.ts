// NATIVE FORK — a constant. The phone app plays climb videos through expo-video,
// and whether it can is `canCompareVideos` (`video-compare/can-compare.ts`).
//
// `can-watch-in-browser.web.ts` is the browser's own answer. The two are kept
// apart on purpose: the browser app plays one video in a plain `<video>`, and
// has none of what `canCompareVideos` stands for (the pager, Compare tries,
// posting), so that one stays false on web.

/** Native never uses the browser player. */
export function canWatchInBrowser(): boolean {
  return false;
}
