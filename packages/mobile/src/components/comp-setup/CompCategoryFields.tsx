import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toBoardName } from '@boardsesh/board-config';
import type { CompSetup, CompSetupCategory } from '@boardsesh/graphql/operations/comps';
import { useBoardAngleOptions } from '../../hooks/use-board-angle-options';
import { FormTextField } from '../forms/FormParts';
import { CompGroup, CompMenuRow, CompValueRow } from './CompFormParts';
import { CompStartField } from './CompStartField';
import { formatCompStart } from './comp-setup-format';

export const CATEGORY_NAME_MAX = 60;
export const DEFAULT_LIVES = 3;
const LIVES_OPTIONS = [1, 2, 3, 4, 5] as const;

export type CategoryFormValues = {
  name: string;
  angle: number | null;
  lives: number;
  plannedStartAt: Date | null;
};

function categoryValues(category: CompSetupCategory): CategoryFormValues {
  return {
    name: category.name,
    angle: category.angle,
    lives: category.lives,
    plannedStartAt: category.plannedStartAt ? new Date(category.plannedStartAt) : null,
  };
}

function initialValues(category: CompSetupCategory | null, setup: CompSetup, angles: number[]): CategoryFormValues {
  if (category) {
    return categoryValues(category);
  }
  // A new category starts at 40° when the board has it, the angle most comps set at.
  const angle = angles.includes(40) ? 40 : (angles[0] ?? null);
  return {
    name: '',
    angle,
    lives: DEFAULT_LIVES,
    plannedStartAt: setup.startsAt ? new Date(setup.startsAt) : null,
  };
}

/** The category form's values, what changed, and whether it can be sent. */
export function useCategoryForm(category: CompSetupCategory | null, setup: CompSetup) {
  const angles = useBoardAngleOptions(toBoardName(setup.boardType) ?? undefined);
  const [values, setValues] = useState(() => initialValues(category, setup, angles));
  const trimmedName = values.name.trim();
  const plannedIso = values.plannedStartAt ? values.plannedStartAt.toISOString() : null;
  const dirty =
    category === null ||
    trimmedName !== category.name ||
    values.angle !== category.angle ||
    values.lives !== category.lives ||
    plannedIso !== (category.plannedStartAt ? new Date(category.plannedStartAt).toISOString() : null);
  const valid = trimmedName.length > 0 && values.angle !== null;
  return { values, setValues, angles, trimmedName, plannedIso, dirty, valid };
}

type CompCategoryFieldsProps = {
  form: ReturnType<typeof useCategoryForm>;
  /** The saved category; the read-only rows show it, so another phone's edit appears. */
  category: CompSetupCategory | null;
  /** False once the category leaves draft, or for a judge: the values read, nothing opens. */
  editable: boolean;
  /** When the comp starts, for a new category's planned start. */
  defaultStart: Date;
};

/** Name, angle, lives and planned start: the part of a category set before it is ready. */
export function CompCategoryFields({ form, category, editable, defaultStart }: CompCategoryFieldsProps) {
  const { t, i18n } = useTranslation('comps');
  const { values, setValues, angles } = form;
  const angleActions = useMemo(
    () => angles.map((angle) => ({ label: `${angle}°`, selected: angle === values.angle })),
    [angles, values.angle],
  );
  const livesActions = useMemo(
    () =>
      LIVES_OPTIONS.map((lives) => ({ label: t('counts.lives', { count: lives }), selected: lives === values.lives })),
    [t, values.lives],
  );
  const shown = !editable && category ? categoryValues(category) : values;
  const angleLabel = shown.angle === null ? t('category.anglePick') : `${shown.angle}°`;
  const livesLabel = t('counts.lives', { count: shown.lives });

  if (!editable) {
    return (
      <CompGroup>
        <CompValueRow label={t('category.name')} value={shown.name} />
        <CompValueRow label={t('category.angle')} value={angleLabel} />
        <CompValueRow label={t('category.lives')} value={livesLabel} />
        <CompValueRow
          label={t('category.plannedStart')}
          value={formatCompStart(shown.plannedStartAt?.toISOString() ?? null, i18n.language) ?? t('summary.noDate')}
        />
      </CompGroup>
    );
  }
  return (
    <>
      <FormTextField
        label={t('category.name')}
        value={values.name}
        onChangeText={(name) => setValues((current) => ({ ...current, name }))}
        placeholder={t('category.namePlaceholder')}
        maxLength={CATEGORY_NAME_MAX}
        testID="comp-category-name"
      />
      <CompGroup footnote={t('category.livesHint')}>
        <CompMenuRow
          label={t('category.angle')}
          value={angleLabel}
          actions={angleActions}
          onSelectIndex={(index) => setValues((current) => ({ ...current, angle: angles[index] ?? current.angle }))}
          testID="comp-category-angle"
        />
        <CompMenuRow
          label={t('category.lives')}
          value={livesLabel}
          actions={livesActions}
          onSelectIndex={(index) =>
            setValues((current) => ({ ...current, lives: LIVES_OPTIONS[index] ?? current.lives }))
          }
          testID="comp-category-lives"
        />
      </CompGroup>
      <CompStartField
        label={t('category.plannedStart')}
        hint={t('category.plannedStartHint')}
        value={values.plannedStartAt}
        onChange={(plannedStartAt) => setValues((current) => ({ ...current, plannedStartAt }))}
        defaultValue={defaultStart}
      />
    </>
  );
}
