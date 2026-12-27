import { readFileSync } from 'node:fs';
import { expect, it } from 'vite-plus/test';
import { desiredCloudflareState } from '../infra/cloudflare/config';

it('redirects only snapshot robots reads to an unrestricted policy on the same host', () => {
  const rule = desiredCloudflareState.redirectRules.find((entry) =>
    entry.description.startsWith('boardsesh:snapshot-robots'),
  );
  expect(rule).toMatchObject({
    enabled: true,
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
