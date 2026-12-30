import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../../theme/tokens';
import { SHELF_SECTION_GAP } from '../../ShelfHeader';
import { HomeBoardCard, type HomeBoardCardProps } from './HomeBoardCard';
import { HomeImportHero } from './HomeImportHero';
import { HomeQuickTiles } from './HomeQuickTiles';

/**
 * Jump back in, top to bottom: the board card, then the import card while a
 * video import waits, then the quick tiles (#9611). The board card stays first:
 * nothing sits above the way to climbing. No shelf title, as the card says
 * itself where you are.
 */
export const JumpBackInSection = memo(function JumpBackInSection({
  crewIsAsked,
  projectsShow,
}: HomeBoardCardProps & {
  /** Back to your projects is on Home too. */
  projectsShow: boolean;
}) {
  return (
    <JumpBackInColumn>
      <HomeBoardCard crewIsAsked={crewIsAsked} />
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
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingBottom: SHELF_SECTION_GAP,
  },
});
