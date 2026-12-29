import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { gymLinkTapped } from '@boardsesh/analytics';
import type { UserBoard } from '@boardsesh/shared-schema';
import { track } from '../../lib/analytics';
import { hapticSelection } from '../../lib/haptics';
import { useSprayLabelOptions } from '../../lib/spray/use-spray-label-options';
import { useTheme } from '../../providers/theme-provider';
import { useSetting } from '../../settings/hooks';
import { MIN_TOUCH_TARGET } from '../../theme/touch-target';
import { spacing } from '../../theme/tokens';
import { selectByVariant } from '../../theme/variants';
import { gymPageHref } from '../gym-page/gym-page-route';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { climbsPlaceLineLimit, resolveClimbsPlace } from './climbs-place';

/**
 * Where the climber is, as the first line of the Climbs list: "TB2 · TOOLBOX
 * Climbing ›". The whole line opens the gym's page. A board with no gym to open
 * is named in plain text, except on Material, whose app bar already names it.
 * It scrolls away with the list; Settings › Climb list turns it off.
 */
export const ClimbsPlaceRow = memo(function ClimbsPlaceRow({ board }: { board: UserBoard | null | undefined }) {
  const [shown] = useSetting('climbsPlaceRowShown');
  const { sprayKindLabel } = useSprayLabelOptions();
  const { variant } = useTheme();
  const place = useMemo(() => resolveClimbsPlace(board, { sprayKindLabel }), [board, sprayKindLabel]);
  if (!shown || !place) {
    return null;
  }
  if (place.gym) {
    return <GymPlaceLink boardLabel={place.boardLabel} gymUuid={place.gym.gymUuid} gymName={place.gym.gymName} />;
  }
  if (selectByVariant(variant, { liquidGlass: false, material: true })) {
    return null;
  }
  return (
    <View style={styles.plain}>
      <Text variant="subheadline" tone="secondary" testID="climbs-place-board">
        {place.boardLabel}
      </Text>
    </View>
  );
});

function GymPlaceLink({ boardLabel, gymUuid, gymName }: { boardLabel: string; gymUuid: string; gymName: string }) {
  const { t } = useTranslation('boards');
  const router = useRouter();
  const { fontScale } = useWindowDimensions();
  const openGym = useCallback(() => {
    hapticSelection();
    const event = gymLinkTapped('climbs_place_row');
    track(event.name, event.properties);
    // Climbs is a tab on the root stack; a board picked on the gym page comes back here.
    router.push(gymPageHref(gymUuid, 'root', '/(tabs)/climbs'));
  }, [gymUuid, router]);
  return (
    <PressableSurface
      onPress={openGym}
      feedback="opacity"
      accessibilityRole="link"
      accessibilityLabel={t('report.boardAtGym', { board: boardLabel, gym: gymName })}
      accessibilityHint={t('mobile.gyms.seeGym')}
      style={styles.link}
      testID="climbs-place-gym"
    >
      <Text
        variant="subheadline"
        tone="secondary"
        numberOfLines={climbsPlaceLineLimit(boardLabel, fontScale)}
        style={styles.label}
      >
        {`${boardLabel} · ${gymName}`}
      </Text>
      <NavigationChevron size={12} />
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing[4],
    // Keeps a second line clear of the filter chips above.
    paddingVertical: spacing[3],
  },
  // Shrinks for the chevron but does not grow, so the chevron stays beside the name.
  label: { flexShrink: 1 },
  plain: {
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
  },
});
