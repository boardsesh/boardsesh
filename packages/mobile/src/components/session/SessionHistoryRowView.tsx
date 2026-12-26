// One tick the way the Session tab lists it during a session: a tinted status
// disc, then the climb (board thumbnail, name and grade through the climb-row
// fields) or, when the climb or its board cannot resolve, the name, a subtitle
// and a grade pill. The Session tab's history and the Logbook's session cards
// both draw a tick through this, so the two never drift apart. What a tap,
// long-press or swipe does is the host's: it wraps the row body (`wrap`).

import { getGradeTextColor } from '@boardsesh/play-view';
import { memo, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { withAlpha } from '../../theme/colors';
import { borderRadius, spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { type IconName } from '../icon-map';
import { Text } from '../Text';

export type SessionHistoryStatus = 'attempt' | 'send' | 'flash';

const SESSION_HISTORY_STATUSES = new Set<string>(['attempt', 'send', 'flash']);

export function isSessionHistoryStatus(status: string): status is SessionHistoryStatus {
  return SESSION_HISTORY_STATUSES.has(status);
}

// Icon name per status, colour-free so it stays at module scope. The tint is
// resolved in render from the scheme-aware brand colours: flash and send are
// brand foregrounds that lift in dark mode.
const STATUS_ICON: Record<SessionHistoryStatus, IconName> = {
  flash: 'flash',
  send: 'tick',
  attempt: 'circle',
};

const STATUS_DISC_SIZE = 28;
const STATUS_WASH_ALPHA = 0.15;

/** Where the hairline under a row starts: past the row padding, the disc and the gap. */
export const SESSION_HISTORY_SEPARATOR_INSET = spacing[3] + STATUS_DISC_SIZE + spacing[3];

export type SessionHistoryRowFallback = {
  title: string;
  subtitle: string;
  /** "2 likes · 1 comment", on a line of its own that is never cut. */
  social?: string | null;
  gradeLabel: string | null;
  gradeColor: string | undefined;
  /** The videos of this tick, after the grade. */
  picture?: ReactNode;
};

export type SessionHistoryRowViewProps = {
  status: SessionHistoryStatus;
  /** The climb row (thumbnail, name, grade). Absent: the text fallback draws instead. */
  climbContent?: ReactNode;
  fallback: SessionHistoryRowFallback;
  /** The host's pressable around the row body. It must apply `style` to its own view. */
  wrap: (children: ReactNode, style: StyleProp<ViewStyle>) => ReactNode;
};

export const SessionHistoryRowView = memo(function SessionHistoryRowView({
  status,
  climbContent,
  fallback,
  wrap,
}: SessionHistoryRowViewProps) {
  const { systemColors, brandColors, chartColors } = useTheme();
  const resolveStatusColor = () => {
    if (status === 'flash') {
      return brandColors.warning;
    }
    if (status === 'send') {
      return brandColors.success;
    }
    return chartColors.secondaryLabel;
  };
  const statusColor = resolveStatusColor();
  const body = (
    <>
      <View style={styles.statusSlot}>
        <View style={[styles.statusDisc, { backgroundColor: withAlpha(statusColor, STATUS_WASH_ALPHA) }]}>
          <Icon name={STATUS_ICON[status]} size={14} color={statusColor} />
        </View>
      </View>

      {climbContent ?? (
        <>
          <View style={styles.textColumn}>
            <Text emphasized variant="body" numberOfLines={1}>
              {fallback.title}
            </Text>
            <Text variant="footnote" color={systemColors.secondaryLabel} numberOfLines={1}>
              {fallback.subtitle}
            </Text>
            {fallback.social ? (
              <Text variant="caption1" color={systemColors.secondaryLabel}>
                {fallback.social}
              </Text>
            ) : null}
          </View>
          {fallback.gradeLabel && fallback.gradeColor ? (
            <View style={[styles.gradePill, { backgroundColor: fallback.gradeColor }]}>
              <Text variant="caption1" color={getGradeTextColor(fallback.gradeColor)} style={styles.gradeText}>
                {fallback.gradeLabel}
              </Text>
            </View>
          ) : null}
          {fallback.picture}
        </>
      )}
    </>
  );
  return (
    <View>
      {wrap(body, [styles.row, { backgroundColor: systemColors.secondaryBackground }])}
      <View style={[styles.separator, { backgroundColor: systemColors.separator }]} />
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: spacing[3],
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[3],
  },
  statusSlot: {
    width: STATUS_DISC_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusDisc: {
    width: STATUS_DISC_SIZE,
    height: STATUS_DISC_SIZE,
    borderRadius: STATUS_DISC_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textColumn: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    gap: 2,
  },
  gradePill: {
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
    borderRadius: borderRadius.sm,
    flexShrink: 0,
  },
  gradeText: {
    fontWeight: '700',
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginStart: SESSION_HISTORY_SEPARATOR_INSET,
  },
});
