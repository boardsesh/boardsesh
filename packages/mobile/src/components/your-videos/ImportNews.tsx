import { useCallback } from 'react';
import { StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ImportJob } from '../../lib/attempts/import-job-state';
import { spacing } from '../../theme/tokens';
import { ImportStatus } from '../attempts/ImportStatus';
import { pageLayout } from '../video-player/page-layout';
import { ANSWERS_HEIGHT } from './use-sorting-parts';

/** The height until it is known how much there is to say. */
export const ONE_LINE = 48 + spacing[3];

type ImportNewsProps = { job: ImportJob; onStop: () => void; onHeight: (height: number) => void };

/**
 * How the import goes, with its Stop and Try again. It stands still above the answers while the pages move, and
 * they leave room for it, so it is never over the footage.
 */
export function ImportNews({ job, onStop, onHeight }: ImportNewsProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { under } = pageLayout({ width, height }, insets, null, false);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => onHeight(nativeEvent.layout.height), [onHeight]);
  return (
    <View
      style={[styles.news, { left: under.left, width: under.width, bottom: under.bottom + ANSWERS_HEIGHT }]}
      onLayout={measure}
      testID="sorting-import"
    >
      <ImportStatus job={job} onStop={onStop} isBrief />
    </View>
  );
}

const styles = StyleSheet.create({
  // The time under the line goes into the air above it.
  news: { position: 'absolute', paddingTop: spacing[3], pointerEvents: 'box-none' },
});
