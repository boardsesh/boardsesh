import type { RedirectRuleDesired } from './desired-state';

// Disabled: the zone's managed robots.txt also rewrites the redirect. The live
// response was a 200 with the managed text plus our Location header, so crawlers
// never reached the target. Kept declared, not deleted, because cf:apply never
// removes a rule: this is what turns the live one off.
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
    enabled: false,
  };
}
