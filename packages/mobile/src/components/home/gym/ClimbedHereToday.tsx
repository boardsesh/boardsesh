import { memo, useCallback } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { hapticLight } from '../../../lib/haptics';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import { Avatar } from '../../Avatar';
import { NavigationChevron } from '../../NavigationChevron';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import type { ClimbedToday } from './climbed-here-today';

const FACE_SIZE = 36;
/** The ring that parts a face from the one under it. */
const FACE_RING = 2;
/** From here the words don't fit beside the faces. */
const STACKED_FONT_SCALE = 1.35;

function useClimberWords({ climberCount, names: [first, second], others }: ClimbedToday) {
  const { t } = useTranslation('feed');
  const count = t('mobile.home.sections.gym.today.climbers', { count: climberCount });
  const who = () => {
    if (!first) {
      return count;
    }
    if (!second) {
      return others > 0 ? t('mobile.home.sections.gym.today.oneAndOthers', { first, count: others }) : first;
    }
    return others > 0
      ? t('mobile.home.sections.gym.today.twoAndOthers', { first, second, count: others })
      : t('mobile.home.sections.gym.today.two', { first, second });
  };
  return { count, who: who() };
}

/** Who climbed at the gym in the last 24 hours, on the page itself: a line about people, not another card. A tap opens the gym. */
export const ClimbedHereToday = memo(function ClimbedHereToday({
  today,
  onOpen,
}: {
  today: ClimbedToday;
  onOpen: () => void;
}) {
  const { t } = useTranslation('feed');
  const { t: boards } = useTranslation('boards');
  const { systemColors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const { count, who } = useClimberWords(today);
  const title = t('mobile.home.sections.gym.today.title');
  const handlePress = useCallback(() => {
    hapticLight();
    onOpen();
  }, [onOpen]);
  return (
    <PressableSurface
      onPress={handlePress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={[title, count, ...(who === count ? [] : [who])].join(', ')}
      accessibilityHint={boards('mobile.gyms.seeGym')}
    >
      <View style={styles.row}>
        <View style={[styles.content, fontScale >= STACKED_FONT_SCALE ? styles.stacked : styles.beside]}>
          {today.faces.length > 0 ? (
            <View style={styles.faces} testID="gym-today-faces">
              {today.faces.map(({ id, name, avatarUrl }, index) => (
                <View
                  key={id}
                  style={[styles.face, { borderColor: systemColors.background }, index > 0 && styles.over]}
                >
                  <Avatar uri={avatarUrl} name={name} size={FACE_SIZE} fallback="monogram" />
                </View>
              ))}
            </View>
          ) : null}
          <View style={styles.words}>
            <Text variant="headline">{title}</Text>
            <Text variant="subheadline" tone="secondary">
              {who}
            </Text>
          </View>
        </View>
        <NavigationChevron />
      </View>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  content: { flex: 1, gap: spacing[3] },
  beside: { flexDirection: 'row', alignItems: 'center' },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  faces: { flexDirection: 'row' },
  face: { borderWidth: FACE_RING, borderRadius: borderRadius.full },
  over: { marginStart: -spacing[3] },
  words: { flexShrink: 1, flexGrow: 1 },
});
