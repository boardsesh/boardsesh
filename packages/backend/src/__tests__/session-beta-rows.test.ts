// The SQL that picks a session card's clip, read as text: raw SQL with short names in
// it takes a mistake in an alias without a word until Postgres runs it. Who sees which
// clip is in `session-beta-privacy.test.ts`, on a real database.
import { describe, expect, it } from 'vite-plus/test';
import type { SQL } from 'drizzle-orm';
import { alias, PgDialect } from 'drizzle-orm/pg-core';
import { betaLinkShownCondition } from '@boardsesh/db/queries';
import * as schema from '@boardsesh/db/schema';
import { tickPrivacyCondition } from '../graphql/resolvers/shared/activity-privacy';
import { betaPrivacyCondition } from '../graphql/resolvers/shared/beta-privacy';
import { betaCandidateJoinSql } from '../graphql/resolvers/social/session-beta-rows';

const dialect = new PgDialect();
/** A parameter's number depends on what comes before it. */
const textOf = (query: SQL) => dialect.sqlToQuery(query).sql.replaceAll(/\$\d+/g, '$');
const countOf = (needle: string, haystack: string) => haystack.split(needle).length - 1;

const clip = alias(schema.boardBetaLinks, 'bl');
const log = alias(schema.boardseshTicks, 't');

describe.each([
  ['a signed-in viewer', 'viewer-1'],
  ['a signed-out viewer', null],
])('the clips that can stand for a log, for %s', (_name, viewerId) => {
  const join = textOf(betaCandidateJoinSql(viewerId));

  it('are under the rule of every other list of beta, once', () => {
    expect(countOf(textOf(betaPrivacyCondition(viewerId, clip)), join)).toBe(1);
    // That rule has the one about removals and reports in it.
    expect(countOf(textOf(betaLinkShownCondition(viewerId, clip)), join)).toBe(1);
  });

  it('never matches an old detached log by board or angle', () => {
    expect(join).toMatch(/bl\.tick_uuid IS NULL\s+AND bl\.board_id IS NULL/);
  });

  it('always require access to the log they are shown with', () => {
    expect(join).toContain(`AND ${textOf(tickPrivacyCondition(viewerId, log))}`);
    expect(join).not.toContain('bl.tick_uuid IS NOT NULL OR');
  });

  it('only name tables as the query around them does', () => {
    expect(join).not.toMatch(/"?(board_beta_links|boardsesh_ticks)"?\./);
    for (const column of ['board_type', 'climb_uuid', 'link', 'created_by_user_id', 'tick_uuid']) {
      expect(join).toContain(`"bl"."${column}"`);
    }
  });

  it('bring no name of their own that hides one of the query around them', () => {
    const rules = textOf(betaPrivacyCondition(viewerId, clip)) + textOf(tickPrivacyCondition(viewerId, log));
    const names = [...rules.matchAll(/\b(?:from|join)\s+"?\w+"?\s+(?:as\s+)?"?(\w+)"?/gi)].map(([, name]) => name);
    expect(names).toEqual(expect.arrayContaining(['privacy_beta_tick', 'privacy_beta_climb', 'privacy_tick_climb']));
    for (const taken of ['t', 'bl', 'keys', 'ranked', 'bca_video', 'bca_beta', 'bcs_beta']) {
      expect(names).not.toContain(taken);
    }
  });
});
