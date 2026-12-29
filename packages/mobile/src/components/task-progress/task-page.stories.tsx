import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Image } from 'expo-image';
import type { TaskRecord } from '@boardsesh/long-tasks';
import { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StoryFootage } from '../../dev/stories/StoryFootage';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import { useTheme } from '../../providers/theme-provider';
import { overlays, spacing } from '../../theme/tokens';
import { SCAN_BAND_HEIGHT, SprayScanBand } from '../outline-editor/SprayScanBand';
import { SheetTopBar } from '../SheetTopBar';
import { storyTask, storyWords } from '../../dev/fixtures/task-progress-records';
import { TaskPageView } from './TaskPageView';

const noop = () => {};

type Kind = 'posting' | 'compare' | 'spray' | 'phase';

const PAGES: Record<Kind, { title: string; stop: string; record: TaskRecord }> = {
  posting: {
    title: 'Posting',
    stop: 'Stop posting',
    record: storyTask('posting', 'Posting 3 videos', {
      progress: { type: 'units', done: 2, total: 3, unit: 'videos' },
    }),
  },
  compare: {
    title: 'Compare',
    stop: 'Stop export',
    record: storyTask('compare', 'Making your video', {
      kind: 'compare-export',
      progress: { type: 'fraction', fraction: 0.64 },
      tier: { is: 'needs-app-open' },
    }),
  },
  phase: {
    title: 'Import',
    stop: 'Stop import',
    // The headline stays; the line under it says which step this is.
    record: storyTask('phase', 'Importing 12 videos', {
      kind: 'video-import',
      progress: {
        type: 'phases',
        phases: [
          { id: 'copy', weight: 1, words: storyWords('Copying videos') },
          { id: 'sends', weight: 2, words: storyWords('Checking for sends') },
        ],
        current: 1,
        phaseFraction: 0.4,
      },
      tier: { is: 'needs-app-open' },
    }),
  },
  spray: {
    title: 'New wall',
    stop: 'Stop check',
    // Still in line: no track, since there is no work to show yet.
    record: storyTask('spray', 'Finding holds', {
      kind: 'spray-detection',
      state: { is: 'waiting', reason: 'ahead-in-line', ahead: 3 },
    }),
  },
};

/** The spray step's hero: the wall photo, dimmed, with its scan band. */
function ScanHero({ uri, onDisplay, onError }: { uri: string; onDisplay: () => void; onError: (e: unknown) => void }) {
  const [height, setHeight] = useState(0);
  const progress = useSharedValue(0);
  const handleLayout = useCallback((event: LayoutChangeEvent) => setHeight(event.nativeEvent.layout.height), []);
  useEffect(() => {
    progress.value = withRepeat(withTiming(1, { duration: 1800, easing: Easing.linear }), -1, false);
  }, [progress]);
  const travel = height + SCAN_BAND_HEIGHT;
  const bandStyle = useAnimatedStyle(
    () => ({ transform: [{ translateY: progress.value * travel - SCAN_BAND_HEIGHT }] }),
    [travel],
  );
  return (
    <View style={styles.fill} onLayout={handleLayout}>
      <Image
        source={{ uri }}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        onDisplay={onDisplay}
        onError={({ error }) => onError(new Error(error))}
      />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: overlays.photoDimScan }]} />
      <SprayScanBand style={bandStyle} />
    </View>
  );
}

function Page({ kind, onReady, onError }: StoryRenderControls & { kind: Kind }) {
  const photos = useStoryPhotos(onError);
  const insets = useSafeAreaInsets();
  const { systemColors } = useTheme();
  if (!photos) {
    return null;
  }
  const { title, stop, record } = PAGES[kind];
  const resolveHero = (): ReactNode => {
    if (kind === 'spray') {
      return <ScanHero uri={photos[0]} onDisplay={onReady} onError={onError} />;
    }
    if (kind === 'compare') {
      return (
        <View style={[styles.fill, styles.split]}>
          <View style={styles.half}>
            <StoryFootage photos={photos} shot={1} onError={onError} />
          </View>
          <View style={styles.half}>
            <StoryFootage photos={photos} shot={4} onDisplay={onReady} onError={onError} />
          </View>
        </View>
      );
    }
    return (
      <View style={styles.fill}>
        <StoryFootage photos={photos} shot={0} onDisplay={onReady} onError={onError} />
      </View>
    );
  };
  return (
    <View style={[styles.fill, { paddingTop: insets.top, backgroundColor: systemColors.background }]}>
      <SheetTopBar
        title={title}
        leading={{ kind: 'close', onPress: noop }}
        trailing={{ kind: 'forward', label: stop, onPress: noop }}
      />
      <TaskPageView record={record} hero={resolveHero()} />
    </View>
  );
}

const story = (name: string, kind: Kind) => ({
  name,
  layout: 'fullscreen' as const,
  readiness: 'explicit' as const,
  render: (controls: StoryRenderControls) => <Page {...controls} kind={kind} />,
});

const stories: StoryModule = {
  title: 'Task progress / Page',
  stories: {
    posting: story('Posting a video', 'posting'),
    compare: story('Compare export', 'compare'),
    phase: story('Import with a phase line', 'phase'),
    spray: story('Spray detection', 'spray'),
  },
};
export default stories;

const styles = StyleSheet.create({
  fill: { flex: 1, alignSelf: 'stretch' },
  split: { flexDirection: 'row', gap: spacing[1] / 2 },
  half: { flex: 1 },
});
