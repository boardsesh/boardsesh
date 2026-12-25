import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Comment } from '@boardsesh/shared-schema';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { useTell } from '../../hooks/use-tell';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { refreshCounts, refreshThread, takeOut } from '../../lib/comments/comment-cache';
import {
  deleteComment,
  removeCommentFromVideo,
  reportComment,
  type CommentedOn,
  type CommentReportReason,
} from '../../lib/comments/comment-requests';
import { goneComments } from '../../lib/comments/gone-comments';
import { useConnectivity } from '../../lib/connectivity/use-connectivity';
import { reportHandledError } from '../../lib/error-reporting';
import { climberReportTrouble } from '../../lib/user-reports/report-climber';
import { useConfirm } from '../../providers/dialog-provider';
import type { NestedSheet } from '../report-problem/ReportProblemSheet';
import { useReport } from '../report-problem/use-report';
import { useBlockClimber, type ClimberToBlock } from '../user-blocks/use-block-climber';
import type { CommentAction } from './comment-actions';

const ReportCommentSheet = lazy(() => import('./ReportCommentSheet'));

/** Changes the number of comments on screen, and hears later whether that was right. */
export type CountBy = (by: number) => (isDone: boolean) => void;

type CommentActionsOptions = {
  on: CommentedOn;
  /** For what shows how many there are and is no list of comments. */
  countBy?: CountBy;
  /** For a caller that is on a sheet itself, and has `sheets` inside that. */
  nested?: NestedSheet;
};

const authorOf = ({ userId, userDisplayName, userAvatarUrl }: Comment): ClimberToBlock => ({
  id: userId,
  displayName: userDisplayName ?? null,
  avatarUrl: userAvatarUrl ?? null,
});

/**
 * Delete, Remove, Report and Block for any comment. Everything it says is a dialog or on a sheet, because the
 * video player covers the app's own messages on iOS. `sheets` has to be rendered by whoever calls this.
 */
export function useCommentActions({ on, countBy, nested }: CommentActionsOptions) {
  const { t } = useTranslation('common');
  const client = useQueryClient();
  const confirm = useConfirm();
  const tell = useTell();
  const { effectiveOffline } = useConnectivity();
  const generation = useAuthGeneration();

  /** The ones that are being taken away. Another one doesn't have to wait for them. */
  const taking = useRef(new Set<string>());
  /** How many of those the server was asked for. Its list still has them, so nobody reads that before the last. */
  const going = useRef(0);
  const take = async (action: 'delete' | 'remove', comment: Comment) => {
    const account = captureAuthCredentialGeneration();
    const name = comment.userDisplayName?.trim();
    const hasReplies = comment.replyCount > 0;
    const removal = () => {
      if (name) {
        return hasReplies ? t('comment.remove.bodyWithReplies', { name }) : t('comment.remove.body', { name });
      }
      return hasReplies ? t('comment.remove.bodyUnknownWithReplies') : t('comment.remove.bodyUnknown');
    };
    const words =
      action === 'delete'
        ? {
            title: t('comment.deleteAsk.title'),
            message: hasReplies ? t('comment.deleteAsk.bodyWithReplies') : t('comment.deleteAsk.body'),
            confirmLabel: t('comment.delete.confirm'),
            failed: t('comment.deleteAsk.failed'),
          }
        : {
            title: t('comment.remove.title'),
            message: removal(),
            confirmLabel: t('comment.remove.confirm'),
            failed: t('comment.remove.failed'),
          };
    const ask = (title: string) =>
      confirm({
        title,
        message: words.message,
        confirmLabel: words.confirmLabel,
        cancelLabel: t('actions.cancel'),
        destructive: true,
      });
    let isSure = await ask(words.title);
    while (isSure && isAuthCredentialGenerationCurrent(account)) {
      const settle = countBy?.(-1);
      going.current += 1;
      const putBack = await takeOut(client, on, comment);
      try {
        await (action === 'delete' ? deleteComment : removeCommentFromVideo)(comment.uuid);
        going.current -= 1;
        settle?.(true);
        refreshCounts(client, on, -1, going.current === 0);
        return;
      } catch (error) {
        going.current -= 1;
        reportHandledError(error, { tags: { source: 'comment', op: action } });
        settle?.(false);
        if (!isAuthCredentialGenerationCurrent(account)) {
          return;
        }
        putBack();
        // It may have gone all the same, with only the answer lost.
        if (going.current === 0) {
          refreshThread(client, on);
        }
        isSure = await ask(words.failed);
      }
    }
  };

  const [reported, setReported] = useState<{ comment: Comment; generation: number } | null>(null);
  const settleReport = useRef<((isDone: boolean) => void) | undefined>(undefined);
  const report = useReport<CommentReportReason>({
    generation: reported?.generation ?? generation,
    source: 'comment-report',
    send: async (reason, note) => reported !== null && reportComment(reported.comment.uuid, reason, note),
    troubleOf: climberReportTrouble,
    hide: () => {
      if (reported) {
        const { uuid, replyCount } = reported.comment;
        goneComments.hide([uuid]);
        // Its replies are only to be read under it.
        settleReport.current = countBy?.(-1 - replyCount);
      }
    },
    show: () => {
      if (reported) {
        goneComments.show(reported.comment.uuid);
        settleReport.current?.(false);
      }
    },
    refresh: () => {
      settleReport.current?.(true);
      if (reported) {
        refreshCounts(client, on, -1 - reported.comment.replyCount);
      }
    },
    climber: reported && authorOf(reported.comment),
    onSent: () => {},
  });

  const [toBlock, setToBlock] = useState<ClimberToBlock | null>(null);
  const { askToBlock, words: blockWords } = useBlockClimber(toBlock);
  useEffect(() => {
    if (!toBlock) {
      return;
    }
    void askToBlock().then(async (isBlocked) => {
      setToBlock(null);
      if (isBlocked) {
        await tell(blockWords.done);
      }
    });
  }, [toBlock, askToBlock, blockWords, tell]);

  const act = async (action: CommentAction, comment: Comment) => {
    switch (action) {
      case 'report':
        setReported({ comment, generation: captureAuthCredentialGeneration() });
        report.open();
        break;
      case 'block':
        setToBlock(authorOf(comment));
        break;
      default:
        if (!taking.current.has(comment.uuid)) {
          taking.current.add(comment.uuid);
          await take(action, comment);
          taking.current.delete(comment.uuid);
        }
    }
  };
  const latest = useRef(act);
  latest.current = act;

  // It goes with the account that opened it.
  const shown = report.isOpen && reported?.generation === generation ? reported.comment : null;
  const sheets: ReactNode = shown ? (
    <Suspense fallback={null}>
      <ReportCommentSheet
        climberName={shown.userDisplayName?.trim() || null}
        state={report.state}
        isOffline={effectiveOffline}
        onSend={report.send}
        onBlockAgain={report.blockAgain}
        onClose={report.close}
        nested={nested}
      />
    </Suspense>
  ) : null;
  return {
    act: useCallback((action: CommentAction, comment: Comment) => void latest.current(action, comment), []),
    sheets,
    isOpen: shown !== null,
  };
}
