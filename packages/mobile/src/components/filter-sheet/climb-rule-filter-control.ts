// The Rules section of the Filters sheet (#5533): one chip (or Form toggle) per
// climb rule this board's climbs can carry, multi-select, a climb matching ANY
// picked rule. The rule list comes from `climbRuleFilterOptions` in
// @boardsesh/shared-schema, so a board shows exactly the rules its climbs can
// have: the MoonBoard methods only on a MoonBoard.

import type { TFunction } from 'i18next';
import { climbRuleFilterOptions } from '@boardsesh/shared-schema';
import { climbRuleTogglePatch, selectedClimbRules } from '@boardsesh/climb-filters';
import type { ClimbFilters } from '../../lib/climb-filter-types';
import { climbRuleFilterLabel } from '../../lib/filter-labels';
import type { ClimbFilterFormSection } from '../ClimbFilterForm.types';

export type ClimbRuleFilterChoice = { rule: string; label: string; selected: boolean };

export type ClimbRuleFilterControl = {
  title: string;
  description: string;
  choices: ClimbRuleFilterChoice[];
  onToggle: (rule: string, enabled: boolean) => void;
};

/** The Rules section's rows, or null where the section is hidden or the board has no rules to offer. */
export function buildClimbRuleFilterControl(input: {
  show: boolean;
  boardName: string;
  climbRules: ClimbFilters['climbRules'];
  t: TFunction<'climbs'>;
  /** The sheet's updater: a toggle builds on the latest selection, not this render's. */
  updateFilters: (update: (previous: ClimbFilters) => ClimbFilters) => void;
}): ClimbRuleFilterControl | null {
  const { show, boardName, climbRules, t, updateFilters } = input;
  const options = show && boardName ? climbRuleFilterOptions(boardName) : [];
  if (options.length === 0) {
    return null;
  }
  const selected = selectedClimbRules({ climbRules });
  return {
    title: t('mobile.filter.rules.label'),
    description: t('mobile.filter.rules.description'),
    choices: options.map((option) => ({
      rule: option.token,
      label: climbRuleFilterLabel(option.token, t),
      selected: selected.includes(option.token),
    })),
    onToggle: (rule, enabled) =>
      updateFilters((previous) => ({ ...previous, ...climbRuleTogglePatch(previous, rule, enabled) })),
  };
}

/**
 * The same control as a native Form section (iOS Liquid Glass, Android Material):
 * one toggle row per rule, the "any rule" note as its footer. Sits after The
 * climb section, as the React Native body's chip row does.
 */
export function climbRuleFormSection(control: ClimbRuleFilterControl | null): ClimbFilterFormSection | null {
  if (!control) {
    return null;
  }
  return {
    key: 'rules',
    title: control.title,
    footer: control.description,
    rows: control.choices.map((choice) => ({
      kind: 'toggle' as const,
      key: `rule:${choice.rule}`,
      label: choice.label,
      value: choice.selected,
      onValueChange: (enabled: boolean) => control.onToggle(choice.rule, enabled),
    })),
  };
}
