import { brandColorsDark } from '@boardsesh/velvet-tokens';
import { memo, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { SavedPile } from '../../lib/attempts/saved-piles';
import { borderRadius, spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import type { ClimbHeadingProps } from './ClimbHeading';
import { useReviewText } from './review-text';

type Props = {
  pile: SavedPile;
  /** Its send was logged from here. */
  isLogged: boolean;
  /** Its log is open or being saved. */
  isWaiting: boolean;
  /** The first of those with nothing left to log. */
  isRest: boolean;
  onOpen: (pile: SavedPile) => void;
  onLog: (pile: SavedPile, at: number) => void;
  Heading: ComponentType<ClimbHeadingProps>;
};

/** A climb of the save, which opens its videos, with Log when its send is in no logbook. */
export const SavedPileRow = memo(function SavedPileRow(props: Props) {
  const { pile, isLogged, isWaiting, isRest, onOpen, onLog, Heading } = props;
  const { project, clips, unloggedAt } = pile;
  const { t } = useTranslation('video');
  const { join, angleOf, whenOf } = useReviewText();
  return (
    <View style={[styles.row, isRest && styles.rest]} testID="saved-pile">
      <PressableSurface
        style={styles.climb}
        feedback="opacity"
        accessibilityRole="button"
        accessibilityHint={t('bulk.openSaved')}
        onPress={() => onOpen(pile)}
        testID="open-saved-pile"
      >
        <Heading
          project={project}
          detail={join(angleOf(project), t('bulk.videos', { count: clips.length }))}
          note={unloggedAt === null ? undefined : whenOf({ filmedMs: unloggedAt })}
        />
        {isLogged ? (
          <View style={styles.logged}>
            <Icon name="tick.fill" size={16} color={brandColorsDark.success} />
            <Text variant="footnote" color={colors.secondaryLabel}>
              {t('attempts.linked')}
            </Text>
          </View>
        ) : null}
        {unloggedAt === null ? <NavigationChevron weight="semibold" color={colors.secondaryLabel} /> : null}
      </PressableSurface>
      {unloggedAt === null ? null : (
        <Button
          title={t('bulk.logSend')}
          accessibilityLabel={[t('bulk.logSend'), project.climbName].filter(Boolean).join(', ')}
          variant="tonal"
          onPress={() => onLog(pile, unloggedAt)}
          disabled={isWaiting}
          testID="log-saved-send"
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    padding: spacing[3],
    backgroundColor: colors.card,
    borderRadius: borderRadius.xl,
    borderCurve: 'continuous',
  },
  rest: { marginTop: spacing[4] },
  climb: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  logged: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
});
