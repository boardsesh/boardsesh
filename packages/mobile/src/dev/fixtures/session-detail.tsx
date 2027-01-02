import { useStoryBottomInset } from '../stories/use-story-bottom-inset';
import type { SessionDetail, SessionFeedParticipant } from '@boardsesh/shared-schema';
import type { FlashListRef } from '@shopify/flash-list';
import { useNavigation } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { ChromeIconButton } from '../../components/ChromeIconButton';
import { SessionBetaFeature } from '../../components/session/beta/SessionBetaFeature';
import { SessionBetaShelf } from '../../components/session/beta/SessionBetaShelf';
import { stillsByTick } from '../../components/session/beta/use-session-beta';
import { sessionClimbRows, type SessionClimbsRow } from '../../components/session/climbs/session-climb-rows';
import { hardestSendOf } from '../../components/session/page/session-standing';
import { sessionHeaderOptions } from '../../components/session/page/session-header-options';
import { SessionOwnPills, SessionSocialPills } from '../../components/session/page/SessionActions';
import { SessionPageHeader } from '../../components/session/page/SessionPageHeader';
import { SessionDetailView } from '../../components/session/SessionDetailView';
import type { SessionWorkoutView } from '../../components/session/workout/types';
import type { SessionBetaItem } from '../../lib/climb-videos/session-page-videos';
import { StoryClimbArtObserverProvider, StoryClimbThumbnail } from '../stories/StoryClimbRow';
import type { StoryRenderControls } from '../stories/types';
import { readFlashListViewport, useVisibleArtReadiness } from '../stories/use-visible-art-readiness';
import { useAllThere } from '../stories/VideoPageScene';
import { SessionClimbsStoryItem, sessionRowAssetId } from './session-climbs';
const noop = () => {};
const NO_BETA: readonly SessionBetaItem[] = [];
const renderShare = () => (
  <ChromeIconButton icon="share" role="action" appearance="bare" accessibilityLabel="Share" onPress={noop} />
);
type SessionDetailStoryProps = Partial<StoryRenderControls> & {
  session: SessionDetail;
  workout?: SessionWorkoutView | null;
  beta?: readonly SessionBetaItem[];
  /** The viewer's own, with nobody else in it. */
  isOnlyMine?: boolean;
  /** A day's logs without a session: nothing to like or to comment on. */
  isDaily?: boolean;
  /** Somebody else's: every climb has its bookmark. */
  hasBookmarks?: boolean;
  /** How far down the page it opens, in the default text size. Larger text makes the page longer. */
  scrolledBy?: number;
};
export function SessionDetailStory({
  session,
  workout = null,
  beta = NO_BETA,
  isOnlyMine = false,
  isDaily = false,
  hasBookmarks = false,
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
  const { rows } = useMemo(() => sessionClimbRows(session.ticks, workout, false), [session.ticks, workout]);
  const stills = useMemo(() => stillsByTick(beta), [beta]);
  const listRef = useRef<FlashListRef<SessionClimbsRow>>(null);
  const offset = scrolledBy * Math.max(1, useWindowDimensions().fontScale);
  const onLoad = useCallback(() => {
    if (listRef.current) {
      listRef.current.scrollToOffset({ offset, animated: false });
      onInitialViewport(readFlashListViewport(listRef.current, rows));
    }
  }, [rows, offset, onInitialViewport]);
  const renderItem = useCallback(
    ({ item }: { item: SessionClimbsRow }) => (
      <SessionClimbsStoryItem
        row={item}
        participantById={participantById.size > 1 ? participantById : null}
        stills={stills}
        hasBookmarks={hasBookmarks}
      />
    ),
    [participantById, stills, hasBookmarks],
  );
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
