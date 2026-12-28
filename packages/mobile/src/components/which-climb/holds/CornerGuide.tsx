import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import type { CreateBoardHolds } from '../../../lib/create-board-holds';
import type { lightGuide } from '../../../lib/which-climb/light-guide';
import { spacing } from '../../../theme/tokens';
import { storyColors } from '../../story-player/story-palette';
import { Text } from '../../Text';
import { TextAction } from '../../TextAction';
import type { LiningUp } from './use-line-up';

const MAP = { width: 104, height: 112 };
/** Points on the screen. */
const TARGET = 7;
const TAPPED = 4;
/** The holds as dots, with some wall in between. */
const SMALLER = 0.5;

type CornerGuideProps = Pick<LiningUp, 'lineUp' | 'target' | 'hasKickboard' | 'isOff' | 'onPass' | 'onStartOver'> & {
  board: CreateBoardHolds;
  tap?: ReturnType<typeof lightGuide>;
};

/** Says which hold to tap in the video, and shows on a map of the board where that is. */
export function CornerGuide({
  board,
  tap,
  lineUp,
  target,
  hasKickboard,
  isOff,
  onPass,
  onStartOver,
}: CornerGuideProps) {
  const { t } = useTranslation('video');
  const { holdTargets, boardWidth, boardHeight } = board;
  /** Board pixels for one point on the screen. */
  const pixels = Math.max(boardWidth / MAP.width, boardHeight / MAP.height);
  const margin = TARGET * pixels;
  const dots = useMemo(
    () =>
      holdTargets
        .map(({ cx, cy, r }) => {
          const radius = r * SMALLER;
          return `M${cx - radius} ${cy}a${radius} ${radius} 0 1 0 ${2 * radius} 0a${radius} ${radius} 0 1 0 ${-2 * radius} 0z`;
        })
        .join(''),
    [holdTargets],
  );
  const onLed = tap !== undefined && tap !== 'centre';
  const words = () => {
    if (isOff) {
      return t('holds.offHint');
    }
    if (!target) {
      return onLed ? t('lights.checkLed') : t('holds.checkHint');
    }
    if (tap === 'below') {
      return t('lights.mapBelow');
    }
    if (tap === 'inset') {
      return t('lights.mapInset');
    }
    if (tap === 'led') {
      return t('lights.mapPoints');
    }
    if (!target.isOutermost) {
      return t('holds.tapOnMap');
    }
    switch (target.corner) {
      case 0:
        return t('holds.tapTopLeft');
      case 1:
        return t('holds.tapTopRight');
      case 2:
        return hasKickboard ? t('holds.tapBottomRightOfWall') : t('holds.tapBottomRight');
      default:
        return hasKickboard ? t('holds.tapBottomLeftOfWall') : t('holds.tapBottomLeft');
    }
  };
  return (
    <View style={styles.guide}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Svg
          {...MAP}
          viewBox={`${-margin} ${-margin} ${boardWidth + 2 * margin} ${boardHeight + 2 * margin}`}
          testID="corner-map"
        >
          <Path d={dots} fill={storyColors.tertiaryLabel} />
          {lineUp.board.map(([x, y]) => (
            <Circle key={`${x}:${y}`} cx={x} cy={y} r={TAPPED * pixels} fill={storyColors.accent} />
          ))}
          {target ? (
            <Circle
              cx={target.hold[0]}
              cy={target.hold[1]}
              r={(TARGET - 1) * pixels}
              fill={storyColors.fill}
              stroke={storyColors.progress}
              strokeWidth={2 * pixels}
            />
          ) : null}
        </Svg>
      </View>
      <View style={styles.side}>
        <Text variant="body" color={storyColors.label} accessibilityLiveRegion="polite" testID="holds-words">
          {words()}
        </Text>
        {target && !isOff && tap === 'centre' && (
          <Text variant="footnote" color={storyColors.secondaryLabel}>
            {t('lights.mapCentre')}
          </Text>
        )}
        <View style={styles.actions}>
          {target?.hasOthers ? <TextAction label={t('holds.cantSee')} onPress={onPass} testID="holds-pass" /> : null}
          {lineUp.board.length > 0 ? (
            <TextAction label={t('holds.startOver')} onPress={onStartOver} testID="holds-start-over" />
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  guide: { flexDirection: 'row', alignItems: 'center', gap: spacing[4], paddingHorizontal: spacing[4] },
  side: { flex: 1, gap: spacing[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing[5], rowGap: spacing[2] },
});
