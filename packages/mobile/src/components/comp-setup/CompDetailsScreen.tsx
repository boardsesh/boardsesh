import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { CompSetup } from '@boardsesh/graphql/operations/comps';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { useHeaderActions } from '../../hooks/use-header-actions';
import { useGymBoards } from '../../lib/graphql/hooks/use-gym-boards';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { InlineSheetError } from '../InlineSheetError';
import { FormScroll, FormTextField } from '../forms/FormParts';
import { CompGroup, CompMenuRow, CompValueRow } from './CompFormParts';
import { CompSetupScreenState } from './CompSetupScreenState';
import { CompStartField } from './CompStartField';
import { compSetupHref } from './comp-setup-route';
import { isRegistrationLink, nextWholeHour } from './comp-setup-format';
import { useCompSetupScreen } from './use-comp-setup-screen';

const NAME_MAX = 80;
const DESCRIPTION_MAX = 2000;

/**
 * Create a comp (from the gym page's New comp, with `gymUuid`) or edit its
 * details (with `compUuid`): name, board, start, sign-up link and notes. The
 * board is chosen once; the API has no way to move a comp to another board.
 */
export default function CompDetailsScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const editing = screen.params.compUuid !== undefined;
  const title = editing ? t('details.editTitle') : t('details.newTitle');
  const header = <Stack.Screen options={{ ...screenOptions, title, headerShown: true }} />;

  if (editing && !screen.setup) {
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
      <CompDetailsForm key={screen.setup?.uuid ?? 'new'} screen={screen} existing={screen.setup} />
    </View>
  );
}

/** A new comp starts on the next whole hour; an existing one keeps its time, or none. */
function initialStart(existing: CompSetup | null): Date | null {
  if (!existing) {
    return nextWholeHour();
  }
  return existing.startsAt ? new Date(existing.startsAt) : null;
}

function CompDetailsForm({
  screen,
  existing,
}: {
  screen: ReturnType<typeof useCompSetupScreen>;
  existing: CompSetup | null;
}) {
  const { t } = useTranslation('comps');
  const gymUuid = existing?.gymUuid ?? screen.params.gymUuid ?? null;
  const boardsQuery = useGymBoards(existing ? null : gymUuid);
  const boards = useMemo(() => boardsQuery.data ?? [], [boardsQuery.data]);

  const [name, setName] = useState(existing?.name ?? '');
  const [boardUuid, setBoardUuid] = useState<string | null>(existing?.boardUuid ?? null);
  const [startsAt, setStartsAt] = useState<Date | null>(() => initialStart(existing));
  const [link, setLink] = useState(existing?.registrationUrl ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [saving, setSaving] = useState(false);
  const defaultStart = useMemo(() => nextWholeHour(), []);

  const chosenBoard = existing ? existing.boardUuid : (boardUuid ?? (boards.length === 1 ? boards[0].uuid : null));
  const trimmedName = name.trim();
  const trimmedLink = link.trim();
  const linkError =
    trimmedLink.length > 0 && !isRegistrationLink(trimmedLink) ? t('details.registrationInvalid') : null;
  const canSave = trimmedName.length > 0 && chosenBoard !== null && linkError === null && !saving;

  const { actions, router, stack, reportError, clearError, errorMessage } = screen;
  const save = useCallback(async () => {
    if (!canSave || !chosenBoard || !gymUuid) {
      return;
    }
    hapticSelection();
    setSaving(true);
    clearError();
    const fields = {
      name: trimmedName,
      description: description.trim() || null,
      registrationUrl: trimmedLink || null,
      startsAt: startsAt ? startsAt.toISOString() : null,
    };
    try {
      if (existing) {
        await actions.run('updateComp', { input: { compUuid: existing.uuid, ...fields } });
        router.back();
      } else {
        const created = await actions.run('createComp', { input: { gymUuid, boardUuid: chosenBoard, ...fields } });
        router.replace(compSetupHref('overview', { compUuid: created.uuid }, stack));
      }
    } catch (error) {
      reportError(error);
      setSaving(false);
    }
  }, [
    canSave,
    chosenBoard,
    gymUuid,
    clearError,
    trimmedName,
    description,
    trimmedLink,
    startsAt,
    existing,
    actions,
    router,
    stack,
    reportError,
  ]);

  useHeaderActions({
    trailing: {
      kind: 'confirm',
      label: existing ? t('details.save') : t('details.create'),
      onPress: () => void save(),
      disabled: !canSave,
      loading: saving,
      prominent: true,
    },
    clearOnUnmount: true,
  });

  const boardActions = useMemo(
    () => boards.map((board) => ({ label: board.name, selected: board.uuid === chosenBoard })),
    [boards, chosenBoard],
  );
  const boardName = existing?.boardName ?? boards.find((board) => board.uuid === chosenBoard)?.name;

  return (
    <FormScroll testID="comp-details-form">
      <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="comp-details" />
      <FormTextField
        label={t('details.name')}
        value={name}
        onChangeText={setName}
        placeholder={t('details.namePlaceholder')}
        maxLength={NAME_MAX}
        returnKeyType="next"
        testID="comp-details-name"
      />
      <CompGroup footnote={boards.length === 0 && !existing ? t('details.noBoards') : t('details.boardHint')}>
        {existing ? (
          <CompValueRow label={t('details.board')} value={existing.boardName} />
        ) : (
          <CompMenuRow
            label={t('details.board')}
            value={boardName ?? t('details.boardPick')}
            actions={boardActions}
            onSelectIndex={(index) => setBoardUuid(boards[index]?.uuid ?? null)}
            testID="comp-details-board"
          />
        )}
      </CompGroup>
      <CompStartField
        label={t('details.start')}
        hint={t('details.startHint')}
        value={startsAt}
        onChange={setStartsAt}
        defaultValue={defaultStart}
      />
      <FormTextField
        label={t('details.registration')}
        value={link}
        onChangeText={setLink}
        placeholder={t('details.registrationPlaceholder')}
        hint={t('details.registrationHint')}
        error={linkError}
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={500}
      />
      <FormTextField
        label={t('details.description')}
        value={description}
        onChangeText={setDescription}
        placeholder={t('details.descriptionPlaceholder')}
        maxLength={DESCRIPTION_MAX}
        multiline
      />
    </FormScroll>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
