import { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { CompSetup, CompSetupCategory } from '@boardsesh/graphql/operations/comps';
import { mainRungs, moveItem } from '../../lib/comps/comp-category-rules';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { ArtRow } from '../ArtRow';
import { Icon } from '../Icon';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { CompHeaderAction } from './CompHeaderAction';
import { FormScroll } from '../forms/FormParts';
import { CompFootnote, CompGroup, CompGroupLabel, CompValueRow } from './CompFormParts';
import { useCompRowMenu } from './CompRowMenu';
import { CompSetupScreenState } from './CompSetupScreenState';
import { CompCategoryStatusPill, CompStatusPill } from './CompStatusPill';
import { confirmCompAction } from './comp-confirm';
import { formatCompStart } from './comp-setup-format';
import { useCompSetupScreen } from './use-comp-setup-screen';

/** Setup changes nothing on a comp that is over or called off. */
function isCompOpen(setup: Pick<CompSetup, 'status'>): boolean {
  return setup.status !== 'cancelled' && setup.status !== 'finished';
}

/**
 * One comp's setup at a glance: its details, its categories in order, its
 * judges. A host schedules a draft from the header and can cancel it at the
 * bottom; a judge reads the same screen without the writes.
 */
export default function CompOverviewScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const screenOptions = useStackScreenOptions();
  const title = screen.setup?.name ?? t('overview.title');
  return (
    <>
      <Stack.Screen options={{ ...screenOptions, title, headerShown: true }} />
      {screen.setup ? (
        <CompOverview screen={screen} setup={screen.setup} />
      ) : (
        <CompSetupScreenState
          loading={screen.enabled && screen.query.isLoading}
          failed={screen.query.isError}
          onRetry={() => void screen.query.refetch()}
        />
      )}
    </>
  );
}

function CompOverview({ screen, setup }: { screen: ReturnType<typeof useCompSetupScreen>; setup: CompSetup }) {
  const { t, i18n } = useTranslation('comps');
  const { systemColors } = useTheme();
  const { isHost, actions, open, errorMessage, reportError, clearError, setErrorMessage } = screen;
  const [scheduling, setScheduling] = useState(false);
  const compOpen = isCompOpen(setup);
  const categories = useMemo(
    () => [...setup.categories].sort((left, right) => left.position - right.position),
    [setup.categories],
  );

  const schedule = useCallback(async () => {
    clearError();
    if (!setup.startsAt) {
      setErrorMessage(t('overview.scheduleNeedsStart'));
      return;
    }
    if (categories.length === 0) {
      setErrorMessage(t('overview.scheduleNeedsCategory'));
      return;
    }
    hapticSelection();
    setScheduling(true);
    try {
      await actions.run('scheduleComp', { compUuid: setup.uuid });
    } catch (error) {
      reportError(error);
    } finally {
      setScheduling(false);
    }
  }, [clearError, setup.startsAt, setup.uuid, categories.length, setErrorMessage, t, actions, reportError]);

  const moveCategory = useCallback(
    async (category: CompSetupCategory, offset: number) => {
      const from = categories.indexOf(category);
      const order = moveItem(categories, from, from + offset).map((candidate) => candidate.uuid);
      clearError();
      try {
        await actions.run('reorderCompCategories', { compUuid: setup.uuid, categoryUuids: order });
      } catch (error) {
        reportError(error);
      }
    },
    [categories, clearError, actions, setup.uuid, reportError],
  );

  const cancelComp = useCallback(async () => {
    const confirmed = await confirmCompAction({
      title: t('overview.cancelTitle'),
      body: t('overview.cancelBody'),
      confirm: t('overview.cancelConfirm'),
      cancel: t('overview.keep'),
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    clearError();
    try {
      await actions.run('cancelComp', { compUuid: setup.uuid });
    } catch (error) {
      reportError(error);
    }
  }, [t, clearError, actions, setup.uuid, reportError]);

  const when = formatCompStart(setup.startsAt, i18n.language) ?? t('summary.noDate');
  const canCancel = isHost && (setup.status === 'draft' || setup.status === 'scheduled');
  return (
    <View style={[styles.flex, { backgroundColor: systemColors.background }]}>
      {isHost && setup.status === 'draft' ? (
        <CompHeaderAction
          kind="confirm"
          label={t('overview.schedule')}
          onPress={() => void schedule()}
          loading={scheduling}
          prominent
        />
      ) : null}
      <FormScroll testID="comp-overview">
        <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="comp-overview" />
        <View style={styles.statusRow}>
          <CompStatusPill status={setup.status} />
        </View>
        <CompGroup footnote={isHost ? undefined : t('overview.judgeNote')}>
          <CompValueRow
            label={t('overview.details')}
            value={t('summary.line', { board: setup.boardName, when })}
            onPress={isHost && setup.status !== 'cancelled' ? () => open('details') : undefined}
            testID="comp-overview-details"
          />
        </CompGroup>

        {setup.status !== 'cancelled' && setup.status !== 'draft' ? (
          <CompGroup>
            <CompValueRow
              label={isHost ? t('run.host') : t('run.judge')}
              onPress={() => open('console')}
              testID="comp-overview-run"
            />
          </CompGroup>
        ) : null}

        <CompGroupLabel>{t('overview.categories')}</CompGroupLabel>
        {categories.length === 0 && !(isHost && compOpen) ? (
          <CompFootnote>{t('overview.noCategories')}</CompFootnote>
        ) : (
          <CompGroup footnote={categories.length === 0 ? t('overview.noCategories') : undefined}>
            {categories.map((category, index) => (
              <CategoryRow
                key={category.uuid}
                category={category}
                canMoveUp={isHost && compOpen && index > 0}
                canMoveDown={isHost && compOpen && index < categories.length - 1}
                onOpen={() => open('category', { categoryUuid: category.uuid })}
                onMove={moveCategory}
              />
            ))}
            {isHost && compOpen ? (
              <InsetGroupedActionRow
                label={t('overview.addCategory')}
                icon="plus"
                onPress={() => open('category')}
                testID="comp-overview-add-category"
              />
            ) : null}
          </CompGroup>
        )}

        <CompGroup>
          <CompValueRow
            label={t('overview.judges')}
            value={
              setup.judges.length > 0 ? t('counts.judges', { count: setup.judges.length }) : t('overview.noJudges')
            }
            onPress={() => open('judges')}
            testID="comp-overview-judges"
          />
        </CompGroup>

        {canCancel ? (
          <InsetGroupedList separatorInset="gutter">
            <InsetGroupedActionRow
              label={t('overview.cancelComp')}
              destructive
              onPress={() => void cancelComp()}
              loading={actions.pendingAction === 'cancelComp'}
              testID="comp-overview-cancel"
            />
          </InsetGroupedList>
        ) : null}
        {setup.status === 'cancelled' ? <CompFootnote>{t('overview.cancelledNote')}</CompFootnote> : null}
      </FormScroll>
    </View>
  );
}

const CategoryRow = memo(function CategoryRow({
  category,
  canMoveUp,
  canMoveDown,
  onOpen,
  onMove,
}: {
  category: CompSetupCategory;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onOpen: () => void;
  onMove: (category: CompSetupCategory, offset: number) => void;
}) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const art = useMemo(() => <Icon name="people" size={22} color={systemColors.secondaryLabel} />, [systemColors]);
  const status = useMemo(() => <CompCategoryStatusPill status={category.status} />, [category.status]);
  const subtitle = [
    `${category.angle}°`,
    t('counts.climbs', { count: mainRungs(category).length }),
    t('counts.climbers', { count: category.entrants.length }),
  ].join(' · ');
  const items = useMemo(
    () =>
      [
        canMoveUp ? { key: 'up' as const, label: t('menu.moveUp') } : null,
        canMoveDown ? { key: 'down' as const, label: t('menu.moveDown') } : null,
      ].filter((item) => item !== null),
    [canMoveUp, canMoveDown, t],
  );
  const select = useCallback((key: 'up' | 'down') => onMove(category, key === 'up' ? -1 : 1), [onMove, category]);
  const menu = useCompRowMenu(items, select, t('menu.categoryActions', { name: category.name }));
  return (
    <ArtRow
      art={art}
      artSize="regular"
      title={category.name}
      titleVariant="body"
      subtitle={subtitle}
      status={status}
      accessory={menu.accessory ?? 'chevron'}
      onPress={onOpen}
      accessibilityActions={menu.accessibilityActions}
      onAccessibilityAction={menu.onAccessibilityAction}
      testID={`comp-overview-category-${category.uuid}`}
    />
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  statusRow: { flexDirection: 'row' },
});
