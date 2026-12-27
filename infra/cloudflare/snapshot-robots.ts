import type { RedirectRuleDesired } from './desired-state';

// Managed robots.txt prepends the zone policy even to a 200 from R2.
// A Single Redirect terminates the request before origin processing.
export function snapshotRobotsRedirect(hostname: string): RedirectRuleDesired {
  return {
    description: 'boardsesh:snapshot-robots (managed by scripts/cloudflare-apply.ts)',
    expression: `(http.host eq "${hostname}" and http.request.uri.path eq "/robots.txt" and http.request.method in {"GET" "HEAD"})`,
    action: 'redirect',
    action_parameters: {
      from_value: {
        status_code: 302,
        target_url: { value: `https://${hostname}/snapshot-policy.txt` },
        preserve_query_string: false,
      },
    },
    enabled: true,
  };
}
