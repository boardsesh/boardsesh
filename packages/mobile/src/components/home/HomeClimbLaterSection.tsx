import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { toBoardName } from '@boardsesh/board-config';
import { useDisplayGrade } from '../../hooks/use-display-grade';
import { track } from '../../lib/analytics';
import { formatRenderBoardLabel } from '../../lib/boards/climb-render-board';
import { toSchemaClimb } from '../../lib/climb-types';
import { hapticLight } from '../../lib/haptics';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { smartPlaylistHref } from '../../lib/smart-playlists';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import type { ClimbArtThumbnail } from '../ClimbArtCard';
import { ShelfSection } from '../ShelfHeader';
import { ClimbPoster } from './cards/ClimbPoster';
import type { HomeCardClimb } from './cards/home-card-climb';
import { HomeCardShelf } from './cards/HomeCardShelf';
import { useClimbLaterShelf, type ClimbLaterShelf, type ClimbLaterShelfRow } from './use-climb-later-shelf';

/**
 * "Climb later" (#6002): the climbs saved last that are not sent yet, on any
 * board, one tap from the player. Draws nothing until there is one, and nothing
 * while signed out or on a server without the list.
 */
export const HomeClimbLaterSection = memo(function HomeClimbLaterSection({
  projectsShow,
}: {
  /** Back to your projects is on Home too: its climbs are left out here. */
  projectsShow: boolean;
}) {
  const router = useRouter();
  const { openPlayDrawer } = useDrawerHost();
  const shelf = useClimbLaterShelf({ projectsShow });
  const { resolveGrade } = useDisplayGrade();

  const openClimb = useCallback(
    ({ climb, board }: ClimbLaterShelfRow) => {
      hapticLight();
      track(SHARED_EVENTS.HomeSectionTapped, { section: 'climbLater', target: 'climb' });
      // The climb itself, not a link to it: it is here already, holds and all.
      openClimbInPlayDrawer(
        { kind: 'climb', climb: toSchemaClimb(climb), boardConfig: board },
        { openPlayDrawer, router },
      );
    },
    [openPlayDrawer, router],
  );
  const openAll = useCallback(() => {
    hapticLight();
    track(SHARED_EVENTS.HomeSectionTapped, { section: 'climbLater', target: 'all' });
    // With its anchor, as the projects shelf opens its list.
    router.push(smartPlaylistHref('CLIMB_LATER', 'home'), { withAnchor: true });
  }, [router]);

  return shelf ? (
    <HomeClimbLaterSectionView shelf={shelf} resolveGrade={resolveGrade} onOpenClimb={openClimb} onOpenAll={openAll} />
  ) : null;
});

type ResolveGrade = (climb: ClimbLaterShelfRow['climb'], boardName: string) => { label: string };

export const HomeClimbLaterSectionView = memo(function HomeClimbLaterSectionView({
  shelf,
  resolveGrade,
  onOpenClimb,
  onOpenAll,
  Thumbnail,
}: {
  shelf: ClimbLaterShelf;
  resolveGrade: ResolveGrade;
  onOpenClimb: (row: ClimbLaterShelfRow) => void;
  onOpenAll: () => void;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
}) {
  const { t } = useTranslation(['feed', 'common']);
  const { rows, total } = shelf;
  const title = t('common:climbLater.title');
  const seeAll =
    rows.length > 0 && total > rows.length
      ? t('mobile.home.sections.climbLater.seeAllCount', { count: total })
      : t('mobile.home.sections.climbLater.seeAll');
  const action = useMemo(
    () => ({
      label: seeAll,
      onPress: onOpenAll,
      accessibilityLabel: `${seeAll}, ${title}`,
      testID: 'home-climb-later-all',
    }),
    [seeAll, onOpenAll, title],
  );
  const cards = useSavedClimbCards(rows, resolveGrade);
  const openAt = useCallback(
    (position: number) => {
      const row = rows[position];
      if (row) {
        onOpenClimb(row);
      }
    },
    [rows, onOpenClimb],
  );
  const renderCard = useCallback(
    ({ climb, accessibilityLabel, testID }: SavedClimbCard, position: number) => (
      <ClimbPoster
        climb={climb}
        accessibilityLabel={accessibilityLabel}
        position={position}
        onOpen={openAt}
        testID={testID}
        Thumbnail={Thumbnail}
      />
    ),
    [openAt, Thumbnail],
  );
  return (
    <ShelfSection title={title} action={action} testID="home-section-climb-later">
      {cards.length > 0 ? <HomeCardShelf items={cards} keyOf={keyOfCard} renderCard={renderCard} /> : null}
    </ShelfSection>
  );
});

type SavedClimbCard = { key: string; climb: HomeCardClimb; accessibilityLabel: string; testID: string };
const keyOfCard = ({ key }: SavedClimbCard) => key;

/** The card draws the board and the name. Its grade, its board and the angle it was saved at are read out. */
function useSavedClimbCards(rows: readonly ClimbLaterShelfRow[], resolveGrade: ResolveGrade): SavedClimbCard[] {
  const { t } = useTranslation(['playlists', 'climbs']);
  const { t: tBoards } = useTranslation('boards');
  return useMemo(
    () =>
      rows.map(({ climb, board, savedAngle }) => {
        const { label: grade } = resolveGrade(climb, board.boardName);
        // The grade can come from another angle than the one the climb opens at.
        const gradeAngle = climb.statsAngle != null && climb.statsAngle !== board.angle ? climb.statsAngle : null;
        const gradeAt =
          grade && gradeAngle !== null ? t('climbs:mobile.climbRow.setAngleMarker', { angle: gradeAngle }) : null;
        const savedAt =
          savedAngle === null ? null : t('playlists:library.smart.climbLater.savedAt', { angle: savedAngle });
        const boardLabel = formatRenderBoardLabel(board, tBoards('mobile.boardDetail.spray.kind'));
        return {
          key: `${climb.boardType}:${climb.uuid}`,
          climb: {
            climbUuid: climb.uuid,
            name: climb.name,
            frames: climb.frames,
            board: {
              boardName: toBoardName(board.boardName),
              layoutId: board.layoutId,
              sizeId: board.sizeId,
              setIds: board.setIds,
            },
          },
          accessibilityLabel: [climb.name, grade, gradeAt, boardLabel, savedAt].filter(Boolean).join(', '),
          testID: `home-climb-later-${climb.uuid}`,
        };
      }),
    [rows, resolveGrade, t, tBoards],
  );
}
