import { describe, it, expect } from 'vitest';
import {
  CLIMB_CHARACTERISTICS,
  CLIMB_RULE_FILTER_OPTIONS,
  CLIMB_RULE_FILTER_TOKENS,
  climbRuleFilterOptions,
  climbRuleSearchTokens,
} from '../characteristics';

describe('climbRuleFilterOptions', () => {
  it('offers Footless and Footless + kickboard as separate rules on MoonBoard', () => {
    const tokens = climbRuleFilterOptions('moonboard').map((option) => option.token);
    expect(tokens).toEqual(['method_footless', 'method_footless_kickboard', 'no_kickboard', 'no_match']);
  });

  it('offers Footless on an Aurora board, where campus climbs carry it, but not Footless + kickboard', () => {
    const tokens = climbRuleFilterOptions('kilter').map((option) => option.token);
    expect(tokens).toEqual(['method_footless', 'no_kickboard', 'no_match']);
  });

  it('has no separate Campus option', () => {
    expect(CLIMB_RULE_FILTER_OPTIONS.map((option) => option.token)).not.toContain('campus');
  });

  it('never offers the Quantum source marks', () => {
    const tokens = CLIMB_RULE_FILTER_OPTIONS.flatMap((option) => option.matches);
    expect(tokens.some((token) => token.startsWith('quantum_'))).toBe(false);
  });
});

describe('climbRuleSearchTokens', () => {
  it('sends method_footless and campus for Footless', () => {
    expect(climbRuleSearchTokens(['method_footless'])).toEqual(['campus', 'method_footless']);
  });

  it('never merges Footless + kickboard with Footless', () => {
    expect(climbRuleSearchTokens(['method_footless_kickboard'])).toEqual(['method_footless_kickboard']);
  });

  it('matches both stored spellings of no kickboard', () => {
    expect(climbRuleSearchTokens(['no_kickboard'])).toEqual(['method_no_kickboard', 'no_kickboard']);
  });

  it('sorts and dedupes, and drops unknown rules', () => {
    expect(climbRuleSearchTokens(['no_match', 'no_match', 'campus', 'quantum_edge', 'bogus'])).toEqual(['no_match']);
    expect(climbRuleSearchTokens(undefined)).toEqual([]);
    expect(climbRuleSearchTokens([])).toEqual([]);
  });

  it('only ever sends tokens the search accepts', () => {
    const everyRule = CLIMB_RULE_FILTER_OPTIONS.map((option) => option.token);
    for (const token of climbRuleSearchTokens(everyRule)) {
      expect(CLIMB_RULE_FILTER_TOKENS).toContain(token);
    }
    expect(CLIMB_RULE_FILTER_TOKENS).toContain(CLIMB_CHARACTERISTICS.CAMPUS);
    expect(CLIMB_RULE_FILTER_TOKENS).toContain(CLIMB_CHARACTERISTICS.METHOD_NO_KICKBOARD);
  });
});
