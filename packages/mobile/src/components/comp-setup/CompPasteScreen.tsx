import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { CompSetupCategory } from '@boardsesh/graphql/operations/comps';
import { parseRosterPaste, ROSTER_PASTE_MAX_LINES, type RosterPasteProblem } from '../../lib/comps/comp-roster-paste';
import { SCREEN_NAME_MAX_LENGTH } from '../../lib/comps/comp-screen-name';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { InlineSheetError } from '../InlineSheetError';
import { FormScroll, FormTextField } from '../forms/FormParts';
import { CompFootnote } from './CompFormParts';
import { CompHeaderAction } from './CompHeaderAction';
import { CompNameConsentSwitch } from './CompNameConsentSwitch';
import { CompSetupScreenState } from './CompSetupScreenState';
import { useCompSetupScreen } from './use-comp-setup-screen';

/** Problems listed under the field; the rest are counted. */
const PROBLEMS_SHOWN = 5;

/**
 * Many climbers at once, one per line: "name, division". The list is read as
 * the host types, and every problem is named with its line, because the
 * server adds every line or none.
 */
export default function CompPasteScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const header = <Stack.Screen options={{ ...screenOptions, title: t('paste.title'), headerShown: true }} />;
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
      <PasteForm screen={screen} category={screen.category} />
    </View>
  );
}

function usePasteProblemCopy() {
  const { t } = useTranslation('comps');
  return useCallback(
    (problem: RosterPasteProblem) => {
      switch (problem.kind) {
        case 'empty':
          return t('paste.problemEmpty', { line: problem.lineNumber });
        case 'too_long':
          return t('paste.problemTooLong', { line: problem.lineNumber, max: SCREEN_NAME_MAX_LENGTH });
        case 'missing_division':
          return t('paste.problemMissingDivision', { line: problem.lineNumber });
        case 'unknown_division':
          return t('paste.problemUnknownDivision', { line: problem.lineNumber, division: problem.divisionName });
      }
    },
    [t],
  );
}

function PasteForm({
  screen,
  category,
}: {
  screen: ReturnType<typeof useCompSetupScreen>;
  category: CompSetupCategory;
}) {
  const { t } = useTranslation('comps');
  const { actions, router, reportError, clearError, errorMessage, canHost, params } = screen;
  const [text, setText] = useState('');
  const [nameConsent, setNameConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const problemCopy = usePasteProblemCopy();
  const divisions = useMemo(
    () => category.divisions.map((division) => ({ uuid: division.uuid, name: division.name })),
    [category.divisions],
  );
  const parsed = useMemo(() => parseRosterPaste(text, divisions), [text, divisions]);
  const ready = parsed.entrants.length > 0 && parsed.problems.length === 0 && !parsed.tooManyLines;
  const canSave = canHost && ready && !saving;

  const save = useCallback(async () => {
    if (!canSave) {
      return;
    }
    hapticSelection();
    setSaving(true);
    clearError();
    try {
      await actions.run('addCompEntrants', {
        input: {
          categoryUuid: category.uuid,
          nameConsent,
          entrants: parsed.entrants.map(({ screenName, divisionUuid }) => ({ screenName, divisionUuid })),
        },
      });
      router.back();
    } catch (error) {
      reportError(error);
      setSaving(false);
    }
  }, [canSave, clearError, actions, category.uuid, nameConsent, parsed.entrants, router, reportError]);

  const divisionList = divisions.map((division) => division.name).join(', ');
  const hiddenProblems = parsed.problems.length - PROBLEMS_SHOWN;
  return (
    <>
      <CompHeaderAction
        kind="confirm"
        label={t('paste.add', { count: parsed.entrants.length })}
        onPress={() => void save()}
        disabled={!canSave}
        loading={saving}
        prominent
      />
      <FormScroll testID="comp-paste-form">
        <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="comp-paste" />
        <FormTextField
          label={t('paste.field')}
          value={text}
          onChangeText={setText}
          placeholder={t('paste.placeholder')}
          hint={t('paste.hint', { divisions: divisionList, max: ROSTER_PASTE_MAX_LINES })}
          multiline
          autoCorrect={false}
          autoCapitalize="words"
          testID="comp-paste-text"
        />
        {parsed.entrants.length > 0 ? (
          <CompFootnote>{t('paste.readCount', { count: parsed.entrants.length })}</CompFootnote>
        ) : null}
        {parsed.tooManyLines ? (
          <CompFootnote tone="error">{t('paste.tooManyLines', { max: ROSTER_PASTE_MAX_LINES })}</CompFootnote>
        ) : null}
        {parsed.problems.slice(0, PROBLEMS_SHOWN).map((problem) => (
          <CompFootnote key={problem.lineNumber} tone="error">
            {problemCopy(problem)}
          </CompFootnote>
        ))}
        {hiddenProblems > 0 ? (
          <CompFootnote tone="error">{t('paste.moreProblems', { count: hiddenProblems })}</CompFootnote>
        ) : null}
        <CompNameConsentSwitch
          compUuid={params.compUuid ?? ''}
          label={t('paste.showNames')}
          description={t('paste.showNamesHint')}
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
