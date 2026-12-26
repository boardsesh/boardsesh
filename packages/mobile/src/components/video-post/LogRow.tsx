import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import { nowMs } from '../../lib/clock';
import { isBeingSaved } from '../../lib/video-post/log-to-post';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { logTime, logWords } from '../climb-videos/log-words';
import { Icon } from '../Icon';
import { insetGroupedRowStyles } from '../InsetGroupedList';
import { logStatus } from '../play-drawer/logbook/logbook-note';
import { STATUS_GLYPHS } from '../play-drawer/logbook/LogbookHeadline';
import { PressableSurface } from '../PressableSurface';
import { SegmentedControl } from '../SegmentedControl';
import type { SegmentOption } from '../SegmentedControl.types';
import { Stepper } from '../Stepper';
import { Text } from '../Text';
import type { NewLog } from './use-save-new-log';

/** More than anyone counts. */
const MOST_TRIES = 999;

/** What the video goes on. `waiting` while the logbook has not answered, and then the server picks. */
export type LogOnPost =
  | { kind: 'log'; log: LogbookEntry }
  /** One they came from, before the logbook has it. */
  | { kind: 'unseen' }
  | { kind: 'new'; angle: number; climbedAt: string }
  | { kind: 'waiting' }
  /** The same where the server can't pick, so they wait for the logbook, or make a new log. */
  | { kind: 'getting'; hasFailed: boolean };

export type LogRowProps = {
  on: LogOnPost;
  disabled?: boolean;
  /** Who will see the video because of it, on the same line. */
  audience?: string;
  /** Null when there is nothing else to pick. */
  onPress: (() => void) | null;
};

/** The first row on the Post screen's card: the log that the video goes on. */
export function LogRow({ on, disabled = false, audience, onPress }: LogRowProps) {
  const { t } = useTranslation('video');
  const { t: sessionT } = useTranslation('session');
  const { systemColors, brandColors } = useTheme();
  const words = (): { title: string; line: string } => {
    switch (on.kind) {
      case 'log': {
        const { title, when } = logWords(on.log, nowMs(), t, sessionT);
        const saved = audience ? when : t('log.inLogbook', { when });
        return { title, line: isBeingSaved(on.log.uuid) ? t('log.beingSaved') : saved };
      }
      case 'new':
        return {
          title: t('log.newAt', { angle: on.angle }),
          line: t('log.newSaves', { when: logTime(on.climbedAt, nowMs(), t, sessionT) }),
        };
      case 'unseen':
        return { title: t('log.yours'), line: t('log.cameFrom') };
      case 'waiting':
        return { title: t('log.yours'), line: t('log.fits') };
      case 'getting':
        return { title: t('log.yours'), line: on.hasFailed ? t('log.failed') : t('log.loading') };
    }
  };
  const { title, line: about } = words();
  const line = [about, audience].filter(Boolean).join(' · ');
  const status = on.kind === 'log' ? logStatus(on.log) : null;
  const isSend = status !== null && status !== 'attempt';
  const content = (
    <>
      <View style={insetGroupedRowStyles.leading}>
        <Icon
          name={status === null ? 'logbook' : STATUS_GLYPHS[status]}
          size={22}
          color={isSend ? brandColors.success : systemColors.secondaryLabel}
        />
      </View>
      <View style={insetGroupedRowStyles.text}>
        <Text variant="body">{title}</Text>
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {line}
        </Text>
      </View>
    </>
  );
  if (!onPress) {
    return (
      <View style={insetGroupedRowStyles.row} accessible testID="post-log">
        {content}
      </View>
    );
  }
  return (
    <PressableSurface
      testID="post-log"
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${line}`}
      onPress={onPress}
      disabled={disabled}
      feedback="opacity"
      style={insetGroupedRowStyles.row}
    >
      {content}
      <Icon name="chevron.right" size={16} color={systemColors.tertiaryLabel} />
    </PressableSurface>
  );
}

export type NewLogFormProps = { form: NewLog; onChange: (form: NewLog) => void };

/** How it went, for a new log. A row of the same card. */
export function NewLogStatus({ form, onChange }: NewLogFormProps) {
  const { t } = useTranslation('video');
  const options: SegmentOption<NewLog['status']>[] = [
    { key: 'flash', label: t('log.flash') },
    { key: 'send', label: t('log.sent') },
    { key: 'attempt', label: t('log.attempt') },
  ];
  return (
    <View style={styles.status}>
      <SegmentedControl
        options={options}
        selectedKey={form.status}
        onSelect={(status) => onChange({ ...form, status })}
        accessibilityLabel={t('log.howItWent')}
      />
    </View>
  );
}

/** A flash took one try, so then there is nothing to count. */
export function NewLogTries({ form, onChange }: NewLogFormProps) {
  const { t } = useTranslation('video');
  return (
    <Stepper
      label={t('log.tries')}
      value={form.tries}
      min={1}
      max={MOST_TRIES}
      onChange={(tries) => onChange({ ...form, tries })}
    />
  );
}

const styles = StyleSheet.create({
  status: {
    minHeight: spacing[12],
    justifyContent: 'center',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[1],
  },
});
