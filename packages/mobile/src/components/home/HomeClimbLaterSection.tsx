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
import { HomeClimbCards, type HomeClimbCard } from './HomeClimbCards';
import { useClimbLaterShelf, type ClimbLaterShelf, type ClimbLaterShelfRow } from './use-climb-later-shelf';

/**
 * "Climb later" (#6002): the three climbs saved last that are not sent yet, on any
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

type ResolveGrade = (climb: ClimbLaterShelfRow['climb'], boardName: string) => { label: string; color?: string | null };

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
  return (
    <ShelfSection title={title} action={action} testID="home-section-climb-later">
      {cards.length > 0 ? <HomeClimbCards cards={cards} size="compact" onOpen={openAt} Thumbnail={Thumbnail} /> : null}
    </ShelfSection>
  );
});

function useSavedClimbCards(rows: readonly ClimbLaterShelfRow[], resolveGrade: ResolveGrade): HomeClimbCard[] {
  const { t } = useTranslation(['playlists', 'climbs']);
  const { t: tBoards } = useTranslation('boards');
  return useMemo(() => {
    const labelled = rows.map((row) => ({
      ...row,
      boardLabel: formatRenderBoardLabel(row.board, tBoards('mobile.boardDetail.spray.kind')),
    }));
    // Every card names its board once they are not all the same, or none does.
    const hasSeveralBoards = new Set(labelled.map(({ boardLabel }) => boardLabel)).size > 1;
    return labelled.map(({ climb, board, savedAngle, boardLabel }) => {
      const { label: grade, color } = resolveGrade(climb, board.boardName);
      // The grade can come from another angle than the one the climb opens at.
      const gradeAngle = climb.statsAngle != null && climb.statsAngle !== board.angle ? climb.statsAngle : null;
      const gradeAt =
        grade && gradeAngle !== null ? t('climbs:mobile.climbRow.setAngleMarker', { angle: gradeAngle }) : undefined;
      const savedText =
        savedAngle === null ? null : t('playlists:library.smart.climbLater.savedAt', { angle: savedAngle });
      // The climbers' own board is at the angle they saved it at: every card would repeat it.
      const isSavedAngleNews = hasSeveralBoards || savedAngle !== board.angle;
      return {
        key: `${climb.boardType}:${climb.uuid}`,
        climbUuid: climb.uuid,
        name: climb.name,
        frames: climb.frames,
        board: {
          boardName: toBoardName(board.boardName),
          layoutId: board.layoutId,
          sizeId: board.sizeId,
          setIds: board.setIds,
        },
        grade: grade || null,
        gradeColor: color ?? undefined,
        detail: [gradeAt, hasSeveralBoards ? boardLabel : null, isSavedAngleNews ? savedText : null].filter(
          (line): line is string => !!line,
        ),
        accessibilityLabel: [climb.name, grade, gradeAt, boardLabel, savedText].filter(Boolean).join(', '),
        testID: `home-climb-later-${climb.uuid}`,
      };
    });
  }, [rows, resolveGrade, t, tBoards]);
}
