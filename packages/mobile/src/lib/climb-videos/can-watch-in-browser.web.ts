// WEB ONLY — can this browser play one climb video? There is no native fork:
// only `VideoScreen.web.tsx` asks, and it imports this file by its `.web` path.
//
// The browser app plays the video's fast-start MP4 in a plain `<video>`
// (`BrowserVideoPlayer.web.tsx`). Every browser we support can, but a page
// rendered without a DOM (a test, a crawler's prerender) cannot, and then the
// video screen closes the way it did before it had a player.
//
// Deliberately separate from `canCompareVideos`, which stays false on web: that
// one gates the phone's pager, Compare tries and posting, none of which the
// browser has.

/** True where a `<video>` can play an H.264 MP4. */
export function canWatchInBrowser(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  const probe = document.createElement('video');
  return typeof probe.canPlayType === 'function' && probe.canPlayType('video/mp4') !== '';
}
