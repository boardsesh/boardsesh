import type { SessionDetailTick } from '@boardsesh/shared-schema';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { isMultiFrameClimb } from '../../../lib/is-multi-frame-climb';
import { sessionTickToClimb } from '../../../lib/session-tick-mapping';
import { spacing } from '../../../theme/tokens';
import { describeClimbAttributes } from '../../climb-attribute-labels';
import { ClimbRowNameAttributes, hasClimbRowNameAttributes } from '../../ClimbRowNameAttributes';
import { Text } from '../../Text';

const NONE = { missingHoldCount: undefined, showFramesBadge: true } as const;

/** How the climb was up, which tells its two rows apart when a session has it at two angles or mirrored as well. */
function useVariantWords() {
  const { t } = useTranslation('climbs');
  const { t: tFeed } = useTranslation('feed');
  return ({ angle, isMirror }: SessionDetailTick): string[] => [
    t('mobile.tick.angleMeta', { angle }),
    ...(isMirror ? [tFeed('ascentsFeed.mirrored')] : []),
  ];
}

/** The same as `ClimbRowDetails`, for a screen reader. */
export function useSpokenDetails() {
  const { t } = useTranslation('climbs');
  const variantWords = useVariantWords();
  return (tick: SessionDetailTick, isVariant: boolean): string[] => {
    const climb = sessionTickToClimb(tick);
    const framesCount = climb?.framesCount;
    return [
      ...(isVariant ? variantWords(tick) : []),
      ...(isMultiFrameClimb(framesCount) ? [t('mobile.climbRow.frameCount', { count: framesCount })] : []),
      ...(climb
        ? describeClimbAttributes(
            {
              benchmarkDifficulty: climb.benchmark_difficulty,
              boardName: tick.boardType,
              characteristics: climb.characteristics,
              isNoMatch: climb.is_no_match,
            },
            t,
          )
        : []),
    ];
  };
}

/** What sets this climb apart, on a line of its own so that its name keeps the room. Most climbs have none. */
export const ClimbRowDetails = memo(function ClimbRowDetails({
  tick,
  isVariant,
}: {
  tick: SessionDetailTick;
  isVariant: boolean;
}) {
  const variantWords = useVariantWords();
  const climb = sessionTickToClimb(tick);
  const hasMarkers = climb !== null && hasClimbRowNameAttributes({ climb, ...NONE });
  if (!isVariant && !hasMarkers) {
    return null;
  }
  return (
    <View style={styles.line}>
      {isVariant ? (
        <Text variant="subheadline" tone="secondary" numeric>
          {variantWords(tick).join(' · ')}
        </Text>
      ) : null}
      {hasMarkers ? (
        <View style={styles.markers}>
          <ClimbRowNameAttributes climb={climb} boardName={tick.boardType} {...NONE} />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing[2] },
  // The markers bring the room that they keep from a name.
  markers: { flexDirection: 'row', alignItems: 'center', marginStart: -spacing[1] },
});
