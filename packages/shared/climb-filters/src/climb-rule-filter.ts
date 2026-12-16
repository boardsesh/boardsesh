import { CLIMB_RULE_FILTER_OPTIONS, climbRuleFilterOptions, climbRuleSearchTokens } from '@boardsesh/shared-schema';

/**
 * The climb-rule filter (#5533): footless (campus included), footless +
 * kickboard, no kickboard and no matching.
 *
 * The filter state stores the selected rules by their `token`
 * (`ClimbFilterState.climbRules`); a search sends every token each rule
 * matches (`climbRuleSearchTokens`) as `ClimbSearchInput.characteristicsAny`.
 * Selecting several rules keeps a climb carrying ANY of them.
 */
type ClimbRuleSelection = { climbRules?: readonly string[] };

/** The selected rules a search can use: known rules only, in display order, deduped. */
export function selectedClimbRules(state: ClimbRuleSelection): string[] {
  const selected = state.climbRules;
  if (!selected || selected.length === 0) {
    return [];
  }
  return CLIMB_RULE_FILTER_OPTIONS.filter((option) => selected.includes(option.token)).map((option) => option.token);
}

/** True when at least one known rule is selected. */
export function isClimbRuleFilterActive(state: ClimbRuleSelection): boolean {
  return selectedClimbRules(state).length > 0;
}

/** The `characteristicsAny` a search sends for the selection, or undefined for none. */
export function climbRuleSearchInput(state: ClimbRuleSelection): string[] | undefined {
  const tokens = climbRuleSearchTokens(state.climbRules);
  return tokens.length > 0 ? tokens : undefined;
}

/**
 * The patch that switches one rule on or off. Clearing the last rule writes
 * `undefined`, so an empty selection reads the same as one never made.
 */
export function climbRuleTogglePatch(
  state: ClimbRuleSelection,
  rule: string,
  enabled: boolean,
): { climbRules: string[] | undefined } {
  const current = selectedClimbRules(state).filter((token) => token !== rule);
  const next = enabled ? selectedClimbRules({ climbRules: [...current, rule] }) : current;
  return { climbRules: next.length > 0 ? next : undefined };
}

/**
 * Whether the selection holds a rule this board's climbs cannot carry (a
 * MoonBoard method picked on a MoonBoard, then carried to Kilter by a recent
 * search). Such a rule has no control on this board, so the caller drops it
 * with {@link climbRulesForBoard} rather than filter with nothing to undo it.
 */
export function hasClimbRuleOffBoard(state: ClimbRuleSelection, boardType: string): boolean {
  const offered: readonly string[] = climbRuleFilterOptions(boardType).map((option) => option.token);
  return (state.climbRules ?? []).some((rule) => !offered.includes(rule));
}

/** The selection cut to the rules this board offers; undefined when none are left. */
export function climbRulesForBoard(state: ClimbRuleSelection, boardType: string): string[] | undefined {
  const offered: readonly string[] = climbRuleFilterOptions(boardType).map((option) => option.token);
  const kept = selectedClimbRules(state).filter((rule) => offered.includes(rule));
  return kept.length > 0 ? kept : undefined;
}
