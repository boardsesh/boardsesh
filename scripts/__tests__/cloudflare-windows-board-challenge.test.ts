import { describe, expect, it } from 'vite-plus/test';
import {
  BOARD_CONTENT_CHALLENGE_RULE_DESCRIPTION,
  MINIMUM_PLAN_BY_RULE,
  PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION,
  WINDOWS_BOARD_CHALLENGE_RULE_DESCRIPTION,
  WWW_HOSTNAME,
  declaredCloudflareState,
  resolveCloudflareStateForPlan,
} from '../../infra/cloudflare/config';
import { diffManagedRules, upsertCacheRule } from '../../infra/cloudflare/plan';
import { evaluateCrawlerExpression } from '../../infra/cloudflare/testing/evaluate-crawler-expression';

const windows = WINDOWS_BOARD_CHALLENGE_RULE_DESCRIPTION;
const guides = PERPLEXITY_PUBLIC_GUIDES_RULE_DESCRIPTION;
const rulesFor = (plan: 'free' | 'pro', gates = MINIMUM_PLAN_BY_RULE) =>
  resolveCloudflareStateForPlan(declaredCloudflareState, plan, gates).desired.wafRules;
// Exercise both Free policies even when rolling back by swapping the Pro gate.
const freeRules = rulesFor('free', { ...MINIMUM_PLAN_BY_RULE, [windows]: undefined, [guides]: 'pro' });
const guideRules = rulesFor('free', { ...MINIMUM_PLAN_BY_RULE, [guides]: undefined, [windows]: 'pro' });
const proRules = rulesFor('pro');
const chrome =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
const board = '/b/board-name/40/view/climb-id';
type RequestFields = Parameters<typeof evaluateCrawlerExpression>[1];

function verdict(overrides: Partial<RequestFields> = {}, rules = freeRules) {
  const request = { host: WWW_HOSTNAME, method: 'GET', pathname: board, userAgent: chrome, ...overrides };
  for (const rule of rules) {
    if (!rule.enabled || !evaluateCrawlerExpression(rule.expression, request)) {
      continue;
    }
    if (rule.action !== 'skip') {
      return rule.action;
    }
    if (rule.action_parameters && 'ruleset' in rule.action_parameters) {
      return 'allow';
    }
  }
  return 'allow';
}

describe('Windows Chrome board block', () => {
  it.each(['', '/es', '/de', '/fr', '/it', '/zh-CN'])(
    'blocks anonymous board views under %s even with previous challenge clearance',
    (locale) => {
      const pathname = locale + board;
      for (const rules of [freeRules, proRules]) {
        expect(verdict({ pathname }, rules)).toBe('block');
        expect(verdict({ pathname, cookie: 'cf_clearance=previous' }, rules)).toBe('block');
        expect(
          verdict(
            { pathname: pathname + '/', query: 'utm_source=shared', userAgent: chrome.replace('154', '161') },
            rules,
          ),
        ).toBe('block');
      }
    },
  );

  it.each([
    chrome + ' Edg/154.0',
    chrome + ' OPR/156.0',
    chrome + ' Vivaldi/9.0',
    chrome + ' YaBrowser/28.0',
    chrome + ' Brave/1.0',
    chrome + ' SamsungBrowser/27.0',
    chrome + ' Mobile',
    chrome.replace('Windows NT 10.0', 'Macintosh'),
    chrome.replace('Windows NT 10.0', 'Linux'),
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/149.0',
    'Mozilla/5.0 (Android 10) Chrome/154.0 Mobile Safari/537.36',
  ])('retains the managed challenge for %s', (userAgent) => {
    expect(verdict({ userAgent })).toBe('managed_challenge');
  });

  it('preserves other routes, methods, sign-in and Next routing', () => {
    for (const pathname of [
      '/kilter/original/full/sets/40/view/climb',
      '/b/board/40/list',
      '/setter/climber',
      '/b/view/30/list',
    ]) {
      expect(verdict({ pathname }), pathname).toBe('managed_challenge');
    }
    for (const pathname of ['/', '/b/board', '/api/v1/b/board/40/view/item', '/manifest.webmanifest']) {
      expect(verdict({ pathname }), pathname).toBe('allow');
    }
    for (const fields of [
      { host: 'app.boardsesh.com' },
      { method: 'HEAD' },
      { method: 'POST' },
      { verified: true },
      { rsc: true },
      { query: '_rsc=x' },
      { cookie: '__Secure-next-auth.session-token.0=x' },
      { cookie: 'boardsesh.session_token=x' },
      { cookie: '__Secure-boardsesh.bridged_session_token=x' },
    ]) {
      expect(verdict(fields), JSON.stringify(fields)).toBe('allow');
    }
    for (const header of [
      'authorization',
      'next-router-prefetch',
      'next-router-state-tree',
      'next-url',
      'x-nextjs-data',
    ]) {
      expect(verdict({ header }), header).toBe('managed_challenge');
    }
  });

  it('preserves crawler and preview decisions ahead of the browser rules', () => {
    for (const name of ['Slackbot', 'Googlebot', 'Discordbot', 'PerplexityBot', 'boardsesh-production-smoke']) {
      expect(verdict({ userAgent: chrome + ' ' + name }), name).toBe('allow');
    }
    for (const name of ['GPTBot', 'Claude-SearchBot', 'crawler']) {
      expect(verdict({ userAgent: chrome + ' ' + name }), name).toBe('block');
    }
  });
});

describe('custom-rule slot migration', () => {
  it('changes only the action on the deployed Windows rule, keeping its ID and slot', () => {
    const deployedMarker = 'boardsesh:windows-chrome-board-challenge (managed by scripts/cloudflare-apply.ts)';
    const deployed = freeRules.map((rule, index) => ({
      ...rule,
      id: 'id-' + index,
      action: rule.description === deployedMarker ? 'challenge' : rule.action,
    }));
    const result = upsertCacheRule(deployed, freeRules);
    expect(result.changed).toBe(true);
    expect(result.retired).toEqual([]);
    expect(result.rules).toEqual(
      deployed.map((rule) => (rule.description === deployedMarker ? { ...rule, action: 'block' } : rule)),
    );
    expect(diffManagedRules(deployed, freeRules, 'waf-rule')).toHaveLength(1);
    expect(upsertCacheRule(result.rules, freeRules).changed).toBe(false);
  });

  it('applies exactly one Free policy and keeps the managed fallback for rollback', () => {
    const configured = rulesFor('free');
    expect(configured).toEqual(MINIMUM_PLAN_BY_RULE[guides] === 'pro' ? freeRules : guideRules);
    expect(configured).toHaveLength(5);
    expect(verdict({}, guideRules)).toBe('managed_challenge');
    expect(guideRules.some((rule) => rule.description === guides)).toBe(true);
  });

  const previous = guideRules;
  const live = previous.map((rule, index) => ({ ...rule, id: 'id-' + index }));
  const foreign = { id: 'outside', description: 'dashboard', action: 'block', expression: 'false' };

  it('keeps order, foreign rules and existing protection IDs when replacing the skip', () => {
    const before = [foreign, ...live];
    const { rules, retired } = upsertCacheRule(before, freeRules);
    expect(rules[0]).toBe(foreign);
    expect(retired.map((rule) => rule.description)).toEqual([guides]);
    expect(rules.slice(-2).map((rule) => rule.description)).toEqual([
      windows,
      BOARD_CONTENT_CHALLENGE_RULE_DESCRIPTION,
    ]);
    expect(rules.find((rule) => rule.description === windows)?.action_parameters).toBeUndefined();
    for (const rule of live.filter((rule) => rule.description !== guides)) {
      expect(rules.find((candidate) => candidate.description === rule.description)?.id).toBe(rule.id);
    }
    const changes = diffManagedRules(before, freeRules, 'waf-rule');
    expect(changes).toHaveLength(2);
    expect(changes[1].summary).toContain(guides);
    expect(changes[1].summary).toContain(windows);
    expect(upsertCacheRule(rules, freeRules).changed).toBe(false);
  });

  it('can restore the exception on Free, or keep both rules on Pro', () => {
    const liveFree = upsertCacheRule(live, freeRules).rules;
    const rolledBack = upsertCacheRule(liveFree, previous);
    expect(rolledBack.retired.map((rule) => rule.description)).toEqual([windows]);
    expect(rolledBack.rules.map((rule) => rule.description)).toEqual(previous.map((rule) => rule.description));
    expect(upsertCacheRule(rolledBack.rules, previous).changed).toBe(false);
    const upgraded = upsertCacheRule(liveFree, proRules);
    expect(upgraded.retired).toHaveLength(0);
    expect(upgraded.rules.map((rule) => rule.description)).toEqual(proRules.map((rule) => rule.description));
    expect(upsertCacheRule(upgraded.rules, freeRules).rules).toEqual(liveFree);
  });

  it('keeps the existing exception on a partial update or disabled block', () => {
    const partial = freeRules.filter((rule) => rule.description === windows);
    const disabled = freeRules.map((rule) => (rule.description === windows ? { ...rule, enabled: false } : rule));
    for (const desired of [partial, disabled]) {
      expect(upsertCacheRule(live, desired).retired).toHaveLength(0);
    }
  });
});
