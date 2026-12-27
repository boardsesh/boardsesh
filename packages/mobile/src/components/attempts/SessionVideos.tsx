import { tickTimeMs } from '@boardsesh/profile-stats';
import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { StyleProp, ViewStyle } from 'react-native';
import { useIsOffline } from '../../hooks/use-is-offline';
import { hasFailed, isImporting, useImportJob, type ImportJob } from '../../lib/attempts/import-job-state';
import type { SessionVideoCounts } from '../../lib/attempts/session-videos';
import { validTimestamp } from '../../lib/attempts/types';
import { useArchive } from '../../lib/attempts/use-archive';
import { nowMs } from '../../lib/clock';
import { SessionPostOffer } from '../video-post/SessionPostOffer';
import { openSessionVideos } from './open-attempts';
import { openReview, type ReviewIntent } from './open-review';
import { SessionVideosView } from './SessionVideosView';
import { useImportText } from './use-import-text';
import { useSessionCounts } from './use-session-counts';

type SessionVideosProps = {
  sessionId: string;
  /** What the screen it is on calls the session. */
  title: string;
  startedAt?: string | null;
  endedAt?: string | null;
  /** The climber logged something here, so their videos can be matched. */
  hasLogs: boolean;
  /** Runs before the import or the videos open over this screen. */
  onOpen?: () => void;
  style?: StyleProp<ViewStyle>;
};

const timeOf = (time?: string | null) => {
  const at = time ? tickTimeMs(time) : NaN;
  return validTimestamp(at) ? at : null;
};

/** The way from a session to the videos filmed during it. Nothing where private videos can't be kept. */
export function SessionVideos({ sessionId, title, startedAt, endedAt, hasLogs, onOpen, style }: SessionVideosProps) {
  const archive = useArchive();
  const session = useMemo(
    () => ({ id: sessionId, startedAt: timeOf(startedAt), endedAt: timeOf(endedAt) ?? nowMs() }),
    [sessionId, startedAt, endedAt],
  );
  const isOffline = useIsOffline();
  const job = useImportJob(archive);
  const counts = useSessionCounts(archive, session);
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
  const seeSaved = () => {
    onOpen?.();
    openSessionVideos({ session, title }, archive.owner);
  };
  const postAction = counts.saved ? <SessionPostOffer archive={archive} session={session} onOpen={onOpen} /> : null;
  return (
    <SessionVideosOffer
      {...counts}
      hasLogs={hasLogs}
      isOffline={isOffline}
      open={open}
      onSeeSaved={seeSaved}
      style={style}
      postAction={postAction}
    />
  );
}

function Importing({ job, ...row }: { job: ImportJob; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  const { text, detail } = useImportText(job);
  return <SessionVideosView {...row} title={text} detail={detail} />;
}

type OfferProps = SessionVideoCounts & {
  isOffline: boolean;
  postAction: ReactNode;
  hasLogs: boolean;
  open: (mode: ReviewIntent['mode']) => () => void;
  onSeeSaved: () => void;
  style?: StyleProp<ViewStyle>;
};

/** What a tap does here: sort what waits, or else see what is saved, or else import the first ones. */
export function SessionVideosOffer(offer: OfferProps) {
  const { waiting, saved, hasLogs, isOffline, open, onSeeSaved, style } = offer;
  const { t } = useTranslation('video');
  const postAction = isOffline ? null : offer.postAction;
  if (waiting) {
    return (
      <SessionVideosView
        title={t('bulk.resume', { number: waiting })}
        detail={t('bulk.entry.waiting')}
        onPress={open('resume')}
        postAction={postAction}
        style={style}
      />
    );
  }
  if (saved) {
    return (
      <SessionVideosView
        title={t('yours.title')}
        detail={t('bulk.entry.saved', { count: saved })}
        onPress={onSeeSaved}
        postAction={postAction}
        style={style}
      />
    );
  }
  const detail = () => {
    if (isOffline) {
      return t('bulk.entry.offline');
    }
    return hasLogs ? t('bulk.entry.match') : t('bulk.entry.pick');
  };
  return <SessionVideosView title={t('attempts.import')} detail={detail()} onPress={open('add')} style={style} />;
}
