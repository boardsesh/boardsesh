import { toBoardName } from '@boardsesh/board-config';
import { useLogbook, type LogbookEntry } from '@boardsesh/board-react';
import { parseTickTime } from '@boardsesh/profile-stats';
import { FlashList } from '@shopify/flash-list';
import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useLocalClimbTicks } from '../../hooks/use-local-climb-ticks';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { PressableSurface } from '../PressableSurface';
import { SheetTopBar } from '../SheetTopBar';
import { Text } from '../Text';
import { attemptDate, attachableLogs } from './attempt-view';

type Props = {
  project: AttemptProject;
  clips: Attempt[];
  onLink: (tickUuid: string | null) => void;
  onCancel: () => void;
  busy: boolean;
};

const key = (entry: LogbookEntry) => entry.uuid;

export function AttachAttempts({ project, clips, onLink, onCancel, busy }: Props) {
  const { t } = useTranslation('video');
  const board = toBoardName(project.boardName);
  const uuids = useMemo(() => [project.climbUuid], [project]);
  const { logbook, fetchedUuids } = useLogbook(board, uuids);
  const local = useLocalClimbTicks(board, project.climbUuid, !fetchedUuids.has(project.climbUuid));
  const logs = useMemo(() => attachableLogs(project, clips, logbook, local ?? []), [project, clips, logbook, local]);
  const renderRow = useCallback(
    ({ item }: { item: LogbookEntry }) => <LogChoice entry={item} busy={busy} onLink={onLink} />,
    [busy, onLink],
  );
  const targetsOriginalLog =
    project.tickUuid && clips.every((clip) => clip.angle === project.angle && clip.isMirror === project.isMirror);
  return (
    <View style={styles.fill}>
      <SheetTopBar title={t('attempts.attach')} leading={{ kind: 'back', onPress: onCancel, disabled: busy }} />
      <FlashList
        data={logs}
        keyExtractor={key}
        renderItem={renderRow}
        ListHeaderComponent={
          <View style={styles.stack}>
            <Text variant="body">{t('attempts.chooseLog')}</Text>
            {targetsOriginalLog ? (
              <Button title={t('attempts.thisLog')} onPress={() => onLink(project.tickUuid)} disabled={busy} />
            ) : null}
            {clips.some((clip) => clip.tickUuid !== null) ? (
              <Button title={t('attempts.unlink')} onPress={() => onLink(null)} variant="tonal" disabled={busy} />
            ) : null}
          </View>
        }
        ListEmptyComponent={targetsOriginalLog ? null : <Text variant="body">{t('attempts.noLogs')}</Text>}
        contentContainerStyle={styles.content}
      />
    </View>
  );
}

const LogChoice = memo(function LogChoice({
  entry,
  onLink,
  busy,
}: Pick<Props, 'onLink' | 'busy'> & { entry: LogbookEntry }) {
  const { t, i18n } = useTranslation('video');
  const { t: you } = useTranslation('you');
  const { systemColors } = useTheme();
  const title = [
    attemptDate(parseTickTime(entry.climbed_at).valueOf(), i18n.language),
    t('compare.angle', { angle: entry.angle }),
    entry.is_mirror && t('attempts.mirror'),
  ]
    .filter(Boolean)
    .join(' · ');
  const detail = [
    entry.is_ascent && t('attempts.sent'),
    you('mobile.logbook.tries', { count: Math.max(1, entry.tries) }),
    entry.comment?.trim(),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <PressableSurface
      style={[styles.log, { borderBottomColor: systemColors.separator }]}
      onPress={() => onLink(entry.uuid)}
      accessibilityLabel={[title, detail].join(', ')}
      disabled={busy}
    >
      <Text variant="headline">{title}</Text>
      <Text variant="subheadline" color={systemColors.secondaryLabel}>
        {detail}
      </Text>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: spacing[4] },
  stack: { gap: spacing[2], paddingVertical: spacing[3] },
  log: { paddingVertical: spacing[3], minHeight: 48, gap: spacing[1], borderBottomWidth: StyleSheet.hairlineWidth },
});
