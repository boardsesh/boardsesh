import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { CardClimbWithBookmark } from '../climb-later/ClimbLaterBookmarkView';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { FEED_HERO_MEDIA } from '../you/feed-hero-media';
import { GradeLine } from '../you/GradeLine';

/** `bookmarkTop` of `CardClimbWithBookmark`. With one line fewer under the name, the name stands lower. */
const BOOKMARK_TOP = 14;
const BOOKMARK_TOP_WITHOUT_GRADE_LINE = 26;

export type NewClimbHeroViewProps = {
  climbName: string | null | undefined;
  grade: string | null;
  /** The grade as the board has it, for its colour. */
  difficulty: string | null | undefined;
  angle: number | null;
  boardName: string;
  onPress: () => void;
  /** The board art. Without it the card draws a plain tile. */
  media?: ReactNode;
  bookmark?: ReactNode;
};

/** One climb of a new-climb card, as the session card draws its hardest send: board art, name, grade, angle and board. */
export function NewClimbHeroView({
  climbName,
  grade,
  difficulty,
  angle,
  boardName,
  onPress,
  media,
  bookmark,
}: NewClimbHeroViewProps) {
  const { systemColors } = useTheme();
  const hasGradeLine = grade !== null || angle !== null;
  return (
    <CardClimbWithBookmark
      bookmark={bookmark}
      bookmarkTop={hasGradeLine ? BOOKMARK_TOP : BOOKMARK_TOP_WITHOUT_GRADE_LINE}
    >
      <PressableSurface
        onPress={onPress}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={[climbName, grade, angle === null ? null : `${angle}°`, boardName]
          .filter(Boolean)
          .join(', ')}
        style={newClimbHeroStyles.pressable}
      >
        <View style={newClimbHeroStyles.hero}>
          {media ?? (
            <View style={[styles.mediaFallback, { backgroundColor: systemColors.fill }]}>
              <Icon name="boards" size={26} color={systemColors.tertiaryLabel} />
            </View>
          )}
          <View style={styles.details}>
            <Text variant="title3" emphasized numberOfLines={2}>
              {climbName}
            </Text>
            <GradeLine grade={grade} difficulty={difficulty} angle={angle} />
            <Text variant="footnote" color={systemColors.secondaryLabel} numberOfLines={1}>
              {boardName}
            </Text>
          </View>
        </View>
      </PressableSurface>
    </CardClimbWithBookmark>
  );
}

/** Shared with the card's "See all" page, which takes the same place in the rail. */
export const newClimbHeroStyles = StyleSheet.create({
  pressable: { margin: -spacing[1], padding: spacing[1], borderRadius: borderRadius.md },
  hero: { flexDirection: 'row', gap: spacing[4], minHeight: FEED_HERO_MEDIA.height },
});

const styles = StyleSheet.create({
  mediaFallback: {
    width: FEED_HERO_MEDIA.width,
    height: FEED_HERO_MEDIA.height,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  details: { flex: 1, gap: spacing[1], justifyContent: 'center' },
});
