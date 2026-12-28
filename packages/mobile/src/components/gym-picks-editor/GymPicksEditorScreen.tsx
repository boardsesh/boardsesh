import { useCallback, useMemo, useRef, useState, type ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { Stack, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { Gym } from '@boardsesh/shared-schema';
import type { GymPickEditorBoard, GymPickForEditor, GymPickOptionForEditor } from '@boardsesh/graphql/operations';
import { useGymShareAction } from '../../hooks/use-gym-share-action';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { usePlaylistGradeBand } from '../../hooks/use-playlist-grade-band';
import { useGymBoards } from '../../lib/graphql/hooks/use-gym-boards';
import { buildGymPosterUrl } from '../../lib/gym-manage-url';
import { claimGymPicksLivePrompt } from '../../lib/gym-picks/gym-picks-live-prompt';
import { hapticSelection } from '../../lib/haptics';
import { openValidatedUrl } from '../../lib/open-external-link';
import { useSprayLabelOptions } from '../../lib/spray/use-spray-label-options';
import { useTheme } from '../../providers/theme-provider';
import { useToast } from '../../providers/toast-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { WhoCanEditGym } from '../report-problem/WhoCanEdit';
import { gymBoardsToItems } from '../gym-page/gym-board-items';
import { groupedCellPosition, type GroupedCellPosition } from '../gym-page/gym-page-view-model';
import { useGymPageGym } from '../gym-page/use-gym-page-data';
import { GymPickAddSheet, type GymPickBoardChoice } from './GymPickAddSheet';
import { GymPickEditorRow, type GymPickRowAction } from './GymPickEditorRow';
import { GymPicksEditorFooter } from './GymPicksEditorFooter';
import { GymPicksLivePrompt } from './GymPicksLivePrompt';
import {
  GYM_PICKS_MAX,
  appendPick,
  keyOfPick,
  movePick,
  pickFromOption,
  pickedKeys,
  removePick,
} from './gym-picks-editor-model';
import { useGymPicksForEditor, useSaveGymPicks } from './use-gym-picks-editor-data';

type EditorRow = {
  key: string;
  index: number;
  pick: GymPickForEditor;
  position: GroupedCellPosition;
  boardLabel: string;
  gradeLabel: string | null;
};

const rowKey = (row: EditorRow) => row.key;

/**
 * The staff editor for a gym's picks ("New here?"): the lists climbers new to
 * the gym's boards get, in the order they get them. Only staff reach it; anyone
 * else gets the same "who runs this listing" state as the gym editor.
 */
export function GymPicksEditorScreen({ gymUuid, openAddOnArrival }: { gymUuid: string; openAddOnArrival: boolean }) {
  const router = useRouter();
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const { data: gym, isLoading } = useGymPageGym(gymUuid);

  const header = (
    <Stack.Screen options={{ ...screenOptions, title: t('mobile.gymPicksEditor.screenTitle'), headerShown: true }} />
  );

  if (isLoading) {
    return (
      <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
        {header}
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (!gym) {
    return (
      <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
        {header}
        <Icon name="error" size={40} color={systemColors.secondaryLabel} />
        <Text variant="headline" style={styles.stateTitle}>
          {t('mobile.gymEdit.notFound')}
        </Text>
        <Button
          title={t('mobile.gymEdit.back')}
          variant="outlined"
          onPress={() => router.back()}
          style={styles.stateButton}
        />
      </View>
    );
  }

  // A deep link can land here without edit access; the server refuses the save anyway.
  if (!gym.canEdit) {
    return (
      <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
        {header}
        <WhoCanEditGym gym={gym} onBack={() => router.back()} />
      </View>
    );
  }

  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      {header}
      <GymPicksEditorBody key={gym.uuid} gym={gym} openAddOnArrival={openAddOnArrival} />
    </View>
  );
}

/**
 * The editor while gym picks are switched off for this phone: the
 * `gym-picks-kill` switch is on, or staff authoring (`gym-picks`) is not open to
 * this account. The server refuses the options and the save then anyway.
 */
export function GymPicksEditorClosed() {
  const router = useRouter();
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  return (
    <View style={[styles.centered, { backgroundColor: systemColors.background }]} testID="gym-picks-editor-closed">
      <Stack.Screen options={{ ...screenOptions, title: t('mobile.gymPicksEditor.screenTitle'), headerShown: true }} />
      <Icon name="error" size={40} color={systemColors.secondaryLabel} />
      <Text variant="headline" style={styles.stateTitle}>
        {t('mobile.gymPicksEditor.errors.closed')}
      </Text>
      <Button
        title={t('mobile.gymEdit.back')}
        variant="outlined"
        onPress={() => router.back()}
        style={styles.stateButton}
      />
    </View>
  );
}

function GymPicksEditorBody({ gym, openAddOnArrival }: { gym: Gym; openAddOnArrival: boolean }) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const { showToast } = useToast();
  const gradeBand = usePlaylistGradeBand();
  const picksQuery = useGymPicksForEditor(gym.uuid, true);
  const savePicks = useSaveGymPicks(gym.uuid);
  const [sheetVisible, setSheetVisible] = useState(openAddOnArrival);

  // --- the gym's boards: step 1 of the add sheet and each row's board name ---
  const boardsQuery = useGymBoards(gym.uuid);
  const labelOptions = useSprayLabelOptions('within-gym');
  const boardChoices = useMemo<GymPickBoardChoice[]>(() => {
    const pickable = (boardsQuery.data ?? []).filter((board) => board.boardType !== 'spray');
    const items = gymBoardsToItems(pickable, { gymName: gym.name, labelOptions });
    return pickable.map((board, index) => ({
      item: items[index],
      board: {
        uuid: board.uuid,
        name: board.name,
        boardType: board.boardType,
        layoutId: board.layoutId,
        sizeId: board.sizeId,
        setIds: board.setIds,
        angle: board.angle,
      },
    }));
  }, [boardsQuery.data, gym.name, labelOptions]);
  const boardTitles = useMemo(
    () => new Map(boardChoices.map((choice) => [choice.board.uuid, choice.item.title] as const)),
    [boardChoices],
  );

  // --- the picks ---
  const picks = useMemo(() => picksQuery.data ?? [], [picksQuery.data]);
  // Callbacks read the latest list through a ref, so rows keep one stable handler.
  const picksRef = useRef(picks);
  picksRef.current = picks;
  const picked = useMemo(() => pickedKeys(picks), [picks]);
  const rows = useMemo<EditorRow[]>(
    () =>
      picks.map((pick, index) => ({
        key: keyOfPick(pick),
        index,
        pick,
        position: groupedCellPosition(index, picks.length),
        boardLabel: boardTitles.get(pick.board.uuid) ?? pick.board.name,
        gradeLabel: gradeBand(pick.playlist.gradeSummary, pick.playlist.boardType),
      })),
    [picks, boardTitles, gradeBand],
  );

  // --- "Your picks are live": once per gym, after its first pick saves ---
  const shareGym = useGymShareAction(gym);
  const posterUrl = buildGymPosterUrl(gym);
  const [livePromptOpen, setLivePromptOpen] = useState(false);
  const closeLivePrompt = useCallback(() => setLivePromptOpen(false), []);
  const openErrorMessage = t('mobile.gymPage.openError');
  const printPoster = useCallback(() => {
    if (posterUrl === null) {
      return;
    }
    hapticSelection();
    void openValidatedUrl(posterUrl, (url) => url === posterUrl).then((opened) => {
      if (!opened) {
        showToast(openErrorMessage, 'error');
      }
    });
  }, [posterUrl, showToast, openErrorMessage]);
  // Only a gym others can open gets the card: Share and the poster need its public page.
  const firstPickSaved = useCallback(() => {
    if (shareGym !== null && claimGymPicksLivePrompt(gym.uuid)) {
      setLivePromptOpen(true);
    }
  }, [shareGym, gym.uuid]);

  const { mutate } = savePicks;
  const handleAction = useCallback(
    (index: number, action: GymPickRowAction) => {
      const current = picksRef.current;
      const next =
        action === 'remove'
          ? removePick(current, index)
          : movePick(current, index, action === 'moveUp' ? 'up' : 'down');
      if (next) {
        mutate(next);
      }
    },
    [mutate],
  );

  const limitMessage = t('mobile.gymPicksEditor.errors.limit');
  const openAdd = useCallback(() => {
    if (picksRef.current.length >= GYM_PICKS_MAX) {
      showToast(limitMessage, 'error');
      return;
    }
    hapticSelection();
    setSheetVisible(true);
  }, [showToast, limitMessage]);
  const closeSheet = useCallback(() => setSheetVisible(false), []);

  const handleAdd = useCallback(
    (option: GymPickOptionForEditor, board: GymPickEditorBoard) => {
      const current = picksRef.current;
      const next = appendPick(current, pickFromOption(option, board, current.length));
      setSheetVisible(false);
      if (!next) {
        if (current.length >= GYM_PICKS_MAX) {
          showToast(limitMessage, 'error');
        }
        return;
      }
      hapticSelection();
      // Picks save as they change; the first one is when they go live.
      mutate(next, current.length === 0 ? { onSuccess: firstPickSaved } : undefined);
    },
    [mutate, showToast, limitMessage, firstPickSaved],
  );

  const renderRow = useCallback<ListRenderItem<EditorRow>>(
    ({ item: row }) => (
      <GymPickEditorRow
        pick={row.pick}
        index={row.index}
        position={row.position}
        boardLabel={row.boardLabel}
        gradeLabel={row.gradeLabel}
        onAction={handleAction}
      />
    ),
    [handleAction],
  );

  if (picksQuery.isLoading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (picksQuery.isError && picks.length === 0) {
    return (
      <View style={styles.centered}>
        <Icon name="error" size={40} color={systemColors.secondaryLabel} />
        <Text variant="headline" style={styles.stateTitle}>
          {t('mobile.gymPicksEditor.loadError')}
        </Text>
        <Button
          title={t('mobile.gymPicksEditor.retry')}
          variant="outlined"
          onPress={() => void picksQuery.refetch()}
          style={styles.stateButton}
        />
      </View>
    );
  }

  // With no picks, what the list is for; after the first one saves, the live card.
  let listHeader: ReactElement | null = null;
  if (rows.length === 0) {
    listHeader = (
      <Text variant="subheadline" tone="secondary" style={styles.intro}>
        {t('mobile.gymPicksEditor.emptyBody')}
      </Text>
    );
  } else if (livePromptOpen && shareGym) {
    listHeader = (
      <GymPicksLivePrompt gymName={gym.name} onShare={shareGym} onPrintPoster={printPoster} onClose={closeLivePrompt} />
    );
  }

  return (
    <>
      <FlashList
        data={rows}
        renderItem={renderRow}
        keyExtractor={rowKey}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={listHeader}
        ListFooterComponent={<GymPicksEditorFooter pickCount={rows.length} onAdd={openAdd} />}
      />
      <GymPickAddSheet
        visible={sheetVisible}
        onClose={closeSheet}
        gymUuid={gym.uuid}
        boards={boardChoices}
        boardsLoading={boardsQuery.isLoading}
        picked={picked}
        onAdd={handleAdd}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing[8] },
  stateTitle: { marginTop: spacing[3], textAlign: 'center' },
  stateButton: { marginTop: spacing[4] },
  listContent: { paddingTop: spacing[2], paddingBottom: spacing[8] },
  intro: { paddingHorizontal: spacing[8], paddingBottom: spacing[4] },
});
