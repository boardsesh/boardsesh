import { PostHogMaskView } from 'posthog-react-native';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { useAttemptVideo } from '../../lib/attempts/use-attempt-video';
import { borderRadius, spacing } from '../../theme/tokens';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import type { Opening } from '../video-compare/compare-deck';
import { CompareNotice } from '../video-compare/CompareNotice';
import { CompareScrubber } from '../video-compare/CompareScrubber';
import { SpeedButton } from '../video-compare/SpeedButton';
import { PlainVideo } from '../video-compare/PlainVideo';
import { Icon } from '../Icon';
import { TransportButton } from '../video-compare/TransportButton';
import { useOnePlayer } from '../video-compare/use-one-player';
import { CantPlay } from './CantPlay';
import { FromCloud, InCloud } from './FromCloud';
import { useMayFetch } from './use-may-fetch';

type Props = {
  archive: Archive;
  clip: ReviewClip;
  active: boolean;
  initialTime: number;
  endingLoop?: readonly [number, number];
  trimmed?: boolean;
  onTime: (seconds: number) => void;
  /** Read the decoder at the instant of a manual split, even during playback. */
  onControl?: (control?: { pauseAt: () => number }) => void;
  /** Scrubbing may leave a short cue but must stay inside the part being selected. */
  turnRange?: readonly [number, number];
  autoPlay: boolean;
  vertical?: boolean;
  onRemove?: () => void;
};

const NO_MOVES = [] as const;

/** A fresh decoder per recording. Review never fetches a video that isn't on the phone before the climber asks. */
export function ReviewPlayer({ rail, ...props }: Props & { rail?: ReactNode }) {
  const { archive, clip } = props;
  const source = archive.current() ? archive.uri(clip.id) : null;
  const { t } = useTranslation('video');
  return (
    <View style={styles.player}>
      {source ? (
        <ReviewSource key={archive.key + clip.id + (props.trimmed ? ':trim' : '')} {...props} source={source} />
      ) : null}
      {!source && clip.link ? (
        <LinkedSource key={[archive.key, clip.id, clip.version, clip.sourceRevision].join(':')} {...props} />
      ) : null}
      {!source && !clip.link ? (
        <View style={[styles.frame, props.vertical && styles.withRail]}>
          <CompareNotice failed loading={t('compare.loadingOne')} />
        </View>
      ) : null}
      {rail ? <View style={styles.rail}>{rail}</View> : null}
    </View>
  );
}

/** One that stays in the climber's own photos. It is open for as long as it is on screen. */
function LinkedSource(props: Props) {
  const { archive, clip, vertical, onRemove } = props;
  const { t } = useTranslation('video');
  const mayFetch = useMayFetch();
  const { video, fetch, stop } = useAttemptVideo(archive, clip.id);
  if (video.state === 'open') {
    return <ReviewSource key={props.trimmed ? 'trim' : 'original'} {...props} source={video.uri} />;
  }
  const content = () => {
    if (video.state === 'opening' && video.fraction !== null) {
      return <FromCloud fraction={video.fraction} stop={stop} color={storyColors.label} />;
    }
    if (video.state === 'failed' && (video.code === 'cloud' || video.code === 'offline')) {
      return (
        <InCloud
          fetch={() => void mayFetch().then((may) => may && fetch())}
          problem={video.code === 'offline' ? t('linked.offline') : null}
          color={storyColors.label}
        />
      );
    }
    return video.state === 'failed' ? (
      <CantPlay archive={archive} attempt={clip} code={video.code} again={stop} onRemove={onRemove} />
    ) : (
      <CompareNotice failed={false} loading={t('compare.loadingOne')} />
    );
  };
  return <View style={[styles.frame, vertical && styles.withRail]}>{content()}</View>;
}

type LocalRecording = Props & { source: string };

// A low-memory phone can reclaim the decoder in the background. Reopen paused on the same frame.
function ReviewSource(props: LocalRecording) {
  const [endingLoop] = useState(props.endingLoop);
  const [{ opening, version }, setPlayer] = useState<{ opening: Opening; version: number }>(() => ({
    opening:
      props.endingLoop && props.initialTime === 0
        ? { at: props.endingLoop[0], rate: 1, loop: props.endingLoop }
        : { at: Math.min(props.clip.durationMs / 1000, Math.max(0, props.initialTime)), rate: 1 },
    version: 0,
  }));
  const recover = useCallback((place: Opening) => {
    setPlayer((previous) => ({ opening: place, version: previous.version + 1 }));
  }, []);
  return (
    <Recording
      {...props}
      endingLoop={endingLoop}
      key={version}
      autoPlay={version === 0 && props.autoPlay}
      opening={opening}
      recover={recover}
    />
  );
}

function Recording({
  archive,
  clip,
  active,
  onTime,
  onControl,
  turnRange,
  autoPlay,
  endingLoop,
  vertical,
  source,
  opening,
  recover,
}: LocalRecording & {
  opening: Opening;
  recover: (place: Opening) => void;
}) {
  const { t } = useTranslation('video');
  const seconds = clip.durationMs / 1000;
  // The same muted, music-friendly playback, seeking and app-background handling as Compare tries.
  const { player, deck, ready, failed, lost, playhead, timeline, view } = useOnePlayer(
    'a',
    source,
    { a: seconds, b: 0 },
    NO_MOVES,
    opening,
  );
  useEffect(() => {
    if (lost && archive.current()) {
      recover(lost);
    }
  }, [archive, lost, recover]);
  const playable = ready && !failed && !lost;
  const available = active && playable;
  useLayoutEffect(() => {
    if (!onControl || !available) {
      return;
    }
    const pauseAt = () => {
      deck.pause();
      return deck.playhead;
    };
    onControl({ pauseAt });
    return () => onControl(undefined);
  }, [onControl, available, deck]);
  const firstPlay = useRef(true);
  const resumeAfterScrub = useRef(false);
  const remember = useRef(onTime);
  useLayoutEffect(() => {
    remember.current = onTime;
  }, [onTime]);
  // Preserve the exact frame before the deck is disposed. Avoid a parent render per decoded frame.
  const savePosition = useCallback(() => {
    if (archive.current() && deck.listens) {
      remember.current(deck.playhead);
    }
  }, [archive, deck]);
  useLayoutEffect(() => savePosition, [savePosition]);
  useEffect(savePosition, [savePosition, view.elapsed, view.phase]);

  useEffect(() => {
    if (!available) {
      resumeAfterScrub.current = false;
      deck.pause();
      return;
    }
    if (firstPlay.current) {
      firstPlay.current = false;
      if (autoPlay && archive.current() && AppState.currentState === 'active') {
        deck.playOn();
      }
    }
  }, [archive, available, autoPlay, deck]);

  const grab = useCallback(() => {
    if (endingLoop && view.loop) {
      deck.send({ type: 'loop', loop: turnRange ?? null });
    }
    resumeAfterScrub.current = deck.expects('a');
    deck.pause();
  }, [deck, endingLoop, turnRange, view.loop]);
  const release = useCallback(() => {
    savePosition();
    if (resumeAfterScrub.current && archive.current() && AppState.currentState === 'active') {
      deck.playOn();
    }
    resumeAfterScrub.current = false;
  }, [archive, deck, savePosition]);

  const toggle = () => {
    if (available && archive.current()) {
      deck.toggle();
    }
  };
  const playing = view.phase === 'running';
  const ended = view.phase === 'ended';
  const playIcon = ended ? 'refresh' : 'play.fill';
  const playLabel = ended ? t('compare.playAgain') : t('compare.play');
  return (
    <>
      <FilmFrame clip={clip} vertical={vertical}>
        <PostHogMaskView style={styles.video}>
          <PressableSurface
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            feedback="none"
            style={styles.video}
            disabled={!available}
            onPress={toggle}
          >
            <PlainVideo player={player} />
          </PressableSurface>
          {!playable ? <CompareNotice failed={failed} loading={t('compare.loadingOne')} /> : null}
        </PostHogMaskView>
      </FilmFrame>
      <View style={styles.controls}>
        <PressableSurface
          style={styles.play}
          accessibilityRole="button"
          accessibilityLabel={playing ? t('compare.pause') : playLabel}
          disabled={!available}
          onPress={toggle}
        >
          <Icon name={playing ? 'pause.fill' : playIcon} size={20} weight="semibold" color={storyColors.ground} />
        </PressableSurface>
        <View style={styles.track}>
          {available ? (
            <CompareScrubber
              playhead={playhead}
              total={timeline.total}
              dots={timeline.dots}
              loop={view.loop}
              elapsed={view.elapsed}
              onGrab={grab}
              onSeek={deck.seek}
              onRelease={release}
              accessibilityLabel={t('compare.position')}
            />
          ) : null}
        </View>
        {endingLoop && !turnRange ? (
          <TransportButton
            icon="repeat"
            label={t('compare.loop')}
            selected={!!view.loop}
            disabled={!available}
            target={44}
            onPress={() => {
              deck.send({ type: 'loop', loop: view.loop ? null : endingLoop });
              if (!view.loop) {
                deck.seek(endingLoop[0]);
              }
            }}
          />
        ) : null}
        <SpeedButton plain rate={view.rate} disabled={!available} onRate={deck.setRate} />
      </View>
    </>
  );
}

// Clip the corners of the movie itself, not the empty space around it. Keep
// every hold visible when a portrait recording and a wide one alternate.
export function fitFilm(width: number, height: number, ratio: number) {
  const shownWidth = Math.min(width, height * ratio);
  return { width: shownWidth, height: shownWidth / ratio };
}

function FilmFrame({ clip, vertical, children }: { clip: ReviewClip; vertical?: boolean; children: ReactNode }) {
  const [space, setSpace] = useState<{ width: number; height: number }>();
  const measure = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    setSpace((previous) => (previous?.width === layout.width && previous.height === layout.height ? previous : layout));
  }, []);
  return (
    <View style={[styles.frame, vertical && styles.withRail]} onLayout={measure}>
      <View
        style={[
          styles.film,
          space ? fitFilm(space.width, space.height, clip.width / clip.height) : StyleSheet.absoluteFill,
        ]}
      >
        {children}
      </View>
    </View>
  );
}

const transportHeight = 64;
const styles = StyleSheet.create({
  player: { flex: 1, minHeight: 240 },
  film: {
    borderRadius: borderRadius.xl,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: storyColors.ground,
  },
  frame: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  withRail: { marginRight: spacing[16] + spacing[3] },
  rail: { position: 'absolute', right: 0, top: 0, bottom: transportHeight, width: spacing[16] },
  play: {
    width: 48,
    height: 48,
    borderRadius: borderRadius.full,
    backgroundColor: storyColors.progress,
    alignItems: 'center',
    justifyContent: 'center',
  },
  video: { flex: 1, overflow: 'hidden', borderRadius: borderRadius.lg },
  controls: { minHeight: transportHeight, flexDirection: 'row', alignItems: 'center', paddingTop: spacing[2] },
  track: { flex: 1 },
});
