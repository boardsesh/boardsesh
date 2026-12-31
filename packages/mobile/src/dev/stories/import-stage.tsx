import { useEffect, useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ReadableColumn } from '../../components/ReadableColumn';
import { storyColors as colors } from '../../components/story-player/story-palette';
import type { Archive } from '../../lib/attempts/use-archive';
import { AlwaysDark } from '../../providers/theme-provider';
import { storyArchive } from '../fixtures/import-run';
import type { StoryRenderControls } from './types';
import { useStoryPhotos } from './use-story-photos';

/** The board art has no callback here, so give it time to paint. */
const SETTLE_MS = 2500;

/** A spray wall photo stands in for each video. */
export type Scene = { archive: Archive; photos: readonly string[] };

function Stage({
  controls,
  isWide = false,
  children,
}: {
  controls: StoryRenderControls;
  /** The video goes beside its question by itself. */
  isWide?: boolean;
  children: (scene: Scene) => ReactNode;
}) {
  const { onReady, onError } = controls;
  const photos = useStoryPhotos(onError);
  const { top } = useSafeAreaInsets();
  const scene = useMemo(() => photos && { photos, archive: storyArchive(photos) }, [photos]);
  useEffect(() => {
    if (!scene) {
      return undefined;
    }
    const timer = setTimeout(onReady, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [scene, onReady]);
  if (!scene) {
    return null;
  }
  const page = children(scene);
  return (
    <AlwaysDark>
      <View style={[styles.stage, { paddingTop: top }]}>
        {isWide ? page : <ReadableColumn style={styles.fill}>{page}</ReadableColumn>}
      </View>
    </AlwaysDark>
  );
}

/** A state of the import on the cover that it has in the app. */
export const onStage = (name: string, render: (scene: Scene) => ReactNode, isWide = false) => ({
  name,
  layout: 'fullscreen' as const,
  readiness: 'explicit' as const,
  render: (controls: StoryRenderControls) => (
    <Stage controls={controls} isWide={isWide}>
      {render}
    </Stage>
  ),
});

const styles = StyleSheet.create({
  stage: { flex: 1, backgroundColor: colors.ground },
  fill: { flex: 1 },
});
