import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { isInstagramUrl, type BetaLink, type Climb } from '@boardsesh/shared-schema';
import { AlwaysDark } from '../../providers/theme-provider';
import { iosSystemColors } from '../../theme/ios-colors';
import { borderRadius } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { BetaVideoCard } from '../play-drawer/BetaVideoCard';
import { useCompareReel } from './CompareReelHost';

type ReelCardProps = { link: BetaLink; climb: Climb; boardName: string; angle: number };

/** A card on a climb's beta shelf. A reel gets a ⋯ where Compare is on. */
export const ReelCard = memo(function ReelCard({ link, climb, boardName, angle }: ReelCardProps) {
  const { t } = useTranslation('video');
  const compare = useCompareReel();
  const poster = link.foreign_username?.trim();
  const name = poster ? `@${poster}` : null;
  const actions = useMemo(() => [{ label: t('reel.compare'), systemIcon: 'rectangle.split.2x1' }], [t]);
  const { uuid, name: climbName, difficulty } = climb;
  const page = link.link;
  const onSelect = useCallback(
    () =>
      compare?.({
        climb: { boardName, uuid, name: climbName, difficulty: difficulty || null, angle },
        link: page,
        name,
      }),
    [compare, boardName, uuid, climbName, difficulty, angle, page, name],
  );
  const card = <BetaVideoCard link={link} />;
  if (!compare || !isInstagramUrl(page)) {
    return card;
  }
  return (
    <View>
      {card}
      <View style={styles.corner}>
        <View style={styles.disc} />
        {/* On a photo, whatever the phone is set to. */}
        <AlwaysDark>
          <AppMenu
            iconName="more"
            iconAppearance="plain"
            iconColor={iosSystemColors.white}
            accessibilityLabel={name ? t('reel.more', { name }) : t('reel.moreUnknown')}
            actions={actions}
            onSelectIndex={onSelect}
          />
        </AlwaysDark>
      </View>
    </View>
  );
});

const TARGET = 44;
const DISC = 26;
/** Leaves the disc as far from the card's corner as the badge across from it. */
const OUTSET = 4 - (TARGET - DISC) / 2;

const styles = StyleSheet.create({
  corner: {
    position: 'absolute',
    top: OUTSET,
    end: OUTSET,
    width: TARGET,
    height: TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disc: {
    position: 'absolute',
    width: DISC,
    height: DISC,
    borderRadius: borderRadius.full,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
});
