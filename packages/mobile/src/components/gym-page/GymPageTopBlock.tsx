// The gym page's top block: the gym's logo and name, its address, and who runs
// it. Split out of GymPageSections.tsx, which re-exports it.

import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Gym } from '@boardsesh/shared-schema';
import { resolveGymLogoUri } from '../../lib/gym-logo-url';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { GymLogo } from '../GymLogo';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { SHELF_SECTION_GAP } from '../ShelfHeader';
import { StatusPill } from '../StatusPill';
import { Text } from '../Text';
import { TextAction } from '../TextAction';
import type { GymPageViewModel, GymRunByLine, GymRunByPill } from './gym-page-view-model';
import type { GymPageActions } from './GymPageSections';

/** The logo beside the gym's name, a step under the web gym page's 72pt slot. */
export const GYM_PAGE_LOGO_SIZE = 56;

function usePillLabel(pill: GymRunByPill): string {
  const { t } = useTranslation('boards');
  switch (pill) {
    case 'runByGym':
      return t('runBy.pillRunByGym');
    case 'climberListed':
      return t('runBy.pillClimberListed');
    case 'unclaimed':
      return t('runBy.pillUnclaimed');
    case 'youOwner':
      return t('runBy.pillYouOwner');
    case 'youAdmin':
      return t('runBy.pillYouAdmin');
    case 'youEditor':
      return t('runBy.pillYouEditor');
  }
}

function useRunByLine(line: GymRunByLine, gymName: string): string | null {
  const { t } = useTranslation('boards');
  switch (line.kind) {
    case 'staff':
      return t('runBy.lineStaff', { gym: gymName });
    case 'climber':
      return line.name ? t('runBy.lineClimber', { name: line.name }) : t('runBy.lineClimberHidden');
    case 'unclaimed':
      return t('runBy.lineUnclaimed');
    case 'none':
      return null;
  }
}

/**
 * Logo and name, address (a tap opens maps) and who runs the gym: the run-by
 * pill and its one line, and "Run this gym? Claim it" where a claim is open.
 * The logo leads the name when the gym has one; with none, or when it fails to
 * load, the name stands alone as before. No photo stands in for a missing logo.
 */
export const GymPageTopBlock = memo(function GymPageTopBlock({
  gym,
  model,
  canOpenAddress,
  actions,
}: {
  gym: Pick<Gym, 'name' | 'address' | 'logoUrl'>;
  model: GymPageViewModel;
  canOpenAddress: boolean;
  actions: GymPageActions;
}) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const pillLabel = usePillLabel(model.pill);
  const line = useRunByLine(model.runByLine, gym.name);
  const address = gym.address?.trim() || null;
  // A stored value the app would not load (an external URL) leaves the name alone.
  const hasLogo = resolveGymLogoUri(gym.logoUrl) !== null;
  const resolveGymPageTopBlock = () => {
    if (address) {
      if (canOpenAddress) {
        return (
          <PressableSurface
            onPress={actions.onOpenAddress}
            feedback="opacity"
            accessibilityRole="link"
            accessibilityHint={t('mobile.gymPage.addressHint')}
            style={styles.address}
          >
            <Icon name="location" size={15} color={systemColors.accent} />
            <Text variant="subheadline" color={systemColors.accent} style={styles.addressText}>
              {address}
            </Text>
          </PressableSurface>
        );
      }
      return (
        <Text variant="subheadline" tone="secondary" style={styles.addressPlain}>
          {address}
        </Text>
      );
    }
    return null;
  };
  const name = (
    <Text variant="title1" emphasized accessibilityRole="header" style={hasLogo ? styles.name : undefined}>
      {gym.name}
    </Text>
  );
  return (
    <View style={styles.top}>
      {hasLogo ? (
        <View style={styles.identity}>
          <GymLogo logoUrl={gym.logoUrl} size={GYM_PAGE_LOGO_SIZE} testID="gym-page-logo" />
          {name}
        </View>
      ) : (
        name
      )}
      {resolveGymPageTopBlock()}
      <View style={styles.runBy}>
        <StatusPill label={pillLabel} tone={model.pillTone} testID="gym-page-run-by-pill" />
        {line ? (
          <Text variant="subheadline" tone="secondary">
            {line}
          </Text>
        ) : null}
        {model.inlineClaim ? (
          <View style={styles.inlineClaim}>
            <TextAction
              label={t('runBy.claimInline')}
              onPress={model.claimCard === 'signIn' ? actions.onSignIn : actions.onClaim}
              reach="down"
              testID="gym-page-claim-inline"
            />
          </View>
        ) : null}
      </View>
    </View>
  );
});

const ADDRESS_MIN_TARGET = 44;

const styles = StyleSheet.create({
  top: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[2],
    paddingBottom: SHELF_SECTION_GAP,
    gap: spacing[2],
  },
  identity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  name: {
    flexShrink: 1,
  },
  address: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    alignSelf: 'flex-start',
    // The address is a link: a full tap target even on one line of text.
    minHeight: ADDRESS_MIN_TARGET,
  },
  addressText: {
    flexShrink: 1,
  },
  addressPlain: {
    marginTop: spacing[1],
  },
  runBy: {
    alignItems: 'flex-start',
    gap: spacing[2],
    marginTop: spacing[1],
  },
  inlineClaim: {
    alignSelf: 'flex-start',
  },
});
