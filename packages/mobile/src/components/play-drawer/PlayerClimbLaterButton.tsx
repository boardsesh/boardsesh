import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsSavedForLater } from '../../hooks/use-climb-later-saves';
import { useTheme } from '../../providers/theme-provider';
import { withAlpha } from '../../theme/colors';
import { androidRipple, spacing } from '../../theme/tokens';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { ActionButton, type ButtonSize } from '../drawer-action-bar/DrawerActionBar';
import { Icon } from '../Icon';
import { LargeContentViewer } from '../LargeContentViewer';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import type { PlayerClimbLater } from './use-player-climb-later';
import { WALL_CONTROL_TONAL_ALPHA } from './wall-control';
import { WALL_CONTROL_HEIGHT } from './WallControlButton';

type ClimbLaterButtonProps = { climbLater: PlayerClimbLater };

/** Each button reads the save itself, so a tap renders the button and not the bar. */
function useClimbLaterButton({ target, toggle }: PlayerClimbLater) {
  const { t } = useTranslation('common');
  const isSaved = useIsSavedForLater(target) === true;
  return {
    isSaved,
    onPress: toggle,
    // An icon keeps this name; `selected` says whether the climb is on the list.
    label: t('climbLater.title'),
    hint: isSaved ? undefined : t('climbLater.hint'),
  };
}

/** The climber's own button from View options, off unless they turn it on. */
export function PlayerClimbLaterButton({ climbLater, size }: ClimbLaterButtonProps & { size: ButtonSize }) {
  const { brandColors } = useTheme();
  const { isSaved, onPress, label, hint } = useClimbLaterButton(climbLater);
  return (
    <ActionButton
      size={size}
      iconName={isSaved ? 'saved.fill' : 'save'}
      onPress={onPress}
      active={isSaved}
      iconColor={isSaved ? brandColors.primary : undefined}
      accessibilityLabel={label}
      accessibilityHint={hint}
      testID="player-climb-later"
    />
  );
}

/**
 * The bookmark after the wall button while no board is connected, or with `isWide`
 * the button that has the row to itself. As tall as the wall button, so the row
 * and the board keep their size. Violet until the climb is saved, then grey.
 */
export function PlayerClimbLaterBookmark({ climbLater, isWide = false }: ClimbLaterButtonProps & { isWide?: boolean }) {
  const { t } = useTranslation('common');
  const { brandColors, systemColors } = useTheme();
  const { isSaved, onPress, label, hint } = useClimbLaterButton(climbLater);
  const ink = isSaved ? systemColors.label : brandColors.primaryStrong;
  // The wide button is called what it shows, so Voice Control finds it by those words.
  const words = isSaved ? t('climbLater.saved') : label;
  return (
    <PressableSurface
      testID={isWide ? 'player-climb-later-wide' : 'player-climb-later-beside'}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={isWide ? words : label}
      accessibilityHint={hint}
      accessibilityState={{ selected: isSaved }}
      android_ripple={androidRipple(brandColors.primaryStrong)}
      style={({ pressed }) => [
        styles.button,
        isWide ? styles.wide : styles.round,
        {
          backgroundColor: isSaved
            ? systemColors.tertiaryFill
            : withAlpha(brandColors.primaryFill, WALL_CONTROL_TONAL_ALPHA),
        },
        pressed && styles.pressed,
      ]}
    >
      <Icon name={isSaved ? 'saved.fill' : 'save'} size={20} color={ink} maxFontSizeMultiplier={1} />
      {isWide ? (
        <LargeContentViewer title={words} onActivate={onPress} style={styles.words}>
          <Text
            emphasized
            variant="subheadline"
            color={ink}
            numberOfLines={1}
            maxFontSizeMultiplier={CHROME_LABEL_MAX_FONT_SCALE}
          >
            {words}
          </Text>
        </LargeContentViewer>
      ) : null}
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  button: {
    height: WALL_CONTROL_HEIGHT,
    borderRadius: WALL_CONTROL_HEIGHT / 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    overflow: 'hidden',
  },
  round: {
    width: WALL_CONTROL_HEIGHT,
  },
  wide: {
    flex: 1,
    paddingHorizontal: spacing[3],
  },
  words: {
    flexShrink: 1,
  },
  pressed: {
    opacity: 0.6,
    transform: [{ scale: 0.98 }],
  },
});
