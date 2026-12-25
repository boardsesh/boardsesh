import { memo, useCallback, useMemo, type ComponentType, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { BoardName } from '@boardsesh/shared-schema';
import { useDisplayGrade } from '../../hooks/use-display-grade';
import { track } from '../../lib/analytics';
import { formatRenderBoardLabel } from '../../lib/boards/climb-render-board';
import { toSchemaClimb } from '../../lib/climb-types';
import { hapticLight } from '../../lib/haptics';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { smartPlaylistHref } from '../../lib/smart-playlists';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { ArtRow } from '../ArtRow';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { InsetGroupedList } from '../InsetGroupedList';
import { ART_SLOTS } from '../art-slot';
import { HomeSectionFrame } from './HomeSectionFrame';
import { HomeSeeAllRow } from './HomeSeeAllRow';
import { useClimbLaterShelf, type ClimbLaterShelf, type ClimbLaterShelfRow } from './use-climb-later-shelf';

/** Module-level so `ClimbListThumbnail`'s memo can bail. */
const THUMBNAIL_SIZE = ART_SLOTS.large;

/**
 * "Climb later" (#6002): the three climbs saved last, on any board, one tap from
 * the player. Draws nothing until a climb is saved, and nothing while signed out
 * or on a server without the list.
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
      // The climb itself, not a link to it: a link has no room for the mirror.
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
type ThumbnailComponent = ComponentType<ComponentProps<typeof ClimbListThumbnail>>;

export const HomeClimbLaterSectionView = memo(function HomeClimbLaterSectionView({
  shelf,
  resolveGrade,
  onOpenClimb,
  onOpenAll,
  Thumbnail = ClimbListThumbnail,
}: {
  shelf: ClimbLaterShelf;
  resolveGrade: ResolveGrade;
  onOpenClimb: (row: ClimbLaterShelfRow) => void;
  onOpenAll: () => void;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ThumbnailComponent;
}) {
  const { t } = useTranslation(['feed', 'common']);
  const { rows, total } = shelf;
  const seeAllLabel =
    rows.length > 0 && total > rows.length
      ? t('mobile.home.sections.climbLater.seeAllCount', { count: total })
      : t('mobile.home.sections.climbLater.seeAll');
  return (
    <HomeSectionFrame title={t('common:climbLater.title')} testID="home-section-climb-later">
      <InsetGroupedList separatorInset="large">
        {rows.map((row) => (
          <SavedClimbRow
            key={`${row.climb.boardType}:${row.climb.uuid}`}
            row={row}
            resolveGrade={resolveGrade}
            onOpen={onOpenClimb}
            Thumbnail={Thumbnail}
          />
        ))}
        <HomeSeeAllRow label={seeAllLabel} onPress={onOpenAll} testID="home-climb-later-all" />
      </InsetGroupedList>
    </HomeSectionFrame>
  );
});

const SavedClimbRow = memo(function SavedClimbRow({
  row,
  resolveGrade,
  onOpen,
  Thumbnail,
}: {
  row: ClimbLaterShelfRow;
  resolveGrade: ResolveGrade;
  onOpen: (row: ClimbLaterShelfRow) => void;
  Thumbnail: ThumbnailComponent;
}) {
  const { t } = useTranslation(['playlists', 'climbs']);
  const { t: tBoards } = useTranslation('boards');
  const { climb, board, savedAngle } = row;
  const handlePress = useCallback(() => onOpen(row), [onOpen, row]);
  const thumbnail = useMemo(
    () => (
      <Thumbnail
        climbUuid={climb.uuid}
        frames={climb.frames}
        boardName={board.boardName as BoardName}
        layoutId={board.layoutId}
        sizeId={board.sizeId}
        setIds={board.setIds}
        mirrored={climb.mirrored === true}
        size={THUMBNAIL_SIZE}
      />
    ),
    [Thumbnail, climb.uuid, climb.frames, climb.mirrored, board.boardName, board.layoutId, board.sizeId, board.setIds],
  );

  const grade = resolveGrade(climb, board.boardName).label;
  // The grade can come from another angle than the one the climb opens at.
  const gradeAngle = climb.statsAngle != null && climb.statsAngle !== board.angle ? climb.statsAngle : null;
  const gradeText =
    grade && gradeAngle !== null
      ? `${grade} ${t('climbs:mobile.climbRow.setAngleMarker', { angle: gradeAngle })}`
      : grade;
  const boardLabel = formatRenderBoardLabel(board, tBoards('mobile.boardDetail.spray.kind'));
  const savedText = savedAngle === null ? null : t('playlists:library.smart.climbLater.savedAt', { angle: savedAngle });
  // The saved angle has a line of its own, so no separator is left hanging where
  // the text wraps. No line limit: large text wraps, and the grade stays whole.
  const subtitle = [[gradeText, boardLabel].filter(Boolean).join(' · '), savedText].filter(Boolean).join('\n');
  return (
    <ArtRow
      art={thumbnail}
      artSize="large"
      title={climb.name}
      subtitle={subtitle}
      accessory="chevron"
      onPress={handlePress}
      accessibilityLabel={[climb.name, gradeText, boardLabel, savedText].filter(Boolean).join(', ')}
      testID={`home-climb-later-${climb.uuid}`}
    />
  );
});
