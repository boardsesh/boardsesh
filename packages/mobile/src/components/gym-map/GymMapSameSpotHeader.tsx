import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { GYM_FINDER_COPY, copy as copyRef } from '@boardsesh/gym-finder';
import { Text } from '../Text';
import { ChromeIconButton } from '../ChromeIconButton';
import { spacing } from '../../theme/tokens';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';

/**
 * A title above the rows while the panel lists something other than the
 * area's gyms, with ✕ back to them: a same-spot cluster, or every listing for
 * a search.
 */
export const GymMapListHeader = memo(function GymMapListHeader({
  title,
  copy,
  onClose,
  testID,
}: {
  title: string;
  copy: GymFinderCopy;
  onClose: () => void;
  testID: string;
}) {
  return (
    <View style={styles.header} testID={testID}>
      <Text variant="headline" accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <ChromeIconButton
        icon="close"
        appearance="filled"
        onPress={onClose}
        accessibilityLabel={copy.render(copyRef(GYM_FINDER_COPY.card.close))}
        testID={`${testID}-close`}
      />
    </View>
  );
});

/**
 * Above the rows while the panel lists a tapped cluster whose gyms share one
 * spot ("3 gyms share this spot"). No zoom can separate them, so the list is
 * the only way to tell them apart; ✕ goes back to the gyms in the area.
 */
export const GymMapSameSpotHeader = memo(function GymMapSameSpotHeader({
  count,
  copy,
  onClose,
}: {
  count: number;
  copy: GymFinderCopy;
  onClose: () => void;
}) {
  return (
    <GymMapListHeader
      title={copy.render(copyRef(GYM_FINDER_COPY.state.sameSpot, { count }))}
      copy={copy}
      onClose={onClose}
      testID="gym-map-same-spot"
    />
  );
});

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[2],
  },
  title: {
    flex: 1,
  },
});
