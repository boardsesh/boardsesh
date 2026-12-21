import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { boardSupportsMirroring } from '@boardsesh/board-config';
import type { CompSetupCategory, CompSetupRung } from '@boardsesh/graphql/operations/comps';
import { isCategoryEditable, mainRungs, moveItem } from '../../lib/comps/comp-category-rules';
import { buildLadderItems, type LadderItem } from '../../lib/comps/comp-ladder-items';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { CompFootnote, CompGroup } from './CompFormParts';
import { CompLadderView, type LadderAction } from './CompLadderView';
import { CompSetupScreenState } from './CompSetupScreenState';
import { confirmCompAction } from './comp-confirm';
import { useCompBoard } from './use-comp-board';
import { useCompSetupScreen } from './use-comp-setup-screen';

/**
 * A category's climbs. The host fills the ladder from a playlist, orders it,
 * sets each climb's grade label and mirror, and adds spares. The ladder only
 * changes while the category is a draft.
 */
export default function CompLadderScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const header = <Stack.Screen options={{ ...screenOptions, title: t('ladder.title'), headerShown: true }} />;
  if (!screen.category) {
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
      <Ladder screen={screen} category={screen.category} />
    </View>
  );
}

function Ladder({ screen, category }: { screen: ReturnType<typeof useCompSetupScreen>; category: CompSetupCategory }) {
  const { t } = useTranslation('comps');
  const { setup, isHost, canHost, open, actions, clearError, reportError, errorMessage } = screen;
  const board = useCompBoard(setup);
  const items = useMemo(() => buildLadderItems(category), [category]);
  // Read through a ref so `onAction` keeps its identity across writes and the
  // memoised rows don't all re-render on each one.
  const mainsRef = useRef<CompSetupRung[]>([]);
  useLayoutEffect(() => {
    mainsRef.current = mainRungs(category);
  }, [category]);
  const { run: runAction } = actions;
  const editable = canHost && isCategoryEditable(category);
  const supportsMirroring = board ? boardSupportsMirroring(board.boardName, board.layoutId) : false;

  const run = useCallback(
    async (write: () => Promise<unknown>) => {
      clearError();
      try {
        await write();
      } catch (error) {
        reportError(error);
      }
    },
    [clearError, reportError],
  );

  const onAction = useCallback(
    (item: LadderItem, action: LadderAction) => {
      const { rung } = item;
      switch (action) {
        case 'grade':
          open('rung', { categoryUuid: category.uuid, rungUuid: rung.uuid });
          return;
        case 'spare':
          open('playlists', { categoryUuid: category.uuid, rungUuid: rung.uuid, mode: 'spare' });
          return;
        case 'mirror':
          void run(() => runAction('updateCompRung', { input: { rungUuid: rung.uuid, mirrored: !rung.mirrored } }));
          return;
        case 'up':
        case 'down': {
          const from = item.mainIndex ?? 0;
          const order = moveItem(mainsRef.current, from, from + (action === 'up' ? -1 : 1)).map((main) => main.uuid);
          void run(() => runAction('reorderCompRungs', { categoryUuid: category.uuid, rungUuids: order }));
          return;
        }
        case 'remove':
          void (async () => {
            const confirmed = await confirmCompAction({
              title: t('ladder.removeTitle', { name: rung.climbName ?? t('ladder.missingClimb') }),
              body: item.spareOf ? t('ladder.removeSpareBody') : t('ladder.removeBody'),
              confirm: t('ladder.remove'),
              cancel: t('overview.keep'),
              destructive: true,
            });
            if (confirmed) {
              await run(() => runAction('removeCompRung', { rungUuid: rung.uuid }));
            }
          })();
      }
    },
    [open, category.uuid, run, runAction, t],
  );

  const listHeader = useMemo(
    () => (
      <View style={styles.header}>
        <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="comp-ladder" />
        {editable ? (
          <CompGroup footnote={t('ladder.importHint')}>
            <InsetGroupedActionRow
              label={t('ladder.import')}
              icon="playlist"
              onPress={() => open('playlists', { categoryUuid: category.uuid, mode: 'import' })}
              testID="comp-ladder-import"
            />
          </CompGroup>
        ) : (
          <CompFootnote>{isHost ? t('ladder.setHint') : t('overview.judgeNote')}</CompFootnote>
        )}
      </View>
    ),
    [errorMessage, editable, t, open, category.uuid, isHost],
  );

  return (
    <CompLadderView
      items={items}
      board={board}
      editable={editable}
      supportsMirroring={supportsMirroring}
      onAction={onAction}
      header={listHeader}
    />
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { paddingHorizontal: spacing[4], paddingBottom: spacing[4], gap: spacing[2] },
});
