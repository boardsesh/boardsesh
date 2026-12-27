import { useAlbum } from './use-album';
import { usePersonalStorage } from './use-personal-storage';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { videoLibrary } from '../../../../modules/video-intake/src/library';
import { useArchive, useArchiveRevision, type Archive } from '../../../lib/attempts/use-archive';
import type { ProjectUsage } from '../../../lib/attempts/types';
import { formatStorageSize } from '../../../lib/format-storage-size';
import { openReview, useReviewSummary } from '../../attempts/open-review';
import { useFindVideos } from '../../attempts/use-find-videos';
import { openAllVideos } from '../../attempts/open-attempts';
import type { MoreSection, MoreRow } from '../../MoreForm.types';

/** No analytics wrapper. Names and project sizes belong only on this device. */
export function useArchiveSections(): MoreSection[] {
  const { t } = useTranslation('video');
  const archive = useArchive();
  const revision = useArchiveRevision();
  const inbox = useReviewSummary(archive);
  const [usage, setUsage] = useState<{ archive: Archive; projects: ProjectUsage[] | null }>();
  const lost = useFindVideos(archive);
  const album = useAlbum(archive);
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
        rows: [{ kind: 'info', key: 'failure', label: t('yours.title'), body: t('attempts.unavailable') }],
      },
    ];
  }
  const total = (field: 'count' | 'localBytes' | 'cloudBytes' | 'reclaimable') =>
    projects.reduce((sum, project) => sum + project[field], 0);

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
      title: t('yours.title'),
      footer: videoLibrary !== null ? t('storage.localLinked') : t('storage.local'),
      rows: [
        {
          kind: 'nav',
          key: 'library',
          label: t('yours.filterAll'),
          value: String(total('count')),
          onPress: () => archive.current() && openAllVideos(archive.owner),
        },
        {
          kind: 'nav',
          key: 'import',
          label: t('attempts.import'),
          onPress: () => openReview(archive, 'add'),
        },
        ...waiting,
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
  return sections;
}
