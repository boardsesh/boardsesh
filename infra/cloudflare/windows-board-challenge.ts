import { MARKETING_ROUTER_HEADERS } from '../../packages/web/app/lib/marketing-page-cache';
import type { WafRuleDesired } from './desired-state';

export const WINDOWS_BOARD_CHALLENGE_RULE_DESCRIPTION =
  'boardsesh:windows-chrome-board-challenge (managed by scripts/cloudflare-apply.ts)';

// Some Chromium browsers identify themselves after the Chrome token. Others
// (including Brave in its default configuration) can be indistinguishable.
const otherBrowserTokens = ['edg/', 'edge/', 'opr/', 'vivaldi/', 'yabrowser/', 'samsungbrowser/', 'brave/', 'mobile'];

interface BoardChallengeOptions {
  hostname: string;
  localePrefixes: readonly string[];
  anonymousClimb: string;
}

/** Narrow the existing anonymous climb GET condition to Windows Chrome board documents. */
export function windowsBoardChallenge({
  hostname,
  localePrefixes,
  anonymousClimb,
}: BoardChallengeOptions): WafRuleDesired {
  const boardPaths = localePrefixes.map((prefix) => `http.request.uri.path strict wildcard "${prefix}/b/*/*/view/*"`);
  const exclusions = otherBrowserTokens.map((token) => `not (lower(http.user_agent) contains "${token}")`);
  // An interstitial can't be consumed by client-side routing or an API caller.
  const nonDocumentHeaders = ['authorization', ...MARKETING_ROUTER_HEADERS.filter((name) => name !== 'rsc')];
  const conditions = [
    `http.host eq "${hostname}"`,
    anonymousClimb,
    `(${boardPaths.join(' or ')})`,
    'lower(http.user_agent) contains "windows nt "',
    'lower(http.user_agent) contains "chrome/"',
    ...exclusions,
    ...nonDocumentHeaders.map((name) => `not (any(http.request.headers["${name}"][*] != ""))`),
  ];
  return {
    description: WINDOWS_BOARD_CHALLENGE_RULE_DESCRIPTION,
    expression: conditions.join(' and '),
    action: 'challenge',
    enabled: true,
  };
}
