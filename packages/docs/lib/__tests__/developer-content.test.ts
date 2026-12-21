import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';

const contentRoot = resolve(import.meta.dirname, '../../content/docs/developers');
const languages = ['en', 'es', 'fr', 'de', 'it', 'zh-CN'];
const pages = ['index', 'auth', 'sync', 'webhooks', 'workouts', 'errors', 'reference', 'changelog'];
function document(page: string, language: string): string {
  return readFileSync(resolve(contentRoot, `${page}${language === 'en' ? '' : `.${language}`}.mdx`), 'utf8');
}
function anchors(contents: string): string[] {
  return [...contents.matchAll(/\[#([^\]]+)\]/g)].map((match) => match[1]);
}
function codeSamples(contents: string): string[] {
  return [...contents.matchAll(/<CodeSample id="([^"]+)"/g)].map((match) => match[1]);
}
function targets(contents: string): string[] {
  return [...contents.matchAll(/\]\(([^)]+)\)|href="([^"]+)"|href=\{(\w+)\}/g)].map((match) =>
    (match[1] ?? match[2] ?? match[3])
      .replace(/^(https:\/\/www\.boardsesh\.com)\/(es|fr|de|it|zh-CN)(?=\/)/, '$1')
      .replace(/^\/(en|es|fr|de|it|zh-CN)(?=\/)/, '/locale'),
  );
}

describe('developer MDX publication', () => {
  it.each(pages)('%s has equivalent structure and samples in all six languages', (page) => {
    const english = document(page, 'en');
    const imports = english.match(/^import .+$/gm);
    for (const language of languages) {
      const translated = document(page, language);
      expect(translated).toMatch(/^---\ntitle: .+\ndescription: .+\n---/);
      expect(anchors(translated)).toEqual(anchors(english));
      expect(codeSamples(translated)).toEqual(codeSamples(english));
      expect(targets(translated)).toEqual(targets(english));
      expect(translated.match(/^import .+$/gm)).toEqual(imports);
      expect(translated).not.toContain('{{');
    }
  });

  it('uses shared backend figures in every translated guide that states them', () => {
    const required = {
      index: ['KILTER_PREVIEWS_PER_ADDRESS'],
      auth: [
        'APPS_PER_DEVELOPER',
        'REDIRECT_URIS_PER_APP',
        'EARLY_ACCESS_LIVE_CLIMBERS',
        'EARLY_ACCESS_NEW_PER_DAY',
        'CODE_SECONDS',
        'ACCESS_TOKEN_SECONDS',
        'REFRESH_TOKEN_DAYS',
      ],
      errors: [
        'API_PER_CLIMBER',
        'API_PER_APP',
        'REFRESH_PER_CLIMBER',
        'TOKEN_EXCHANGE_PER_APP_AND_IP',
        'EARLY_ACCESS_LIVE_CLIMBERS',
        'EARLY_ACCESS_NEW_PER_DAY',
        'IMAGE_FETCHES_PER_IP',
        'IMAGE_RENDERS_PER_APP',
      ],
      webhooks: [
        'WEBHOOK_DEADLINE_SECONDS',
        'WEBHOOK_SLOW_SECONDS',
        'WEBHOOK_MAX_ATTEMPTS',
        'WEBHOOK_EVENT_MAX_AGE_HOURS',
        'WEBHOOK_SWITCH_OFF_HOURS',
        'WEBHOOK_OPEN_DELIVERIES_PER_APP',
      ],
      workouts: ['WORKOUTS_UNFINISHED_PER_CLIMBER', 'WORKOUT_RESULT_MAX_TICKS', 'WORKOUT_SPEC_MAX_BYTES'],
      sync: ['CLIMB_IMAGE_MAX_TICKS'],
    };
    for (const [page, figures] of Object.entries(required)) {
      for (const language of languages) {
        const prose = document(page, language).replace(/^import .+$/gm, '');
        for (const figure of figures) {
          expect(prose).toMatch(new RegExp('\\{(?:new Intl\\.NumberFormat\\([^)]*\\)\\.format\\()?' + figure + '\\b'));
        }
      }
    }
  });

  it('preserves OAuth, transaction and recovery instructions in the authored source', () => {
    const auth = document('auth', 'en');
    expect(auth).toContain('verify state and iss');
    expect(auth).toContain('invalid_grant');
    const webhooks = document('webhooks', 'en');
    for (const instruction of ['Compare in constant time', 'raw bytes you received', 'Store each event id']) {
      expect(webhooks).toContain(instruction);
    }
    const sync = document('sync', 'en');
    for (const instruction of [
      'one durable transaction',
      'Persist a full-sync-required marker',
      'logbook:read sessions:read offline_access',
      'session.deleted',
      'including workouts supplied by other apps',
      'replace the stored token pair',
      'primary view must visibly credit Boardsesh',
      'action may live in an ellipsis menu',
    ]) {
      expect(sync).toContain(instruction);
    }
  });
});
