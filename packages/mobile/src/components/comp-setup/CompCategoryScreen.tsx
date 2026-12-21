import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { CompSetup, CompSetupCategory } from '@boardsesh/graphql/operations/comps';
import { isCategoryEditable } from '../../lib/comps/comp-category-rules';
import { useStackScreenOptions } from '../../hooks/use-stack-screen-options';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { InlineSheetError } from '../InlineSheetError';
import { CompCategorySections } from './CompCategorySections';
import { CompCategoryFields, useCategoryForm } from './CompCategoryFields';
import { CompFormScroll } from './CompFormParts';
import { CompHeaderAction } from './CompHeaderAction';
import { CompSetupScreenState } from './CompSetupScreenState';
import { compSetupHref } from './comp-setup-route';
import { nextWholeHour } from './comp-setup-format';
import { useCompSetupScreen } from './use-comp-setup-screen';

type Screen = ReturnType<typeof useCompSetupScreen>;

/**
 * A new category (no `categoryUuid`) or one category's setup: its name, angle,
 * lives and planned start, then its climbs, roster and divisions, and the
 * Ready switch that tells the host what is still missing.
 */
export default function CompCategoryScreen() {
  const screen = useCompSetupScreen();
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const screenOptions = useStackScreenOptions();
  const creating = screen.params.categoryUuid === undefined;
  const title = creating ? t('category.newTitle') : (screen.category?.name ?? t('category.title'));
  const header = <Stack.Screen options={{ ...screenOptions, title, headerShown: true }} />;
  const missing = !screen.setup || (!creating && !screen.category);
  if (missing) {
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
      <CategoryForm
        key={screen.category?.uuid ?? 'new'}
        screen={screen}
        setup={screen.setup as CompSetup}
        category={screen.category}
      />
    </View>
  );
}

function CategoryForm({
  screen,
  setup,
  category,
}: {
  screen: Screen;
  setup: CompSetup;
  category: CompSetupCategory | null;
}) {
  const { t } = useTranslation('comps');
  const form = useCategoryForm(category, setup);
  const [saving, setSaving] = useState(false);
  const defaultStart = useMemo(() => (setup.startsAt ? new Date(setup.startsAt) : nextWholeHour()), [setup.startsAt]);
  const { actions, router, stack, reportError, clearError, errorMessage, canHost } = screen;
  const editable = canHost && (category === null || isCategoryEditable(category));
  const canSave = editable && form.valid && form.dirty && !saving;

  const save = useCallback(async () => {
    if (!canSave || form.values.angle === null) {
      return;
    }
    hapticSelection();
    setSaving(true);
    clearError();
    const fields = {
      name: form.trimmedName,
      angle: form.values.angle,
      lives: form.values.lives,
      plannedStartAt: form.plannedIso,
    };
    try {
      if (category) {
        await actions.run('updateCompCategory', { input: { categoryUuid: category.uuid, ...fields } });
        setSaving(false);
        return;
      }
      const before = new Set(setup.categories.map((candidate) => candidate.uuid));
      const updated = await actions.run('addCompCategory', { input: { compUuid: setup.uuid, ...fields } });
      const added = updated.categories.find((candidate) => !before.has(candidate.uuid));
      if (added) {
        router.replace(compSetupHref('category', { compUuid: setup.uuid, categoryUuid: added.uuid }, stack));
      } else {
        router.back();
      }
    } catch (error) {
      reportError(error);
      setSaving(false);
    }
  }, [canSave, form, clearError, category, actions, setup.categories, setup.uuid, router, stack, reportError]);

  return (
    <>
      {editable ? (
        <CompHeaderAction
          kind="confirm"
          label={category ? t('category.save') : t('category.add')}
          onPress={() => void save()}
          disabled={!canSave}
          loading={saving}
          prominent
        />
      ) : null}
      <CompFormScroll testID="comp-category-form">
        <InlineSheetError message={errorMessage} visible={errorMessage !== null} scope="comp-category" />
        <CompCategoryFields form={form} category={category} editable={editable} defaultStart={defaultStart} />
        {category ? <CompCategorySections screen={screen} category={category} /> : null}
      </CompFormScroll>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
