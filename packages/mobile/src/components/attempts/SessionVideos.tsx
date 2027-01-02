import { tickTimeMs } from '@boardsesh/profile-stats';
import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { StyleProp, ViewStyle } from 'react-native';
import { useIsOffline } from '../../hooks/use-is-offline';
import { useImportJob, useImportState, type ImportJob } from '../../lib/attempts/import-job-state';
import type { ReviewSession } from '../../lib/attempts/review-session';
import type { SessionVideoCounts } from '../../lib/attempts/session-videos';
import { validTimestamp } from '../../lib/attempts/types';
import { useArchive, type Archive } from '../../lib/attempts/use-archive';
import { nowMs } from '../../lib/clock';
import { SessionPostOffer } from '../video-post/SessionPostOffer';
import { openSessionVideos } from './open-attempts';
import { openReview, type ReviewIntent } from './open-review';
import { SessionVideosView } from './SessionVideosView';
import { useImportText } from './use-import-text';
import { useSessionCounts } from './use-session-counts';

type SessionVideosTarget = {
  sessionId: string;
  startedAt?: string | null;
  endedAt?: string | null;
  /** Runs before the import or the videos open over this screen. */
  onOpen?: () => void;
};

type SessionVideosProps = SessionVideosTarget & {
  /** What the screen it is on calls the session. */
  title: string;
  /** The climber logged something here, so their videos can be matched. */
  hasLogs: boolean;
  style?: StyleProp<ViewStyle>;
};

const timeOf = (time?: string | null) => {
  const at = time ? tickTimeMs(time) : NaN;
  return validTimestamp(at) ? at : null;
};

export type SessionVideosState = {
  archive: Archive;
  session: ReviewSession;
  counts: SessionVideoCounts;
  /** An import that runs, or that stopped. */
  hasImport: boolean;
  isOffline: boolean;
  open: (mode: ReviewIntent['mode']) => () => void;
  /** There is nothing to say but that videos can be imported. */
  isFirstImport: boolean;
};

/** What there is to do with the videos filmed during a session. Null until it is known, and where none can be kept. */
export function useSessionVideos(
  { sessionId, startedAt, endedAt, onOpen }: SessionVideosTarget,
  isOn = true,
): SessionVideosState | null {
  const archive = useArchive();
  const session = useMemo(
    () => ({ id: sessionId, startedAt: timeOf(startedAt), endedAt: timeOf(endedAt) ?? nowMs() }),
    [sessionId, startedAt, endedAt],
  );
  const isOffline = useIsOffline();
  const hasImport = useImportState(archive) !== null;
  const counts = useSessionCounts(archive, isOn ? session : undefined);
  if (!isOn || !archive || !counts) {
    return null;
  }
  const open = (mode: ReviewIntent['mode']) => () => {
    onOpen?.();
    openReview(archive, mode, 'session', session);
  };
  const isFirstImport = !hasImport && !isOffline && !counts.waiting && !counts.saved;
  return { archive, session, counts, hasImport, isOffline, open, isFirstImport };
}

/** The way from a session to the videos filmed during it. Nothing where private videos can't be kept. */
export function SessionVideos({ title, hasLogs, style, ...target }: SessionVideosProps) {
  const state = useSessionVideos(target);
  return state ? (
    <SessionVideosRow state={state} title={title} hasLogs={hasLogs} onOpen={target.onOpen} style={style} />
  ) : null;
}

/** The same as a row, for a screen that reads the state itself. */
export function SessionVideosRow({
  state: { archive, session, counts, hasImport, isOffline, open },
  title,
  hasLogs,
  onOpen,
  style,
}: Pick<SessionVideosProps, 'title' | 'hasLogs' | 'onOpen' | 'style'> & { state: SessionVideosState }) {
  if (hasImport) {
    return <Importing archive={archive} onPress={open('resume')} style={style} />;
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

type ImportingProps = { onPress: () => void; style?: StyleProp<ViewStyle> };

function Importing({ archive, ...row }: ImportingProps & { archive: Archive }) {
  const job = useImportJob(archive);
  return job ? <ImportProgress job={job} {...row} /> : null;
}

function ImportProgress({ job, ...row }: ImportingProps & { job: ImportJob }) {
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
