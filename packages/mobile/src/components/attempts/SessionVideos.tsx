import { tickTimeMs } from '@boardsesh/profile-stats';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { StyleProp, ViewStyle } from 'react-native';
import { useIsOffline } from '../../hooks/use-is-offline';
import { hasFailed, isImporting, useImportJob, type ImportJob } from '../../lib/attempts/import-job-state';
import type { ReviewSession } from '../../lib/attempts/review-session';
import type { SessionVideoCounts } from '../../lib/attempts/session-videos';
import { validTimestamp } from '../../lib/attempts/types';
import { useArchive, useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { nowMs } from '../../lib/clock';
import { SessionPostOffer } from '../video-post/SessionPostOffer';
import { openReview, type ReviewIntent } from './open-review';
import { SessionVideosView } from './SessionVideosView';
import { useImportText } from './use-import-text';

type SessionVideosProps = {
  sessionId: string;
  startedAt?: string | null;
  endedAt?: string | null;
  /** The climber logged something here, so their videos can be matched. */
  hasLogs: boolean;
  /** Runs before the import opens over this screen. */
  onOpen?: () => void;
  style?: StyleProp<ViewStyle>;
};

const timeOf = (time?: string | null) => {
  const at = time ? tickTimeMs(time) : NaN;
  return validTimestamp(at) ? at : null;
};

/** The way from a session to the videos filmed during it. Nothing where private videos can't be kept. */
export function SessionVideos({ sessionId, startedAt, endedAt, hasLogs, onOpen, style }: SessionVideosProps) {
  const archive = useArchive();
  const session = useMemo(
    () => ({ id: sessionId, startedAt: timeOf(startedAt), endedAt: timeOf(endedAt) ?? nowMs() }),
    [sessionId, startedAt, endedAt],
  );
  const job = useImportJob(archive);
  const counts = useSessionCounts(archive, session, isImporting(job));
  if (!archive || !counts) {
    return null;
  }
  const open = (mode: ReviewIntent['mode']) => () => {
    onOpen?.();
    openReview(archive, mode, 'session', session);
  };
  if (job && (isImporting(job) || hasFailed(job))) {
    return <Importing job={job} onPress={open('resume')} style={style} />;
  }
  const postAction = counts.saved ? <SessionPostOffer archive={archive} session={session} onOpen={onOpen} /> : null;
  return <Offer {...counts} hasLogs={hasLogs} open={open} style={style} postAction={postAction} />;
}

function Importing({ job, ...row }: { job: ImportJob; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  const { text, detail } = useImportText(job);
  return <SessionVideosView {...row} title={text} detail={detail} />;
}

type OfferProps = SessionVideoCounts & {
  postAction: ReactNode;
  hasLogs: boolean;
  open: (mode: ReviewIntent['mode']) => () => void;
  style?: StyleProp<ViewStyle>;
};

function Offer({ waiting, saved, hasLogs, open, style, postAction }: OfferProps) {
  const { t } = useTranslation('video');
  const isOffline = useIsOffline();
  if (waiting) {
    return (
      <SessionVideosView
        title={t('bulk.resume', { number: waiting })}
        detail={t('bulk.entry.waiting')}
        onPress={open('resume')}
        postAction={isOffline ? null : postAction}
        style={style}
      />
    );
  }
  const detail = () => {
    if (isOffline) {
      return t('bulk.entry.offline');
    }
    if (saved) {
      return t('bulk.entry.saved', { count: saved });
    }
    return hasLogs ? t('bulk.entry.match') : t('bulk.entry.pick');
  };
  return (
    <SessionVideosView
      title={saved ? t('bulk.entry.more') : t('attempts.import')}
      detail={detail()}
      onPress={open('add')}
      postAction={isOffline ? null : postAction}
      style={style}
    />
  );
}

/**
 * Undefined until read, so the row never changes its mind on screen. Read once more when an import ends,
 * because only then every video is known to be from this session.
 */
function useSessionCounts(archive: Archive | null, session: ReviewSession, isBusy: boolean) {
  const revision = useArchiveRevision();
  const [read, setRead] = useState<{ archive: Archive; session: ReviewSession; counts: SessionVideoCounts }>();
  useEffect(() => {
    if (!archive) {
      return;
    }
    let here = true;
    void archive
      .sessionVideos(session)
      .catch(() => ({ waiting: 0, saved: 0 }))
      .then((counts) => {
        if (here && archive.current()) {
          setRead({ archive, session, counts });
        }
      });
    return () => {
      here = false;
    };
  }, [archive, session, revision, isBusy]);
  return read && read.archive === archive && read.session === session ? read.counts : undefined;
}
