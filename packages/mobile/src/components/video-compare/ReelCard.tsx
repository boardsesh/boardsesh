import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { isBetaVideoUrl, isInstagramUrl, type BetaLink, type Climb } from '@boardsesh/shared-schema';
import { AlwaysDark } from '../../providers/theme-provider';
import { iosSystemColors } from '../../theme/ios-colors';
import { borderRadius } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { useReportLink } from '../link-reports/link-report-context';
import { BetaVideoCard } from '../play-drawer/BetaVideoCard';
import { useCompareReel } from './CompareReelHost';

type ReelCardProps = { link: BetaLink; climb: Climb; boardName: string; angle: number };

/**
 * A card on a climb's beta shelf. Its ⋯ has Compare for a reel, where that is on, and Report for whoever is
 * signed in. With neither there is no ⋯.
 */
export const ReelCard = memo(function ReelCard({ link, climb, boardName, angle }: ReelCardProps) {
  const { t } = useTranslation('video');
  const compare = useCompareReel();
  const report = useReportLink();
  const poster = link.foreign_username?.trim();
  const name = poster ? `@${poster}` : null;
  const { uuid, name: climbName, difficulty } = climb;
  const page = link.link;
  const isReel = isInstagramUrl(page);
  const canCompare = compare !== null && isReel;
  // The server's own rule. The boards' lists have links that are to neither site, and it takes no report on those.
  const canReport = report !== null && isBetaVideoUrl(page);
  const actions = useMemo(
    () => [
      ...(canCompare ? [{ label: t('reel.compare'), systemIcon: 'rectangle.split.2x1' }] : []),
      ...(canReport ? [{ label: t('linkReport.action'), systemIcon: 'flag', dividerBefore: true }] : []),
    ],
    [canCompare, canReport, t],
  );
  const onSelect = useCallback(
    (index: number) => {
      if (canCompare && index === 0) {
        compare?.({
          climb: { boardName, uuid, name: climbName, difficulty: difficulty || null, angle },
          link: page,
          name,
        });
      } else {
        report?.({ link, boardName, climbName });
      }
    },
    [canCompare, compare, report, link, boardName, uuid, climbName, difficulty, angle, page, name],
  );
  const card = <BetaVideoCard link={link} />;
  if (actions.length === 0) {
    return card;
  }
  const reelLabel = name ? t('reel.more', { name }) : t('reel.moreUnknown');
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
            accessibilityLabel={isReel ? reelLabel : t('linkReport.more')}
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
