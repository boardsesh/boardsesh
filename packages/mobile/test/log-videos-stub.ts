import type { ClimberEntry } from '../src/components/play-drawer/climbers/climber-log-model';

/** Stands in for the videos on logs, in suites that are about something else: no log has any. */
const NO_VIDEOS = { byLog: new Map(), own: [], isAnswered: false };
const nothing = () => null;

export const useRowVideos = nothing;
export const useLogExtras = () => {};
const playNothing = () => {};
export const usePlayLogbook = () => playNothing;
export const usePlayClimbLogs = () => playNothing;
export const useClimbLogs = () => ({ logs: [], list: 'ready', askAgain: () => {} });
const refreshNothing = () => {};
export const useRefreshLogExtras = () => refreshNothing;
export const useLogPictures = () => 'off' as const;
export const useVideosByLog = () => NO_VIDEOS;
export const useClimberVideos = () => ({
  source: NO_VIDEOS,
  hasVideo: () => false,
  renderVideos: nothing as (entry: ClimberEntry) => null,
});
export const useOwnLogVideos = ({ openedDays }: { openedDays: ReadonlySet<string> }) => ({
  renderVideos: nothing,
  openDays: openedDays,
});
export const LogVideoThumb = nothing;
export const ClimbLogVideos = nothing;
export const OwnLogVideos = nothing;
export const PostedRows = nothing;
