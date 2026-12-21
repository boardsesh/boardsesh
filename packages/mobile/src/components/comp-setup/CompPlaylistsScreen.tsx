import { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { Playlist } from '@boardsesh/graphql/operations/playlists';
import { mainRungs } from '../../lib/comps/comp-category-rules';
import { useCompPlaylists } from '../../lib/comps/use-comp-playlists';
import { useImportCompLadder } from '../../lib/comps/use-comp-setup';
import { extractGraphqlMessage } from '../../lib/graphql/extract-error-message';
import { useBottomChromeMetrics } from '../../hooks/use-bottom-chrome-metrics';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { ArtRow } from '../ArtRow';
import { EmptyState } from '../EmptyState';
import { Icon } from '../Icon';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedCell } from '../gym-page/InsetGroupedCell';
import { groupedCellPosition, type GroupedCellPosition } from '../gym-page/gym-page-view-model';
import { TextAction } from '../TextAction';
import { CompFootnote } from './CompFormParts';
import { CompSetupScreenState } from './CompSetupScreenState';
import { chooseLadderImport, confirmCompAction, showCompNotice } from './comp-confirm';
import { useCompBoard } from './use-comp-board';
import { useCompSetupScreen } from './use-comp-setup-screen';

type PlaylistItem = { playlist: Playlist; position: GroupedCellPosition };

function toItems(playlists: readonly Playlist[]): PlaylistItem[] {
  return playlists.map((playlist, index) => ({ playlist, position: groupedCellPosition(index, playlists.length) }));
}

const keyExtractor = (item: PlaylistItem) => item.playlist.uuid;

/**
 * The host's playlists for the comp's board. In `import` mode a tap copies the
 * playlist onto the ladder (once: later playlist edits don't reach the comp);
 * in `spare` mode it opens the playlist to pick one spare climb.
 */
export default function CompPlaylistsScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const title = screen.params.mode === 'spare' ? t('playlists.spareTitle') : t('playlists.importTitle');
  const header = <Stack.Screen options={{ ...screenOptions, title, headerShown: true }} />;
  if (!screen.category || !screen.setup) {
    return (
      <>
        {header}
        <CompSetupScreenState
          loading={screen.enabled && screen.query.isLoading}
          failed={screen.query.isError}
          onRetry={() => void screen.query.refetch()}
        />
      </>
    );
  }
  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      {header}
      <PlaylistPicker screen={screen} />
    </View>
  );
}

function PlaylistPicker({ screen }: { screen: ReturnType<typeof useCompSetupScreen> }) {
  const { t } = useTranslation('comps');
  const { setup, category, params, open, router } = screen;
  const board = useCompBoard(setup);
  const playlistsQuery = useCompPlaylists(setup?.boardType ?? null, board?.layoutId ?? null);
  const importLadder = useImportCompLadder();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const bottomChrome = useBottomChromeMetrics();
  const items = useMemo(() => toItems(playlistsQuery.data ?? []), [playlistsQuery.data]);
  const ladderLength = category ? mainRungs(category).length : 0;
  const categoryUuid = category?.uuid ?? '';

  const runImport = useCallback(
    async (playlist: Playlist) => {
      const copy = { name: playlist.name, count: playlist.climbCount };
      let replace = false;
      if (ladderLength > 0) {
        const choice = await chooseLadderImport({
          title: t('playlists.importTitleConfirm', copy),
          body: t('playlists.importChoiceBody', { count: ladderLength }),
          add: t('playlists.importAdd'),
          replace: t('playlists.importReplace'),
          cancel: t('overview.keep'),
        });
        if (!choice) {
          return;
        }
        replace = choice === 'replace';
      } else {
        const confirmed = await confirmCompAction({
          title: t('playlists.importTitleConfirm', copy),
          body: t('playlists.importBody'),
          confirm: t('playlists.importAdd'),
          cancel: t('overview.keep'),
        });
        if (!confirmed) {
          return;
        }
      }
      setErrorMessage(null);
      try {
        const result = await importLadder.mutateAsync({
          input: { categoryUuid, playlistUuid: playlist.uuid, replace },
        });
        if (result.skipped > 0) {
          showCompNotice(
            t('playlists.importedTitle', { count: result.imported }),
            t('playlists.skippedBody', { count: result.skipped }),
            t('playlists.ok'),
          );
        }
        router.back();
      } catch (error) {
        setErrorMessage(extractGraphqlMessage(error) ?? t('errors.generic'));
      }
    },
    [ladderLength, t, importLadder, categoryUuid, router],
  );

  const onOpen = useCallback(
    (playlist: Playlist) => {
      if (params.mode === 'spare') {
        open('spare', { categoryUuid, rungUuid: params.rungUuid, playlistUuid: playlist.uuid });
        return;
      }
      void runImport(playlist);
    },
    [params.mode, params.rungUuid, open, categoryUuid, runImport],
  );

  const renderItem = useCallback(
    ({ item }: { item: PlaylistItem }) => (
      <InsetGroupedCell position={item.position} separatorInset="regular">
        <PlaylistRow playlist={item.playlist} onOpen={onOpen} busy={importLadder.isPending} />
      </InsetGroupedCell>
    ),
    [onOpen, importLadder.isPending],
  );

  const listHeader = (
    <View style={styles.header}>
      <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="comp-playlists" />
      <CompFootnote>{params.mode === 'spare' ? t('playlists.spareHint') : t('playlists.importHint')}</CompFootnote>
      {importLadder.isPending ? <ActivityIndicator accessibilityLabel={t('playlists.importing')} /> : null}
    </View>
  );
  const empty = (
    <PlaylistsEmpty
      loading={playlistsQuery.isLoading}
      failed={playlistsQuery.isError}
      onRetry={() => void playlistsQuery.refetch()}
    />
  );

  return (
    <FlashList
      data={items}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      ListHeaderComponent={listHeader}
      ListEmptyComponent={empty}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingTop: spacing[4], paddingBottom: bottomChrome.scrollBottomPadding + spacing[4] }}
      testID="comp-playlists-list"
    />
  );
}

function PlaylistsEmpty({ loading, failed, onRetry }: { loading: boolean; failed: boolean; onRetry: () => void }) {
  const { t } = useTranslation('comps');
  if (loading) {
    return <ActivityIndicator accessibilityLabel={t('states.loading')} />;
  }
  return (
    <View style={styles.gutter}>
      {failed ? (
        <EmptyState
          size="section"
          title={t('playlists.loadError')}
          actions={<TextAction label={t('section.reload')} onPress={onRetry} />}
        />
      ) : (
        <EmptyState size="section" icon="playlist" title={t('playlists.emptyTitle')} body={t('playlists.emptyBody')} />
      )}
    </View>
  );
}

const PlaylistRow = memo(function PlaylistRow({
  playlist,
  onOpen,
  busy,
}: {
  playlist: Playlist;
  onOpen: (playlist: Playlist) => void;
  busy: boolean;
}) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const art = useMemo(() => <Icon name="playlist" size={22} color={systemColors.secondaryLabel} />, [systemColors]);
  const handlePress = useCallback(() => {
    if (!busy) {
      onOpen(playlist);
    }
  }, [busy, onOpen, playlist]);
  return (
    <ArtRow
      art={art}
      artSize="regular"
      title={playlist.name}
      titleVariant="body"
      subtitle={t('counts.climbs', { count: playlist.climbCount })}
      accessory="chevron"
      onPress={handlePress}
      testID={`comp-playlist-${playlist.uuid}`}
    />
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { paddingHorizontal: spacing[4], paddingBottom: spacing[4], gap: spacing[2] },
  gutter: { paddingHorizontal: spacing[4] },
});
