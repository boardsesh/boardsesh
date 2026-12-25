import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useTell } from '../../hooks/use-tell';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { reportHandledError } from '../../lib/error-reporting';
import { withoutRequest } from '../../lib/graphql/without-request';
import { block } from '../../lib/user-blocks/blocked-users';
import type { BlockTrouble } from '../../lib/user-blocks/block-trouble';
import { useConfirm } from '../../providers/dialog-provider';
import type { ClimberToBlock } from '../user-blocks/use-block-climber';

export type Report<Reason extends string> = { reason: Reason; note: string | null; alsoBlock: boolean };

export type ReportState =
  | { kind: 'writing'; trouble: 'busy' | 'failed' | null }
  | { kind: 'sending' }
  /** The report arrived, and they try the block that failed again. */
  | { kind: 'blocking'; wasGone: boolean }
  /** `wasGone`: there was nothing left to report before this got there. */
  | { kind: 'sent'; wasGone: boolean; block: 'not-asked' | 'blocked' | BlockTrouble };

export type SentReport = Extract<ReportState, { kind: 'sent' }>;

type ReportOptions<Reason extends string> = {
  /** `useAuthGeneration`'s: nothing is sent for the next account. */
  generation: number;
  /** Where it is from, for Sentry. */
  source: string;
  send: (reason: Reason, note: string | null) => Promise<unknown>;
  /** `gone`: nobody can report it any more, which is as good as sent. */
  troubleOf: (error: unknown) => 'gone' | 'busy' | 'failed';
  /** Out of their view the moment they send it. Left out, with `show`, where a report hides nothing. */
  hide?: (reason: Reason) => void;
  /** Back again: it did not go through. */
  show?: (reason: Reason) => void;
  /** It arrived, so the lists it was on are old. Before the block, which asks for nearly everything again. */
  refresh?: () => void;
  /** Who "Also block" is about. Null when we don't know, and then nobody is blocked. */
  climber: ClimberToBlock | null;
  /** They closed the sheet after it was sent, or it went through with the sheet gone already. */
  onSent: (sent: SentReport) => void;
};

const EMPTY: ReportState = { kind: 'writing', trouble: null };

/**
 * Sends what somebody reports from a sheet, and the block they can ask for with it. When it does not go
 * through they can send it again, also once the sheet is gone. The block comes second, because a blocked
 * climber's video can't be reported any more.
 */
export function useReport<Reason extends string>({
  generation,
  source,
  send: sendReport,
  troubleOf,
  hide,
  show,
  refresh,
  climber,
  onSent,
}: ReportOptions<Reason>) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const tell = useTell();
  const client = useQueryClient();
  const [isOpen, setOpen] = useState(false);
  const [state, setState] = useState(EMPTY);
  /** The report on its way, or the block after it, with the account it is from. One at a time. */
  const underway = useRef<{ generation: number } | null>(null);
  /** Another sheet can push this one away while the report is on its way, and then its page can be closed. */
  const isShown = useRef(false);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
      isShown.current = false;
    };
  }, []);
  const start = () => {
    const mine = { generation };
    underway.current = mine;
    return mine;
  };
  /** False when the next account opened the sheet meanwhile. How this one ended is not for them. */
  const end = (mine: { generation: number }) => {
    const isStillMine = underway.current === mine;
    if (isStillMine) {
      underway.current = null;
    }
    return isStillMine;
  };
  const settle = (sent: SentReport) => {
    setState(sent);
    if (isShown.current) {
      return;
    }
    if (isHere.current) {
      onSent(sent);
    }
    // Whoever signed in meanwhile hears nothing of it.
    if (sent.block !== 'not-asked' && sent.block !== 'blocked' && isAuthCredentialGenerationCurrent(generation)) {
      void tell(t('report.blockFailed'));
    }
  };

  const blockThem = async (): Promise<SentReport['block']> =>
    climber === null || !isAuthCredentialGenerationCurrent(generation)
      ? 'not-asked'
      : ((await block(client, climber)) ?? 'blocked');

  /** With the sheet gone nobody would hear that it failed, and what they wrote went with it. */
  const askToSendAgain = async (report: Report<Reason>, trouble: 'busy' | 'failed') => {
    const isAgain = await confirm({
      title: trouble === 'busy' ? t('report.busy') : t('report.failed'),
      confirmLabel: t('sent.tryAgain'),
      cancelLabel: common('actions.cancel'),
    });
    if (isAgain) {
      await send(report);
    }
  };

  const send = async (report: Report<Reason>) => {
    const { reason, note, alsoBlock } = report;
    if (underway.current || !isAuthCredentialGenerationCurrent(generation)) {
      return;
    }
    const mine = start();
    hide?.(reason);
    setState({ kind: 'sending' });
    let wasGone = false;
    try {
      await sendReport(reason, note);
    } catch (error) {
      const trouble = troubleOf(error);
      if (trouble !== 'gone') {
        if (trouble === 'failed') {
          reportHandledError(withoutRequest(error), { tags: { source, op: 'report' } });
        }
        // What the next account has hidden by now is theirs.
        if (isAuthCredentialGenerationCurrent(generation)) {
          show?.(reason);
        }
        if (!end(mine)) {
          return;
        }
        setState(isShown.current ? { kind: 'writing', trouble } : EMPTY);
        if (!isShown.current && isAuthCredentialGenerationCurrent(generation)) {
          await askToSendAgain(report, trouble);
        }
        return;
      }
      wasGone = true;
    }
    refresh?.();
    const outcome = alsoBlock ? await blockThem() : 'not-asked';
    if (end(mine)) {
      settle({ kind: 'sent', wasGone, block: outcome });
    }
  };
  const blockAgain = async () => {
    if (underway.current || state.kind !== 'sent') {
      return;
    }
    const mine = start();
    const { wasGone } = state;
    setState({ kind: 'blocking', wasGone });
    const outcome = await blockThem();
    if (end(mine)) {
      settle({ kind: 'sent', wasGone, block: outcome });
    }
  };
  const open = () => {
    isShown.current = true;
    // Where the page stays open after a report, the next one starts empty. So does the first one of the next
    // account, whatever became of the sheet of the one that signed out.
    if (!underway.current || !isAuthCredentialGenerationCurrent(underway.current.generation)) {
      underway.current = null;
      setState(EMPTY);
    }
    setOpen(true);
  };
  const close = () => {
    isShown.current = false;
    setOpen(false);
    if (state.kind === 'sent') {
      onSent(state);
    } else if (state.kind === 'writing') {
      setState(EMPTY);
    }
  };
  const latest = useRef({ open, send, blockAgain, close });
  latest.current = { open, send, blockAgain, close };
  return {
    isOpen,
    state,
    /** Sent, or on its way. */
    isHidden: state.kind !== 'writing',
    open: useCallback(() => latest.current.open(), []),
    send: useCallback((report: Report<Reason>) => void latest.current.send(report), []),
    blockAgain: useCallback(() => void latest.current.blockAgain(), []),
    close: useCallback(() => latest.current.close(), []),
  };
}
