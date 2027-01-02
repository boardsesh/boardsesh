import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { CompSetupCategory, CompSetupEntrant } from '@boardsesh/graphql/operations/comps';
import { isRosterStructureEditable } from '../../lib/comps/comp-category-rules';
import { screenNameCounter, screenNameProblem } from '../../lib/comps/comp-screen-name';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { InlineSheetError } from '../InlineSheetError';
import { FormScroll, FormTextField } from '../forms/FormParts';
import { CompGroup, CompMenuRow, CompValueRow } from './CompFormParts';
import { CompHeaderAction } from './CompHeaderAction';
import { CompNameConsentSwitch } from './CompNameConsentSwitch';
import { CompSetupScreenState } from './CompSetupScreenState';
import { useCompSetupScreen } from './use-comp-setup-screen';

/**
 * One climber on a category's roster: the name the gym's screens show (16
 * characters at most, counted as the server counts them), their division, and
 * whether the name may show at all.
 */
export default function CompEntrantScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const { category, params } = screen;
  const entrant = category?.entrants.find((candidate) => candidate.uuid === params.entrantUuid) ?? null;
  const creating = params.entrantUuid === undefined;
  const title = creating ? t('entrant.newTitle') : (entrant?.screenName ?? t('entrant.title'));
  const header = <Stack.Screen options={{ ...screenOptions, title, headerShown: true }} />;
  if (!category || (!creating && !entrant)) {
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
      <EntrantForm key={entrant?.uuid ?? 'new'} screen={screen} category={category} entrant={entrant} />
    </View>
  );
}

function EntrantForm({
  screen,
  category,
  entrant,
}: {
  screen: ReturnType<typeof useCompSetupScreen>;
  category: CompSetupCategory;
  entrant: CompSetupEntrant | null;
}) {
  const { t } = useTranslation('comps');
  const { actions, router, reportError, clearError, errorMessage, canHost, params } = screen;
  const divisions = useMemo(
    () => [...category.divisions].sort((left, right) => left.position - right.position),
    [category.divisions],
  );
  const [screenName, setScreenName] = useState(entrant?.screenName ?? '');
  const [divisionUuid, setDivisionUuid] = useState<string | null>(
    entrant?.divisionUuid ?? (divisions.length === 1 ? divisions[0].uuid : null),
  );
  const [nameConsent, setNameConsent] = useState(entrant?.nameConsent ?? false);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);

  const trimmed = screenName.trim();
  const counter = screenNameCounter(screenName);
  const problem = screenNameProblem(screenName);
  const canMoveDivision = entrant === null || isRosterStructureEditable(category);
  const dirty =
    entrant === null ||
    trimmed !== entrant.screenName ||
    divisionUuid !== entrant.divisionUuid ||
    nameConsent !== entrant.nameConsent;
  const canSave = canHost && problem === null && divisionUuid !== null && dirty && !saving;
  let nameError: string | null = null;
  if (problem === 'too_long') {
    nameError = t('entrant.nameTooLong', { max: counter.max });
  } else if (problem === 'empty' && touched) {
    nameError = t('entrant.nameEmpty');
  }

  const save = useCallback(async () => {
    if (!canSave || divisionUuid === null) {
      return;
    }
    hapticSelection();
    setSaving(true);
    clearError();
    try {
      if (entrant) {
        await actions.run('updateCompEntrant', {
          input: {
            entrantUuid: entrant.uuid,
            screenName: trimmed,
            nameConsent,
            ...(divisionUuid !== entrant.divisionUuid ? { divisionUuid } : {}),
          },
        });
      } else {
        await actions.run('addCompEntrant', {
          input: { categoryUuid: category.uuid, divisionUuid, screenName: trimmed, nameConsent },
        });
      }
      router.back();
    } catch (error) {
      reportError(error);
      setSaving(false);
    }
  }, [canSave, divisionUuid, clearError, entrant, actions, trimmed, nameConsent, category.uuid, router, reportError]);

  const divisionActions = useMemo(
    () => divisions.map((division) => ({ label: division.name, selected: division.uuid === divisionUuid })),
    [divisions, divisionUuid],
  );
  const divisionName = divisions.find((division) => division.uuid === divisionUuid)?.name ?? t('entrant.divisionPick');

  return (
    <>
      <CompHeaderAction
        kind="confirm"
        label={entrant ? t('entrant.save') : t('entrant.add')}
        onPress={() => void save()}
        disabled={!canSave}
        loading={saving}
        prominent
      />
      <FormScroll testID="comp-entrant-form">
        <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="comp-entrant" />
        <FormTextField
          label={t('entrant.name')}
          value={screenName}
          onChangeText={setScreenName}
          onBlur={() => setTouched(true)}
          placeholder={t('entrant.namePlaceholder')}
          hint={t('entrant.nameHint')}
          error={nameError}
          counter={counter}
          autoCorrect={false}
          testID="comp-entrant-name"
        />
        <CompGroup footnote={canMoveDivision ? undefined : t('entrant.divisionFixed')}>
          {canMoveDivision ? (
            <CompMenuRow
              label={t('entrant.division')}
              value={divisionName}
              actions={divisionActions}
              onSelectIndex={(index) => setDivisionUuid(divisions[index]?.uuid ?? divisionUuid)}
              testID="comp-entrant-division"
            />
          ) : (
            <CompValueRow label={t('entrant.division')} value={divisionName} />
          )}
        </CompGroup>
        <CompNameConsentSwitch
          compUuid={params.compUuid ?? ''}
          label={t('entrant.showName')}
          description={t('entrant.showNameHint')}
          value={nameConsent}
          onChange={setNameConsent}
        />
      </FormScroll>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
