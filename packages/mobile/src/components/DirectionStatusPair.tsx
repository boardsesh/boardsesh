import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { TFunction } from 'i18next';
import { Icon } from './Icon';
import type { IconName } from './icon-map';
import { ASCENT_STATUS_ICON } from './ascent-status-icon';
import { ClimbRowReservedLine } from './ClimbRowReservedLine';
import { CLIMB_ROW_DIRECTION_STATUS } from './climb-row-direction-metrics';
import { useTheme } from '../providers/theme-provider';
import type { AscentStatusValue } from '../lib/ascent-status-utils';

/** A direction with nothing logged, once the other one has something: a hollow dash. */
const NO_STATUS_ICON: IconName = 'ascent.none';

/**
 * What a screen reader says for the pair: "Original: Sent. Mirror: Not sent."
 * Both directions are always named, so the words carry what the glyphs show.
 */
export function formatDirectionPairLabel(
  t: TFunction<'climbs'>,
  tSession: TFunction<'session'>,
  originalStatus: AscentStatusValue | null,
  mirrorStatus: AscentStatusValue | null,
): string {
  const statusLabel = (status: AscentStatusValue | null) =>
    status ? t(`mobile.climbRow.ascentStatus.${status}`) : t('mobile.climbRow.ascentStatus.none');
  return t('mobile.climbRow.directionStatusPair', {
    original: t('mobile.climbRow.directionStatus', {
      direction: tSession('mobile.logbook.originalTag'),
      status: statusLabel(originalStatus),
    }),
    mirror: t('mobile.climbRow.directionStatus', {
      direction: tSession('mobile.logbook.mirroredTag'),
      status: statusLabel(mirrorStatus),
    }),
  });
}

type DirectionStatusPairProps = {
  originalStatus: AscentStatusValue | null;
  mirrorStatus: AscentStatusValue | null;
  /** Caps the glyphs and the line's height, as the line around the pair is capped. */
  maxFontSizeMultiplier?: number;
};

/**
 * A mirror board's two directions as glyphs: the original's status, then the
 * mirror marker and the mirror's status. Draws nothing when neither direction
 * has a status. Decoration only: the host owns the accessible label (see
 * `formatDirectionPairLabel`) and no part of it takes a press.
 */
export const DirectionStatusPair = memo(function DirectionStatusPair({
  originalStatus,
  mirrorStatus,
  maxFontSizeMultiplier,
}: DirectionStatusPairProps) {
  const { systemColors } = useTheme();
  if (!originalStatus && !mirrorStatus) {
    return null;
  }
  const color = systemColors.secondaryLabel;
  const capProps = maxFontSizeMultiplier === undefined ? null : { maxFontSizeMultiplier };
  return (
    <View style={styles.line} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {/* Holds the caption2 line's height, so the line is as tall filled as empty. */}
      <ClimbRowReservedLine variant="caption2" style={styles.strut} maxFontSizeMultiplier={maxFontSizeMultiplier} />
      <View style={styles.pair}>
        <Icon
          name={originalStatus ? ASCENT_STATUS_ICON[originalStatus] : NO_STATUS_ICON}
          size={CLIMB_ROW_DIRECTION_STATUS.iconSize}
          color={color}
          textVariant="caption2"
          {...capProps}
        />
        <View style={styles.mirrorSlot}>
          <Icon
            name="mirror.fill"
            size={CLIMB_ROW_DIRECTION_STATUS.markerSize}
            color={color}
            textVariant="caption2"
            {...capProps}
          />
          <Icon
            name={mirrorStatus ? ASCENT_STATUS_ICON[mirrorStatus] : NO_STATUS_ICON}
            size={CLIMB_ROW_DIRECTION_STATUS.iconSize}
            color={color}
            textVariant="caption2"
            {...capProps}
          />
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  // Zero wide: only its line height counts.
  strut: {
    width: 0,
  },
  pair: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: CLIMB_ROW_DIRECTION_STATUS.slotGap,
  },
  mirrorSlot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: CLIMB_ROW_DIRECTION_STATUS.markerGap,
  },
});
