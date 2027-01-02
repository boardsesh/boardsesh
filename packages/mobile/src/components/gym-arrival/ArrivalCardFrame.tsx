import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';

/** The room around the card, as the sections under it on Home and the list's own shelves have it. */
export function ArrivalCardFrame({ place, children }: { place: 'home' | 'climbs'; children: ReactNode }) {
  return <View style={place === 'home' ? styles.home : styles.climbs}>{children}</View>;
}

const styles = StyleSheet.create({
  home: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[3],
  },
  climbs: {
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
  },
});
