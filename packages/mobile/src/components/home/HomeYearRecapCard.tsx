import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { SHELF_SECTION_GAP } from '../ShelfHeader';
import { YearRecapPlayCard } from '../profile/YearRecapCard';
import type { HomeYearRecapNotice } from './use-home-year-recap-notice';

/**
 * The year recap in Home's notices: the Profile's year card itself ("Your 2026 on the wall", its
 * sends and days, Play your year, ✕), in Home's notice frame above the sections, never over a
 * climb. `useHomeYearRecapNotice` decides when it shows.
 */
export const HomeYearRecapCard = memo(function HomeYearRecapCard({
  year,
  sends,
  climbingDays,
  onPlay,
  onClose,
}: HomeYearRecapNotice) {
  return (
    <View style={styles.frame} testID="home-year-recap-card">
      <YearRecapPlayCard year={year} sends={sends} climbingDays={climbingDays} onPlay={onPlay} onDismiss={onClose} />
    </View>
  );
});

const styles = StyleSheet.create({
  // The card brings its own side margins; the gap under it matches the support card's.
  frame: { paddingBottom: SHELF_SECTION_GAP },
});
