import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../../theme/tokens';
import { HomeWifiRow } from '../../gym-wifi/HomeWifiRow';
import { SHELF_SECTION_GAP } from '../../ShelfHeader';
import { HomeClimbTiles, type HomeClimbTilesProps } from './HomeClimbTiles';
import { HomeImportHero } from './HomeImportHero';
import { HomeQuickTiles } from './HomeQuickTiles';

/**
 * Jump back in, top to bottom: Climb and Session, then the Wi-Fi of the gym they
 * are at until they join or hide it, then the import card while a video import
 * waits, then the quick tiles (#9611), which read as one grid with the first two.
 * Climb stays first: nothing sits above the way to climbing. No shelf title, as
 * the bar says where you are.
 */
export const JumpBackInSection = memo(function JumpBackInSection({
  crewIsAsked,
  projectsShow,
}: HomeClimbTilesProps & {
  /** Back to your projects is on Home too. */
  projectsShow: boolean;
}) {
  return (
    <JumpBackInColumn>
      <HomeClimbTiles crewIsAsked={crewIsAsked} />
      <HomeWifiRow />
      <HomeImportHero />
      <HomeQuickTiles projectsShow={projectsShow} />
    </JumpBackInColumn>
  );
});

/** The section's column, for the live section and its stories. A child that draws nothing takes no room. */
export function JumpBackInColumn({ children }: { children: ReactNode }) {
  return (
    <View style={styles.section} testID="home-section-jump-back-in">
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    // The gap between two rows of tiles.
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    paddingBottom: SHELF_SECTION_GAP,
  },
});
