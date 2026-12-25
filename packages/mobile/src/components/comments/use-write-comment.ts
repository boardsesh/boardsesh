import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AddCommentMutationVariables } from '@boardsesh/graphql/operations';
import { useScopedSheetError } from '../../hooks/use-scoped-sheet-error';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { putIn, refreshThread } from '../../lib/comments/comment-cache';
import type { CommentedOn } from '../../lib/comments/comment-requests';
import { commentTrouble, type CommentTrouble } from '../../lib/comments/comment-trouble';
import { getConnectivitySnapshot } from '../../lib/connectivity/connectivity-store';
import { useAddComment } from '../../lib/graphql/hooks';
import type { NestedSheet } from '../report-problem/ReportProblemSheet';
import { useVideoRules } from '../video-post/use-video-rules';
import type { CountBy } from './use-comment-actions';

type Written = Omit<AddCommentMutationVariables['input'], 'entityType' | 'entityId'>;

type WriteCommentOptions = {
  on: CommentedOn;
  /** The place to write is in front of them. What went wrong goes with it, and with the thread. */
  isOpen: boolean;
  countBy?: CountBy;
  /** For a caller that is on a sheet itself, and has `sheet` inside that. */
  nested?: NestedSheet;
};

/**
 * Sends a comment. What they typed is the caller's: it only goes once `onSent` is called. Without a yes to the
 * rules the rules open, and after the yes the same comment is sent.
 */
export function useWriteComment({ on, isOpen, countBy, nested }: WriteCommentOptions) {
  const client = useQueryClient();
  const { mutateAsync: add } = useAddComment();
  const { ask: askRules, sheet, isOpen: isAskingRules } = useVideoRules({ about: 'comment', nested });
  const { submitError, setSubmitError } = useScopedSheetError(`${on.entityType}:${on.entityId}`, isOpen);
  const setTrouble = (trouble: CommentTrouble | null) => setSubmitError(trouble);
  const [isSending, setSending] = useState(false);
  const isBusy = useRef(false);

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
    setSending(true);
    const account = captureAuthCredentialGeneration();
    const settle = countBy?.(1);
    try {
      const comment = await add({ ...on, ...written });
      settle?.(true);
      if (isAuthCredentialGenerationCurrent(account)) {
        putIn(client, on, comment);
        onSent();
      }
    } catch (error) {
      settle?.(false);
      const why = commentTrouble(error);
      if (isAuthCredentialGenerationCurrent(account)) {
        setTrouble(why);
        if (why === 'failed') {
          // It may have arrived all the same, with only the answer lost.
          refreshThread(client, on);
        }
        if (why === 'rules') {
          askRules(() => void latest.current(written, onSent));
        }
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
  };
}
