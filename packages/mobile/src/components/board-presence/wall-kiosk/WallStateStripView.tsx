import { useTypographyStyles, type TypographyScale } from '../../../hooks/use-typography-styles';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { BoardPresenceClimb } from '@boardsesh/shared-schema';
import { Text } from '../../Text';
import { readableTextColor } from '../../grade/grade-chip-colors';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import type { WallKioskTypeScale } from './wall-kiosk-type';

export type WallStateMode = 'live' | 'history' | 'idle';

export type WallStateStripViewProps = {
  mode: WallStateMode;
  stepsBack: number;
  previewTimestamp: string | null;
  /** What the physical wall actually shows (for the on-wall-now line during preview). */
  liveClimb: BoardPresenceClimb | null;
  typeScale: WallKioskTypeScale;
  /** The kiosk's board, so the grade reads on its scale (the wall payload names no board). */
  ledless: boolean;
  liveResolvedGrade: { label: string; color: string };
  detailLine: string | null;
};

/**
 * The fixed-slot state indicator — the PRIMARY live-vs-preview tell, and the only
 * place amber appears besides the on-wall-now dot. A FILLED bar whose color flips
 * amber(LIVE) ↔ slate(HISTORY) ↔ neutral(idle) — a positive history signal, not an
 * absence-of-amber wash — so it reads across a gym without ever touching the
 * board. In preview it also names what the wall actually shows.
 */
function WallStateStripViewComponent({
  mode,
  stepsBack,
  liveClimb,
  typeScale,
  ledless,
  liveResolvedGrade,
  detailLine,
}: WallStateStripViewProps) {
  const styles = useTypographyStyles(createStyles);
  const { t } = useTranslation('session');
  const { brandColors, systemColors } = useTheme();

  const resolveBarColor = () => {
    if (mode === 'live') {
      return brandColors.live;
    }
    if (mode === 'history') {
      return brandColors.historyFill;
    }
    return systemColors.fill;
  };
  const barColor = resolveBarColor();
  // Contrast-correct text ON the fill: readableTextColor over the known-hex live /
  // history fills (near-black on the bright amber, white on the slate). The idle
  // grey is a translucent platform fill, not a hex, so use the adaptive label
  // (dark on light / light on dark) — the same "readable on the fill" outcome
  // without a luminance calc on a native color.
  const barTextColor =
    mode === 'idle'
      ? systemColors.label
      : readableTextColor(mode === 'live' ? brandColors.live : brandColors.historyFill);

  // A wall with no light kit is never "dark" — nothing was ever lit — so the idle
  // glance line says what is actually true: nobody has put a climb up yet. Bar
  // colour and label colour are unchanged.
  const idleLine = ledless ? t('mobile.boardPresence.kiosk.nothingUpYet') : t('mobile.boardPresence.kiosk.wallDark');
  const resolveGlanceLine = () => {
    if (mode === 'live') {
      return t('mobile.boardPresence.kiosk.liveBadge');
    }
    if (mode === 'history') {
      return `${t('mobile.boardPresence.kiosk.historyBadge')} · ${t('mobile.boardPresence.kiosk.historyPosition', {
        count: stepsBack,
      })}`;
    }
    return idleLine;
  };
  const glanceLine = resolveGlanceLine();

  const stateTextStyle = { fontSize: typeScale.stateFontSize, lineHeight: typeScale.stateLineHeight };
  const detailTextStyle = {
    fontSize: Math.round(typeScale.stateFontSize * 0.7),
    lineHeight: Math.round(typeScale.stateLineHeight * 0.7),
  };
  const liveName = liveClimb?.name?.trim() || null;
  // BoardPresenceClimb carries no Boardsesh grade today, so `resolveGrade` falls
  // back to the legacy label + colour — lights up once the backend stamps them.
  const liveGrade = liveClimb?.grade || liveClimb?.source === 'aurora' ? liveResolvedGrade.label : null;
  const liveGradeColor = liveResolvedGrade.color;

  return (
    <View style={styles.root}>
      <View style={[styles.bar, { backgroundColor: barColor }]}>
        {mode === 'live' ? <View style={[styles.dot, { backgroundColor: barTextColor }]} /> : null}
        <View style={styles.barTextGroup}>
          <Text
            color={barTextColor}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            style={[styles.barText, stateTextStyle]}
          >
            {glanceLine}
          </Text>
          {detailLine ? (
            <Text emphasized color={barTextColor} numberOfLines={1} style={[styles.barDetail, detailTextStyle]}>
              {detailLine}
            </Text>
          ) : null}
        </View>
      </View>

      {mode === 'history' && liveName ? (
        <View style={styles.onWallRow}>
          <View style={[styles.liveDot, { backgroundColor: brandColors.live }]} />
          <Text color={systemColors.secondaryLabel} numberOfLines={1} style={styles.onWallLabel}>
            {t('mobile.boardPresence.kiosk.liveBadge')}
          </Text>
          <Text color={systemColors.label} numberOfLines={1} style={styles.onWallName}>
            {liveName}
          </Text>
          {liveGrade ? (
            <Text numberOfLines={1} style={[styles.onWallGrade, { color: liveGradeColor }]}>
              {liveGrade}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export const WallStateStripView = memo(WallStateStripViewComponent);

const createStyles = (textStyles: TypographyScale) =>
  StyleSheet.create({
    root: { gap: spacing[2] },
    bar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing[2],
      paddingHorizontal: spacing[3],
      paddingVertical: spacing[2],
      borderRadius: borderRadius.md,
    },
    dot: {
      width: 10,
      height: 10,
      borderRadius: 5,
    },
    barTextGroup: {
      flexShrink: 1,
      gap: 2,
    },
    barText: {
      fontWeight: '800',
      textTransform: 'uppercase',
      letterSpacing: 0.4,
    },
    barDetail: {
      opacity: 0.85,
    },
    onWallRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing[2],
      paddingHorizontal: spacing[1],
    },
    liveDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    onWallLabel: {
      fontSize: textStyles.caption1.fontSize,
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: 0.3,
    },
    onWallName: {
      flexShrink: 1,
      fontSize: textStyles.body.fontSize,
      fontWeight: '700',
    },
    onWallGrade: {
      fontSize: textStyles.subheadline.fontSize,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
  });
