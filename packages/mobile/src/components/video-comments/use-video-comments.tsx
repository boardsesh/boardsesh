import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useVideoCommentCount } from '../../lib/climb-videos/use-video-comment-count';
import { videoCommentCounts } from '../../lib/climb-videos/video-comment-counts';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import type { RailButton } from '../video-player/VideoRail';
import { commentsButton } from './comments-button';
import { CommentsPanel, type CommentDraft } from './CommentsPanel';
import type { OpenComments } from './use-comments-stage';

type VideoCommentsOptions = {
  video: ShownVideo;
  /** Not for one that others can't watch, nor for an admin with a report to decide. */
  canComment: boolean;
  /** The page in front of them. */
  isActive: boolean;
  /** Closes the player first, for another screen. */
  leave: (then: () => void) => void;
};

/** The comments on one video: the button on the rail, and what it opens. */
export function useVideoComments({ video, canComment, isActive, leave }: VideoCommentsOptions): {
  button: RailButton | null;
  /** For the page, while they are open. The page can't be swiped away then. */
  open: OpenComments | null;
} {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { commentsOpen } = useClimbVideoAccess();
  const { id, isMine, commentCount: listed } = video;
  const count = useVideoCommentCount(video);
  const [isOpen, setOpen] = useState(false);
  const draft = useRef<CommentDraft>({ body: '', replyTo: null });
  useEffect(() => {
    if (!isActive) {
      setOpen(false);
    }
  }, [isActive]);

  const openProfile = useCallback(
    (userId: string) => leave(() => router.push({ pathname: '/users/[userId]', params: { userId } })),
    [leave],
  );
  const open = useMemo<OpenComments | null>(() => {
    if (!isOpen) {
      return null;
    }
    const on = { entityType: 'climb_video', entityId: id } as const;
    const countBy = (by: number) => videoCommentCounts.change(id, by, listed);
    const close = () => setOpen(false);
    return (stage) => (
      <CommentsPanel
        stage={stage}
        video={{ isMine }}
        on={on}
        draft={draft}
        countBy={countBy}
        onOpenProfile={openProfile}
        onClosed={close}
      />
    );
  }, [isOpen, id, listed, isMine, openProfile]);
  const canOpen = canComment && commentsOpen;
  return {
    button: canOpen ? commentsButton(count, () => setOpen(true), t, common) : null,
    open: isActive ? open : null,
  };
}
