import { useAlbum } from './use-album';
import { usePersonalStorage } from './use-personal-storage';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useArchive, useArchiveRevision, type Archive } from '../../../lib/attempts/use-archive';
import type { ProjectUsage } from '../../../lib/attempts/types';
import { formatStorageSize } from '../../../lib/format-storage-size';
import { openReview, useReviewSummary } from '../../attempts/open-review';
import { useFindVideos } from '../../attempts/use-find-videos';
import { openAttempts } from '../../attempts/open-attempts';
import { useFeatureFlag } from '../../../providers/feature-flags-provider';
import type { MoreSection, MoreRow } from '../../MoreForm.types';

/** No analytics wrapper. Names and project sizes belong only on this device. */
export function useArchiveSections(): MoreSection[] {
  const { t } = useTranslation('video');
  const { t: session } = useTranslation('session');
  const archive = useArchive();
  const revision = useArchiveRevision();
  const inbox = useReviewSummary(archive);
  const [usage, setUsage] = useState<{ archive: Archive; projects: ProjectUsage[] | null }>();
  const [listed, setListed] = useState(20);
  const lost = useFindVideos(archive);
  const album = useAlbum(archive);
  const mayLink = useFeatureFlag('video-links') === true;
  useEffect(() => {
    if (!archive) {
      return;
    }
    let here = true;
    void archive
      .usage()
      .catch(() => null)
      .then((projects) => {
        if (here && archive.current()) {
          setUsage({ archive, projects });
        }
      });
    return () => {
      here = false;
    };
  }, [archive, revision]);
  const personal = usePersonalStorage(
    archive,
    usage?.archive === archive ? (usage.projects?.reduce((sum, project) => sum + project.reclaimable, 0) ?? 0) : 0,
  );
  if (!archive || usage?.archive !== archive) {
    return [];
  }
  const { projects } = usage;
  if (!projects) {
    return [
      {
        key: 'archive',
        rows: [{ kind: 'info', key: 'failure', label: t('attempts.title'), body: t('attempts.unavailable') }],
      },
    ];
  }
  const total = (field: 'count' | 'localBytes' | 'cloudBytes' | 'reclaimable') =>
    projects.reduce((sum, project) => sum + project[field], 0);

  const rows: MoreRow[] = projects
    .slice(0, listed)
    .map(({ climbName, boardName, climbUuid, count, localBytes, cloudBytes }, index) => ({
      key: 'project-' + index,
      kind: 'nav',
      label: climbName || session('detail.unknownClimb'),
      subtitle: t('storage.amount', {
        number: count,
        local: formatStorageSize(localBytes),
        cloud: formatStorageSize(cloudBytes),
      }),
      onPress: () => {
        void archive
          .list({ boardName, climbUuid, limit: 1 })
          .then(([latest]) => {
            if (latest && archive.current()) {
              openAttempts({ ...latest, sessionId: null, tickUuid: null }, archive.owner);
            }
          })
          .catch(() => {});
      },
    }));
  if (projects.length > listed) {
    rows.push({ kind: 'button', key: 'more', label: t('settings.showMore'), onPress: () => setListed(listed + 20) });
  }
  const waiting: MoreRow[] = inbox.isWaiting
    ? [
        {
          kind: 'nav',
          key: 'review',
          label: inbox.count ? t('bulk.resume', { number: inbox.count }) : t('bulk.title'),
          onPress: () => openReview(archive, 'resume'),
        },
      ]
    : [];
  const find: MoreRow[] = [];
  if (lost.count) {
    find.push({ kind: 'info', key: 'lost', label: lost.title, body: lost.detail });
    if (lost.action) {
      find.push({ kind: 'button', key: 'find', label: lost.action, loading: lost.busy, onPress: lost.find });
    }
  }
  const sections: MoreSection[] = [
    ...(find.length ? [{ key: 'find', rows: find }] : []),
    {
      key: 'archive',
      title: t('attempts.title'),
      footer: mayLink ? t('storage.localLinked') : t('storage.local'),
      rows: [
        {
          kind: 'nav',
          key: 'import',
          label: t('attempts.import'),
          onPress: () => openReview(archive, 'add'),
        },
        ...waiting,
        { kind: 'value', key: 'count', label: t('storage.count'), value: String(total('count') + inbox.count) },
        {
          kind: 'value',
          key: 'local',
          label: t('attempts.device'),
          value: formatStorageSize(total('localBytes') + inbox.bytes),
        },
        { kind: 'value', key: 'provider', label: t('storage.provider'), value: formatStorageSize(total('cloudBytes')) },
      ],
    },
  ];
  if (album) {
    sections.push(album);
  }
  if (personal) {
    sections.push(personal);
  }
  if (rows.length) {
    sections.push({ key: 'projects', title: t('storage.projects'), footer: t('storage.review'), rows });
  }
  return sections;
}
