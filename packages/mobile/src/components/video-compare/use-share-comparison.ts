import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { AppState } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { SharedValue } from 'react-native-reanimated';
import { videoSharedOut } from '@boardsesh/analytics';
import { isTooLongToExport, type Side } from '@boardsesh/video-compare';
import type { VideoCutErrorCode } from '../../../modules/video-cut/src';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { reportHandledError } from '../../lib/error-reporting';
import { letTrackClose } from '../../lib/long-tasks/let-track-close';
import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import { openAppSettings } from '../../lib/open-app-settings';
import { trackVideoImport } from '../../lib/track-video-import';
import type { Comparison } from '../../lib/video-compare/comparison';
import { isPhoneFull } from '../../lib/video-post/cut-again';
import { isTooLongForReels, isTooShortForReels } from '../../lib/video-post/reel-plan';
import { COPY_MAX_BYTES } from '../../lib/video-post/smaller-copy';
import { useChoose } from '../../providers/dialog-provider';
import type { ShownPair } from './CompareTogether';
import { areStacked, exportPlan, lookOf, type ExportPlan, type ExportWords } from './export-plan';
import { formatClock } from './format-clock';
import { makeSharedVideo, phoneTools, type ShareTools, type StandingPictures } from './make-shared-video';
import type { TryStills } from './try-stills';

/** It never will, so nobody is asked to try again. */
const isBeyondPhone = (error: unknown) =>
  (error as { code?: VideoCutErrorCode } | null)?.code === ('ERR_UNSUPPORTED' satisfies VideoCutErrorCode);

export type ShareDestination = 'photos' | 'reel' | 'more';
/** Who shares it, as far as their profile is there: the handle for the mark and the name under their video. */
export type SharedBy = { handle: string | null; name: string | null };

type Video = { destination: ShareDestination; plan: ExportPlan; words: ExportWords; look: string; stills?: TryStills };
export type MakingVideo = Video & {
  /** Changes with every go. */
  go: number;
  /** The file is there, and the page shows that before it goes on. */
  isMade?: boolean;
};

type ShareComparisonOptions = {
  comparison: Comparison;
  sources: Record<Side, string>;
  names: Record<Side, string>;
  title: string;
  subtitle: string | null;
  shown: RefObject<ShownPair | null>;
  fade: SharedValue<number>;
  tools?: ShareTools;
};

/**
 * Makes one video of a comparison as it is on screen, and hands it over. While `making` is set the players have to be
 * gone: the phone needs what decodes their videos. Show `making.words` as pictures then, and call `onStanding`.
 */
export function useShareComparison({
  comparison,
  sources,
  names,
  title,
  subtitle,
  shown,
  fade,
  tools = phoneTools,
}: ShareComparisonOptions) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const choose = useChoose();
  const [generation] = useState(captureAuthCredentialGeneration);
  const [making, setMaking] = useState<MakingVideo | null>(null);
  const [percent, setPercent] = useState(0);
  const running = useRef<AbortController | null>(null);
  const isHere = useRef(true);
  /** Taking the pictures for the page. A second tap on Share has to wait. */
  const isTaking = useRef(false);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
      running.current?.abort();
    };
  }, []);

  const say = useCallback(
    (heading: string, message?: string, label = common('actions.ok')) =>
      choose({
        title: heading,
        message,
        options: [{ value: 'close', label, cancel: true }],
        cancelValue: 'close',
      }),
    [choose, common],
  );
  const ask = useCallback(
    async (heading: string, message: string, label: string, close: string) =>
      (await choose({
        title: heading,
        message,
        options: [
          { value: 'close', label: close, cancel: true },
          { value: 'go', label },
        ],
        cancelValue: 'close',
      })) === 'go',
    [choose],
  );
  const askAgain = useCallback(
    (heading: string, message: string) => ask(heading, message, t('sent.tryAgain'), common('actions.close')),
    [ask, t, common],
  );

  const make = useCallback((video: Video) => {
    setPercent(0);
    setMaking((last) => ({ ...video, go: (last?.go ?? 0) + 1 }));
  }, []);

  const handOver = useCallback(
    async (uri: string, destination: ShareDestination) => {
      const send = async () => {
        if (destination === 'more') {
          await tools.openShareSheet(uri);
          trackVideoImport(videoSharedOut('more'));
        } else if (destination === 'reel') {
          if (tools.sizeOf(uri) > COPY_MAX_BYTES) {
            await say(t('compareShare.tooLargeForReelsTitle'), t('compareShare.tooLargeForReelsBody'));
          } else if ((await tools.openReel(uri)) === 'unavailable') {
            await say(t('reel.unopened'));
          } else {
            trackVideoImport(videoSharedOut('reels'));
          }
        } else if ((await tools.saveVideo(uri)) === 'saved') {
          trackVideoImport(videoSharedOut('photos'));
          await say(t('compareShare.saved'), undefined, common('actions.done'));
        } else if (
          await ask(
            t('compareShare.refusedTitle'),
            t('compareShare.refusedBody'),
            t('linked.openSettings'),
            t('offer.notNow'),
          )
        ) {
          await openAppSettings();
        }
      };
      let again = isHere.current;
      while (again) {
        try {
          await send();
          again = false;
        } catch (error) {
          if (isPhoneFull(error)) {
            await say(t('compareShare.fullTitle'), t('compareShare.fullBody'));
            return;
          }
          reportHandledError(error, { tags: { source: 'compare-share', op: destination } });
          again = await askAgain(t('compareShare.notSentTitle'), t('compareShare.notSentBody'));
        }
      }
    },
    [tools, say, ask, askAgain, t, common],
  );

  const pick = useCallback(
    async (destination: ShareDestination, { handle, name }: SharedBy) => {
      const pair = shown.current;
      if (!pair || isTaking.current) {
        return;
      }
      pair.pause();
      const { timeline, moves } = pair;
      const { id, mode, videos, other } = comparison;
      if (isTooLongToExport(timeline)) {
        await say(t('compareShare.tooLongTitle'), t('compareShare.tooLongBody'));
        return;
      }
      const lastsMs = timeline.total * 1000;
      if (destination === 'reel' && isTooLongForReels(lastsMs)) {
        const length = formatClock(timeline.total);
        await say(t('compareShare.tooLongForReelsTitle'), t('compareShare.tooLongForReelsBody', { length }));
        return;
      }
      if (destination === 'reel' && isTooShortForReels(lastsMs)) {
        await say(t('sent.tooShort'));
        return;
      }
      // On screen their own side is "You". Everybody else who watches the video would take that for themselves.
      const printed = other.kind === 'climber' ? { ...names, a: name || t('compare.climber') } : names;
      const words = { mode, title, subtitle, names: printed, isStacked: areStacked(videos), handle };
      const plan = exportPlan({ id, mode, videos, timeline, moves, fade: fade.get(), hasHandle: handle !== null });
      const look = lookOf(plan, words, videos);
      const kept = tools.kept(id, look);
      if (kept) {
        await handOver(kept, destination);
        return;
      }
      const video = { destination, plan, words, look };
      if (!isLongTasksOn() || !pair.stills) {
        make(video);
        return;
      }
      // Now, because the players are gone as soon as it is being made.
      isTaking.current = true;
      const stills = await pair.stills().finally(() => {
        isTaking.current = false;
      });
      if (isHere.current) {
        make({ ...video, stills });
      }
    },
    [shown, comparison, title, subtitle, names, fade, tools, say, handOver, make, t],
  );

  const onStanding = useCallback(
    async (pictures: StandingPictures) => {
      if (!making || running.current) {
        return;
      }
      const { plan, words, look, destination } = making;
      const stopping = new AbortController();
      running.current = stopping;
      let wasAway = false;
      // iOS gives it a little longer then, and stops it.
      const watching = AppState.addEventListener('change', (state) => {
        wasAway ||= state === 'background';
      });
      const over = () => {
        watching.remove();
        // After a Cancel the next one can be on its way already.
        if (running.current === stopping) {
          running.current = null;
          setMaking(null);
        }
      };
      let uri: string;
      try {
        uri = await makeSharedVideo(
          {
            comparison,
            look,
            plan,
            sources,
            pictures,
            hasHandle: Boolean(words.handle),
            generation,
            signal: stopping.signal,
            onProgress: (fraction) => setPercent(Math.floor(fraction * 100)),
          },
          tools,
        );
      } catch (error) {
        over();
        if (stopping.signal.aborted || !isAuthCredentialGenerationCurrent(generation)) {
          return;
        }
        if (isPhoneFull(error)) {
          await say(t('compareShare.fullTitle'), t('compareShare.fullBody'));
          return;
        }
        if (isBeyondPhone(error)) {
          await say(t('compareShare.unsupportedTitle'), t('compareShare.unsupportedBody'));
          return;
        }
        if (!wasAway) {
          reportHandledError(error, { tags: { source: 'compare-share', op: 'make' } });
        }
        const again = wasAway
          ? await askAgain(t('compareShare.awayTitle'), t('compareShare.awayBody'))
          : await askAgain(t('compareShare.failedTitle'), t('compareShare.failedBody'));
        if (again && isHere.current) {
          make(making);
        }
        return;
      }
      if (isLongTasksOn()) {
        setMaking((last) => last && { ...last, isMade: true });
        await letTrackClose(stopping.signal);
        if (stopping.signal.aborted) {
          over();
          return;
        }
      }
      over();
      await handOver(uri, destination);
    },
    [making, comparison, sources, generation, tools, say, askAgain, handOver, make, t],
  );
  const stop = useCallback(() => {
    running.current?.abort();
    running.current = null;
    setMaking(null);
  }, []);

  return { making, percent, pick, onStanding, stop };
}
