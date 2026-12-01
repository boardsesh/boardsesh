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
      ])
        assert.ok(!markdown.includes(detail), `Unavailable partner instruction was exported: ${detail}`);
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
      ])
        assert.ok(markdown.includes(instruction), `Missing sync safety instruction: ${instruction}`);
    }
  }
  if (isPagePublished(['developers'])) {
    for (const sample of [AUTHORIZE_SAMPLE, TOKEN_SAMPLE, TOKEN_RESPONSE_SAMPLE, SYNC_SAMPLE])
      assert.ok(full.includes(sample), 'Full agent document lost a shared code sample');
  }
  if (DEVELOPER_DOCS_PUBLICATION === 'invitation') assert.match(index, /Registration is invite-only/);
  assert.doesNotMatch(
    full,
    /<(CodeSample|DeveloperAccess|PublishedDeveloperLink|ApiChangelog|HelpClip|Screenshot|UiLabel|WallButtonStates|InstallLinks)\b/,
    'Full agent document contains unrendered MDX components',
  );
}
