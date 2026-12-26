import { type ReactNode, type RefObject, useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { TextInputInstance } from 'react-native';
import type { BottomSheet } from '../sheet-presentation';
import type { Comment, SocialEntityType } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { usePrivacyCredentialScope } from '../../hooks/use-privacy-scoped-state';
import { createCommentDraft, type CommentDraftStore } from '../../lib/comments/comment-draft';
import { useGoneComments } from '../../lib/comments/gone-comments';
import type { ManagedSheetHandle } from '../../providers/sheet-presentation-provider';
import { commentActions, type CommentAction } from '../comments/comment-actions';
import { CommentOptions } from '../comments/CommentOptions';
import { parentFor, useReplyingTo } from '../comments/ReplyingTo';
import { useCommentActions } from '../comments/use-comment-actions';
import { useCommentTroubleWords } from '../comments/use-comment-trouble-words';
import { useCountComments } from '../comments/use-count-comments';
import { useWriteComment } from '../comments/use-write-comment';
import { usePublicationAudience } from '../privacy/use-publication-audience';
import { PublicationAudiencePicker } from '../privacy/PublicationAudiencePicker';
import { ContentAudienceControl } from '../privacy/ContentAudienceControl';
import { PressableAvatar } from '../PressableAvatar';
import { useComments } from '../../lib/graphql/hooks';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { hapticLight } from '../../lib/haptics';
import { useCommentThread } from '../video-comments/use-comment-thread';
import { CommentThread } from './CommentThread';
import { AVATAR, CommentSheetView, type CommentSheetComment, type CommentSheetViewProps } from './CommentSheetView';

type CommentSheetProps = Pick<
  CommentSheetViewProps,
  | 'visible'
  | 'header'
  | 'lead'
  | 'emptyText'
  | 'placeholder'
  | 'signInPrompt'
  | 'onSignIn'
  | 'presenterGroup'
  | 'parentSheetId'
  | 'onFullyDismissed'
> & {
  /** Drives the sheet by hand. Left out by a caller that passes `visible`. */
  sheetRef?: RefObject<BottomSheet | null>;
  /** The commented entity (a session or a tick); `null` while closed. */
  entityId: string | null;
  /** Defaults to `'session'` so existing session call sites stay unchanged. */
  entityType?: SocialEntityType;
  /** When false the composer is swapped for a sign-in prompt. Defaults to true
   *  so the session/tick call sites keep their composer untouched. Playlist
   *  threads are readable while logged out, hence the read-only state. */
  canComment?: boolean;
  /** A log of theirs, where they decide what stays under it. */
  isOwnLog?: boolean;
  /** Opens a commenter's profile. Left out, the avatar pushes the route itself. */
  onOpenProfile?: (userId: string) => void;
  onClose: () => void;
};

/**
 * Comment thread for a social entity (session, tick or playlist), with an inline composer. A log has the same
 * comments as the videos on it, so there it has what those have: replies, and a way to remove what others wrote.
 */
export function CommentSheet(props: CommentSheetProps) {
  // Whoever signs in next starts with a new one: nothing typed, no comment being answered, and no words that only
  // wait for a yes to the rules. A screen can keep this sheet for longer than one account.
  const scope = usePrivacyCredentialScope();
  return <CommentSheetOfAccount key={scope} {...props} />;
}

function CommentSheetOfAccount({
  sheetRef,
  entityId,
  entityType = 'session',
  canComment = true,
  isOwnLog = false,
  onOpenProfile,
  onClose,
  ...sheet
}: CommentSheetProps) {
  // Kept with the thread it was typed in: this sheet stays mounted while the
  // screen under it moves from one thread to the next.
  const [drafts] = useState(() => new Map<string, CommentDraftStore>());
  const draft = useMemo(() => {
    const kept = (entityId && drafts.get(entityId)) || createCommentDraft();
    if (entityId) {
      drafts.set(entityId, kept);
    }
    return kept;
  }, [drafts, entityId]);
  const { body: typed, replyTo } = useSyncExternalStore(draft.subscribe, draft.get, draft.get);
  const privacy = usePublicationAudience(entityId ?? '', !!entityId);

  const on = useMemo(() => ({ entityType, entityId: entityId ?? '' }), [entityType, entityId]);
  const isLog = entityType === 'tick';
  const thread = useCommentThread(on, isLog && !!entityId);
  const commentsQuery = useComments(entityType, entityId ?? undefined, !isLog && !!entityId, { freshOnOpen: true });
  const gone = useGoneComments();
  const listed = commentsQuery.data?.comments;
  const comments = useMemo(() => listed?.filter(({ uuid }) => !gone.has(uuid)) ?? [], [listed, gone]);

  // Report and the rules are sheets on this one, which has an id by the time they can tap anything on it.
  const ownRef = useRef<BottomSheet | null>(null);
  const shownRef = sheetRef ?? ownRef;
  const [parentSheetId, setParentSheetId] = useState<string | undefined>();
  const nameParent = useCallback(
    () => setParentSheetId((shownRef.current as Partial<ManagedSheetHandle> | null)?.sheetId),
    [shownRef],
  );
  const nested = useMemo(
    () => (parentSheetId ? { parentSheetId, presenterGroup: `comment:${parentSheetId}` as const } : undefined),
    [parentSheetId],
  );
  const countBy = useCountComments(on);
  const { act, sheets } = useCommentActions({ on, countBy, nested });
  const {
    send,
    isSending,
    trouble,
    clearTrouble,
    sheet: rulesSheet,
  } = useWriteComment({
    on,
    isOpen: !!entityId,
    countBy,
    nested,
  });
  const troubleWords = useCommentTroubleWords(trouble, isLog);
  const { userId: viewerId } = useStoredUserId(canComment);
  // Each one asks the server about its comment, so it is only there for the one who can change it.
  const renderAudience = useCallback(
    (comment: CommentSheetComment): ReactNode =>
      viewerId !== undefined && comment.userId === viewerId ? (
        <ContentAudienceControl entityType="comment" entityId={comment.uuid} />
      ) : null,
    [viewerId],
  );

  const input = useRef<TextInputInstance>(null);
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
    const body = typed.trim();
    if (!body || !entityId || isSending) {
      return;
    }
    nameParent();
    hapticLight();
    // The draft only goes once the comment lands, without what they typed after it. When it does not land, the text
    // stays in the composer.
    const parentCommentUuid = replyTo ? parentFor(replyTo) : undefined;
    const written = {
      body,
      ...(parentCommentUuid ? { parentCommentUuid } : {}),
      ...(privacy.publication ? { privacy: privacy.publication } : {}),
    };
    send(written, () => {
      draft.takeOut({ body: typed, replyTo });
      if (parentCommentUuid) {
        openReplies(parentCommentUuid);
      }
    });
  };
  const onAct = useCallback(
    (action: CommentAction, comment: Comment) => {
      nameParent();
      act(action, comment);
    },
    [act, nameParent],
  );
  const renderOptions = useCallback(
    (comment: CommentSheetComment): ReactNode => {
      const actions = commentActions(comment, { userId: viewerId, owns: null });
      return actions.length > 0 ? <CommentOptions comment={comment} actions={actions} onAct={onAct} /> : null;
    },
    [viewerId, onAct],
  );

  const renderAvatar = useCallback(
    (comment: CommentSheetComment): ReactNode => (
      <PressableAvatar
        userId={comment.userId}
        uri={comment.userAvatarUrl}
        name={comment.userDisplayName}
        size={AVATAR}
        onOpenProfile={onOpenProfile}
      />
    ),
    [onOpenProfile],
  );

  const row = useMemo(
    () => ({
      viewerId,
      owns: isOwnLog ? ('log' as const) : null,
      // A time in a comment is only words here: there can be more than one video, or none.
      videoSeconds: null,
      onGoTo: goNowhere,
      onReply: canComment ? reply : undefined,
      onAct,
      onOpenProfile,
      renderAudience,
    }),
    [viewerId, isOwnLog, canComment, reply, onAct, onOpenProfile, renderAudience],
  );
  const replyingTo = useReplyingTo(replyTo);

  return (
    <CommentSheetView
      {...sheet}
      sheetRef={shownRef}
      comments={comments}
      thread={isLog ? <CommentThread thread={thread} row={row} emptyText={sheet.emptyText} /> : undefined}
      loading={!isLog && commentsQuery.isPending && !!entityId}
      canComment={canComment}
      inputRef={input}
      draft={typed}
      replyingTo={replyingTo}
      onStopReplying={() => draft.answer(null)}
      isPending={isSending}
      submitError={troubleWords}
      errorVisible={!!entityId}
      errorScope={`${entityType}:${entityId ?? ''}`}
      audiencePicker={<PublicationAudiencePicker privacy={privacy} disabled={isSending} />}
      renderAvatar={renderAvatar}
      renderAudienceControl={renderAudience}
      renderOptions={renderOptions}
      formatTime={formatRelativeTime}
      onChangeDraft={(next) => {
        if (entityId) {
          draft.write(next);
        }
        clearTrouble();
      }}
      onSubmit={submit}
      onClose={onClose}
    >
      {sheets}
      {rulesSheet}
    </CommentSheetView>
  );
}
const goNowhere = () => {};
