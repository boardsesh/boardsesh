import { parseTickTime } from '@boardsesh/profile-stats';
import type { TFunction } from 'i18next';
import { memo, useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import { useStoreList } from '../../hooks/use-store-list';
import { logClips } from '../../lib/attempts/log-clips';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import { useArchive, type Archive } from '../../lib/attempts/use-archive';
import { QueueSessionIdContext } from '../../providers/queue/queue-contexts';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import type { LogbookGroupUnit } from '../you/logbook-list-rows';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { attemptDate } from './attempt-view';
import { canFileUnder, logProject, repeatsOf } from './log-project';
import { openAttempts } from './open-attempts';

type ClimbProps = Omit<AttemptProject, 'sessionId' | 'tickUuid'>;

/** All saved attempts on a climb. The pictures are on the logs themselves. */
export function ProjectEntry(props: ClimbProps) {
  const { t } = useTranslation('video');
  const archive = useArchive();
  const sessionId = useContext(QueueSessionIdContext)?.sessionId ?? null;
  return archive ? (
    <Entry archive={archive} project={{ ...props, tickUuid: null, sessionId }} title={t('attempts.title')} />
  ) : null;
}

/**
 * The way to the videos of one log, for a row that has no menu to hold it (`useLogMenu`). Called only on the
 * viewer's own rows.
 */
export const LogEntry = memo(function LogEntry({ ascent }: { ascent: LogbookGroupUnit }) {
  const { t } = useTranslation('video');
  const archive = useArchive();
  const logs = repeatsOf(ascent) ?? [ascent];
  const clips = useStoreList(logClips.subscribe, () => logs.flatMap(({ uuid }) => logClips.of(uuid)));
  if (!archive || !canFileUnder(ascent)) {
    return null;
  }
  return (
    <Entry
      archive={archive}
      project={logProject(ascent)}
      climbedAt={ascent.climbedAt}
      title={clips.length > 0 || repeatsOf(ascent) ? t('attempts.title') : t('attempts.add')}
    />
  );
});

function Entry({
  archive,
  project,
  climbedAt,
  title,
}: {
  archive: Archive;
  project: AttemptProject;
  climbedAt?: string;
  title: string;
}) {
  const { t, i18n } = useTranslation('video');
  const { brandColors, systemColors } = useTheme();
  return (
    <PressableSurface
      accessibilityLabel={[
        title,
        project.climbName,
        climbedAt && attemptDate(parseTickTime(climbedAt).valueOf(), i18n.language),
        t('compare.angle', { angle: project.angle }),
        project.isMirror && t('attempts.mirror'),
      ]
        .filter(Boolean)
        .join(', ')}
      onPress={() => archive.current() && openAttempts(project, archive.owner)}
      style={styles.row}
      testID="open-my-attempts"
    >
      <Icon name="video" size={20} color={brandColors.primary} />
      <Text variant="subheadline" color={brandColors.primary} style={styles.words}>
        {title}
      </Text>
      <Icon name="chevron.right" size={16} color={systemColors.secondaryLabel} />
    </PressableSurface>
  );
}

export function storageLabel(clip: Attempt, isPosted: boolean, t: TFunction<'video'>) {
  const stored = clip.cloud ? t('attempts.both') : t('attempts.device');
  const local = clip.transferPending ? t('personal.pending') : stored;
  const remote = clip.cloud ? t('attempts.cloud') : t('attempts.missing');
  let where = clip.local ? local : remote;
  if (clip.isKept) {
    where = t('attempts.kept');
  } else if (clip.link) {
    where = clip.link === 'here' ? t('attempts.inPhotos') : t('attempts.missing');
  }
  return isPosted ? [where, t('attempts.shared')].join(' · ') : where;
}

const styles = StyleSheet.create({
  row: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[1],
  },
  words: { flex: 1, fontWeight: '600' },
});
