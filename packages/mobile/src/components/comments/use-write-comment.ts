import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AddCommentMutationVariables } from '@boardsesh/graphql/operations';
import type { Comment } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useScopedSheetError } from '../../hooks/use-scoped-sheet-error';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { putIn, refreshCounts, refreshThread } from '../../lib/comments/comment-cache';
import type { CommentedOn } from '../../lib/comments/comment-requests';
import { commentTrouble, type CommentTrouble } from '../../lib/comments/comment-trouble';
import { findLostComment, isSameTry, rememberTry, type CommentTry } from '../../lib/comments/lost-answer';
import { getConnectivitySnapshot } from '../../lib/connectivity/connectivity-store';
import { useAddComment } from '../../lib/graphql/hooks';
import type { NestedSheet } from '../report-problem/ReportProblemSheet';
import { useVideoRules } from '../video-post/use-video-rules';
import type { CountBy } from './use-comment-actions';

type Written = Omit<AddCommentMutationVariables['input'], 'entityType' | 'entityId'>;

type WriteCommentOptions = {
  on: CommentedOn;
  /** What went wrong goes with this, and with the thread. */
  isOpen: boolean;
  /** Whether the rules can open now. Left out, they always can. */
  mayAsk?: boolean;
  countBy?: CountBy;
  /** For a caller that is on a sheet itself, and has `sheet` inside that. */
  nested?: NestedSheet;
};

/**
 * Sends a comment. What they typed is the caller's: it only goes once `onSent` is called. Without a yes to the
 * rules the rules open, and after the yes the same comment is sent.
 */
export function useWriteComment({ on, isOpen, mayAsk = true, countBy, nested }: WriteCommentOptions) {
  const client = useQueryClient();
  const { userId } = useStoredUserId(true);
  const { mutateAsync: add } = useAddComment();
  const {
    ask: askRules,
    close: closeRules,
    sheet,
    isOpen: isAskingRules,
  } = useVideoRules({ about: 'comment', nested });
  const { submitError, setSubmitError } = useScopedSheetError(`${on.entityType}:${on.entityId}`, isOpen);
  const setTrouble = (trouble: CommentTrouble | null) => setSubmitError(trouble);
  const [isSending, setSending] = useState(false);
  const isBusy = useRef(false);
  /** The last one nobody answered for. It may be there. */
  const unsure = useRef<CommentTry | null>(null);
  const [needsRules, setNeedsRules] = useState<{ sendAgain: () => void } | null>(null);
  useEffect(() => {
    if (needsRules && mayAsk) {
      setNeedsRules(null);
      askRules(needsRules.sendAgain);
    }
  }, [needsRules, mayAsk, askRules]);

  const send = async (written: Written, onSent: () => void) => {
    if (isBusy.current) {
      return;
    }
    if (getConnectivitySnapshot().effectiveOffline) {
      setTrouble('offline');
      return;
    }
    isBusy.current = true;
    setTrouble(null);
    setNeedsRules(null);
    setSending(true);
    const account = captureAuthCredentialGeneration();
    const isStillThem = () => isAuthCredentialGenerationCurrent(account);
    const isUp = (comment: Comment) => {
      unsure.current = null;
      putIn(client, on, comment);
      onSent();
    };
    const isUpAfterAll = (comment: Comment) => {
      isUp(comment);
      refreshCounts(client, on, 1);
    };
    const attempt = isSameTry(unsure.current, on, written)
      ? unsure.current
      : rememberTry(client, on, written, new Date());
    let settle: ReturnType<CountBy> | undefined;
    try {
      // Not a second time while the first may be there.
      const lost = attempt === unsure.current ? await findLostComment(attempt, userId) : null;
      if (lost) {
        if (isStillThem()) {
          isUpAfterAll(lost);
        }
        return;
      }
      if (!isStillThem()) {
        return;
      }
      settle = countBy?.(1);
      const comment = await add({ ...on, ...written });
      settle?.(true);
      if (isStillThem()) {
        isUp(comment);
      }
    } catch (error) {
      const why = commentTrouble(error);
      // It may have arrived all the same, with only the answer lost.
      const lost = why === 'failed' && isStillThem() ? await findLostComment(attempt, userId).catch(() => null) : null;
      settle?.(lost !== null);
      if (!isStillThem()) {
        return;
      }
      if (lost) {
        isUpAfterAll(lost);
        return;
      }
      setTrouble(why);
      if (why === 'failed') {
        unsure.current = attempt;
        refreshThread(client, on);
      }
      if (why === 'rules') {
        setNeedsRules({ sendAgain: () => void latest.current(written, onSent) });
      }
    } finally {
      isBusy.current = false;
      setSending(false);
    }
  };
  const latest = useRef(send);
  latest.current = send;
  return {
    send: useCallback((written: Written, onSent: () => void) => void latest.current(written, onSent), []),
    isSending,
    trouble: submitError as CommentTrouble | null,
    clearTrouble: useCallback(() => setSubmitError(null), [setSubmitError]),
    /** "Before you comment". It has to be rendered by whoever calls this. */
    sheet,
    isAskingRules,
    closeRules,
  };
}
