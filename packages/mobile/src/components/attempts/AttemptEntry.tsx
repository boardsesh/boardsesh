import { parseTickTime } from '@boardsesh/profile-stats';
import { attemptDate } from './attempt-view';
import { PostHogMaskView } from 'posthog-react-native';
import type { TFunction } from 'i18next';
import { memo, useContext, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import { useArchive, useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { QueueSessionIdContext } from '../../providers/queue/queue-contexts';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import type { LogbookGroupUnit } from '../you/logbook-list-rows';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { AttemptStill } from './AttemptStill';
import { openAttempts } from './open-attempts';

type ClimbProps = Omit<AttemptProject, 'sessionId' | 'tickUuid'>;

export function ProjectEntry(props: ClimbProps) {
  const archive = useArchive();
  const sessionId = useContext(QueueSessionIdContext)?.sessionId ?? null;
  return archive ? <Entry archive={archive} project={{ ...props, tickUuid: null, sessionId }} /> : null;
}

/** Called only on the viewer's own rows. Combined repeats open the climb, never an arbitrary sibling. */
export const LogEntry = memo(function LogEntry({ ascent }: { ascent: LogbookGroupUnit }) {
  const archive = useArchive();
  if (!archive || ascent.uuid.startsWith('temp-')) {
    return null;
  }
  const grouped = (ascent.groupItems?.length ?? 0) > 1;
  const project = {
    boardName: ascent.boardType,
    climbUuid: ascent.climbUuid,
    climbName: ascent.climbName,
    layoutId: ascent.layoutId,
    angle: ascent.angle,
    isMirror: ascent.isMirror,
    sessionId: ascent.sessionId ?? null,
    tickUuid: grouped ? null : ascent.uuid,
  };
  return (
    <Entry
      archive={archive}
      project={project}
      climbedAt={ascent.climbedAt}
      grouped={grouped ? ascent.groupItems : undefined}
    />
  );
});

function Entry({
  archive,
  project,
  grouped,
  climbedAt,
}: {
  archive: Archive;
  project: AttemptProject;
  grouped?: LogbookGroupUnit[];
  climbedAt?: string;
}) {
  const { t, i18n } = useTranslation('video');
  const { brandColors, systemColors } = useTheme();
  const revision = useArchiveRevision();
  const { boardName, climbUuid, tickUuid } = project;
  const scope = useMemo(
    () => ({ archive, boardName, climbUuid, tickUuid, grouped }),
    [archive, boardName, climbUuid, tickUuid, grouped],
  );
  const [latest, setLatest] = useState<{ scope: typeof scope; clip?: Attempt }>();
  useEffect(() => {
    let current = true;
    const read = async () => {
      const tickIds = grouped ? grouped.map(({ uuid }) => uuid) : [tickUuid ?? undefined];
      let clip: Attempt | undefined;
      for (const id of tickIds) {
        if (!current || !archive.current()) {
          return;
        }
        const [newest] = await archive.list({ boardName, climbUuid, tickUuid: id, limit: 1 });
        if (newest && (!clip || newest.recordedAt > clip.recordedAt)) {
          clip = newest;
        }
      }
      if (current && archive.current()) {
        setLatest({ scope, clip });
      }
    };
    void read().catch(() => {});
    return () => {
      current = false;
    };
  }, [scope, archive, revision, boardName, climbUuid, tickUuid, grouped]);
  const clip = latest?.scope === scope ? latest.clip : null;
  const title = tickUuid && !clip ? t('attempts.add') : t('attempts.title');
  const location = clip ? storageLabel(clip, t) : null;
  return (
    <PostHogMaskView>
      <PressableSurface
        accessibilityLabel={[
          title,
          project.climbName,
          climbedAt && attemptDate(parseTickTime(climbedAt).valueOf(), i18n.language),
          t('compare.angle', { angle: project.angle }),
          project.isMirror && t('attempts.mirror'),
          location,
        ]
          .filter(Boolean)
          .join(', ')}
        onPress={() => archive.current() && openAttempts(project, archive.owner)}
        style={styles.row}
        testID="open-my-attempts"
      >
        {clip ? (
          <AttemptStill archive={archive} attempt={clip} compact />
        ) : (
          <Icon name="video" size={20} color={brandColors.primary} />
        )}
        <Text variant="subheadline" color={brandColors.primary} style={styles.words}>
          {title}
        </Text>
        {location ? (
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.detail}>
            {location}
          </Text>
        ) : null}
        <Icon name="chevron.right" size={16} color={systemColors.secondaryLabel} />
      </PressableSurface>
    </PostHogMaskView>
  );
}

export function storageLabel(clip: Attempt, t: TFunction<'video'>) {
  const stored = clip.cloud ? t('attempts.both') : t('attempts.device');
  const local = clip.transferPending ? t('personal.pending') : stored;
  const remote = clip.cloud ? t('attempts.cloud') : t('attempts.missing');
  const where = clip.local ? local : remote;
  return clip.postId ? [where, t('attempts.shared')].join(' · ') : where;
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
  detail: { maxWidth: '38%' },
});
