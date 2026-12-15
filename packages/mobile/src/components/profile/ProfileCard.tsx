import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { cardCorners, spacing } from '../../theme/tokens';
import { ShelfHeader, type ShelfHeaderAction } from '../ShelfHeader';
import { Text } from '../Text';

export type ProfileCardProps = {
  /** The shelf title above the card. Leave out for a headerless card. */
  title?: string;
  /** One line under the title, such as the range a card counts over when it is not the Profile's. */
  caption?: string;
  /** "See all" at the title's trailing edge. */
  action?: ShelfHeaderAction;
  /** One sentence that says what the card says. */
  headline?: string;
  subline?: string;
  /**
   * One sentence read for the headline block as a whole. The body keeps its own accessibility
   * elements, so VoiceOver reads this summary first and then each row.
   */
  summaryAccessibilityLabel?: string;
  children?: ReactNode;
};

/** The shell every Profile summary card shares: ShelfHeader, a plain card, headline, sub-line, body. */
export const ProfileCard = memo(function ProfileCard({
  title,
  caption,
  action,
  headline,
  subline,
  summaryAccessibilityLabel,
  children,
}: ProfileCardProps) {
  const { surfaces, systemColors } = useTheme();
  return (
    <View>
      {title ? <ShelfHeader title={title} caption={caption} action={action} /> : null}
      <View
        style={[
          styles.card,
          title ? styles.underHeader : null,
          { backgroundColor: surfaces.plain.card, borderColor: systemColors.separator },
        ]}
      >
        {headline ? (
          <View
            accessible={summaryAccessibilityLabel ? true : undefined}
            accessibilityLabel={summaryAccessibilityLabel}
          >
            <Text variant="headline">{headline}</Text>
            {subline ? (
              <Text variant="subheadline" tone="secondary" style={styles.subline}>
                {subline}
              </Text>
            ) : null}
          </View>
        ) : null}
        {children}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    ...cardCorners,
    borderWidth: StyleSheet.hairlineWidth,
    marginHorizontal: spacing[4],
    padding: spacing[4],
  },
  underHeader: { marginTop: spacing[2] },
  subline: { marginTop: 2 },
});
