import { describe, expect, it } from 'vite-plus/test';
import { parseSchema } from '../graphql-schema';

describe('modular GraphQL reference', () => {
  it('keeps every extension in its operation group', () => {
    const sections = parseSchema('type Query { first: String } extend type Query { later: Int }');
    expect(sections).toHaveLength(1);
    expect(sections[0].type).toBe('query');
    expect(sections[0].content).toContain('first: String');
    expect(sections[0].content).toContain('later: Int');
  });

  it('preserves descriptions containing braces without joining unrelated types', () => {
    const sections = parseSchema('"""A { brace""" type Climb { name: String } scalar DateTime');
    expect(sections.map((section) => section.name)).toEqual(['Climb', 'DateTime']);
    expect(sections[0].content).toContain('A { brace');
  });

  it('includes interface and directive definitions', () => {
    const sections = parseSchema('interface Node { id: ID! } directive @private on FIELD_DEFINITION');
    expect(sections.map((section) => section.type)).toEqual(['interface', 'directive']);
  });
});
