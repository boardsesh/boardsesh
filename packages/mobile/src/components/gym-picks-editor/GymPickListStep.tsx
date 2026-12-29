import { memo, useCallback, useEffect, useMemo, type ComponentType } from 'react';
import { StyleSheet, View, type FlatListProps } from 'react-native';
import { useTranslation } from 'react-i18next';
import { BottomSheetFlatList } from '@expo/ui/community/bottom-sheet';
import type { GymPickOptionForEditor } from '@boardsesh/graphql/operations';
import { usePlaylistGradeBand } from '../../hooks/use-playlist-grade-band';
import { useWindowBottomInset } from '../../hooks/use-window-bottom-inset';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { Text } from '../Text';
import { PlaylistListRow, PlaylistListRowSeparator } from '../playlist/PlaylistListRow';
import { isPicked, partialFit } from './gym-picks-editor-model';
import { useGymPickOptions, useGymPicksErrorCopy } from './use-gym-picks-editor-data';

type GymPickListStepProps = {
  gymUuid: string;
  boardUuid: string;
  /** The board's type: lists are for one type, so the linked-account line shows only where it can be true. */
  boardType: string;
  /** The search field's text once typing paused; '' lists every public list. */
  search: string;
  picked: ReadonlySet<string>;
  onPick: (option: GymPickOptionForEditor) => void;
};

/** Boards whose linked account brings its circuits across as playlists, as the line above the lists names them. */
const CIRCUIT_SYNC_BOARDS: ReadonlySet<string> = new Set(['kilter', 'tension']);
const optionKey = (option: GymPickOptionForEditor) => option.playlist.uuid;
/** Pages read on their own while the lists that light on the board don't fill a screen. */
export const AUTO_EMPTY_PAGES = 3;
/** About one screen of rows: below this the list can't scroll, so no end is ever reached. */
export const AUTO_FILL_OPTIONS = 8;
const OptionList = BottomSheetFlatList as ComponentType<FlatListProps<GymPickOptionForEditor>>;

/**
 * The add sheet's second step: public lists that light on the chosen board,
 * newest first, up to 20 a page. A list the gym already has on this board reads
 * "✓ Picked" and can't be tapped. The server sends only lists with a climb that
 * lights on the board; one with none is still left out here, as the save would refuse it.
 */
export const GymPickListStep = memo(function GymPickListStep({
  gymUuid,
  boardUuid,
  boardType,
  search,
  picked,
  onPick,
}: GymPickListStepProps) {
  const { t } = useTranslation('boards');
  const gradeBand = usePlaylistGradeBand();
  const errorCopy = useGymPicksErrorCopy();
  const bottomInset = useWindowBottomInset();
  const { query, options } = useGymPickOptions(gymUuid, boardUuid, search);
  const { data, isLoading, isError, error, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  const fittingOptions = useMemo(() => options.filter((option) => option.fitCount > 0), [options]);
  const pageCount = data?.pages.length ?? 0;

  // A page can come back short, even empty, while older lists remain, and too few
  // rows to scroll may never reach the end: read up to AUTO_EMPTY_PAGES while
  // fewer than AUTO_FILL_OPTIONS lists fit, then stop and offer one more page per
  // tap. Never after an error, which would retry forever.
  const keepLooking =
    !isLoading && !isError && fittingOptions.length < AUTO_FILL_OPTIONS && hasNextPage && pageCount < AUTO_EMPTY_PAGES;
  // Past the budget with a short list: the tap that reads one more page sits under the rows.
  const offerOlder = !isError && hasNextPage && !keepLooking && !isFetchingNextPage;
  useEffect(() => {
    if (keepLooking && !isFetchingNextPage) {
      void fetchNextPage();
    }
  }, [keepLooking, isFetchingNextPage, fetchNextPage]);

  const handleEndReached = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const optionsByUuid = useMemo(
    () => new Map(fittingOptions.map((option) => [option.playlist.uuid, option] as const)),
    [fittingOptions],
  );
  const handlePressUuid = useCallback(
    (playlistUuid: string) => {
      const option = optionsByUuid.get(playlistUuid);
      if (option) {
        onPick(option);
      }
    },
    [optionsByUuid, onPick],
  );

  const pickedLabel = t('mobile.gymPicksEditor.sheet.picked');
  const renderItem = useCallback<NonNullable<FlatListProps<GymPickOptionForEditor>['renderItem']>>(
    ({ item: option, index }) => {
      const { playlist } = option;
      const climbs = t('mobile.gymPicksEditor.climbCount', { count: playlist.climbCount });
      const fit = partialFit(option.fitCount, playlist.climbCount);
      return (
        <PlaylistListRow
          uuid={playlist.uuid}
          name={playlist.name}
          color={playlist.color ?? undefined}
          icon={playlist.icon ?? undefined}
          index={index}
          nameNumberOfLines={2}
          meta={
            playlist.creator
              ? t('mobile.gymPicksEditor.sheet.optionMeta', { creator: playlist.creator.displayName, climbs })
              : climbs
          }
          gradeLabel={gradeBand(playlist.gradeSummary, playlist.boardType)}
          accentLabel={fit ? t('mobile.gymPicksEditor.partialFit', { fit: fit.fit, total: fit.total }) : null}
          doneLabel={isPicked(picked, boardUuid, playlist.uuid) ? pickedLabel : null}
          onPressUuid={handlePressUuid}
        />
      );
    },
    [t, gradeBand, picked, boardUuid, pickedLabel, handlePressUuid],
  );

  const showOlderButton = (
    <Button
      title={t('mobile.gymPicksEditor.sheet.showOlder')}
      variant="outlined"
      size="small"
      onPress={handleEndReached}
      testID="gym-pick-options-show-older"
    />
  );

  const resolveFooter = () => {
    if (fittingOptions.length === 0) {
      return undefined;
    }
    // An older page failed: React Query keeps the rows, so the error and its retry go under them.
    if (isError && !isFetchingNextPage) {
      return (
        <View style={styles.state}>
          <Text variant="subheadline" tone="secondary" style={styles.stateText}>
            {errorCopy(error)}
          </Text>
          <Button
            title={t('mobile.gymPicksEditor.retry')}
            variant="outlined"
            size="small"
            onPress={handleEndReached}
            testID="gym-pick-options-retry-older"
          />
        </View>
      );
    }
    if (keepLooking || isFetchingNextPage) {
      return (
        <View style={styles.footer}>
          <ActivityIndicator />
        </View>
      );
    }
    // A long list reaches its end by scrolling; a short one may need the tap.
    if (offerOlder && fittingOptions.length < AUTO_FILL_OPTIONS) {
      return <View style={styles.state}>{showOlderButton}</View>;
    }
    return undefined;
  };

  const resolveEmpty = () => {
    if (isLoading) {
      return (
        <View style={styles.state}>
          <ActivityIndicator />
        </View>
      );
    }
    if (isError) {
      return (
        <View style={styles.state}>
          <Text variant="subheadline" tone="secondary" style={styles.stateText}>
            {errorCopy(error)}
          </Text>
          <Button
            title={t('mobile.gymPicksEditor.retry')}
            variant="outlined"
            size="small"
            onPress={() => void refetch()}
          />
        </View>
      );
    }
    // More pages to read: the effect above is asking for the next one, or, past
    // its budget, a tap reads one more page.
    if (hasNextPage) {
      return <View style={styles.state}>{offerOlder ? showOlderButton : <ActivityIndicator />}</View>;
    }
    return (
      <View style={styles.state}>
        <Text variant="subheadline" tone="secondary" style={styles.stateText}>
          {t('mobile.gymPicksEditor.sheet.noOptions')}
        </Text>
      </View>
    );
  };

  // Staff who built circuits in the board's own app need not build them again here.
  const circuitsNote = CIRCUIT_SYNC_BOARDS.has(boardType) ? (
    <View style={styles.note}>
      <Text variant="subheadline" tone="secondary">
        {t('mobile.gymPicksEditor.sheet.circuitsNote')}
      </Text>
    </View>
  ) : undefined;

  const contentContainerStyle = useMemo(() => ({ paddingBottom: bottomInset + spacing[4] }), [bottomInset]);

  return (
    <OptionList
      style={styles.list}
      contentContainerStyle={contentContainerStyle}
      data={fittingOptions}
      keyExtractor={optionKey}
      renderItem={renderItem}
      ItemSeparatorComponent={PlaylistListRowSeparator}
      ListHeaderComponent={circuitsNote}
      ListEmptyComponent={resolveEmpty()}
      ListFooterComponent={resolveFooter()}
      onEndReached={handleEndReached}
      onEndReachedThreshold={0.5}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    />
  );
});

const styles = StyleSheet.create({
  list: { flex: 1 },
  note: { paddingHorizontal: spacing[4], paddingTop: spacing[1], paddingBottom: spacing[3] },
  state: { alignItems: 'center', gap: spacing[3], paddingHorizontal: spacing[6], paddingVertical: spacing[8] },
  stateText: { textAlign: 'center' },
  footer: { paddingVertical: spacing[4] },
});
