import { readFileSync } from 'node:fs';
import { expect, it } from 'vite-plus/test';
import { desiredCloudflareState } from '../infra/cloudflare/config';
import { diffManagedRules, upsertCacheRule } from '../infra/cloudflare/plan';

it('keeps the snapshot robots redirect declared but disabled, so an apply turns the live rule off', () => {
  const rule = desiredCloudflareState.redirectRules.find((entry) =>
    entry.description.startsWith('boardsesh:snapshot-robots'),
  );
  expect(rule).toMatchObject({
    enabled: false,
    expression:
      '(http.host eq "snapshots.boardsesh.com" and http.request.uri.path eq "/robots.txt" and http.request.method in {"GET" "HEAD"})',
    action: 'redirect',
    action_parameters: {
      from_value: {
        status_code: 302,
        target_url: { value: 'https://snapshots.boardsesh.com/snapshot-policy.txt' },
        preserve_query_string: false,
      },
    },
  });
  const policy = readFileSync(new URL('../infra/cloudflare/snapshot-policy.txt', import.meta.url), 'utf8');
  expect(policy.replace(/^#.*\n/gm, '')).toBe('User-agent: *\nAllow: /\n');
});

it('turns the live rule off once, then reports no drift', () => {
  const { redirectRules } = desiredCloudflareState;
  const live = redirectRules.map((rule, index) => ({ ...rule, id: `live-${index}`, enabled: true }));

  const planned = diffManagedRules(live, redirectRules, 'redirect-rule');
  expect(planned.map((change) => change.summary)).toEqual([expect.stringContaining('boardsesh:snapshot-robots')]);

  const { rules: applied } = upsertCacheRule(live, redirectRules);
  expect(applied.map((rule) => rule.enabled)).toEqual([true, false]);
  expect(diffManagedRules(applied, redirectRules, 'redirect-rule')).toEqual([]);
});
