import { type ReactNode, type RefObject, useCallback, useMemo, useRef, useState } from 'react';
import type { BottomSheet } from '../sheet-presentation';
import type { Comment, SocialEntityType } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { leftOf } from '../../lib/comments/comment-draft';
import { useGoneComments } from '../../lib/comments/gone-comments';
import type { ManagedSheetHandle } from '../../providers/sheet-presentation-provider';
import { commentActions, type CommentAction } from '../comments/comment-actions';
import { CommentOptions } from '../comments/CommentOptions';
import { useCommentActions } from '../comments/use-comment-actions';
import { useCommentTroubleWords } from '../comments/use-comment-trouble-words';
import { useWriteComment } from '../comments/use-write-comment';
import { usePublicationAudience } from '../privacy/use-publication-audience';
import { PublicationAudiencePicker } from '../privacy/PublicationAudiencePicker';
import { ContentAudienceControl } from '../privacy/ContentAudienceControl';
import { PressableAvatar } from '../PressableAvatar';
import { useComments } from '../../lib/graphql/hooks';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { hapticLight } from '../../lib/haptics';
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
  /** Opens a commenter's profile. Left out, the avatar pushes the route itself. */
  onOpenProfile?: (userId: string) => void;
  onClose: () => void;
};

/** Comment thread for a social entity (session, tick or playlist), with an inline composer. */
export function CommentSheet({
  sheetRef,
  entityId,
  entityType = 'session',
  canComment = true,
  onOpenProfile,
  onClose,
  ...sheet
}: CommentSheetProps) {
  // Kept with the thread it was typed in: this sheet stays mounted while the
  // screen under it moves from one thread to the next.
  const [typed, setTyped] = useState<{ entityId: string; body: string } | null>(null);
  const draft = typed && typed.entityId === entityId ? typed.body : '';
  const privacy = usePublicationAudience(entityId ?? '', !!entityId);

  const commentsQuery = useComments(entityType, entityId ?? undefined, !!entityId, { freshOnOpen: true });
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
  const on = useMemo(() => ({ entityType, entityId: entityId ?? '' }), [entityType, entityId]);
  const { act, sheets } = useCommentActions({ on, nested });
  const {
    send,
    isSending,
    trouble,
    clearTrouble,
    sheet: rulesSheet,
  } = useWriteComment({
    on,
    isOpen: !!entityId,
    nested,
  });
  const troubleWords = useCommentTroubleWords(trouble);
  const { userId: viewerId } = useStoredUserId(canComment);

  const submit = () => {
    const body = draft.trim();
    if (!body || !entityId || isSending) {
      return;
    }
    nameParent();
    hapticLight();
    // The draft only goes once the comment lands, without what they typed after it. When it does not land, the text
    // stays in the composer.
    send({ body, ...(privacy.publication ? { privacy: privacy.publication } : {}) }, () =>
      setTyped((current) =>
        current?.entityId === entityId ? { entityId, body: leftOf(current.body, draft) } : current,
      ),
    );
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
      const actions = commentActions(comment, { userId: viewerId, hasTheVideo: false });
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

  return (
    <CommentSheetView
      {...sheet}
      sheetRef={shownRef}
      comments={comments}
      loading={commentsQuery.isPending && !!entityId}
      canComment={canComment}
      draft={draft}
      isPending={isSending}
      submitError={troubleWords}
      errorVisible={!!entityId}
      errorScope={`${entityType}:${entityId ?? ''}`}
      audiencePicker={<PublicationAudiencePicker privacy={privacy} disabled={isSending} />}
      renderAvatar={renderAvatar}
      renderAudienceControl={renderCommentAudience}
      renderOptions={renderOptions}
      formatTime={formatRelativeTime}
      onChangeDraft={(next) => {
        if (entityId) {
          setTyped({ entityId, body: next });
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
const renderCommentAudience = (comment: CommentSheetComment) => (
  <ContentAudienceControl entityType="comment" entityId={comment.uuid} />
);
