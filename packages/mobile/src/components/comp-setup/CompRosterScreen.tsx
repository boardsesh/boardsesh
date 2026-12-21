import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { CompEntrantStatus, CompSetupCategory, CompSetupEntrant } from '@boardsesh/graphql/operations/comps';
import { isRosterOpen, isRosterStructureEditable, moveItem, shuffled } from '../../lib/comps/comp-category-rules';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { CompFootnote, CompGroup } from './CompFormParts';
import { CompRosterView, sortByRunningOrder, type RosterAction, type RosterPermissions } from './CompRosterView';
import { CompSetupScreenState } from './CompSetupScreenState';
import { confirmCompAction } from './comp-confirm';
import { useCompSetupScreen } from './use-comp-setup-screen';

const STATUS_FOR_ACTION: Partial<Record<RosterAction, CompEntrantStatus>> = {
  checkIn: 'checked_in',
  noShow: 'no_show',
  registered: 'registered',
};

/**
 * A category's climbers in running order. Hosts add one, paste a list,
 * shuffle or move the order, and edit names; hosts and judges check climbers
 * in and mark no-shows on the day.
 */
export default function CompRosterScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const header = <Stack.Screen options={{ ...screenOptions, title: t('roster.title'), headerShown: true }} />;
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
      <Roster screen={screen} category={screen.category} />
    </View>
  );
}

function Roster({ screen, category }: { screen: ReturnType<typeof useCompSetupScreen>; category: CompSetupCategory }) {
  const { t } = useTranslation('comps');
  const { canHost, compOpen, open, actions, clearError, reportError, errorMessage } = screen;
  const rosterOpen = compOpen && isRosterOpen(category);
  const permissions = useMemo<RosterPermissions>(
    () => ({
      canCheckIn: rosterOpen,
      canEdit: canHost && rosterOpen,
      canRemove: canHost && isRosterStructureEditable(category),
    }),
    [rosterOpen, canHost, category],
  );
  const divisionNames = useMemo(
    () => new Map(category.divisions.map((division) => [division.uuid, division.name])),
    [category.divisions],
  );
  const ordered = useMemo(() => sortByRunningOrder(category.entrants), [category.entrants]);
  // Read through a ref so `onAction` keeps its identity across writes and the
  // memoised rows don't all re-render on each check-in.
  const orderedRef = useRef(ordered);
  useLayoutEffect(() => {
    orderedRef.current = ordered;
  }, [ordered]);
  const { run: runAction } = actions;
  const checkedIn = ordered.filter((entrant) => entrant.status === 'checked_in').length;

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

  const setOrder = useCallback(
    (entrants: readonly CompSetupEntrant[]) =>
      run(() =>
        runAction('setCompRunningOrder', {
          categoryUuid: category.uuid,
          entrantUuids: entrants.map((entrant) => entrant.uuid),
        }),
      ),
    [run, runAction, category.uuid],
  );

  const onAction = useCallback(
    (entrant: CompSetupEntrant, action: RosterAction) => {
      const status = STATUS_FOR_ACTION[action];
      if (status) {
        hapticSelection();
        void run(() => runAction('setCompEntrantStatus', { entrantUuid: entrant.uuid, status }));
        return;
      }
      if (action === 'up' || action === 'down') {
        const current = orderedRef.current;
        const from = current.findIndex((candidate) => candidate.uuid === entrant.uuid);
        if (from >= 0) {
          void setOrder(moveItem(current, from, from + (action === 'up' ? -1 : 1)));
        }
        return;
      }
      if (action === 'edit') {
        open('entrant', { categoryUuid: category.uuid, entrantUuid: entrant.uuid });
        return;
      }
      void (async () => {
        const confirmed = await confirmCompAction({
          title: t('roster.removeTitle', { name: entrant.screenName }),
          body: t('roster.removeBody'),
          confirm: t('roster.remove'),
          cancel: t('overview.keep'),
          destructive: true,
        });
        if (confirmed) {
          await run(() => runAction('removeCompEntrant', { entrantUuid: entrant.uuid }));
        }
      })();
    },
    [run, runAction, setOrder, open, category.uuid, t],
  );

  const shuffle = useCallback(async () => {
    const confirmed = await confirmCompAction({
      title: t('roster.shuffleTitle'),
      body: t('roster.shuffleBody'),
      confirm: t('roster.shuffleConfirm'),
      cancel: t('overview.keep'),
    });
    if (confirmed) {
      hapticSelection();
      await setOrder(shuffled(ordered));
    }
  }, [t, setOrder, ordered]);

  const hasDivisions = category.divisions.length > 0;
  const listHeader = useMemo(
    () => (
      <View style={styles.header}>
        <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="comp-roster" />
        {permissions.canEdit ? (
          <CompGroup footnote={hasDivisions ? t('roster.addHint') : t('roster.needsDivision')}>
            <InsetGroupedActionRow
              label={t('roster.addOne')}
              icon="person.badge.plus"
              disabled={!hasDivisions}
              onPress={() => open('entrant', { categoryUuid: category.uuid })}
              testID="comp-roster-add"
            />
            <InsetGroupedActionRow
              label={t('roster.paste')}
              icon="edit"
              disabled={!hasDivisions}
              onPress={() => open('paste', { categoryUuid: category.uuid })}
              testID="comp-roster-paste"
            />
            {ordered.length > 1 ? (
              <InsetGroupedActionRow
                label={t('roster.shuffle')}
                icon="shuffle"
                onPress={() => void shuffle()}
                loading={actions.pendingAction === 'setCompRunningOrder'}
                testID="comp-roster-shuffle"
              />
            ) : null}
          </CompGroup>
        ) : null}
        {ordered.length > 0 ? (
          <CompFootnote>{t('roster.summary', { count: ordered.length, checkedIn })}</CompFootnote>
        ) : null}
      </View>
    ),
    [
      errorMessage,
      permissions.canEdit,
      hasDivisions,
      t,
      open,
      category.uuid,
      ordered.length,
      shuffle,
      actions.pendingAction,
      checkedIn,
    ],
  );

  return (
    <CompRosterView
      entrants={category.entrants}
      divisionNames={divisionNames}
      permissions={permissions}
      onAction={onAction}
      header={listHeader}
    />
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { paddingHorizontal: spacing[4], paddingBottom: spacing[4], gap: spacing[2] },
});
