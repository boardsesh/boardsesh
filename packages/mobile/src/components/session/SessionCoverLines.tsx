import type { SessionDetailTick } from '@boardsesh/shared-schema';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { iosSystemColors } from '../../theme/ios-colors';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { Text } from '../Text';

/** White on a cover, a little quieter than the name. Still over 4.5:1 on its ground. */
const ON_COVER = 'rgba(255,255,255,0.86)';
const MAX_FONT_SCALE = 1.5;
const MARKS: Record<string, IconName> = { flash: 'flash.fill', send: 'tick.fill' };

/** What came of a log: "Flash", "Sent in 3", "4 tries, no send". */
export function useResultWords(): (tick: Pick<SessionDetailTick, 'status' | 'attemptCount'>) => string {
  const { t } = useTranslation('session');
  return ({ status, attemptCount }) => {
    // An old log can say 0, and nobody sends without a try.
    const count = Math.max(1, attemptCount);
    if (status === 'flash') {
      return t('mobile.climberLogs.resultFlash');
    }
    return status === 'send'
      ? t('mobile.climberLogs.resultSentIn', { count })
      : t('mobile.climberLogs.resultNoSend', { count });
  };
}

/** The words on a cover: the climb, what came of it and by whom, and the climber's own note. */
export const SessionCoverLines = memo(function SessionCoverLines({
  tick,
  climberName,
}: {
  tick: SessionDetailTick;
  /** In a session of several. */
  climberName: string | null;
}) {
  const { t } = useTranslation('session');
  const words = useResultWords()(tick);
  const note = tick.comment?.trim();
  return (
    <View style={styles.lines}>
      <Text
        variant="title3"
        emphasized
        color={iosSystemColors.white}
        numberOfLines={2}
        maxFontSizeMultiplier={MAX_FONT_SCALE}
      >
        {tick.climbName ?? t('detail.unknownClimb')}
      </Text>
      <View style={styles.result}>
        <Icon name={MARKS[tick.status] ?? 'circle'} size={14} color={iosSystemColors.white} />
        <Text
          variant="subheadline"
          color={ON_COVER}
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SCALE}
          style={styles.words}
        >
          {[words, climberName].filter(Boolean).join(' · ')}
        </Text>
      </View>
      {note ? (
        <Text variant="subheadline" color={ON_COVER} numberOfLines={2} maxFontSizeMultiplier={MAX_FONT_SCALE}>
          {t('mobile.sessionPage.quotedNote', { note })}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  lines: { gap: 1 },
  result: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  words: { flexShrink: 1 },
});
