import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Image } from 'expo-image';
import { PostHogMaskView } from 'posthog-react-native';
import { useTranslation } from 'react-i18next';
import { useReducedMotion } from 'react-native-reanimated';
import { endingScan } from '../../lib/attempts/ending-scan-engine';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { borderRadius } from '../../theme/tokens';
import { FROM_THE_START } from '../video-compare/compare-deck';
import { fitInside } from '../video-compare/stage-layout';
import { PageScrubber } from '../video-player/PageScrubber';
import { SCRUBBER } from '../video-player/page-layout';
import { limitsFor } from '../video-player/read-limits';
import { FIRST_SLOW } from '../video-player/slow-speed';
import { StageSays } from '../video-player/StageSays';
import { useIdlePlayback } from '../video-player/use-idle-playback';
import { useStudy, type UnderFinger } from '../video-player/use-study';
import { useOneAfterAnother } from '../video-player/VideoPage';
import { WatchPlayer, type LiveVideo, type ReadPlace } from '../video-player/WatchPlayer';
import { useSortingSource } from '../your-videos/use-sorting-source';
import { ReplayFinish } from './ReplayFinish';
import { useFinishLoop } from './use-finish-loop';

// A file on this phone costs nothing to read, and nobody counts who watches it.
const LIMITS = limitsFor({ isActive: true, isStalled: false, isMetered: false });
const NOBODY = { hear: () => {}, replay: () => {} };
const quiet = () => {};
/** The line stands this far above the bottom of the video. */
const LINE_ABOVE = 12;

type Props = {
  archive: Archive;
  /** A `key` on its id gives the next video a player of its own. */
  clip: ReviewClip;
  playbackMs?: number;
  /** Something else has the screen, so it stops and stays where it was. */
  isCovered: boolean;
  /** The question is about how it ends, so it opens there and plays that part over and over. */
  opensAtFinish: boolean;
  label: string;
};

/** The video that a question is about, with its line to drag. The same player as in Your videos, above the answers. */
export function CheckPlayer({ archive, clip, playbackMs, isCovered, opensAtFinish, label }: Props) {
  const { t } = useTranslation('video');
  const reducesMotion = useReducedMotion();
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const measure = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    setRoom({ width: layout.width, height: layout.height });
  }, []);
  const { loop: finish, opening } = useFinishLoop(archive, clip, opensAtFinish);
  const { watchable, notice, still, size } = useSortingSource(archive, clip, {
    isWanted: !isCovered && opening !== null,
    kept: null,
    playbackMs,
  });
  const seconds = (playbackMs ?? clip.durationMs) / 1000;
  const opensAt = useRef(opening);
  opensAt.current = opening;
  const runs = useRef(!reducesMotion);
  const place = useRef<ReadPlace>(() => ({ opening: opensAt.current ?? FROM_THE_START, runs: runs.current }));
  const finger = useRef<UnderFinger | null>(null);
  const slow = useRef(FIRST_SLOW);
  const [live, setLive] = useState<LiveVideo | null>(null);
  const [visit, setVisit] = useState(0);
  const reopen = useCallback(() => setVisit((last) => last + 1), []);
  useEffect(() => {
    if (!isCovered) {
      return;
    }
    // Also for a video that doesn't know yet where it opens.
    runs.current = false;
    if (opensAt.current) {
      const { opening } = place.current();
      place.current = () => ({ opening, runs: false });
    }
  }, [isCovered]);
  const player = useOneAfterAnother(watchable && `${watchable.key}-${visit}`, true);
  const idle = useIdlePlayback(seconds, opening ?? FROM_THE_START);
  const playback = live?.playback ?? idle;
  const { deck, timeline, view, ready, playhead } = playback;
  const { touch, grab, release, cutOff } = useStudy(playback, finger, slow);
  const leaveLoop = useCallback(() => {
    if (deck.place.loop) {
      deck.send({ type: 'loop', loop: null });
    }
  }, [deck]);
  const { sourceRevision } = clip;
  /** The version of the video that the loop was made for. */
  const loopIsOf = useRef(sourceRevision);
  // Edited in Photos meanwhile, or read again without a finish. The next player still goes on from the old place, so
  // this looks again once that one is ready.
  useEffect(() => {
    if (!finish || loopIsOf.current !== sourceRevision) {
      leaveLoop();
    }
  }, [finish, sourceRevision, leaveLoop, ready]);
  const drag = useCallback(() => {
    leaveLoop();
    grab();
  }, [leaveLoop, grab]);
  // A screen reader moves the line without a finger on it.
  const seek = useCallback(
    (to: number) => {
      leaveLoop();
      deck.seek(to);
    },
    [leaveLoop, deck],
  );
  const replay = () => {
    loopIsOf.current = sourceRevision;
    deck.send({ type: 'loop', loop: finish });
    deck.seek(finish?.[0] ?? 0);
    deck.playOn();
  };
  const isPaused = view.phase === 'paused';
  // The check of the other videos needs the same part of the phone, so it waits while this one plays.
  const isPlaying = !!live && !isPaused && !isCovered;
  const plays = useRef(isPlaying);
  plays.current = isPlaying;
  useEffect(() => endingScan.guard(() => plays.current), []);
  useEffect(() => {
    if (!isPlaying) {
      endingScan.freeForImport();
    }
  }, [isPlaying]);
  const box = { left: 0, top: 0, ...room };
  const frame = room.width > 0 && size ? fitInside(box, size.width / size.height) : box;
  const wait = live?.playback.ready && !live.isLoading ? null : 'loading';
  const says = watchable ? wait : notice;
  return (
    <View style={styles.fill}>
      <PostHogMaskView style={styles.fill} onLayout={measure} testID="check-player">
        <View style={[styles.frame, frame]}>
          {watchable && player !== null ? (
            <WatchPlayer
              key={player}
              watchable={watchable}
              isActive={!isCovered}
              limits={LIMITS}
              onNews={quiet}
              isSoundOn={false}
              place={place}
              finger={finger}
              look={NOBODY}
              onLive={setLive}
              onLost={reopen}
            />
          ) : null}
          {still && !live?.isShown ? <Image {...still} style={styles.over} contentFit="contain" /> : null}
          <Pressable
            style={styles.over}
            onPress={() => deck.toggle()}
            disabled={!ready}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={isPaused ? t('compare.play') : t('compare.pause')}
          />
          {says ? <StageSays notice={says} isDim={!!still} /> : null}
          {ready ? (
            <View style={styles.line}>
              <PageScrubber
                playhead={playhead}
                total={timeline.total}
                elapsed={view.elapsed}
                loop={view.loop}
                look={touch === 'drag' ? 'held' : 'big'}
                hasTimes={false}
                lineAt={SCRUBBER - LINE_ABOVE}
                disabled={isCovered}
                onGrab={drag}
                onSeek={seek}
                onRelease={release}
                onCutOff={cutOff}
                accessibilityLabel={t('compare.position')}
              />
            </View>
          ) : null}
        </View>
      </PostHogMaskView>
      {finish && !notice ? <ReplayFinish onPress={replay} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  frame: { position: 'absolute', overflow: 'hidden', borderRadius: borderRadius.lg, borderCurve: 'continuous' },
  over: { ...StyleSheet.absoluteFill },
  line: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
