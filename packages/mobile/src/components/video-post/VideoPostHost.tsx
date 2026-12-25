import { useCallback, useMemo, type ReactNode } from 'react';
import { useReportRoutePlayerBusy } from '../play-drawer/route-player-handoff';
import { pickVideoToPost } from './open-post-video';
import { useClimbVideoAccess } from './use-climb-video-access';
import { useReelLinkSheet } from './use-reel-link-sheet';
import { useVideoRules } from './use-video-rules';
import type { VideoPostTarget } from './video-post-target';
import { VideoPostingContext } from './video-posting';

/**
 * Lets the player inside it post a video. It sits around the player, like `CompareReelHost` and for the
 * same reasons: the rules and the link sheet outlive the climb they were opened from. For anyone who
 * can't post, there is nothing here.
 */
export function VideoPostHost({ isPane = false, children }: { isPane?: boolean; children: ReactNode }) {
  const { canPost } = useClimbVideoAccess();
  const { rulesAccepted, ask, sheet: rules, isOpen: isAskingRules } = useVideoRules();
  const { open: addLink, sheet, isOpen } = useReelLinkSheet();
  useReportRoutePlayerBusy('post', isOpen || isAskingRules, !isPane);
  const pick = useCallback(
    (target: VideoPostTarget) => (rulesAccepted ? pickVideoToPost(target) : ask(() => pickVideoToPost(target))),
    [rulesAccepted, ask],
  );
  const posting = useMemo(() => (canPost ? { pick, addLink } : null), [canPost, pick, addLink]);
  return (
    <VideoPostingContext value={posting}>
      {children}
      {sheet}
      {rules}
    </VideoPostingContext>
  );
}
