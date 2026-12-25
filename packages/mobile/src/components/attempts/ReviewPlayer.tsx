import { PostHogMaskView } from 'posthog-react-native';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, StyleSheet, View } from 'react-native';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { hapticSelection } from '../../lib/haptics';
import { borderRadius, spacing } from '../../theme/tokens';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import type { Opening } from '../video-compare/compare-deck';
import { CompareNotice } from '../video-compare/CompareNotice';
import { CompareScrubber } from '../video-compare/CompareScrubber';
import { CompareText } from '../video-compare/CompareText';
import { PlainVideo } from '../video-compare/PlainVideo';
import { TransportButton } from '../video-compare/TransportButton';
import { useOnePlayer } from '../video-compare/use-one-player';

type Props = {
  archive: Archive;
  clip: ReviewClip;
  active: boolean;
  initialTime: number;
  onTime: (seconds: number) => void;
  autoPlay: boolean;
};

const NO_MOVES = [] as const;
const SPEEDS = [1, 0.5, 0.25] as const;

/** A fresh decoder per recording. Review never asks a provider to fetch a missing file. */
export function ReviewPlayer(props: Props) {
  const { archive, clip } = props;
  const source = archive.current() ? archive.uri(clip.id) : null;
  const { t } = useTranslation('video');
  return (
    <View style={styles.player}>
      {source ? (
        <ReviewSource key={archive.key + clip.id} {...props} source={source} />
      ) : (
        <CompareNotice failed loading={t('compare.loadingOne')} />
      )}
    </View>
  );
}

type LocalRecording = Props & { source: string };

// A low-memory phone can reclaim the decoder in the background. Reopen paused on the same frame.
function ReviewSource(props: LocalRecording) {
  const [{ opening, version }, setPlayer] = useState(() => ({
    opening: { at: Math.min(props.clip.durationMs / 1000, Math.max(0, props.initialTime)), rate: 1 },
    version: 0,
  }));
  const recover = useCallback((place: Opening) => {
    setPlayer((previous) => ({ opening: place, version: previous.version + 1 }));
  }, []);
  return (
    <Recording
      {...props}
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
  autoPlay,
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
    resumeAfterScrub.current = deck.expects('a');
    deck.pause();
  }, [deck]);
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
  const nextRate = SPEEDS[(SPEEDS.findIndex((rate) => rate === view.rate) + 1) % SPEEDS.length];
  return (
    <>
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
      <View style={styles.controls}>
        <TransportButton
          icon={playing ? 'pause.fill' : playIcon}
          label={playing ? t('compare.pause') : playLabel}
          target={48}
          disabled={!available}
          onPress={toggle}
        />
        <View style={styles.track}>
          {available ? (
            <CompareScrubber
              playhead={playhead}
              total={timeline.total}
              dots={timeline.dots}
              loop={null}
              elapsed={view.elapsed}
              onGrab={grab}
              onSeek={deck.seek}
              onRelease={release}
              accessibilityLabel={t('compare.position')}
            />
          ) : null}
        </View>
        <PressableSurface
          accessibilityRole="button"
          accessibilityLabel={t('compare.speed')}
          accessibilityValue={{ text: t('compare.speedValue', { rate: view.rate }) }}
          disabled={!available}
          feedback="opacity"
          style={styles.speed}
          onPress={() => {
            hapticSelection();
            deck.setRate(nextRate);
          }}
        >
          <CompareText variant="subheadline" numeric emphasized color={storyColors.label}>
            {t('compare.speedValue', { rate: view.rate })}
          </CompareText>
        </PressableSurface>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  player: { flex: 1, minHeight: 190, backgroundColor: storyColors.ground },
  video: { flex: 1, overflow: 'hidden', borderRadius: borderRadius.lg },
  controls: { minHeight: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing[2] },
  track: { flex: 1 },
  speed: {
    minWidth: 64,
    minHeight: 48,
    paddingHorizontal: spacing[2],
    borderRadius: borderRadius.full,
    backgroundColor: storyColors.chromeFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
