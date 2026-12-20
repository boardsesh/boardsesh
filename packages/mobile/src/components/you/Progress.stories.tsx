import { selectByVariant } from '../../theme/variants';
import { useStoryBottomInset } from '../../dev/stories/use-story-bottom-inset';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { profileFewSendsStoryData, profileStoryData } from '../../dev/fixtures/profile';
import type { StoryModule } from '../../dev/stories/types';
import { useNativeRootHeader } from '../../hooks/use-native-root-header';
import { useTheme } from '../../providers/theme-provider';
import { ReadableColumn } from '../ReadableColumn';
import { GlassActionToolbar } from '../chrome/GlassActionToolbar';
import { UserAvatarToolbarActionView } from '../user-drawer/UserAvatarToolbarActionView';
import { ProfileTopChromeView } from './ProfileTopChromeView';
import { LogbookImportCardView } from './LogbookImportCardView';
import { ProgressView, type ProgressViewData } from './ProgressView';
import type { DiscoverablePlaylist } from '@boardsesh/graphql/operations/playlists';
import { useTranslation } from 'react-i18next';
import { PublicPlaylistsShelf } from '../playlist/PublicPlaylistsShelf';

const noop = () => {};
type State = 'ready' | 'loading' | 'empty' | 'offline' | 'error' | 'fewSends';
function storyPublicPlaylists(): DiscoverablePlaylist[] {
  const base = { createdAt: '2026-11-01', updatedAt: '2026-11-20', creatorId: 'story-alex', creatorName: 'Alex' };
  return [
    {
      ...base,
      id: '1',
      uuid: 'story-pl-1',
      boardType: 'kilter',
      layoutId: 1,
      layoutName: 'Kilter Board Original',
      name: 'Tuesday power',
      color: '#C8553D',
      icon: '🔥',
      climbCount: 14,
      isGeneratedRecommendation: false,
    },
    {
      ...base,
      id: '2',
      uuid: 'story-pl-2',
      boardType: 'tension',
      layoutId: 10,
      layoutName: 'Tension Board 2 Mirror',
      name: 'Slab feet',
      color: '#6CBAA3',
      icon: '🦶',
      climbCount: 18,
      isGeneratedRecommendation: false,
    },
    {
      ...base,
      id: '3',
      uuid: 'story-pl-3',
      boardType: 'moonboard',
      layoutId: null,
      layoutName: null,
      name: 'Benchmarks',
      color: '#F0AE57',
      icon: '🪜',
      climbCount: 30,
      isGeneratedRecommendation: false,
    },
  ];
}

/** The profile Playlists shelf (#8387), with the same fixture cards on every board. */
function StoryPlaylistsShelf() {
  const { t } = useTranslation('playlists');
  return (
    <PublicPlaylistsShelf
      title={t('save.profile.title')}
      playlists={storyPublicPlaylists()}
      loading={false}
      isLoadingMore={false}
      hasMore={false}
      onEndReached={noop}
      actionLabel={t('save.profile.seeAll')}
      onActionPress={noop}
    />
  );
}

function ProgressStory({ state = 'ready', playlists = false }: { state?: State; playlists?: boolean }) {
  const { variant, systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  const bottomInset = useStoryBottomInset();
  const nativeRootHeader = useNativeRootHeader();
  const [topInset, setTopInset] = useState(insets.top + 96);
  const [model] = useState<ProgressViewData>(() => {
    const base = state === 'fewSends' ? profileFewSendsStoryData() : profileStoryData(state === 'empty');
    if (state === 'loading') {
      return { ...base, loading: true, totalsStatus: 'loading' };
    }
    if (state === 'offline') {
      return { ...base, offline: { isOffline: true, isBlocked: true, reason: 'offline' } };
    }
    if (state === 'error') {
      return { ...base, totalsStatus: 'error' };
    }
    return base;
  });
  const accountAction = (
    <UserAvatarToolbarActionView
      variant={selectByVariant(variant, { material: 'material', liquidGlass: 'glass' } as const)}
      avatarName="Alex"
      onPress={noop}
    />
  );
  return (
    <View style={[styles.fill, { backgroundColor: systemColors.background }]}>
      <ReadableColumn style={styles.fill}>
        <ProgressView
          data={model}
          topInset={topInset}
          bottomInset={bottomInset}
          nativeRootHeader={nativeRootHeader}
          listTopOffset={0}
          onOpenFilters={noop}
          playlistsShelf={playlists ? <StoryPlaylistsShelf /> : undefined}
          logbookImportCard={
            state === 'fewSends' ? (
              <LogbookImportCardView boardType="kilter" onOpen={noop} onDismiss={noop} />
            ) : undefined
          }
        />
      </ReadableColumn>
      <ProfileTopChromeView
        activeTab="progress"
        displayName="Alex"
        onSelectTab={noop}
        onHeightChange={setTopInset}
        accountAction={selectByVariant(variant, {
          material: accountAction,
          liquidGlass: <GlassActionToolbar actionCount={1}>{accountAction}</GlassActionToolbar>,
        })}
      />
    </View>
  );
}
const stories: StoryModule = {
  title: 'You / Progress',
  stories: {
    overview: {
      name: 'Sends, board totals and progress',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <ProgressStory />,
    },
    fewSends: {
      name: 'Six sends: grade dots and the bring-your-logbook card',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <ProgressStory state="fewSends" />,
    },
    loading: {
      name: 'Loading the logbook',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <ProgressStory state="loading" />,
    },
    playlists: {
      name: 'No sends yet, three public playlists',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <ProgressStory state="empty" playlists />,
    },
    empty: {
      name: 'No sends yet',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <ProgressStory state="empty" />,
    },
    offline: {
      name: 'Offline with no cached logbook',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <ProgressStory state="offline" />,
    },
    totalsError: {
      name: 'Logbook available, totals unavailable',
      layout: 'fullscreen',
      tab: 'profile',
      render: () => <ProgressStory state="error" />,
    },
  },
};
const styles = StyleSheet.create({ fill: { flex: 1 } });
export default stories;
