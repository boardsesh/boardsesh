import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { buildTimeline, GHOST_AT_REST, type LinedUpMove } from '@boardsesh/video-compare';
import { VideoCutError } from '../../../modules/video-cut/src';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import type { ComponentStory, StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import { CENTRED_CROP, type Comparison } from '../../lib/video-compare/comparison';
import { AlwaysDark } from '../../providers/theme-provider';
import { SegmentedControl } from '../SegmentedControl';
import { storyColors } from '../story-player/story-palette';
import { climbLine } from './climb-line';
import { compareStyles } from './compare-styles';
import { ShareMenu } from './CompareShareButton';
import type { ShownPair } from './CompareTogether';
import { CompareTopBar } from './CompareTopBar';
import { MARK } from './export-plan';
import { phoneTools, type ShareTools } from './make-shared-video';
import { Mark } from './ShareArt';
import { SharingPage } from './SharingPage';
import { STAGE_GAP } from './stage-layout';
import { useShareComparison, type ShareDestination } from './use-share-comparison';

// Sharing a comparison (3.0), with a phone that only acts as if it makes the video, so it works on any build.
// A spray wall photo stands in for the footage.

type Ending = 'done' | 'failed' | 'never';

const noop = () => {};
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const VIDEO = { file: '', seconds: 24, width: 1080, height: 1920, bytes: null, flipped: false, crop: CENTRED_CROP };
const MOVES: LinedUpMove[] = [
  { id: 'start', at: { a: 2, b: 4 }, ghost: GHOST_AT_REST },
  { id: 'crux', at: { a: 9, b: 13 }, ghost: GHOST_AT_REST },
];
const PAIR: Comparison = {
  version: 1,
  id: 'story',
  owner: 'story',
  other: { kind: 'try' },
  climb: { boardName: 'kilter', uuid: 'story', name: 'Left Hand First', difficulty: '6c/V5', angle: 40 },
  mode: 'split',
  videos: { a: VIDEO, b: VIDEO },
  moves: MOVES,
  savedAt: 0,
};
const ADA = { kind: 'climber', name: 'Ada', reel: null, video: 'story' } as const;
const BY = { handle: 'lefthandfirst', name: 'Kim' };
const SOURCES = { a: 'file:///story/a.mp4', b: 'file:///story/b.mp4' };

const fakeTools = (ending: Ending): ShareTools => ({
  ...phoneTools,
  canSaveVideo: () => true,
  composePair: async ({ width, height, seconds }, options) => {
    const { onProgress, signal } = options ?? {};
    const last = ending === 'done' ? 100 : 62;
    for (let percent = 0; percent <= last; percent += 2) {
      if (signal?.aborted) {
        throw new VideoCutError('ERR_CANCELLED', 'Stopped in the story');
      }
      onProgress?.(percent / 100);
      await pause(40);
    }
    if (ending === 'never') {
      await new Promise((_, stop) => signal?.addEventListener('abort', stop));
    }
    if (ending === 'failed') {
      throw new VideoCutError('ERR_CUT', 'Failed in the story');
    }
    return { uri: SOURCES.a, seconds, width, height, bytes: 1 };
  },
  kept: () => null,
  sizeOf: () => 1,
  keep: (_id, _look, uri) => uri,
  saveVideo: async () => 'saved',
  openReel: async () => 'unavailable',
  openShareSheet: async () => {},
});

type ShareProps = StoryRenderControls & {
  ending?: Ending;
  mode?: Comparison['mode'];
  isTheirs?: boolean;
  /** Tapped by itself. */
  starts?: ShareDestination;
};

function Share({ ending = 'done', mode = 'split', isTheirs = false, starts, onReady, onError }: ShareProps) {
  const { t } = useTranslation('video');
  const { top } = useSafeAreaInsets();
  const photos = useStoryPhotos(onError);
  const [tools] = useState(() => fakeTools(ending));
  const [timeline] = useState(() => buildTimeline({ seconds: { a: VIDEO.seconds, b: VIDEO.seconds }, moves: MOVES }));
  const shown = useRef<ShownPair | null>(null);
  useEffect(() => {
    if (photos) {
      const stills = async () => ({ a: { uri: photos[1] }, b: { uri: photos[2] } });
      shown.current = { timeline, moves: MOVES, pause: noop, stills };
    }
  }, [photos, timeline]);
  const fade = useSharedValue(0.5);
  const comparison = useMemo(() => ({ ...PAIR, mode, other: isTheirs ? ADA : PAIR.other }), [mode, isTheirs]);
  const names = useMemo(
    () => (isTheirs ? { a: t('compare.you'), b: ADA.name } : { a: t('compare.firstTry'), b: t('compare.secondTry') }),
    [t, isTheirs],
  );
  const bar = {
    title: comparison.climb.name,
    subtitle: climbLine(comparison.climb, () => 'V5', t),
    onClose: noop,
  };
  const { making, percent, pick, onStanding, stop } = useShareComparison({
    comparison,
    sources: SOURCES,
    names,
    title: bar.title,
    subtitle: bar.subtitle,
    shown,
    fade,
    tools,
  });
  const share = useCallback((destination: ShareDestination) => void pick(destination, BY), [pick]);
  const hasStarted = useRef(false);
  useEffect(() => {
    if (starts && photos && !hasStarted.current) {
      hasStarted.current = true;
      share(starts);
    }
  }, [starts, photos, share]);
  const isMaking = making !== null;
  useEffect(() => {
    if (isMaking) {
      onReady();
    }
  }, [isMaking, onReady]);
  if (making) {
    return (
      <AlwaysDark>
        <SharingPage
          {...bar}
          comparison={comparison}
          making={making}
          percent={percent}
          onStanding={onStanding}
          onCancel={stop}
        />
      </AlwaysDark>
    );
  }
  if (!photos) {
    return null;
  }
  return (
    <AlwaysDark>
      <View style={[styles.page, { paddingTop: top }]}>
        <CompareTopBar
          {...bar}
          menu={[{ label: t('compare.pickOthers'), onSelect: noop }]}
          share={<ShareMenu canSave hasReels onPick={share} />}
        />
        <View style={compareStyles.choice}>
          <SegmentedControl
            options={[
              { key: 'split', label: t('compare.split') },
              { key: 'ghost', label: t('compare.ghost') },
            ]}
            selectedKey={mode}
            onSelect={noop}
            accessibilityLabel={t('compare.layout')}
          />
        </View>
        <View style={styles.stage}>
          <View style={styles.half}>
            <StoryFootage photos={photos} shot={1} onDisplay={onReady} onError={onError} />
          </View>
          <View style={styles.half}>
            <StoryFootage photos={photos} shot={4} />
          </View>
        </View>
      </View>
    </AlwaysDark>
  );
}

/** The mark over the footage that hides it best. Drawn at twice its size. */
function MarkOnFootage({ onReady }: StoryRenderControls) {
  useEffect(onReady, [onReady]);
  return (
    <View style={styles.marks}>
      {['#FFFFFF', '#8A8A8A', '#000000'].map((backgroundColor) => (
        <View key={backgroundColor} style={[styles.footage, { backgroundColor }]}>
          <View style={styles.mark}>
            <Mark handle="lefthandfirst" />
          </View>
        </View>
      ))}
    </View>
  );
}

const share = (name: string, props: Omit<ShareProps, 'onReady' | 'onError'> = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  readiness: 'explicit',
  render: (controls) => <Share {...controls} {...props} />,
});

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  stage: { flex: 1, flexDirection: 'row', gap: STAGE_GAP },
  half: { flex: 1 },
  marks: { flex: 1 },
  footage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  mark: { width: MARK.width / 2, height: MARK.withHandle / 2, transform: [{ scale: 2 }] },
});

const stories: StoryModule = {
  title: 'Compare / Share',
  stories: {
    own: share('Two of your own: tap Share'),
    theirs: share('With somebody else in it: tap Share', { isTheirs: true }),
    making: share('Making the video', { ending: 'never', starts: 'photos' }),
    makingGhost: share('Making the video, Ghost', { ending: 'never', starts: 'photos', mode: 'ghost' }),
    failed: share('It fails', { ending: 'failed', starts: 'photos' }),
    done: share('Saved to Photos', { starts: 'photos' }),
    mark: {
      name: 'The mark on white, grey and black',
      layout: 'fullscreen',
      readiness: 'explicit',
      render: (controls) => <MarkOnFootage {...controls} />,
    },
  },
};
export default stories;
