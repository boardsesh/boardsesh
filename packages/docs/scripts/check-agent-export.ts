import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AUTHORIZE_SAMPLE,
  TOKEN_SAMPLE,
  TOKEN_RESPONSE_SAMPLE,
  SYNC_SAMPLE,
  GUIDE_SLUGS,
  OPENAPI_URL,
  EXAMPLE_URL,
} from '@boardsesh/developer-docs';
import { DEVELOPER_DOCS_PUBLICATION, isPagePublished } from '../lib/publication';

function object(input: unknown): Record<string, unknown> {
  assert.ok(input && typeof input === 'object' && !Array.isArray(input));
  return input as Record<string, unknown>;
}

/** Check processed MDX itself, beyond testing the component renderer in isolation. */
export async function checkAgentExport(output: string): Promise<void> {
  const index = await readFile(join(output, 'llms.txt'), 'utf8');
  const full = await readFile(join(output, 'llms-full.txt'), 'utf8');
  if (!isPagePublished(['developers'])) {
    for (const markdown of [index, full]) {
      for (const detail of [
        'Developer console:',
        'OAuth issuer:',
        'https://api.boardsesh.com/.well-known/oauth-authorization-server/api/auth',
        OPENAPI_URL,
        EXAMPLE_URL,
        'Never ask for Boardsesh passwords.',
        'The first sync is a staged full replacement.',
        'A 401 gets one refresh;',
      ]) {
        assert.ok(!markdown.includes(detail), `Unavailable partner instruction was exported: ${detail}`);
      }
    }
  }
  for (const slug of GUIDE_SLUGS) {
    const path = join(output, 'developers', `${slug}.md`);
    if (!isPagePublished(['developers'])) {
      assert.equal(existsSync(path), false, `Unavailable guide was exported: ${slug}`);
      continue;
    }
    const markdown = await readFile(path, 'utf8');
    assert.match(
      index,
      new RegExp(`https://docs\\.boardsesh\\.com/developers/${slug}\\.md`),
      `Agent index omits ${slug}.md`,
    );
    assert.doesNotMatch(
      markdown,
      /<(CodeSample|DeveloperAccess|PublishedDeveloperLink|ApiChangelog)\b/,
      `Unrendered MDX in ${slug}.md`,
    );
    if (slug === 'auth') {
      assert.ok(markdown.includes(AUTHORIZE_SAMPLE));
      assert.ok(markdown.includes(TOKEN_SAMPLE));
      assert.ok(markdown.includes('verify state and iss'));
      assert.ok(markdown.includes('invalid_grant'));
    }
    if (slug === 'sync') {
      assert.ok(markdown.includes(SYNC_SAMPLE));
      for (const instruction of [
        'one durable transaction',
        'Persist a full-sync-required marker',
        'session.deleted',
        'replace the stored token pair',
        'primary view must visibly credit Boardsesh',
      ]) {
        assert.ok(markdown.includes(instruction), `Missing sync safety instruction: ${instruction}`);
      }
    }
  }
  if (isPagePublished(['developers'])) {
    for (const sample of [AUTHORIZE_SAMPLE, TOKEN_SAMPLE, TOKEN_RESPONSE_SAMPLE, SYNC_SAMPLE]) {
      assert.ok(full.includes(sample), 'Full agent document lost a shared code sample');
    }
  }
  if (isPagePublished(['api', 'partner'])) {
    const marker = 'Source: https://docs.boardsesh.com/en/api/partner/operations/post-v1-workouts';
    const start = full.indexOf(marker);
    assert.ok(start >= 0, 'Full agent document omits the workout operation');
    const end = full.indexOf('\n# ', start);
    const section = full.slice(start, end < 0 ? undefined : end);
    const json = /```json\n([\s\S]*?)\n```/.exec(section)?.[1];
    assert.ok(json, 'Workout operation omits its OpenAPI document');
    const fragment = object(JSON.parse(json));
    const operation = object(object(object(fragment.paths)['/v1/workouts']).post);
    const request = object(object(object(object(operation.requestBody).content)['application/json']).schema);
    assert.equal(request.$ref, '#/components/schemas/CreateWorkout');
    const schemas = object(object(fragment.components).schemas);
    const fields = object(object(schemas.CreateWorkout).properties);
    assert.ok(fields.externalRef && fields.title, 'Workout request fields are missing from the operation Markdown');
    assert.equal(object(object(fields.blocks).items).$ref, '#/components/schemas/WorkoutBlock');
    assert.ok(object(schemas.WorkoutBlock).oneOf, 'Nested workout block schema is missing');
  }
  if (DEVELOPER_DOCS_PUBLICATION === 'invitation') {
    assert.match(index, /Registration is invite-only/);
  }
  if (DEVELOPER_DOCS_PUBLICATION === 'open') {
    assert.match(index, /Registration is open/);
    assert.match(index, /confirm your email in the developer console/);
    assert.match(index, /accept the developer terms/);
  }
  assert.doesNotMatch(
    full,
    /<(CodeSample|DeveloperAccess|PublishedDeveloperLink|ApiChangelog|HelpClip|Screenshot|UiLabel|WallButtonStates|InstallLinks|HomeSearch|GuideCards|LinkCards)\b/,
    'Full agent document contains unrendered MDX components',
  );
}
