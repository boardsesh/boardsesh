import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { CardClimbWithBookmark } from '../climb-later/ClimbLaterBookmarkView';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

/** Matches SessionFeedCard's hero media, so the two cards line up in the feed. */
export const NEW_CLIMB_THUMBNAIL_SIZE = { width: 84, height: 104 };

/** With one line fewer under the name, the name stands lower. */
const BOOKMARK_TOP_WITHOUT_ANGLE = spacing[3];

export type NewClimbHeroViewProps = {
  climbName: string | null | undefined;
  grade: string | null;
  gradeColor: string | undefined;
  /** Angle and board are separate lines, not a joined string: an ungraded climb never collapses into a bare "30°". */
  angle: string | null;
  boardName: string;
  onPress: () => void;
  /** The board art. Without it the card draws a plain tile. */
  media?: ReactNode;
  bookmark?: ReactNode;
};

/** One climb of a new-climb card: board art, name, grade on the right, angle and board. */
export function NewClimbHeroView({
  climbName,
  grade,
  gradeColor,
  angle,
  boardName,
  onPress,
  media,
  bookmark,
}: NewClimbHeroViewProps) {
  const { systemColors } = useTheme();
  return (
    <CardClimbWithBookmark bookmark={bookmark} bookmarkTop={angle ? 0 : BOOKMARK_TOP_WITHOUT_ANGLE}>
      <PressableSurface
        onPress={onPress}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityLabel={[climbName, grade, angle, boardName].filter(Boolean).join(', ')}
        style={newClimbHeroStyles.pressable}
      >
        <View style={newClimbHeroStyles.hero}>
          {media ?? (
            <View style={[styles.mediaFallback, { backgroundColor: systemColors.fill }]}>
              <Icon name="boards" size={26} color={systemColors.tertiaryLabel} />
            </View>
          )}
          <View style={styles.details}>
            <View style={styles.nameRow}>
              <Text variant="title3" numberOfLines={2} style={styles.flex}>
                {climbName}
              </Text>
              {grade ? (
                <Text variant="title3" style={[styles.gradeText, { color: gradeColor }]}>
                  {grade}
                </Text>
              ) : null}
            </View>
            {angle ? (
              <Text variant="body" color={systemColors.secondaryLabel} numberOfLines={1}>
                {angle}
              </Text>
            ) : null}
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
  hero: { flexDirection: 'row', gap: spacing[3], minHeight: NEW_CLIMB_THUMBNAIL_SIZE.height },
});

const styles = StyleSheet.create({
  mediaFallback: {
    width: NEW_CLIMB_THUMBNAIL_SIZE.width,
    height: NEW_CLIMB_THUMBNAIL_SIZE.height,
    borderRadius: borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  details: { flex: 1, gap: spacing[1], justifyContent: 'center' },
  nameRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  gradeText: { fontWeight: '700' },
  flex: { flex: 1 },
});
