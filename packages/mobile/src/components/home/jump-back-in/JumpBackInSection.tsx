import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../../theme/tokens';
import { HomeBoardCard, type HomeBoardCardProps } from './HomeBoardCard';
import { HomeImportHero } from './HomeImportHero';

/**
 * Jump back in, top to bottom: the board card, then the import card while a
 * video import waits, then the quick tiles (#9611; still to come). The board
 * card stays first: nothing sits above the way to climbing. No shelf title, as
 * the card says itself where you are.
 */
export const JumpBackInSection = memo(function JumpBackInSection({ crewIsAsked }: HomeBoardCardProps) {
  return (
    <JumpBackInColumn>
      <HomeBoardCard crewIsAsked={crewIsAsked} />
      <HomeImportHero />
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
    gap: spacing[5],
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[5],
  },
});
