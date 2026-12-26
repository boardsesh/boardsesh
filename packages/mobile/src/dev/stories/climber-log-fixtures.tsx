// Invented climbers for the Climbers stories. Nobody here is a real account.
import { useState } from 'react';
import { NOTE_ROW_PICTURE } from '../../components/play-drawer/climbers/ClimberNoteRow';
import type { ClimberEntry, ClimberLog, EntryContext } from '../../components/play-drawer/climbers/climber-log-model';
import { formatClimbSubtitle } from '../../components/play-drawer/logbook/log-lines';
import { FeedSocialRowView } from '../../components/you/FeedSocialRowView';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { nowMs } from '../../lib/clock';
import { LOG_VIDEOS } from '../fixtures/log-videos';
import { StoryLogVideos } from './StoryLogVideos';

const DAY_MS = 24 * 60 * 60_000;
export const STORY_BOARD = 'kilter';
export const STORY_ANGLE = 40;
/** V4 on the shared difficulty scale: the grade the invented climb has. */
export const STORY_GRADE_ID = 18;
export const STORY_SUBTITLE = formatClimbSubtitle('Guessing Games', 'V4');

const noop = () => {};

function daysAgo(days: number): string {
  return new Date(nowMs() - days * DAY_MS).toISOString();
}

export function storyLog(name: string, overrides: Partial<ClimberLog> = {}): ClimberLog {
  const slug = name.toLowerCase().replaceAll(' ', '-');
  return {
    uuid: `story-log-${slug}`,
    userId: `story-${slug}`,
    userDisplayName: name,
    userAvatarUrl: null,
    climbUuid: 'story-climb',
    angle: STORY_ANGLE,
    isMirror: false,
    status: 'send',
    attemptCount: 1,
    quality: null,
    effectiveQuality: null,
    difficulty: null,
    comment: '',
    climbedAt: daysAgo(3),
    upvotes: 0,
    userVote: 0,
    commentCount: 0,
    sharedSends: null,
    ...overrides,
  };
}

export const NOTED_LOGS: readonly ClimberLog[] = [
  storyLog('Mika Lind', {
    attemptCount: 4,
    comment: 'Heel hook on the start jug, then it is all about not rushing the cross.',
    climbedAt: daysAgo(1),
    upvotes: 6,
    userVote: 1,
    commentCount: 2,
    sharedSends: 41,
  }),
  storyLog('Tomas Reyes', {
    attemptCount: 11,
    difficulty: 20,
    comment: 'Way harder if you are short. Cut loose on the third move and swing back in.',
    climbedAt: daysAgo(6),
    upvotes: 1,
  }),
  storyLog('Priya Nair', {
    status: 'attempt',
    attemptCount: 7,
    angle: 45,
    comment: 'The left pinch is the whole climb. Get your thumb under it.',
    climbedAt: daysAgo(12),
    sharedSends: 9,
  }),
];

export const LIKE_YOU_LOGS: readonly ClimberLog[] = [
  storyLog('Jonas Weber', { attemptCount: 2, sharedSends: 38, upvotes: 2 }),
  storyLog('Ada Okafor', { status: 'flash', sharedSends: 27 }),
];

export const PLAIN_LOGS: readonly ClimberLog[] = [
  storyLog('Sofia Marchetti', { attemptCount: 5, climbedAt: daysAgo(1) }),
  storyLog('Ben', { status: 'flash', climbedAt: daysAgo(2) }),
  storyLog('Wilhelmina van der Straaten', { status: 'attempt', attemptCount: 3, climbedAt: daysAgo(4) }),
  storyLog('Noor Haddad', { attemptCount: 2, angle: 35, climbedAt: daysAgo(9), upvotes: 1 }),
  storyLog('Luc Bernard', { attemptCount: 14, climbedAt: daysAgo(20) }),
];

export const STORY_CONTEXT: EntryContext = {
  boardName: STORY_BOARD,
  followedUserIds: new Set(['story-tomas-reyes', 'story-ben']),
  sharedSendsByUser: new Map(),
};

/** The log as a server from before likes and replies sends it. */
export function withoutSocial(log: ClimberLog): ClimberLog {
  const { upvotes: _upvotes, userVote: _userVote, commentCount: _commentCount, sharedSends: _shared, ...older } = log;
  return older;
}

/** Like and reply with the counts held here, so a tap in a story answers. */
export function StoryLogSocial({ log, inThread = false }: { log: ClimberLog; inThread?: boolean }) {
  const [voted, setVoted] = useState(log.userVote === 1);
  const others = (log.upvotes ?? 0) - (log.userVote === 1 ? 1 : 0);
  return (
    <FeedSocialRowView
      voted={voted}
      count={others + (voted ? 1 : 0)}
      commentCount={log.commentCount ?? 0}
      onVote={() => setVoted((current) => !current)}
      onOpenComments={inThread ? undefined : noop}
      compact
    />
  );
}

/** A note with a posted video, a try with several, and one climber who wrote nothing. */
const VIDEOS_BY_CLIMBER: Partial<Record<string, LogVideos>> = {
  'story-mika-lind': LOG_VIDEOS.one,
  'story-priya-nair': LOG_VIDEOS.many,
  'story-sofia-marchetti': LOG_VIDEOS.two,
};
export const hasStoryVideos = ({ userId }: ClimberLog) => VIDEOS_BY_CLIMBER[userId] !== undefined;
export const renderStoryVideos = ({ log: { userId } }: ClimberEntry) => {
  const videos = VIDEOS_BY_CLIMBER[userId];
  return videos ? <StoryLogVideos videos={videos} style={NOTE_ROW_PICTURE} /> : null;
};
