import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../Text';
import { PressableSurface } from '../PressableSurface';
import { useTheme } from '../../providers/theme-provider';
import { applySectionCaption } from '../../theme/variants/variant-tokens';
import { sectionHeaderText } from '../section-header-text';
import { spacing } from '../../theme/tokens';

// The two text rows every gym list draws: a section title and a one-line
// notice. Shared by the gym map's panel (`GymListPanel`) and the add-a-board
// gym step (`GymStep`). Each reads its own colours, so a list's `renderItem`
// deps stay free of theme values.

/** A section title: footnote semibold on Liquid Glass, titleSmall on Material, as SectionHeader. */
export const GymListSectionHeader = memo(function GymListSectionHeader({ label }: { label: string }) {
  const { systemColors, m3, variant, sectionCaption } = useTheme();
  const caption = applySectionCaption(label, sectionCaption);
  const headerText = sectionHeaderText(variant, {
    secondaryLabel: systemColors.secondaryLabel,
    onSurfaceVariant: m3.onSurfaceVariant,
  });
  return (
    <Text
      variant={headerText.textVariant}
      color={headerText.color}
      style={[styles.sectionLabel, caption.style, { fontWeight: headerText.fontWeight }]}
    >
      {caption.text}
    </Text>
  );
});

/** A centred notice in place of rows: nothing found, offline, a failed lookup. */
export const GymListEmptyRow = memo(function GymListEmptyRow({ label }: { label: string }) {
  const { systemColors } = useTheme();
  return (
    <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.empty}>
      {label}
    </Text>
  );
});

/** A failed lookup with nothing on screen: what happened, what to do, and Try again. */
export const GymListErrorRow = memo(function GymListErrorRow({
  title,
  detail,
  retryLabel,
  onRetry,
}: {
  title: string;
  detail: string;
  retryLabel: string;
  onRetry: () => void;
}) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.error} accessibilityLiveRegion="polite" testID="gym-list-error">
      <Text variant="headline">{title}</Text>
      <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.errorDetail}>
        {detail}
      </Text>
      <PressableSurface onPress={onRetry} accessibilityRole="button" hitSlop={8} style={styles.retry}>
        <Text variant="subheadline" color={systemColors.accent}>
          {retryLabel}
        </Text>
      </PressableSurface>
    </View>
  );
});

const styles = StyleSheet.create({
  sectionLabel: {
    marginBottom: spacing[1],
    marginTop: spacing[2],
  },
  empty: {
    marginTop: spacing[4],
    textAlign: 'center',
  },
  error: {
    alignItems: 'center',
    marginTop: spacing[4],
  },
  errorDetail: {
    marginTop: spacing[1],
    textAlign: 'center',
  },
  retry: {
    marginTop: spacing[2],
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
  },
});
