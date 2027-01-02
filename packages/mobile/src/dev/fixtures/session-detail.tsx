import { useStoryBottomInset } from '../stories/use-story-bottom-inset';
import { formatGrade } from '@boardsesh/play-view';
import type { SessionDetail, SessionFeedParticipant } from '@boardsesh/shared-schema';
import type { FlashListRef } from '@shopify/flash-list';
import { useNavigation } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChromeIconButton } from '../../components/ChromeIconButton';
import { PressableSurface } from '../../components/PressableSurface';
import { SessionBetaFeature } from '../../components/session/beta/SessionBetaFeature';
import { SessionBetaShelf } from '../../components/session/beta/SessionBetaShelf';
import { hardestSendOf } from '../../components/session/page/session-standing';
import { sessionHeaderOptions } from '../../components/session/page/session-header-options';
import { SessionOwnPills, SessionSocialPills } from '../../components/session/page/SessionActions';
import { SessionPageHeader } from '../../components/session/page/SessionPageHeader';
import { SessionDetailView } from '../../components/session/SessionDetailView';
import { SessionTickRowView } from '../../components/session/SessionTickRowView';
import {
  WorkoutBlockSectionRow,
  WorkoutListSectionLabel,
  WorkoutPlannedClimbRow,
  WorkoutSetRowView,
} from '../../components/session/workout/WorkoutClimbsListRowsView';
import type { SessionWorkoutView } from '../../components/session/workout/types';
import {
  buildWorkoutClimbRows,
  plainTickRows,
  type WorkoutClimbsRow,
} from '../../components/session/workout/workout-climb-rows';
import { gradeBadgeColor } from '../../components/you/profile-chart-colors';
import type { SessionBetaItem } from '../../lib/climb-videos/session-page-videos';
import { sessionTickToClimb } from '../../lib/session-tick-mapping';
import { renderStoryClimbContent, StoryClimbArtObserverProvider, StoryClimbThumbnail } from '../stories/StoryClimbRow';
import type { StoryRenderControls } from '../stories/types';
import { readFlashListViewport, useVisibleArtReadiness } from '../stories/use-visible-art-readiness';
import { useAllThere } from '../stories/VideoPageScene';
import { STORY_BOARD, STORY_CLIMBS } from './climbs';
const noop = () => {};
const NO_BETA: readonly SessionBetaItem[] = [];
const renderShare = () => (
  <ChromeIconButton icon="share" role="action" appearance="bare" accessibilityLabel="Share" onPress={noop} />
);
const wrapClimbRow: import('../../components/session/SessionTickRowView').SessionTickRowViewProps['wrapClimbRow'] = (
  children,
  accessibilityLabel,
  style,
) => (
  <PressableSurface onPress={noop} accessibilityLabel={accessibilityLabel} style={style}>
    {children}
  </PressableSurface>
);
const formatStoryGrade = (grade: string | null | undefined, board?: string | null) =>
  formatGrade(grade, 'v-grade', board);
export function SessionClimbsStoryItem({ row }: { row: WorkoutClimbsRow }) {
  switch (row.type) {
    case 'tick': {
      const tick = {
        ...row.tick,
        frames: row.tick.frames ?? STORY_CLIMBS[0].frames,
        layoutId: STORY_BOARD.layoutId,
        renderBoard: {
          layoutId: STORY_BOARD.layoutId,
          sizeId: STORY_BOARD.sizeId,
          setIds: STORY_BOARD.setIds.split(',').map(Number),
        },
      };
      const climb = sessionTickToClimb(tick);
      return (
        <SessionTickRowView
          tick={tick}
          isMultiUser={false}
          onPress={noop}
          wrapClimbRow={wrapClimbRow}
          climbContent={climb ? renderStoryClimbContent({ ...STORY_BOARD, climb, showAscentStatus: false }) : undefined}
          gradeLabel={formatStoryGrade(row.tick.difficultyName, row.tick.boardType)}
          gradeColor={gradeBadgeColor(row.tick.difficultyName ?? '')}
        />
      );
    }
    case 'block':
      return <WorkoutBlockSectionRow stage={row.stage} />;
    case 'set':
      return (
        <WorkoutSetRowView
          climb={row.climb}
          setNumber={row.setNumber}
          repsPerSet={row.repsPerSet}
          tick={row.tick}
          thumbnail={
            <StoryClimbThumbnail
              {...STORY_BOARD}
              climbUuid={row.climb.climbUuid}
              frames={STORY_CLIMBS[0].frames}
              mirrored={row.climb.isMirror ?? false}
              size={{ width: 44, height: 56 }}
            />
          }
          onPress={noop}
        />
      );
    case 'climb':
      return <WorkoutPlannedClimbRow climb={row.climb} />;
    case 'offPlan':
      return <WorkoutListSectionLabel kind="offPlan" count={row.count} />;
    case 'crew':
      return <WorkoutListSectionLabel kind="crew" count={row.count} />;
  }
}
export const sessionRowAssetId = (row: WorkoutClimbsRow) => {
  if (row.type === 'tick') {
    return row.tick.climbUuid;
  } else {
    if (row.type === 'set') {
      return row.climb.climbUuid;
    } else {
      return null;
    }
  }
};
type SessionDetailStoryProps = Partial<StoryRenderControls> & {
  session: SessionDetail;
  workout?: SessionWorkoutView | null;
  beta?: readonly SessionBetaItem[];
  /** The viewer's own, with nobody else in it. */
  isOnlyMine?: boolean;
  /** A day's logs without a session: nothing to like or to comment on. */
  isDaily?: boolean;
  /** How far down the page it opens. */
  scrolledBy?: number;
};
export function SessionDetailStory({
  session,
  workout = null,
  beta = NO_BETA,
  isOnlyMine = false,
  isDaily = false,
  scrolledBy = 0,
  onReady = noop,
  onError = noop,
}: SessionDetailStoryProps) {
  const participantById = useMemo(
    () => new Map(session.participants.map((person) => [person.userId, person])),
    [session.participants],
  );
  // The climb that leads the page. The list's own readiness only knows of its rows.
  const leadClimb = useMemo(() => {
    if (beta.length > 1) {
      return undefined;
    }
    const [only] = beta;
    return (only ? only.tick : hardestSendOf(session.ticks, false)?.tick)?.climbUuid;
  }, [beta, session.ticks]);
  const isThere = useAllThere(leadClimb ? ['rows', leadClimb] : ['rows'], onReady);
  const onRows = useCallback(() => isThere('rows'), [isThere]);
  const { onDisplayed, onViewableItemsChanged, onInitialViewport } = useVisibleArtReadiness(sessionRowAssetId, onRows);
  const onArt = useCallback(
    (climbUuid: string) => {
      onDisplayed(climbUuid);
      isThere(climbUuid);
    },
    [onDisplayed, isThere],
  );
  const navigation = useNavigation();
  const bottomInset = useStoryBottomInset();
  const [isLiked, setIsLiked] = useState(false);
  const title = session.sessionName ?? 'October 26, 2026';
  useEffect(() => {
    navigation.setOptions(sessionHeaderOptions(title, true, renderShare));
  }, [navigation, title]);
  const rows = useMemo(
    () => (workout ? buildWorkoutClimbRows(session.ticks, workout).rows : plainTickRows(session.ticks).rows),
    [session.ticks, workout],
  );
  const listRef = useRef<FlashListRef<WorkoutClimbsRow>>(null);
  const onLoad = useCallback(() => {
    if (listRef.current) {
      listRef.current.scrollToOffset({ offset: scrolledBy, animated: false });
      onInitialViewport(readFlashListViewport(listRef.current, rows));
    }
  }, [rows, scrolledBy, onInitialViewport]);
  const renderItem = useCallback(({ item }: { item: WorkoutClimbsRow }) => <SessionClimbsStoryItem row={item} />, []);
  return (
    <StoryClimbArtObserverProvider onDisplayed={onArt} onError={onError}>
      <SessionDetailView
        listRef={listRef}
        onLoad={onLoad}
        loading={false}
        found
        title={title}
        lightGrade={session.hardestGrade ?? null}
        rows={rows}
        renderItem={renderItem}
        onViewableItemsChanged={onViewableItemsChanged}
        paddingBottom={bottomInset + 24}
        renderHeader={(room) => (
          <SessionPageHeader
            {...room}
            session={session}
            title={title}
            participantById={participantById}
            isOnlyMine={isOnlyMine}
            workout={workout}
            onOpenClimb={noop}
            actions={
              <>
                {isDaily ? null : (
                  <SessionSocialPills
                    isLiked={isLiked}
                    likes={session.upvotes + Number(isLiked)}
                    comments={session.commentCount}
                    onLike={() => setIsLiked((previous) => !previous)}
                    onOpenComments={noop}
                  />
                )}
                <SessionOwnPills onImport={isOnlyMine && !isDaily ? noop : null} onEdit={isOnlyMine ? noop : null} />
              </>
            }
            beta={beta.length > 0 ? <StoryBeta items={beta} participantById={participantById} /> : null}
            Thumbnail={StoryClimbThumbnail}
          />
        )}
      />
    </StoryClimbArtObserverProvider>
  );
}

/** `SessionBeta` without its server. */
function StoryBeta({
  items,
  participantById,
}: {
  items: readonly SessionBetaItem[];
  participantById: ReadonlyMap<string, SessionFeedParticipant>;
}) {
  const [first] = items;
  const handlers = { onOpenVideo: noop, onOpenClimb: noop, onPosterError: noop };
  const isMultiUser = participantById.size > 1;
  return (
    <>
      {items.length === 1 && first.kind === 'video' && first.tick ? (
        <SessionBetaFeature
          {...handlers}
          item={first}
          tick={first.tick}
          climber={participantById.get(first.tick.userId) ?? null}
          isMultiUser={isMultiUser}
          Thumbnail={StoryClimbThumbnail}
        />
      ) : (
        <SessionBetaShelf
          {...handlers}
          items={items}
          participantById={participantById}
          isMultiUser={isMultiUser}
          onPlayAll={noop}
          onOpenLink={noop}
        />
      )}
    </>
  );
}
