import { boardTypeLabel } from '@boardsesh/board-constants';
import { formatGrade } from '@boardsesh/play-view';
import type { SessionFeedItem } from '@boardsesh/shared-schema';
import { useCallback, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { CardClimbWithBookmark } from '../../components/climb-later/ClimbLaterBookmarkView';
import type { WorkoutHeadlineView } from '../../components/session/workout/types';
import { AvatarGroup } from '../../components/you/AvatarGroup';
import { FeedSocialRowView } from '../../components/you/FeedSocialRowView';
import { SessionFeedCardView } from '../../components/you/SessionFeedCardView';
import { SESSION_HERO_BOOKMARK_TOP } from '../../components/you/feed-hero-media';
import { SessionFeedHeroView } from '../../components/you/SessionFeedHeroView';
import { SessionGradeStripView } from '../../components/you/SessionGradeStripView';
import { SessionVideosView } from '../../components/you/SessionVideosView';
import type { SessionVideos } from '../../lib/climb-videos/session-videos';
import { StoryBoard } from '../stories/StoryBoard';
import type { StoryRenderControls } from '../stories/types';
import { STORY_CLIMBS } from './climbs';

const noop = () => {};
const formatStoryGrade = (grade: string | null | undefined, board?: string | null) =>
  formatGrade(grade, 'v-grade', board);

/** Local interaction adapter for the same feed card used by Home and Sessions. */
export function SessionFeedStoryCard({
  session,
  workoutHeadline,
  bookmark,
  videos,
  onReady = noop,
  onError = noop,
}: {
  session: SessionFeedItem;
  workoutHeadline?: WorkoutHeadlineView;
  bookmark?: ReactNode;
  /** In place of the hardest send, as on the live card. */
  videos?: SessionVideos;
  onReady?: StoryRenderControls['onReady'];
  onError?: StoryRenderControls['onError'];
}) {
  const { t } = useTranslation('session');
  const [voted, setVoted] = useState(false);
  const toggleVote = useCallback(() => setVoted((previous) => !previous), []);
  const hero = session.hardestSend ? (
    <CardClimbWithBookmark bookmark={bookmark} bookmarkTop={SESSION_HERO_BOOKMARK_TOP}>
      <SessionFeedHeroView
        tick={session.hardestSend}
        displayGrade={formatStoryGrade(session.hardestSend.difficultyName, session.hardestSend.boardType)}
        media={
          <View style={{ width: 84, height: 104 }}>
            <StoryBoard climb={STORY_CLIMBS[0]} onReady={onReady} onError={onError} />
          </View>
        }
      />
    </CardClimbWithBookmark>
  ) : undefined;
  return (
    <SessionFeedCardView
      session={session}
      metaLine={session.boardTypes.map(boardTypeLabel).join(' · ')}
      duration={t('summary.minutes', { count: session.durationMinutes ?? 74 })}
      displayHardestGrade={formatStoryGrade(
        session.hardestGrade,
        session.hardestSend?.boardType ?? session.boardTypes[0],
      )}
      onPress={noop}
      workoutHeadline={workoutHeadline}
      avatars={<AvatarGroup participants={session.participants} size={40} fallback="monogram" interactive={false} />}
      gradeStrip={
        <SessionGradeStripView
          distribution={session.gradeDistribution}
          totalSends={session.totalSends}
          boardName={session.boardTypes[0]}
          formatAnyBoardGrade={formatStoryGrade}
          isLine
        />
      }
      hero={
        videos?.videos.length ? (
          <SessionVideosView {...videos} onOpen={noop} onOpenSession={noop} onPosterError={noop} bookmark={bookmark} />
        ) : (
          hero
        )
      }
      social={
        <FeedSocialRowView
          voted={voted}
          count={session.upvotes + Number(voted)}
          commentCount={session.commentCount}
          onVote={toggleVote}
          onOpenComments={noop}
          isLabelled
        />
      }
    />
  );
}
