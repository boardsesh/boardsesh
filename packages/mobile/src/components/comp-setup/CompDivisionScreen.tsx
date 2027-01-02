import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { CompDivision, CompSetupCategory } from '@boardsesh/graphql/operations/comps';
import { mainRungs } from '../../lib/comps/comp-category-rules';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { InlineSheetError } from '../InlineSheetError';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { FormScroll, FormTextField } from '../forms/FormParts';
import { CompGroup, CompMenuRow } from './CompFormParts';
import { CompHeaderAction } from './CompHeaderAction';
import { CompSetupScreenState } from './CompSetupScreenState';
import { confirmCompAction } from './comp-confirm';
import { useCompSetupScreen } from './use-comp-setup-screen';

const DIVISION_NAME_MAX = 40;

/**
 * A division of one category (Open, Youth): its name and the climb its
 * climbers start on. Climbers before that climb sit out until it lights.
 */
export default function CompDivisionScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const { category, params } = screen;
  const division = category?.divisions.find((candidate) => candidate.uuid === params.divisionUuid) ?? null;
  const creating = params.divisionUuid === undefined;
  const title = creating ? t('division.newTitle') : (division?.name ?? t('division.title'));
  const header = <Stack.Screen options={{ ...screenOptions, title, headerShown: true }} />;
  if (!category || (!creating && !division)) {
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
      <DivisionForm key={division?.uuid ?? 'new'} screen={screen} category={category} division={division} />
    </View>
  );
}

function DivisionForm({
  screen,
  category,
  division,
}: {
  screen: ReturnType<typeof useCompSetupScreen>;
  category: CompSetupCategory;
  division: CompDivision | null;
}) {
  const { t } = useTranslation('comps');
  const { actions, router, reportError, clearError, errorMessage, canHost } = screen;
  const rungs = useMemo(() => mainRungs(category), [category]);
  const [name, setName] = useState(division?.name ?? '');
  const [start, setStart] = useState(division?.startRungPosition ?? 1);
  const [saving, setSaving] = useState(false);
  const trimmedName = name.trim();
  const hasClimbers = division !== null && category.entrants.some((entrant) => entrant.divisionUuid === division.uuid);
  const dirty = division === null || trimmedName !== division.name || start !== division.startRungPosition;
  const editable = canHost && category.status === 'draft';
  const canSave = editable && trimmedName.length > 0 && dirty && !saving;

  // Every climb on the ladder, or just climb 1 while the ladder is empty.
  const positions = useMemo(() => (rungs.length > 0 ? rungs.map((rung) => rung.position) : [1]), [rungs]);
  const startLabel = useCallback(
    (position: number) => {
      const climbName = rungs.find((rung) => rung.position === position)?.climbName;
      return climbName
        ? t('division.climbNamed', { position, name: climbName })
        : t('division.climbNumber', { position });
    },
    [rungs, t],
  );
  const startActions = useMemo(
    () => positions.map((position) => ({ label: startLabel(position), selected: position === start })),
    [positions, startLabel, start],
  );

  const save = useCallback(async () => {
    if (!canSave) {
      return;
    }
    hapticSelection();
    setSaving(true);
    clearError();
    try {
      if (division) {
        await actions.run('updateCompDivision', {
          input: { divisionUuid: division.uuid, name: trimmedName, startRungPosition: start },
        });
      } else {
        await actions.run('addCompDivision', {
          input: { categoryUuid: category.uuid, name: trimmedName, startRungPosition: start },
        });
      }
      router.back();
    } catch (error) {
      reportError(error);
      setSaving(false);
    }
  }, [canSave, clearError, division, actions, trimmedName, start, category.uuid, router, reportError]);

  const remove = useCallback(async () => {
    if (!division) {
      return;
    }
    const confirmed = await confirmCompAction({
      title: t('division.deleteTitle', { name: division.name }),
      body: t('division.deleteBody'),
      confirm: t('division.deleteConfirm'),
      cancel: t('overview.keep'),
      destructive: true,
    });
    if (!confirmed) {
      return;
    }
    clearError();
    try {
      await actions.run('deleteCompDivision', { divisionUuid: division.uuid });
      router.back();
    } catch (error) {
      reportError(error);
    }
  }, [division, t, clearError, actions, router, reportError]);

  return (
    <>
      <CompHeaderAction
        kind="confirm"
        label={division ? t('division.save') : t('division.add')}
        onPress={() => void save()}
        disabled={!canSave}
        loading={saving}
        prominent
      />
      <FormScroll testID="comp-division-form">
        <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="comp-division" />
        <FormTextField
          label={t('division.name')}
          value={name}
          onChangeText={setName}
          placeholder={t('division.namePlaceholder')}
          maxLength={DIVISION_NAME_MAX}
          testID="comp-division-name"
        />
        <CompGroup footnote={rungs.length === 0 ? t('division.startHintEmpty') : t('division.startHint')}>
          <CompMenuRow
            label={t('division.start')}
            value={startLabel(start)}
            actions={startActions}
            onSelectIndex={(index) => setStart(positions[index] ?? start)}
            testID="comp-division-start"
          />
        </CompGroup>
        {division && editable ? (
          <CompGroup footnote={hasClimbers ? t('division.deleteBlocked') : undefined}>
            <InsetGroupedActionRow
              label={t('division.delete')}
              destructive
              disabled={hasClimbers}
              onPress={() => void remove()}
              loading={actions.pendingAction === 'deleteCompDivision'}
              testID="comp-division-delete"
            />
          </CompGroup>
        ) : null}
      </FormScroll>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
