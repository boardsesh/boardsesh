import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { readableColumnStyle } from '../ReadableColumn';

// A virtualized list of people that looks like one card of a native grouped form.

/** The card behind every row: the colour a native grouped form draws its rows on. */
export function PeopleCardEdge({ edge }: { edge: 'top' | 'bottom' }) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.gutter}>
      <View
        style={[
          readableColumnStyle,
          edge === 'top' ? styles.cardTop : styles.cardBottom,
          { backgroundColor: systemColors.secondaryGroupedBackground },
        ]}
      />
    </View>
  );
}

export function PeopleCardRow({ children }: { children: ReactNode }) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.gutter}>
      <View style={[readableColumnStyle, { backgroundColor: systemColors.secondaryGroupedBackground }]}>
        {children}
      </View>
    </View>
  );
}

export function PeopleCardSeparator() {
  const { systemColors } = useTheme();
  return (
    <PeopleCardRow>
      <View style={[styles.separator, { backgroundColor: systemColors.separator }]} />
    </PeopleCardRow>
  );
}

const styles = StyleSheet.create({
  gutter: { paddingHorizontal: spacing[4] },
  cardTop: {
    height: borderRadius.lg,
    borderTopLeftRadius: borderRadius.lg,
    borderTopRightRadius: borderRadius.lg,
    borderCurve: 'continuous',
  },
  cardBottom: {
    height: borderRadius.lg,
    borderBottomLeftRadius: borderRadius.lg,
    borderBottomRightRadius: borderRadius.lg,
    borderCurve: 'continuous',
  },
  separator: { height: StyleSheet.hairlineWidth, marginStart: spacing[4] },
});

/** The page around the card. */
export const peoplePage = StyleSheet.create({
  page: { flex: 1 },
  centered: { alignItems: 'center', justifyContent: 'center' },
  message: { ...readableColumnStyle, paddingHorizontal: spacing[4], paddingTop: spacing[6], textAlign: 'center' },
  notice: { ...readableColumnStyle, paddingHorizontal: spacing[4], paddingBottom: spacing[2] },
  footer: { ...readableColumnStyle, paddingHorizontal: spacing[8], paddingTop: spacing[2] },
});
