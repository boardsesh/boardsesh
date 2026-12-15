import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { DOCS_LANGUAGES } from '@boardsesh/docs-links';
import { HELP_CLIPS, HELP_SCREENSHOTS, HELP_WALKTHROUGHS, helpVideoSources, resolveHelpAssetUrl } from '../help-media';

const CONTENT_ROOT = new URL('../../content/docs/', import.meta.url);
const PAGE_SLUGS = [
  'help/index',
  'help/board-and-bluetooth',
  'help/fix-boards-and-gyms',
  'help/finding-climbs',
  'help/logbook',
  'help/sessions',
  'help/spray-walls',
  'help/workouts',
  'help/account',
  'help/privacy',
  'help/add-a-board',
  'help/claim-your-gym',
  'help/run-your-gym',
  'help/gym-boards',
  'help/gym-wall-displays',
  'help/build-plans',
  'help/wall-devices',
  'help/wall-device-holds',
  'faq',
] as const;

function content(slug: string, language: string): string {
  const suffix = language === 'en' ? '' : `.${language}`;
  return readFileSync(new URL(`${slug}${suffix}.mdx`, CONTENT_ROOT), 'utf8');
}

function anchors(markdown: string): string[] {
  return [...markdown.matchAll(/\[#([\w-]+)\]|<span id="([\w-]+)"/g)].map((match) => match[1] ?? match[2]);
}

function links(markdown: string): string[] {
  return [...markdown.matchAll(/\]\(([^)]+)\)/g)].map((match) =>
    match[1]
      .replace(/(www\.boardsesh\.com)\/(es|fr|de|it|zh-CN)(?=\/)/g, '$1')
      .replace(/\/(en|es|fr|de|it|zh-CN)(?=\/)/g, '/LOCALE'),
  );
}

function media(markdown: string): string[] {
  return [
    ...markdown.matchAll(/<(HelpClip|HelpWalkthrough|Screenshot|WallButtonStates|InstallLinks)\b([^>]+)\/>/g),
  ].map((match) => {
    const properties = [
      ...match[2].matchAll(/(?:name|shot|path|placement|cropped|width|height)=\{([^}]+)\}|"shot":"([^"]+)"/g),
    ].map((property) => property[0]);
    return `${match[1]}:${properties.join(',')}`;
  });
}

function prose(markdown: string): string {
  return markdown
    .replace(/^---[\s\S]*?---\n/, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\]\([^)]+\)/g, ']')
    .replace(/\\([*`])/g, '$1');
}

describe('localized help and FAQ', () => {
  it.each(PAGE_SLUGS)('%s preserves every ordered anchor, media item, and link', (slug) => {
    const english = content(slug, 'en');
    expect(anchors(english).length).toBeGreaterThan(0);
    expect(new Set(anchors(english)).size).toBe(anchors(english).length);
    expect(links(english).length).toBeGreaterThanOrEqual(2);
    for (const language of DOCS_LANGUAGES) {
      const translated = content(slug, language);
      expect(translated).toMatch(/^---\ntitle: ".+"\ndescription: ".+"\n---/);
      expect(anchors(translated), `${language}/${slug} anchors`).toEqual(anchors(english));
      expect(media(translated), `${language}/${slug} media`).toEqual(media(english));
      expect(links(translated), `${language}/${slug} links`).toEqual(links(english));
      expect(translated).not.toMatch(/\{\{[A-Za-z]\w*\}\}/);
    }
  });

  it.each(DOCS_LANGUAGES)('%s keeps the external legacy anchor targets', (language) => {
    expect(anchors(content('help/board-and-bluetooth', language))).toEqual(
      expect.arrayContaining(['two-boards', 'listed-twice', 'driving']),
    );
    expect(anchors(content('help/sessions', language))).toContain('queue');
    expect(anchors(content('help/index', language))).toContain('climb-counts');
    expect(anchors(content('help/finding-climbs', language))).toEqual(
      expect.arrayContaining(['climb-menu', 'playlists']),
    );
    expect(anchors(content('help/logbook', language))).toContain('beta-videos');
    expect(anchors(content('help/fix-boards-and-gyms', language))).toContain('delete-gym');
  });

  it.each(DOCS_LANGUAGES)('%s links to the private serial claim steps and names the current buttons', (language) => {
    const locale = language === 'en' ? 'en-US' : language;
    const kiosk = JSON.parse(
      readFileSync(new URL(`../../../shared/i18n/locales/${locale}/kiosk.json`, CONTENT_ROOT), 'utf8'),
    ) as { manage: { boards: { claim: { action: string; send: string } } } };
    const { action, send } = kiosk.manage.boards.claim;
    const claimSection = content('help/gym-boards', language).split('[#claim-serial]')[1]?.split('## ')[0];
    expect(claimSection).toContain(`<UiLabel>${action}</UiLabel>`);
    expect(claimSection).toContain(`<UiLabel>${send}</UiLabel>`);
    for (const slug of ['help/add-a-board', 'help/fix-boards-and-gyms', 'help/run-your-gym']) {
      expect(content(slug, language), slug).toContain(`](/${language}/help/gym-boards#claim-serial)`);
    }
  });

  it.each(DOCS_LANGUAGES)('%s names the current wall button when explaining how to stop driving', (language) => {
    const locale = language === 'en' ? 'en-US' : language;
    const session = JSON.parse(
      readFileSync(new URL(`../../../shared/i18n/locales/${locale}/session.json`, CONTENT_ROOT), 'utf8'),
    ) as { playView: { wallControl: { youAreDriving: string } } };
    const drivingSection = content('help/board-and-bluetooth', language).split('[#driving]')[1]?.split('## ')[0];
    expect(drivingSection).toContain(`<UiLabel>${session.playView.wallControl.youAreDriving}</UiLabel>`);
  });

  it.each(DOCS_LANGUAGES)('%s has nine complete FAQ answers without duplicate structured data', (language) => {
    const faq = content('faq', language);
    expect(anchors(faq)).toEqual([
      'operator',
      'funding',
      'compatibility',
      'import',
      'password',
      'shutdown',
      'tracking',
      'sprayPrivacy',
      'deleteGym',
    ]);
    const locale = language === 'en' ? 'en-US' : language;
    const catalog = JSON.parse(
      readFileSync(new URL(`../../../shared/i18n/locales/${locale}/marketing.json`, CONTENT_ROOT), 'utf8'),
    ) as {
      funding: { body: string };
      trust: { questions: Record<string, { answer: string }> };
    };
    const description: unknown = JSON.parse(faq.match(/^description: (.+)$/m)?.[1] ?? 'null');
    expect(description).toBeTypeOf('string');
    for (const question of Object.values(catalog.trust.questions)) {
      expect(description).not.toBe(question.answer);
    }
    const helpDescription: unknown = JSON.parse(
      content('help/index', language).match(/^description: (.+)$/m)?.[1] ?? 'null',
    );
    expect(helpDescription).toBeTypeOf('string');
    expect(description).not.toBe(helpDescription);
    expect(prose(faq)).not.toContain(helpDescription);
    expect(prose(faq)).toContain(catalog.funding.body);
    expect(faq).not.toContain('FAQPage');
  });
});

/** A webp's pixel size from its header: lossy `VP8 `, lossless `VP8L` or extended `VP8X`. */
function webpSize(bytes: Buffer): { width: number; height: number } {
  const chunk = bytes.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }
  if (chunk === 'VP8L') {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
}

describe('help media', () => {
  // The website captures are regenerated by `vp run help:gym-shots`; a page that
  // keeps an old width/height after a recapture would draw the new image squashed.
  it.each(['help/claim-your-gym', 'help/gym-boards', 'help/run-your-gym', 'help/gym-wall-displays'])(
    '%s gives each website capture its real size',
    (slug) => {
      const shots = [
        ...content(slug, 'en').matchAll(
          /<Screenshot path=\{"(\/images\/help\/gym\/[\w-]+\.webp)"\}[^>]*width=\{(\d+)\} height=\{(\d+)\}/g,
        ),
      ];
      expect(shots.length).toBeGreaterThan(0);
      for (const [, path, width, height] of shots) {
        const file = readFileSync(new URL(`../../media${path}`, import.meta.url));
        expect(webpSize(file), path).toEqual({ width: Number(width), height: Number(height) });
      }
    },
  );

  it('resolves every clip, walkthrough, poster, and still through the immutable catalog', () => {
    for (const shot of HELP_SCREENSHOTS) {
      expect(resolveHelpAssetUrl(`/images/help/${shot}.webp`)).toMatch(
        /^https:\/\/assets\.boardsesh\.com\/static\/v1\//,
      );
    }
    expect(resolveHelpAssetUrl('/images/help/spray-wall-photo.webp')).toContain('/static/v1/');
    for (const name of [...HELP_CLIPS, ...HELP_WALKTHROUGHS]) {
      expect(Object.values(helpVideoSources(name))).toHaveLength(3);
    }
    for (const name of HELP_WALKTHROUGHS) {
      expect(Object.values(helpVideoSources(`${name}-landscape`))).toHaveLength(3);
    }
  });

  it('fails when an asset key is absent', () => {
    expect(() => resolveHelpAssetUrl('/images/help/missing.webp')).toThrow('Missing help asset');
  });
});

describe('help glossary', () => {
  const bannedTerms: Record<string, RegExp> = {
    es: /\btableros?\b|\btablas?\s+(?:de\s+)?(?:escalada|entrenamiento)\b|\bgimnasios?\b|\bmuros?\s+(?:de\s+)?spray\b|\bplaf(?:ones|óns?)\s+(?:de\s+)?(?:presas|spray)\b/i,
    fr: /\bmurs?\s+(?:de\s+)?(?:spray|pan)\b|\bspray[ -]walls?\b|\b(?:r?envoi\w*|r?envoy\w*)\b|\btentatives?\b/i,
    de: /Spraywand|Spraywände|Spraywänden|Spray[ -]+Walls?\b|\b(?:Sendungen|gesendet)\b/i,
    it: /\binviare\s+(?:un|il)\s+blocco\b|\b(?:muro|parete)\s+(?:di\s+)?spray\b/i,
  };
  // A <UiLabel> quotes an app button verbatim from the catalog (French "Envoyer" on an email form is
  // not a send), so the glossary governs everything around it, not the label itself.
  const ownProse = (markdown: string) => prose(markdown.replace(/<UiLabel>[^<]*<\/UiLabel>/g, ''));
  it.each(Object.entries(bannedTerms))('%s prose follows the climbing glossary', (language, banned) => {
    for (const slug of PAGE_SLUGS) {
      expect(ownProse(content(slug, language)), `${language}/${slug}`).not.toMatch(banned);
    }
  });
});
