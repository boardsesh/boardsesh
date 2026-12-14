import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { PlaylistMixKind } from '@boardsesh/playlist-covers';
import type { PlaylistCoverClimb } from '@boardsesh/graphql/operations/playlists';
import type { StoryModule } from '../../dev/stories/types';
import { STORY_BOARDS } from '../../dev/fixtures/boards';
import { DISCOVER_STORY_COVER_CLIMBS } from '../../dev/fixtures/discover-covers';
import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import {
  playlistCoverRenderProps,
  resolvePlaylistCoverRender,
  type PlaylistCoverRender,
} from '../../lib/playlists/playlist-cover-board';
import { playlistCoverGradeProps } from '../../lib/playlists/playlist-cover-grade';
import type { PlaylistRenderBoard } from '../../lib/playlists/use-playlist-render-board';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { PlaylistCoverArt, type PlaylistCoverArtSurface } from './PlaylistCoverArt';
import { PlaylistHeroCard } from './PlaylistHeroCard';
import { useStoryPhotos } from '../../dev/stories/use-story-photos';
import type { PlaylistStampProps } from '../../lib/playlists/playlist-stamp';

const noop = () => {};

/** The climber's board: the Homewall 7x10 the fixture climbs were set on. */
const HOMEWALL_7X10 = STORY_BOARDS['kilter-homewall-7x10'].board;

type CoverFixture = {
  id: string;
  label: string;
  boardType: string;
  color?: string;
  icon?: string;
  mixKind?: PlaylistMixKind;
  climb?: PlaylistCoverClimb;
  /** The board each fixture climb draws on; the Homewall 7x10 when unset. */
  board?: PlaylistRenderBoard;
  /** The list's grade band as difficulty ids (10th, 90th percentile); unset draws the colour cover. */
  grades?: readonly [number, number];
  angle?: number;
  /** The stamp, as `playlistStampProps` decides it; the photo index takes a story photo. */
  stamp?: PlaylistStampProps & { photo?: number };
};

function firstClimb(key: string): PlaylistCoverClimb | undefined {
  return DISCOVER_STORY_COVER_CLIMBS[key]?.[0];
}

/** A fixture board's first recorded climb, as a cover climb on that board. */
function boardClimb(fixture: string): PlaylistCoverClimb {
  const { board, climbs } = STORY_BOARDS[fixture];
  return { uuid: climbs[0].uuid, frames: climbs[0].frames, layoutId: board.layoutId, compatibleSizeIds: null };
}

const ORIGINAL_12X12 = STORY_BOARDS['kilter-original-12x12'].board;
const TENSION_12X12 = STORY_BOARDS['tension-2-mirror'].board;
const MOONBOARD = STORY_BOARDS['moonboard-2024'].board;

// Difficulty ids on the Aurora scale: 16 V3, 18 V4, 20 V5, 22 V6, 23 V7, 24 V8, 27 V10, 28 V11.
const HOMEWALL_COVERS: CoverFixture[] = [
  {
    id: 'q6',
    label: 'V3–V8 🔥',
    boardType: 'kilter',
    color: '#FF0000',
    icon: '🔥',
    climb: firstClimb('q6'),
    grades: [16, 24],
    angle: 40,
  },
  {
    id: 'crowd-favorites-40',
    label: 'Mix, narrow',
    boardType: 'kilter',
    mixKind: 'crowd-favorites',
    climb: firstClimb('crowd-favorites-40'),
    grades: [20, 22],
    angle: 40,
  },
  { id: 'q1', label: 'Wide', boardType: 'kilter', color: '#0000FF', climb: firstClimb('q1'), grades: [12, 27] },
  { id: 'p2', label: 'One grade', boardType: 'kilter', color: '#808080', climb: firstClimb('p2'), grades: [18, 18] },
];

// Square boards: the plate keeps as many lit holds in view as the type leaves room for.
const BOARD_COVERS: CoverFixture[] = [
  {
    id: 'original',
    label: 'Kilter Original 12x12',
    boardType: 'kilter',
    color: '#7855FF',
    climb: boardClimb('kilter-original-12x12'),
    board: ORIGINAL_12X12,
    grades: [18, 24],
    angle: 40,
  },
  {
    id: 'tension',
    label: 'Tension 2 12x12',
    boardType: 'tension',
    color: '#DB2777',
    icon: '🧗',
    climb: boardClimb('tension-2-mirror'),
    board: TENSION_12X12,
    grades: [21, 23],
  },
  {
    id: 'moon',
    label: 'MoonBoard',
    boardType: 'moonboard',
    color: '#7855FF',
    climb: boardClimb('moonboard-2024'),
    board: MOONBOARD,
    grades: [20, 26],
    angle: 40,
  },
  {
    id: 'v-hard',
    label: 'V10–V14',
    boardType: 'kilter',
    color: '#047857',
    climb: boardClimb('kilter-original-12x12'),
    board: ORIGINAL_12X12,
    grades: [27, 31],
  },
];

// No grade data: the tamed colour and the emoji, as before.
const FALLBACK_COVERS: CoverFixture[] = [
  { id: 'empty', label: 'No climbs', boardType: 'kilter', color: '#FF8000', icon: '🧗' },
  { id: 'smart:LIKED_CLIMBS', label: 'Smart list', boardType: 'kilter', color: '#EC4899', icon: '❤️' },
  { id: 'ungraded', label: 'No grades', boardType: 'kilter', color: '#0F9F8A', climb: firstClimb('q1') },
  {
    // A graded list whose climb can't draw here: the grades, no plate.
    id: 'spray',
    label: 'Spray, not here',
    boardType: 'spray',
    color: '#2563EB',
    climb: { uuid: 'spray-climb', frames: 'p1r42p2r43', layoutId: 990001, compatibleSizeIds: null },
    grades: [16, 22],
  },
];

function CoverRow({
  covers,
  surface,
  photos = NO_PHOTOS,
}: {
  covers: readonly CoverFixture[];
  surface: PlaylistCoverArtSurface;
  photos?: readonly string[];
}) {
  return (
    <View style={styles.row}>
      {covers.map((cover) => (
        <View key={cover.id} style={[styles.cell, surface === 'detail' ? styles.wideCell : null]}>
          <PlaylistCoverArt
            coverId={cover.id}
            color={cover.color}
            icon={cover.icon}
            mixKind={cover.mixKind}
            surface={surface}
            {...coverGradeProps(cover)}
            {...playlistCoverRenderProps(
              resolvePlaylistCoverRender(cover.boardType, cover.climb, cover.board ?? HOMEWALL_7X10),
            )}
            {...stampProps(cover, photos)}
          />
          <Text variant="caption2" tone="secondary" numberOfLines={1}>
            {cover.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

const NO_PHOTOS: readonly string[] = [];

function stampProps(cover: CoverFixture, photos: readonly string[]): PlaylistStampProps {
  if (!cover.stamp) {
    return {};
  }
  const { photo, ...stamp } = cover.stamp;
  return photo != null ? { ...stamp, stampCreatorAvatarUrl: photos[photo] ?? null } : stamp;
}

// Every stamp case (Discover round 5, S4), on Homewall grade covers.
const Q6 = { boardType: 'kilter', climb: firstClimb('q6'), grades: [16, 24] as const, angle: 40 };
const STAMP_COVERS_160: CoverFixture[] = [
  {
    id: 's-face-count',
    label: 'Sam’s: face + 24',
    color: '#FF0000',
    ...Q6,
    stamp: { stampCreatorName: 'Sam', photo: 0, stampSaveCount: 24 },
  },
  {
    id: 's-face-zero',
    label: 'No saves: monogram',
    color: '#0000FF',
    boardType: 'kilter',
    climb: firstClimb('q1'),
    grades: [18, 22],
    stamp: { stampCreatorName: 'Brian Carlson', stampCreatorAvatarUrl: null },
  },
  {
    id: 's-own',
    label: 'Yours, public: 1.2k',
    color: '#8000FF',
    boardType: 'kilter',
    climb: firstClimb('q2'),
    grades: [22, 27],
    stamp: { stampSaveCount: 1240 },
  },
  {
    id: 'crowd-favorites-40',
    label: 'Boardsesh: 999k',
    boardType: 'kilter',
    mixKind: 'crowd-favorites',
    climb: firstClimb('crowd-favorites-40'),
    grades: [20, 22],
    angle: 40,
    stamp: { stampSaveCount: 999_400 },
  },
];
const STAMP_COVERS_104: CoverFixture[] = [
  { id: 's104-face', label: 'Face', color: '#FF0000', ...Q6, stamp: { stampCreatorName: 'Sam', photo: 1 } },
  {
    id: 's104-mono',
    label: 'Monogram',
    color: '#047857',
    boardType: 'kilter',
    climb: boardClimb('kilter-original-12x12'),
    board: ORIGINAL_12X12,
    grades: [27, 31],
    stamp: { stampCreatorName: 'MH49X2', stampCreatorAvatarUrl: null },
  },
  { id: 's104-own', label: 'Yours: none', color: '#2563EB', ...Q6, stamp: { stampSaveCount: 2 } },
  { id: 's104-private', label: 'Private: none', color: '#0F9F8A', ...Q6 },
];
const STAMP_COVERS_COLOUR: CoverFixture[] = [
  {
    id: 's-colour',
    label: 'No grades: face + 9',
    boardType: 'kilter',
    color: '#0F9F8A',
    icon: '🧗',
    stamp: { stampCreatorName: 'jwilder', photo: 2, stampSaveCount: 9 },
  },
  { id: 's-private', label: 'Private, 0: none', ...Q6, color: '#FF8000' },
];

function StampGallery() {
  const { systemColors } = useTheme();
  const bottomInset = useStoryBottomInset();
  const photos = useStoryPhotos();
  return (
    <ScrollView
      style={{ backgroundColor: systemColors.background }}
      contentContainerStyle={[styles.content, { paddingBottom: bottomInset + spacing[6] }]}
    >
      {photos ? (
        <>
          <Section title="160: face + count, face alone, count alone">
            <CoverRow covers={STAMP_COVERS_160} surface="card160" photos={photos} />
          </Section>
          <Section title="104: a face or nothing">
            <CoverRow covers={STAMP_COVERS_104} surface="card104" photos={photos} />
          </Section>
          <Section title="Colour cover, and no stamp">
            <CoverRow covers={STAMP_COVERS_COLOUR} surface="card104" photos={photos} />
          </Section>
          <PlaylistHeroCard
            title="Crowd Favorites"
            eyebrow="Made by Boardsesh"
            muted={{ grade: null, detail: null }}
            coverId="crowd-favorites-40"
            mixKind="crowd-favorites"
            covers={HERO_COVERS}
            onOpen={noop}
            onPlay={noop}
            stampSaveCount={2480}
            {...playlistCoverGradeProps('kilter', { p10Difficulty: 18, p90Difficulty: 24, gradedClimbCount: 40 }, 40)}
          />
        </>
      ) : null}
    </ScrollView>
  );
}

function coverGradeProps(cover: CoverFixture) {
  if (!cover.grades) {
    return {};
  }
  const [low, high] = cover.grades;
  return playlistCoverGradeProps(
    cover.boardType,
    { p10Difficulty: low, p90Difficulty: high, gradedClimbCount: 20 },
    cover.angle,
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text variant="headline">{title}</Text>
      {children}
    </View>
  );
}

const HERO_COVERS: PlaylistCoverRender[] = (DISCOVER_STORY_COVER_CLIMBS['crowd-favorites-40'] ?? []).flatMap(
  (climb) => {
    const render = resolvePlaylistCoverRender('kilter', climb, HOMEWALL_7X10);
    return render ? [render] : [];
  },
);
const NO_COVERS: PlaylistCoverRender[] = [];

/** One board's first recorded climb, as the hero's cover. */
function heroCovers(boardType: string, fixture: string): PlaylistCoverRender[] {
  const render = resolvePlaylistCoverRender(boardType, boardClimb(fixture), STORY_BOARDS[fixture].board);
  return render ? [render] : [];
}
const ORIGINAL_HERO_COVERS = heroCovers('kilter', 'kilter-original-12x12');
const MOONBOARD_HERO_COVERS = heroCovers('moonboard', 'moonboard-2024');

/** One screen of the gallery each, so a shot shows every cover in it. */
type GalleryPart = 'sizes' | 'boards' | 'detail' | 'heroes' | 'heroBoards';

function CoverGallery({ part }: { part: GalleryPart }) {
  const { systemColors } = useTheme();
  const bottomInset = useStoryBottomInset();
  return (
    <ScrollView
      style={{ backgroundColor: systemColors.background }}
      contentContainerStyle={[styles.content, { paddingBottom: bottomInset + spacing[6] }]}
    >
      {part === 'sizes' ? (
        <>
          <Section title="160 cards">
            <CoverRow covers={HOMEWALL_COVERS.slice(0, 2)} surface="card160" />
          </Section>
          <Section title="104 cards">
            <CoverRow covers={HOMEWALL_COVERS} surface="card104" />
          </Section>
          <Section title="56 quick tiles">
            <CoverRow
              covers={[...HOMEWALL_COVERS, BOARD_COVERS[3], BOARD_COVERS[1], FALLBACK_COVERS[0]]}
              surface="tile56"
            />
          </Section>
        </>
      ) : null}
      {part === 'boards' ? (
        <>
          <Section title="Square boards and the MoonBoard at 160">
            <CoverRow covers={BOARD_COVERS} surface="card160" />
          </Section>
          <Section title="No grades">
            <CoverRow covers={FALLBACK_COVERS} surface="card104" />
          </Section>
        </>
      ) : null}
      {part === 'detail' ? (
        <Section title="Playlist screen, 240">
          <CoverRow covers={[BOARD_COVERS[0], BOARD_COVERS[1]]} surface="detail" />
        </Section>
      ) : null}
      {part === 'heroes' ? (
        <View style={styles.heroes}>
          <PlaylistHeroCard
            title="Crowd Favorites"
            eyebrow="Made by Boardsesh"
            muted={{ grade: 'V4–V8', detail: '40°' }}
            coverId="crowd-favorites-40"
            mixKind="crowd-favorites"
            covers={HERO_COVERS}
            onOpen={noop}
            onPlay={noop}
            {...playlistCoverGradeProps('kilter', { p10Difficulty: 18, p90Difficulty: 24, gradedClimbCount: 40 }, 40)}
          />
          <PlaylistHeroCard
            title="Hidden Gems"
            eyebrow="Made by Boardsesh"
            muted={{ grade: 'V2–V7', detail: '40°' }}
            coverId="hidden-gems-40"
            mixKind="hidden-gems"
            covers={NO_COVERS}
            onOpen={noop}
            onPlay={noop}
            {...playlistCoverGradeProps('kilter', { p10Difficulty: 15, p90Difficulty: 23, gradedClimbCount: 40 }, 40)}
          />
          <PlaylistHeroCard
            title="Fresh"
            eyebrow="Made by Boardsesh"
            muted={{ grade: '', detail: '40°' }}
            coverId="fresh-40"
            mixKind="fresh"
            covers={NO_COVERS}
            onOpen={noop}
            onPlay={noop}
          />
        </View>
      ) : null}
      {part === 'heroBoards' ? (
        <View style={styles.heroes}>
          <PlaylistHeroCard
            title="Crowd Favorites"
            eyebrow="Made by Boardsesh"
            muted={{ grade: 'V4–V8', detail: '40°' }}
            coverId="crowd-favorites-original-40"
            mixKind="crowd-favorites"
            covers={ORIGINAL_HERO_COVERS}
            onOpen={noop}
            onPlay={noop}
            {...playlistCoverGradeProps('kilter', { p10Difficulty: 18, p90Difficulty: 24, gradedClimbCount: 40 }, 40)}
          />
          <PlaylistHeroCard
            title="Fresh"
            eyebrow="Made by Boardsesh"
            muted={{ grade: 'V5–V9', detail: '40°' }}
            coverId="fresh-moonboard-40"
            mixKind="fresh"
            covers={MOONBOARD_HERO_COVERS}
            onOpen={noop}
            onPlay={noop}
            {...playlistCoverGradeProps(
              'moonboard',
              { p10Difficulty: 20, p90Difficulty: 26, gradedClimbCount: 40 },
              40,
            )}
          />
        </View>
      ) : null}
    </ScrollView>
  );
}

const stories: StoryModule = {
  title: 'Discover / Playlist covers',
  stories: {
    sizes: {
      name: 'Grade covers at 160, 104 and 56',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <CoverGallery part="sizes" />,
    },
    boards: {
      name: 'Square boards, the MoonBoard, and no grades',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <CoverGallery part="boards" />,
    },
    detail: {
      name: 'The playlist screen’s 240 cover on 12x12 boards',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <CoverGallery part="detail" />,
    },
    heroes: {
      name: 'The pick: a climb, grades alone, and no grades',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <CoverGallery part="heroes" />,
    },
    stamps: {
      name: 'Every stamp: face + count, face alone, count alone, 104 face, none',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <StampGallery />,
    },
    heroBoards: {
      name: 'The pick on a 12x12 and a MoonBoard: the plate stands straight',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <CoverGallery part="heroBoards" />,
    },
  },
};

const styles = StyleSheet.create({
  content: { paddingTop: spacing[16], gap: spacing[5] },
  section: { paddingHorizontal: spacing[4], gap: spacing[2] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[3] },
  cell: { gap: spacing[1], alignItems: 'flex-start', maxWidth: 160 },
  wideCell: { maxWidth: 240 },
  heroes: { gap: spacing[2] },
});

export default stories;
