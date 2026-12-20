import { describe, expect, it } from 'vite-plus/test';
import { mapSearchInputToParams } from '@boardsesh/db/queries';
import { typeDefs } from '@boardsesh/shared-schema';
import { ClimbSearchInputSchema } from '../validation/schemas';

const base = {
  boardName: 'moonboard' as const,
  layoutId: 2,
  sizeId: 1,
  setIds: '2,3',
  angle: 40,
};

describe('ClimbSearchInputSchema characteristicsAny (#5533)', () => {
  it('is declared on the GraphQL input', () => {
    expect(typeDefs.join('\n')).toMatch(/characteristicsAny: \[String!\]/);
  });

  it('leaves a search without it unchanged', () => {
    const parsed = ClimbSearchInputSchema.parse(base);
    expect(parsed.characteristicsAny).toBeUndefined();
    expect('characteristicsAny' in JSON.parse(JSON.stringify(mapSearchInputToParams(parsed)))).toBe(false);
  });

  it('accepts the rule tokens, sorted and deduped', () => {
    const parsed = ClimbSearchInputSchema.parse({
      ...base,
      characteristicsAny: ['method_footless_kickboard', 'method_footless', 'method_footless'],
    });
    expect(parsed.characteristicsAny).toEqual(['method_footless', 'method_footless_kickboard']);
    expect(mapSearchInputToParams(parsed).characteristicsAny).toEqual(['method_footless', 'method_footless_kickboard']);
  });

  it('reads an empty list or null as no filter', () => {
    expect(ClimbSearchInputSchema.parse({ ...base, characteristicsAny: [] }).characteristicsAny).toBeUndefined();
    expect(ClimbSearchInputSchema.parse({ ...base, characteristicsAny: null }).characteristicsAny).toBeNull();
    expect(mapSearchInputToParams({ characteristicsAny: null }).characteristicsAny).toBeUndefined();
  });

  it('rejects a token no rule filter sends', () => {
    expect(ClimbSearchInputSchema.safeParse({ ...base, characteristicsAny: ['footless'] }).success).toBe(false);
    expect(ClimbSearchInputSchema.safeParse({ ...base, characteristicsAny: ['quantum_edge'] }).success).toBe(false);
  });

  it('caps the list length', () => {
    const tooMany = Array.from({ length: 50 }, () => 'campus');
    expect(ClimbSearchInputSchema.safeParse({ ...base, characteristicsAny: tooMany }).success).toBe(false);
  });
});
