import { useMemo, type ReactNode } from 'react';
import { useReportRoutePlayerBusy } from '../play-drawer/route-player-handoff';
import { useClimbVideoAccess } from './use-climb-video-access';
import { usePickVideoToPost } from './use-pick-video-to-post';
import { useReelLinkSheet } from './use-reel-link-sheet';
import { VideoPostingContext } from './video-posting';

/**
 * Lets the player inside it post a video. It sits around the player, like `CompareReelHost` and for the
 * same reasons: the picker and the link sheet outlive the climb they were opened from. For anyone who
 * can't post, there is nothing here.
 */
export function VideoPostHost({ isPane = false, children }: { isPane?: boolean; children: ReactNode }) {
  const { canPost } = useClimbVideoAccess();
  const { picking, pick } = usePickVideoToPost();
  const { open: addLink, sheet, isOpen } = useReelLinkSheet();
  useReportRoutePlayerBusy('post', picking || isOpen, !isPane);
  const posting = useMemo(() => (canPost ? { picking, pick, addLink } : null), [canPost, picking, pick, addLink]);
  return (
    <VideoPostingContext value={posting}>
      {children}
      {sheet}
    </VideoPostingContext>
  );
}
