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
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { PlaylistCoverArt, type PlaylistCoverArtSurface } from './PlaylistCoverArt';
import { PlaylistHeroCard } from './PlaylistHeroCard';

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
};

function firstClimb(key: string): PlaylistCoverClimb | undefined {
  return DISCOVER_STORY_COVER_CLIMBS[key]?.[0];
}

/** A fixture board's first recorded climb, as a cover climb on that board. */
function boardClimb(fixture: string): PlaylistCoverClimb {
  const { board, climbs } = STORY_BOARDS[fixture];
  return { uuid: climbs[0].uuid, frames: climbs[0].frames, layoutId: board.layoutId, compatibleSizeIds: null };
}

// Synced circuits keep Aurora's paint-chart colours; the spine tames them.
const HOMEWALL_COVERS: CoverFixture[] = [
  {
    id: 'crowd-favorites-40',
    label: 'Mix',
    boardType: 'kilter',
    mixKind: 'crowd-favorites',
    climb: firstClimb('crowd-favorites-40'),
  },
  { id: 'q1', label: '#0000FF', boardType: 'kilter', color: '#0000FF', climb: firstClimb('q1') },
  { id: 'q6', label: '#FF0000 🔥', boardType: 'kilter', color: '#FF0000', icon: '🔥', climb: firstClimb('q6') },
  { id: 'p2', label: 'Grey', boardType: 'kilter', color: '#808080', climb: firstClimb('p2') },
];

// Other boards draw on their own shape: MoonBoard narrower, a square 10x10 letterboxed.
const OTHER_BOARD_COVERS: CoverFixture[] = [
  { id: 'moon', label: 'MoonBoard', boardType: 'moonboard', color: '#7855FF', climb: boardClimb('moonboard-2024') },
  { id: 'tension', label: 'Tension 2', boardType: 'tension', color: '#DB2777', climb: boardClimb('tension-2-mirror') },
  {
    id: 'square',
    label: '10x10',
    boardType: 'kilter',
    color: '#047857',
    climb: { ...boardClimb('kilter-homewall-10x10'), compatibleSizeIds: [21] },
  },
];

// The colour cover: no climb to draw.
const FALLBACK_COVERS: CoverFixture[] = [
  { id: 'empty', label: 'No climbs', boardType: 'kilter', color: '#FF8000', icon: '🧗' },
  { id: 'smart:LIKED_CLIMBS', label: 'Smart list', boardType: 'kilter', color: '#EC4899', icon: '❤️' },
  {
    id: 'woods',
    label: 'Woods, no size',
    boardType: 'woods',
    color: '#0F9F8A',
    climb: { ...boardClimb('woods-12x12'), compatibleSizeIds: null },
  },
  {
    // A spray wall that is not on this phone: never fetched for a cover.
    id: 'spray',
    label: 'Spray, not here',
    boardType: 'spray',
    color: '#2563EB',
    climb: { uuid: 'spray-climb', frames: 'p1r42p2r43', layoutId: 990001, compatibleSizeIds: null },
  },
];

function CoverRow({ covers, surface }: { covers: readonly CoverFixture[]; surface: PlaylistCoverArtSurface }) {
  return (
    <View style={styles.row}>
      {covers.map((cover) => (
        <View key={cover.id} style={styles.cell}>
          <PlaylistCoverArt
            coverId={cover.id}
            color={cover.color}
            icon={cover.icon}
            mixKind={cover.mixKind}
            surface={surface}
            {...playlistCoverRenderProps(resolvePlaylistCoverRender(cover.boardType, cover.climb, HOMEWALL_7X10))}
          />
          <Text variant="caption2" tone="secondary" numberOfLines={1}>
            {cover.label}
          </Text>
        </View>
      ))}
    </View>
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

/** One screen of the gallery each, so a shot shows every cover in it. */
type GalleryPart = 'sizes' | 'boards' | 'heroes';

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
            <CoverRow covers={[...HOMEWALL_COVERS, ...FALLBACK_COVERS.slice(0, 1)]} surface="tile56" />
          </Section>
        </>
      ) : null}
      {part === 'boards' ? (
        <>
          <Section title="Other boards">
            <CoverRow covers={OTHER_BOARD_COVERS} surface="card104" />
          </Section>
          <Section title="Colour covers">
            <CoverRow covers={FALLBACK_COVERS} surface="card104" />
          </Section>
        </>
      ) : null}
      {part === 'heroes' ? (
        <View style={styles.heroes}>
          <PlaylistHeroCard
            title="Crowd Favorites"
            eyebrow="Made by Boardsesh"
            muted={{ grade: 'V1–V6', detail: '40°' }}
            coverId="crowd-favorites-40"
            mixKind="crowd-favorites"
            covers={HERO_COVERS}
            onOpen={noop}
            onPlay={noop}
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
      name: 'Spine and climb at 160, 104 and 56',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <CoverGallery part="sizes" />,
    },
    boards: {
      name: 'Other boards, and the colour covers',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <CoverGallery part="boards" />,
    },
    heroes: {
      name: 'The pick: three climbs, and none',
      layout: 'fullscreen',
      tab: 'discover',
      render: () => <CoverGallery part="heroes" />,
    },
  },
};

const styles = StyleSheet.create({
  content: { paddingTop: spacing[16], gap: spacing[5] },
  section: { paddingHorizontal: spacing[4], gap: spacing[2] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[3] },
  cell: { gap: spacing[1], alignItems: 'flex-start', maxWidth: 160 },
  heroes: { gap: spacing[2] },
});

export default stories;
