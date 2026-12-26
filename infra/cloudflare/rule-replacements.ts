import {
  BOARD_CONTENT_CHALLENGE_RULE_DESCRIPTION,
  CACHE_RULE_DESCRIPTION,
  LEGACY_PARTNER_IMAGES_CACHE_RULE_DESCRIPTION,
  OG_PARTNER_IMAGES_AND_GYM_MAP_CACHE_EXPRESSION,
  PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION,
  WINDOWS_BOARD_CHALLENGE_RULE_DESCRIPTION,
} from './config';
import type { ManagedRuleDesired } from './plan';

/**
 * Owned markers retired in the same ruleset PUT as their replacement. Never
 * retire a declared rule, including when the plan can hold both WAF rules.
 */
export function ruleReplacements(desired: readonly ManagedRuleDesired[]): Map<string, string> {
  const replacements = new Map<string, string>();
  const byDescription = new Map(desired.map((rule) => [rule.description, rule]));
  const combinedCache = byDescription.get(CACHE_RULE_DESCRIPTION);
  if (
    !byDescription.has(LEGACY_PARTNER_IMAGES_CACHE_RULE_DESCRIPTION) &&
    combinedCache?.action === 'set_cache_settings' &&
    combinedCache.expression === OG_PARTNER_IMAGES_AND_GYM_MAP_CACHE_EXPRESSION
  ) {
    replacements.set(LEGACY_PARTNER_IMAGES_CACHE_RULE_DESCRIPTION, CACHE_RULE_DESCRIPTION);
  }

  // Only swap within the board protection policy. A partial upsert or a
  // disabled challenge must never displace the public-guide exception.
  const fallback = byDescription.get(BOARD_CONTENT_CHALLENGE_RULE_DESCRIPTION);
  if (fallback?.action === 'managed_challenge' && fallback.enabled) {
    const windows = byDescription.get(WINDOWS_BOARD_CHALLENGE_RULE_DESCRIPTION);
    const guides = byDescription.get(PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION);
    if (!guides && windows?.action === 'challenge' && windows.enabled) {
      replacements.set(PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION, WINDOWS_BOARD_CHALLENGE_RULE_DESCRIPTION);
    }
    if (!windows && guides?.action === 'skip' && guides.enabled) {
      replacements.set(WINDOWS_BOARD_CHALLENGE_RULE_DESCRIPTION, PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION);
    }
  }
  return replacements;
}
