import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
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
import type { CommentedOn } from '../../lib/comments/comment-requests';
import { withTime } from '../../lib/comments/comment-times';
import { hapticLight } from '../../lib/haptics';
import { useCommentActions, type CountBy } from '../comments/use-comment-actions';
import { useCommentTroubleWords } from '../comments/use-comment-trouble-words';
import { useWriteComment } from '../comments/use-write-comment';
import { useKeyboardOverlap } from '../gym-directory/panel-keyboard';
import { formatClock } from '../video-compare/format-clock';
import { CommentsPanelView } from './CommentsPanelView';
import { useCommentThread } from './use-comment-thread';
import type { CommentsStage } from './use-comments-stage';
import { useHoldVideo } from './use-hold-video';
import { usePanelHeight } from './use-panel-height';

/** What they were writing. It outlives the panel, so closing it loses nothing. */
export type CommentDraft = { body: string; replyTo: Comment | null };

type CommentsPanelProps = {
  stage: CommentsStage;
  video: Pick<ShownVideo, 'isMine'>;
  on: CommentedOn;
  draft: RefObject<CommentDraft>;
  countBy: CountBy;
  onOpenProfile: (userId: string) => void;
  onClosed: () => void;
};

/** Everything about the comments on one video, while they are open. */
export function CommentsPanel({ stage, video, on, draft, countBy, onOpenProfile, onClosed }: CommentsPanelProps) {
  const { t } = useTranslation('common');
  const { layout, shown, playback } = stage;
  const { userId: viewerId } = useStoredUserId(true);
  const keyboard = useKeyboardOverlap();
  const height = usePanelHeight({ layout, shown, keyboard, onClosed });
  const { close } = height;
  useEffect(() => {
    // Android's Back closes these before the player.
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => back.remove();
  }, [close]);

  const thread = useCommentThread(on);
  const { act, sheets, isOpen: isReporting } = useCommentActions({ on, countBy });
  const { send, isSending, trouble, clearTrouble, sheet, isAskingRules } = useWriteComment({
    on,
    isOpen: true,
    countBy,
  });

  const troubleWords = useCommentTroubleWords(trouble);

  const [body, setBody] = useState(draft.current.body);
  const [replyTo, setReplyTo] = useState(draft.current.replyTo);
  useEffect(() => {
    draft.current = { body, replyTo };
  }, [draft, body, replyTo]);
  const input = useRef<TextInputInstance>(null);
  const [isTyping, setTyping] = useState(false);
  const reply = useCallback((comment: Comment) => {
    setReplyTo(comment);
    input.current?.focus();
  }, []);
  const { openReplies } = thread;
  const submit = () => {
    const words = body.trim();
    if (!words) {
      return;
    }
    hapticLight();
    // One level deep: an answer to a reply goes under the comment that one answers.
    const parentCommentUuid = replyTo ? (replyTo.parentCommentUuid ?? replyTo.uuid) : undefined;
    send({ body: words, ...(parentCommentUuid ? { parentCommentUuid } : {}) }, () => {
      setBody('');
      setReplyTo(null);
      Keyboard.dismiss();
      if (parentCommentUuid) {
        openReplies(parentCommentUuid);
      }
    });
  };

  // A screen reader and a video that talks don't go together.
  const isRead = useScreenReaderEnabled();
  const { goTo } = useHoldVideo(isTyping || isReporting || isAskingRules || isRead, playback);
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
      onGoTo: goTo,
      onReply: reply,
      onAct: act,
      onOpenProfile,
    }),
    [viewerId, video.isMine, videoSeconds, goTo, reply, act, onOpenProfile],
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
            setBody(next);
            clearTrouble();
          },
          onStopReplying: () => setReplyTo(null),
          onAddTime: () => stands && setBody((now) => withTime(now, stands)),
          onSend: submit,
          onFocus: () => setTyping(true),
          onBlur: () => setTyping(false),
        }}
      />
      {sheets}
      {sheet}
    </>
  );
}
