import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, findNodeHandle, type ViewInstance } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useScreenReaderEnabled } from '../../hooks/use-screen-reader-enabled';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useVideoCommentCount } from '../../lib/climb-videos/use-video-comment-count';
import { videoCommentCounts } from '../../lib/climb-videos/video-comment-counts';
import { createCommentDraft } from '../../lib/comments/comment-draft';
import { useWriteComment } from '../comments/use-write-comment';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import type { CommentsAt } from '../video-player/open-video';
import type { RailButton } from '../video-player/VideoRail';
import { commentsButton } from './comments-button';
import { CommentsPanel } from './CommentsPanel';
import type { OpenComments } from './use-comments-stage';

type VideoCommentsOptions = {
  video: ShownVideo;
  /** Not for one that others can't watch or that is gone, nor for an admin with a report to decide. */
  canComment: boolean;
  /** The page in front of them. */
  isActive: boolean;
  /** They came for a comment: open on it, as soon as the comments can be. Read once. */
  startAt?: CommentsAt | null;
  /** Closes the player first, for another screen. */
  leave: (then: () => void) => void;
};

/**
 * The comments on one video: the button on the rail, and what it opens. What they wrote and are sending is kept
 * here, because the comments can close before it has arrived.
 */
export function useVideoComments({ video, canComment, isActive, startAt = null, leave }: VideoCommentsOptions): {
  button: RailButton | null;
  /** False where no video has comments for them. */
  isOffered: boolean;
  /** For the page, while they are open. The page can't be swiped away then. */
  open: OpenComments | null;
  /** The rules. Outside `open`, so that they slide away when the comments go. */
  sheet: ReactNode;
} {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { commentsOpen } = useClimbVideoAccess();
  const { id, isMine, commentCount: listed } = video;
  const count = useVideoCommentCount(video);
  const [at, setAt] = useState(startAt);
  const [wantsOpen, setWantsOpen] = useState(at !== null);
  // At a cold start nobody knows yet whether the comments are on. Until then the wish stands.
  const isWaiting = useRef(at !== null);
  const canOpen = canComment && commentsOpen;
  const isOpen = wantsOpen && canOpen && isActive;

  const [draft] = useState(createCommentDraft);
  const on = useMemo(() => ({ entityType: 'climb_video', entityId: id }) as const, [id]);
  const countBy = useCallback((by: number) => videoCommentCounts.change(id, by, listed), [id, listed]);
  // Not `isOpen`: what went wrong while they were closed is there when they open again.
  const write = useWriteComment({ on, isOpen: true, mayAsk: isOpen, countBy });
  const { closeRules } = write;
  useEffect(() => {
    if (isOpen) {
      isWaiting.current = false;
    } else if (!isWaiting.current || !isActive) {
      isWaiting.current = false;
      // Not to that comment again.
      setAt(null);
      // Also when the video went, or its page did. It doesn't come back with those, and a tap in ⋯ that comes in
      // after the page went is not kept for later either.
      setWantsOpen(false);
      closeRules();
    }
  }, [isOpen, isActive, wantsOpen, closeRules]);

  // A screen reader goes on from the button that opened them.
  const button = useRef<ViewInstance>(null);
  const isRead = useScreenReaderEnabled();
  const [closed, setClosed] = useState(0);
  useEffect(() => {
    if (closed === 0) {
      return;
    }
    // The button can only be found once the page is drawn with it.
    const frame = requestAnimationFrame(() => {
      const handle = findNodeHandle(button.current);
      if (handle != null) {
        AccessibilityInfo.setAccessibilityFocus(handle);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [closed]);
  const close = useCallback(() => {
    setWantsOpen(false);
    if (isRead) {
      setClosed((times) => times + 1);
    }
  }, [isRead]);

  const openProfile = useCallback(
    (userId: string) => leave(() => router.push({ pathname: '/users/[userId]', params: { userId } })),
    [leave],
  );
  return {
    isOffered: commentsOpen,
    button: canOpen ? { ...commentsButton(count, () => setWantsOpen(true), t, common), ref: button } : null,
    open: isOpen
      ? (stage) => (
          <CommentsPanel
            stage={stage}
            at={at}
            video={{ isMine }}
            on={on}
            draft={draft}
            write={write}
            countBy={countBy}
            onOpenProfile={openProfile}
            onClosed={close}
          />
        )
      : null,
    sheet: write.sheet,
  };
}
