import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  findNodeHandle,
  Keyboard,
  type TextInputInstance,
  type ViewInstance,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Comment } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useScreenReaderEnabled } from '../../hooks/use-screen-reader-enabled';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import type { CommentDraftStore } from '../../lib/comments/comment-draft';
import type { CommentedOn } from '../../lib/comments/comment-requests';
import { withTime } from '../../lib/comments/comment-times';
import { hapticLight } from '../../lib/haptics';
import { useCommentActions, type CountBy } from '../comments/use-comment-actions';
import { useCommentTroubleWords } from '../comments/use-comment-trouble-words';
import type { useWriteComment } from '../comments/use-write-comment';
import { useKeyboardOverlap } from '../gym-directory/panel-keyboard';
import { formatClock } from '../video-compare/format-clock';
import type { CommentsAt } from '../video-player/open-video';
import { isVideoSeen } from './comments-layout';
import { CommentsPanelView } from './CommentsPanelView';
import { useCommentThread } from './use-comment-thread';
import type { CommentsStage } from './use-comments-stage';
import { useGoToComment } from './use-go-to-comment';
import { useHoldVideo } from './use-hold-video';
import { usePanelHeight } from './use-panel-height';

type CommentsPanelProps = {
  stage: CommentsStage;
  /** The comment they came for. */
  at: CommentsAt | null;
  video: Pick<ShownVideo, 'isMine'>;
  on: CommentedOn;
  /** These two outlive the panel, so closing it loses nothing and sends nothing twice. */
  draft: CommentDraftStore;
  write: ReturnType<typeof useWriteComment>;
  countBy: CountBy;
  onOpenProfile: (userId: string) => void;
  onClosed: () => void;
};

/** One level deep: an answer to a reply goes under the comment that one answers. */
const parentFor = (comment: Comment) => comment.parentCommentUuid ?? comment.uuid;

/** Everything about the comments on one video, while they are open. */
export function CommentsPanel({
  stage,
  at,
  video,
  on,
  draft,
  write,
  countBy,
  onOpenProfile,
  onClosed,
}: CommentsPanelProps) {
  const { t } = useTranslation('common');
  const { layout, shown, playback } = stage;
  const { userId: viewerId } = useStoredUserId(true);
  const keyboard = useKeyboardOverlap();
  const height = usePanelHeight({ layout, shown, keyboard, onClosed });
  const { close, setTall, settled } = height;
  useEffect(() => {
    // Android's Back closes these before the player.
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => back.remove();
  }, [close]);

  const thread = useCommentThread(on);
  const { found, stop } = useGoToComment(at, thread);
  const { act, sheets, isOpen: isReporting } = useCommentActions({ on, countBy });
  const { send, isSending, trouble, clearTrouble, isAskingRules } = write;
  const troubleWords = useCommentTroubleWords(trouble);

  const { body, replyTo } = useSyncExternalStore(draft.subscribe, draft.get, draft.get);
  const input = useRef<TextInputInstance>(null);
  const [isTyping, setTyping] = useState(false);
  const { openReplies, loadReplies } = thread;
  const reply = useCallback(
    (comment: Comment) => {
      draft.answer(comment);
      loadReplies(parentFor(comment));
      input.current?.focus();
    },
    [draft, loadReplies],
  );
  const submit = () => {
    const words = body.trim();
    if (!words) {
      return;
    }
    hapticLight();
    const parentCommentUuid = replyTo ? parentFor(replyTo) : undefined;
    send({ body: words, ...(parentCommentUuid ? { parentCommentUuid } : {}) }, () => {
      draft.takeOut({ body, replyTo });
      if (!draft.get().body) {
        Keyboard.dismiss();
      }
      if (parentCommentUuid) {
        openReplies(parentCommentUuid);
      }
    });
  };

  // A screen reader and a video that talks don't go together.
  const isRead = useScreenReaderEnabled();
  // Nor should one play that nobody can see.
  const isUnseen = !isVideoSeen(settled, layout);
  const { goTo } = useHoldVideo(isTyping || isReporting || isAskingRules || isRead || isUnseen, playback);
  const showAt = useCallback(
    (seconds: number) => {
      goTo(seconds);
      if (isUnseen) {
        setTall(false);
      }
    },
    [goTo, isUnseen, setTall],
  );
  const title = useRef<ViewInstance>(null);
  useEffect(() => {
    if (!isRead) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      const handle = findNodeHandle(title.current);
      if (handle != null) {
        AccessibilityInfo.setAccessibilityFocus(handle);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [isRead]);

  const { view, ready, timeline } = playback;
  const videoSeconds = timeline.total;
  const stands = ready && view.phase === 'paused' ? formatClock(view.elapsed) : null;
  const row = useMemo(
    () => ({
      viewerId,
      hasTheVideo: video.isMine,
      videoSeconds,
      onGoTo: showAt,
      onReply: reply,
      onAct: act,
      onOpenProfile,
    }),
    [viewerId, video.isMine, videoSeconds, showAt, reply, act, onOpenProfile],
  );
  const replyName = replyTo?.userDisplayName?.trim();
  const answers = replyName ? t('comment.replyingTo', { name: replyName }) : t('comment.replyingToUnknown');
  return (
    <>
      <CommentsPanelView
        layout={layout}
        shown={shown}
        height={height}
        keyboard={keyboard}
        titleRef={title}
        rows={thread.rows}
        goTo={found}
        onScrolled={stop}
        status={thread.status}
        hasMore={thread.hasMore}
        isLoadingMore={thread.isLoadingMore}
        onLoadMore={thread.loadMore}
        onTryAgain={thread.tryAgain}
        onToggleReplies={thread.toggleReplies}
        row={row}
        composer={{
          ref: input,
          draft: body,
          replyingTo: replyTo ? answers : null,
          time: stands,
          trouble: troubleWords,
          isSending,
          onChange: (next) => {
            draft.write(next);
            clearTrouble();
          },
          onStopReplying: () => draft.answer(null),
          onAddTime: () => stands && draft.write(withTime(body, stands)),
          onSend: submit,
          onFocus: () => setTyping(true),
          onBlur: () => setTyping(false),
        }}
      />
      {sheets}
    </>
  );
}
