import { useCallback, useMemo } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { CompSetupCategory } from '@boardsesh/graphql/operations/comps';
import {
  categoryReadinessProblems,
  isCategoryEditable,
  mainRungs,
  type CategoryReadinessProblem,
} from '../../lib/comps/comp-category-rules';
import { hapticSelection } from '../../lib/haptics';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { CompFootnote, CompGroup, CompGroupLabel, CompValueRow } from './CompFormParts';
import { CompCategoryStatusPill } from './CompStatusPill';
import { confirmCompAction } from './comp-confirm';
import type { useCompSetupScreen } from './use-comp-setup-screen';

type Screen = ReturnType<typeof useCompSetupScreen>;

function useReadinessCopy() {
  const { t } = useTranslation('comps');
  return useCallback(
    (problem: CategoryReadinessProblem) => {
      switch (problem.kind) {
        case 'no_climbs':
          return t('ready.noClimbs');
        case 'no_divisions':
          return t('ready.noDivisions');
        case 'division_start_beyond_ladder':
          return t('ready.startBeyondLadder', {
            division: problem.divisionName,
            start: problem.startPosition,
            count: problem.ladderLength,
          });
      }
    },
    [t],
  );
}

/**
 * Below a category's own fields: its climbs and roster, its divisions, the
 * Ready switch with whatever still blocks it, and Delete while it is a draft.
 */
export function CompCategorySections({ screen, category }: { screen: Screen; category: CompSetupCategory }) {
  const { t } = useTranslation('comps');
  const { canHost, open, actions, router, clearError, reportError, setErrorMessage } = screen;
  const editable = canHost && isCategoryEditable(category);
  const problems = useMemo(() => categoryReadinessProblems(category), [category]);
  const readinessCopy = useReadinessCopy();
  const divisions = useMemo(
    () => [...category.divisions].sort((left, right) => left.position - right.position),
    [category.divisions],
  );
  const climbCount = mainRungs(category).length;

  const setReady = useCallback(
    async (ready: boolean) => {
      clearError();
      if (ready && problems.length > 0) {
        setErrorMessage(problems.map(readinessCopy).join('\n'));
        return;
      }
      hapticSelection();
      try {
        await actions.run('setCompCategoryReady', { categoryUuid: category.uuid, ready });
      } catch (error) {
        reportError(error);
      }
    },
    [clearError, problems, setErrorMessage, readinessCopy, actions, category.uuid, reportError],
  );

  const deleteCategory = useCallback(async () => {
    const confirmed = await confirmCompAction({
      title: t('category.deleteTitle', { name: category.name }),
      body: t('category.deleteBody'),
      confirm: t('category.deleteConfirm'),
      cancel: t('overview.keep'),
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    clearError();
    try {
      await actions.run('deleteCompCategory', { categoryUuid: category.uuid });
      router.back();
    } catch (error) {
      reportError(error);
    }
  }, [t, category.name, category.uuid, clearError, actions, router, reportError]);

  return (
    <>
      <View>
        <CompCategoryStatusPill status={category.status} />
      </View>
      <CompGroup>
        <CompValueRow
          label={t('category.climbs')}
          value={t('counts.climbs', { count: climbCount })}
          onPress={() => open('ladder', { categoryUuid: category.uuid })}
          testID="comp-category-climbs"
        />
        <CompValueRow
          label={t('category.roster')}
          value={t('counts.climbers', { count: category.entrants.length })}
          onPress={() => open('roster', { categoryUuid: category.uuid })}
          testID="comp-category-roster"
        />
      </CompGroup>

      <CompGroupLabel>{t('category.divisions')}</CompGroupLabel>
      {divisions.length === 0 && !editable ? (
        <CompFootnote>{t('category.noDivisions')}</CompFootnote>
      ) : (
        <CompGroup footnote={t('category.divisionsHint')}>
          {divisions.map((division) => (
            <CompValueRow
              key={division.uuid}
              label={division.name}
              value={t('division.startsOn', { position: division.startRungPosition })}
              onPress={
                editable
                  ? () => open('division', { categoryUuid: category.uuid, divisionUuid: division.uuid })
                  : undefined
              }
              testID={`comp-category-division-${division.uuid}`}
            />
          ))}
          {editable ? (
            <InsetGroupedActionRow
              label={t('category.addDivision')}
              icon="plus"
              onPress={() => open('division', { categoryUuid: category.uuid })}
              testID="comp-category-add-division"
            />
          ) : null}
        </CompGroup>
      )}

      {canHost && category.status === 'draft' ? (
        <View>
          <InsetGroupedList separatorInset="gutter">
            <InsetGroupedActionRow
              label={t('ready.markReady')}
              icon="check.small"
              onPress={() => void setReady(true)}
              loading={actions.pendingAction === 'setCompCategoryReady'}
              testID="comp-category-ready"
            />
          </InsetGroupedList>
          {problems.length > 0 ? (
            problems.map((problem, index) => (
              <CompFootnote key={`${problem.kind}-${index}`}>{readinessCopy(problem)}</CompFootnote>
            ))
          ) : (
            <CompFootnote>{t('ready.readyHint')}</CompFootnote>
          )}
        </View>
      ) : null}
      {canHost && category.status === 'ready' ? (
        <CompGroup footnote={t('ready.backToDraftHint')}>
          <InsetGroupedActionRow
            label={t('ready.backToDraft')}
            onPress={() => void setReady(false)}
            loading={actions.pendingAction === 'setCompCategoryReady'}
            testID="comp-category-unready"
          />
        </CompGroup>
      ) : null}
      {editable ? (
        <InsetGroupedList separatorInset="gutter">
          <InsetGroupedActionRow
            label={t('category.delete')}
            destructive
            onPress={() => void deleteCategory()}
            loading={actions.pendingAction === 'deleteCompCategory'}
            testID="comp-category-delete"
          />
        </InsetGroupedList>
      ) : null}
    </>
  );
}
