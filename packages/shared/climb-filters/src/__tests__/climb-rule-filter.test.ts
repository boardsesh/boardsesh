import { describe, it, expect } from 'vitest';
import {
  climbRulesForBoard,
  climbRuleSearchInput,
  hasClimbRuleOffBoard,
  climbRuleTogglePatch,
  isClimbRuleFilterActive,
  selectedClimbRules,
} from '../climb-rule-filter';
import { DEFAULT_CLIMB_FILTER_STATE, hasActiveClimbFilters, toClimbSearchInput } from '../filter-state';
import { countActiveFiltersBeyondGrade } from '../active-filter-count';
import { getBaseFilterParts, type FilterSummaryLabels } from '../filter-summary';

const moonBoard = { boardName: 'moonboard', layoutId: 1, sizeId: 1, setIds: '1', angle: 40 };
const pagination = { page: 0, pageSize: 20 };

describe('selectedClimbRules', () => {
  it('keeps known rules in display order and drops the rest', () => {
    expect(selectedClimbRules({ climbRules: ['no_match', 'bogus', 'method_footless', 'no_match'] })).toEqual([
      'method_footless',
      'no_match',
    ]);
    expect(selectedClimbRules({})).toEqual([]);
  });

  it('reads an empty or unknown-only selection as inactive', () => {
    expect(isClimbRuleFilterActive({ climbRules: [] })).toBe(false);
    expect(isClimbRuleFilterActive({ climbRules: ['quantum_edge'] })).toBe(false);
    // Campus is no longer a rule of its own: Footless matches it.
    expect(isClimbRuleFilterActive({ climbRules: ['campus'] })).toBe(false);
    expect(isClimbRuleFilterActive({ climbRules: ['no_match'] })).toBe(true);
  });
});

describe('climbRuleTogglePatch', () => {
  it('adds a rule in display order', () => {
    expect(climbRuleTogglePatch({ climbRules: ['no_match'] }, 'method_footless', true)).toEqual({
      climbRules: ['method_footless', 'no_match'],
    });
  });

  it('writes undefined when the last rule goes', () => {
    expect(climbRuleTogglePatch({ climbRules: ['no_match'] }, 'no_match', false)).toEqual({ climbRules: undefined });
  });

  it('keeps footless and footless + kickboard apart', () => {
    const patch = climbRuleTogglePatch({ climbRules: ['method_footless'] }, 'method_footless_kickboard', true);
    expect(patch.climbRules).toEqual(['method_footless', 'method_footless_kickboard']);
    expect(climbRuleTogglePatch({ climbRules: patch.climbRules }, 'method_footless', false)).toEqual({
      climbRules: ['method_footless_kickboard'],
    });
  });
});

describe('climbRuleSearchInput / toClimbSearchInput', () => {
  it('sends nothing without a selection, keeping the default request unchanged', () => {
    expect(climbRuleSearchInput({})).toBeUndefined();
    expect(toClimbSearchInput(DEFAULT_CLIMB_FILTER_STATE, moonBoard, pagination)).not.toHaveProperty(
      'characteristicsAny',
    );
  });

  it('sends method_footless and campus for Footless, never footless + kickboard', () => {
    const input = toClimbSearchInput(
      { ...DEFAULT_CLIMB_FILTER_STATE, climbRules: ['method_footless'] },
      moonBoard,
      pagination,
    );
    expect(input.characteristicsAny).toEqual(['campus', 'method_footless']);
  });

  it('sends every token a multi-select matches, sorted', () => {
    expect(climbRuleSearchInput({ climbRules: ['no_kickboard', 'method_footless_kickboard'] })).toEqual([
      'method_footless_kickboard',
      'method_no_kickboard',
      'no_kickboard',
    ]);
  });
});

describe('rule filter in counts and summaries', () => {
  it('counts as one active filter however many rules are on', () => {
    const filters = { ...DEFAULT_CLIMB_FILTER_STATE, climbRules: ['method_footless', 'no_match'] };
    expect(hasActiveClimbFilters(filters)).toBe(true);
    expect(countActiveFiltersBeyondGrade(filters)).toBe(1);
  });

  it('adds one summary part when a label is given', () => {
    const labels: FilterSummaryLabels = {
      gradeRange: (min, max) => `${min}-${max}`,
      gradeMin: (grade) => grade,
      gradeMax: (grade) => grade,
      ascents: (count) => String(count),
      rating: (count) => String(count),
      more: (count) => `+${count}`,
      climbRules: (rules) => rules.join(', '),
    };
    expect(getBaseFilterParts({ climbRules: ['no_match', 'method_footless'] }, [], labels)).toEqual([
      'method_footless, no_match',
    ]);
  });
});

describe('climbRulesForBoard / hasClimbRuleOffBoard', () => {
  it('drops Footless + kickboard on Kilter and keeps the generic rules', () => {
    const state = { climbRules: ['method_footless_kickboard', 'no_match'] };
    expect(hasClimbRuleOffBoard(state, 'kilter')).toBe(true);
    expect(climbRulesForBoard(state, 'kilter')).toEqual(['no_match']);
    expect(climbRulesForBoard({ climbRules: ['method_footless_kickboard'] }, 'kilter')).toBeUndefined();
    // Footless stays: campus climbs carry it on every board.
    expect(hasClimbRuleOffBoard({ climbRules: ['method_footless'] }, 'kilter')).toBe(false);
  });

  it('keeps every MoonBoard rule on a MoonBoard', () => {
    const state = { climbRules: ['method_footless', 'method_footless_kickboard'] };
    expect(hasClimbRuleOffBoard(state, 'moonboard')).toBe(false);
    expect(climbRulesForBoard(state, 'moonboard')).toEqual(['method_footless', 'method_footless_kickboard']);
  });
});
