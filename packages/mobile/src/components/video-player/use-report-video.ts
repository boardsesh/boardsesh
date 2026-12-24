import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useTell } from '../../hooks/use-tell';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import { reportTrouble } from '../../lib/climb-videos/report-video';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import { reportHandledError } from '../../lib/error-reporting';
import { block } from '../../lib/user-blocks/blocked-users';
import type { BlockTrouble } from '../../lib/user-blocks/block-trouble';
import { reportClimbVideo } from '../../lib/video-post/climb-video-report-requests';
import type { ClimbVideoReportReason } from '../../lib/video-post/climb-video-requests';
import { useConfirm } from '../../providers/dialog-provider';

export type VideoReport = { reason: ClimbVideoReportReason; note: string | null; alsoBlock: boolean };

export type ReportState =
  | { kind: 'writing'; trouble: 'busy' | 'failed' | null }
  | { kind: 'sending' }
  /** `wasGone`: it was off the climb before this got there. */
  | { kind: 'sent'; wasGone: boolean; block: 'not-asked' | 'blocked' | BlockTrouble };

const EMPTY: ReportState = { kind: 'writing', trouble: null };

/**
 * Reports the video on screen. It leaves the climber's view the moment they send it, everywhere, and only
 * comes back when the report did not go through. The block comes second, because a blocked climber's video
 * can't be reported any more.
 */
export function useReportVideo({ id, climber }: ShownVideo, generation: number, onGone: () => void) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const tell = useTell();
  const client = useQueryClient();
  const [isOpen, setOpen] = useState(false);
  const [state, setState] = useState(EMPTY);
  const isBusy = useRef(false);
  /** Another sheet can push this one away while the report is on its way, and then the player can be closed. */
  const isShown = useRef(false);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
      isShown.current = false;
    };
  }, []);
  const settle = (sent: Extract<ReportState, { kind: 'sent' }>) => {
    setState(sent);
    if (isShown.current) {
      return;
    }
    if (isHere.current) {
      onGone();
    }
    if (sent.block !== 'not-asked' && sent.block !== 'blocked') {
      void tell(t('report.blockFailed'));
    }
  };

  const blockThem = async (): Promise<'not-asked' | 'blocked' | BlockTrouble> =>
    climber === null || !isAuthCredentialGenerationCurrent(generation)
      ? 'not-asked'
      : ((await block(client, climber)) ?? 'blocked');

  /** With the sheet gone nobody would hear that it failed, and what they wrote went with it. */
  const askToSendAgain = async (report: VideoReport, trouble: 'busy' | 'failed') => {
    const isAgain = await confirm({
      title: trouble === 'busy' ? t('report.busy') : t('report.failed'),
      confirmLabel: t('sent.tryAgain'),
      cancelLabel: common('actions.cancel'),
    });
    if (isAgain) {
      await send(report);
    }
  };

  const send = async (report: VideoReport) => {
    const { reason, note, alsoBlock } = report;
    if (isBusy.current || !isAuthCredentialGenerationCurrent(generation)) {
      return;
    }
    isBusy.current = true;
    goneVideos.hide([id]);
    setState({ kind: 'sending' });
    let wasGone = false;
    try {
      await reportClimbVideo(id, reason, note);
    } catch (error) {
      const trouble = reportTrouble(error);
      if (trouble !== 'gone') {
        if (trouble === 'failed') {
          reportHandledError(error, { tags: { source: 'climb-video', op: 'report' } });
        }
        goneVideos.show(id);
        setState(isShown.current ? { kind: 'writing', trouble } : EMPTY);
        isBusy.current = false;
        if (!isShown.current && isAuthCredentialGenerationCurrent(generation)) {
          await askToSendAgain(report, trouble);
        }
        return;
      }
      wasGone = true;
    }
    refreshVideoLists(client);
    settle({ kind: 'sent', wasGone, block: alsoBlock ? await blockThem() : 'not-asked' });
    isBusy.current = false;
  };
  const blockAgain = async () => {
    if (isBusy.current) {
      return;
    }
    isBusy.current = true;
    const before = state;
    setState({ kind: 'sending' });
    settle({ kind: 'sent', wasGone: before.kind === 'sent' && before.wasGone, block: await blockThem() });
    isBusy.current = false;
  };
  const open = () => {
    isShown.current = true;
    setOpen(true);
  };
  const close = () => {
    isShown.current = false;
    setOpen(false);
    if (state.kind === 'sent') {
      onGone();
    } else if (state.kind === 'writing') {
      setState(EMPTY);
    }
  };
  const latest = useRef({ open, send, blockAgain, close });
  latest.current = { open, send, blockAgain, close };
  return {
    isOpen,
    state,
    /** Off the screen: sent, or on its way. */
    isHidden: state.kind !== 'writing',
    open: useCallback(() => latest.current.open(), []),
    send: useCallback((report: VideoReport) => void latest.current.send(report), []),
    blockAgain: useCallback(() => void latest.current.blockAgain(), []),
    close: useCallback(() => latest.current.close(), []),
  };
}
