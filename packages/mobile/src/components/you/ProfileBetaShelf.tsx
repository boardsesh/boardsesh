import { memo, useCallback } from 'react';
import { useBetaShelfCollapse } from '../../lib/beta-shelf-collapse';
import { scopedRouter as router } from '../../lib/routing/scoped-navigation';
import { HostedVideoCard } from '../climb-videos/HostedVideoCard';
import { useOpenClimberVideo } from '../climb-videos/use-open-climber-video';
import { useUserVideos, type UserVideoItem } from '../climb-videos/use-user-videos';
import { BetaVideoCard } from '../play-drawer/BetaVideoCard';
import { usePostingSheet } from '../video-post/use-posting-sheet';
import { ProfileBetaShelfView } from './ProfileBetaShelfView';

const ON_THEIR_PAGE = { page: 'climber', isNamedBelow: false } as const;
const keyOf = ({ key }: UserVideoItem) => key;

type ProfileBetaShelfProps = {
  /** The climber whose beta videos to show (own id on the You tab). */
  userId: string;
  restrictedProfile?: boolean;
};

/**
 * Horizontal shelf of a climber's recent beta videos for the profile page,
 * with infinite scroll and a "See all" link to the full grid.
 * Renders nothing for climbers with no beta so it never wastes profile space.
 */
export const ProfileBetaShelf = memo(function ProfileBetaShelf({
  userId,
  restrictedProfile = false,
}: ProfileBetaShelfProps) {
  // Deliberately not gated on `expanded`: this shelf hides itself entirely when
  // the climber has no beta, so skipping the query while collapsed would strip
  // the header too and leave no way to unfold it again. That protection leans on
  // the empty-state guard below staying keyed to *real* results — if
  // `useUserVideos` ever returns placeholder rows while loading, revisit both
  // together. Covered by `__tests__/profile-beta-shelf-collapse.test.tsx`.
  const { items, isLoading, isLoadingMore, loadMore } = useUserVideos(userId, undefined, restrictedProfile);
  const { expanded, toggle } = useBetaShelfCollapse();
  const { open: showPosting, sheet } = usePostingSheet();
  const open = useOpenClimberVideo(userId, items, undefined, showPosting, restrictedProfile);
  const renderCard = useCallback(
    ({ item }: { item: UserVideoItem }) =>
      item.kind === 'video' ? (
        <HostedVideoCard video={item.video} size="compact" on={ON_THEIR_PAGE} onOpen={open} />
      ) : (
        <BetaVideoCard link={item.link.betaLink} size="compact" />
      ),
    [open],
  );

  const handleSeeAll = useCallback(() => {
    router.push({ pathname: '/users/[userId]/beta', params: { userId } });
  }, [userId]);

  return (
    <>
      <ProfileBetaShelfView
        items={items}
        renderItem={renderCard}
        keyExtractor={keyOf}
        isLoading={isLoading}
        isLoadingMore={isLoadingMore}
        expanded={expanded}
        onToggle={toggle}
        onLoadMore={loadMore}
        onSeeAll={handleSeeAll}
      />
      {sheet}
    </>
  );
});
