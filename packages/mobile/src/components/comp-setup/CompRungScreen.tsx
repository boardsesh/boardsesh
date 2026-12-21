import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { boardSupportsMirroring } from '@boardsesh/board-config';
import type { CompSetupRung } from '@boardsesh/graphql/operations/comps';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { InlineSheetError } from '../InlineSheetError';
import { SwitchRow } from '../SwitchRow';
import { CompFormScroll, CompTextField } from './CompFormParts';
import { CompHeaderAction } from './CompHeaderAction';
import { CompSetupScreenState } from './CompSetupScreenState';
import { useCompBoard } from './use-comp-board';
import { useCompSetupScreen } from './use-comp-setup-screen';

/** The server's limit for a grade label. */
export const GRADE_LABEL_MAX = 16;

/**
 * One climb on the ladder: the grade shown for it (copied from the catalogue
 * at the category angle, free text after that) and, on boards that mirror,
 * whether it is climbed mirrored.
 */
export default function CompRungScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const rung = screen.category?.rungs.find((candidate) => candidate.uuid === screen.params.rungUuid) ?? null;
  const title = rung?.climbName ?? t('ladder.missingClimb');
  const header = <Stack.Screen options={{ ...screenOptions, title, headerShown: true }} />;
  if (!rung) {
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
      <RungForm key={rung.uuid} screen={screen} rung={rung} />
    </View>
  );
}

function RungForm({ screen, rung }: { screen: ReturnType<typeof useCompSetupScreen>; rung: CompSetupRung }) {
  const { t } = useTranslation('comps');
  const { actions, router, reportError, clearError, errorMessage, canHost, category, setup } = screen;
  const board = useCompBoard(setup);
  const [gradeLabel, setGradeLabel] = useState(rung.gradeLabel ?? '');
  const [mirrored, setMirrored] = useState(rung.mirrored);
  const [saving, setSaving] = useState(false);
  const trimmed = gradeLabel.trim();
  const dirty = trimmed !== (rung.gradeLabel ?? '') || mirrored !== rung.mirrored;
  const editable = canHost && category?.status === 'draft';
  const canSave = editable && dirty && !saving;
  const showMirror = board ? boardSupportsMirroring(board.boardName, board.layoutId) : rung.mirrored;

  const save = useCallback(async () => {
    if (!canSave) {
      return;
    }
    hapticSelection();
    setSaving(true);
    clearError();
    try {
      await actions.run('updateCompRung', { input: { rungUuid: rung.uuid, gradeLabel: trimmed || null, mirrored } });
      router.back();
    } catch (error) {
      reportError(error);
      setSaving(false);
    }
  }, [canSave, clearError, actions, rung.uuid, trimmed, mirrored, router, reportError]);

  return (
    <>
      {editable ? (
        <CompHeaderAction
          kind="confirm"
          label={t('rung.save')}
          onPress={() => void save()}
          disabled={!canSave}
          loading={saving}
          prominent
        />
      ) : null}
      <CompFormScroll testID="comp-rung-form">
        <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="comp-rung" />
        <CompTextField
          label={t('rung.grade')}
          value={gradeLabel}
          onChangeText={setGradeLabel}
          placeholder={t('rung.gradePlaceholder')}
          hint={t('rung.gradeHint')}
          maxLength={GRADE_LABEL_MAX}
          counter={{ used: Array.from(trimmed).length, max: GRADE_LABEL_MAX, over: false }}
          editable={editable}
          autoCapitalize="none"
          autoCorrect={false}
          testID="comp-rung-grade"
        />
        {showMirror ? (
          <SwitchRow
            label={t('rung.mirrored')}
            description={t('rung.mirroredHint')}
            wrapDescription
            value={mirrored}
            onValueChange={setMirrored}
            disabled={!editable}
          />
        ) : null}
      </CompFormScroll>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
