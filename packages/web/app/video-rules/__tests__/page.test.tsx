import { describe, expect, it, vi } from 'vite-plus/test';
import { render, screen } from '@testing-library/react';
import { CLIMB_VIDEO_RULES_PATH, CLIMB_VIDEO_RULES_VERSION } from '@boardsesh/shared-schema';
import catalog from '@boardsesh/i18n/locales/en-US/marketing.json';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';

vi.mock('@/app/lib/i18n/server', () => ({
  getServerTranslation: async (namespace: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    locale: 'en-US',
  }),
}));

const { default: VideoRulesPage, generateMetadata } = await import('@/app/(site)/video-rules/page');

const writeTo = (sentence: RegExp) => screen.getByText(sentence).querySelector('a')?.getAttribute('href');

describe('the video rules', () => {
  it('names the version that the app has a climber accept', async () => {
    render(await VideoRulesPage());
    expect(screen.getByText(new RegExp(`^Version ${CLIMB_VIDEO_RULES_VERSION},`))).toBeTruthy();
  });

  // The app stores want these on a page that anybody can open.
  it('says what is not allowed, how to report it and where to write without an account', async () => {
    render(await VideoRulesPage());
    expect(screen.getByRole('heading', { name: 'What we take down' })).toBeTruthy();
    expect(screen.getByText(/sexualises, hurts or endangers a child/)).toBeTruthy();
    expect(screen.getByText(/In the app you can report a video/)).toBeTruthy();
    expect(writeTo(/^No account\? Email us/)).toBe('mailto:legal@boardsesh.com');
  });

  // Compare lets a climber who can watch a video share it, and what they saved is out of our hands.
  it('says that climbers can share a video next to their own, and that those copies stay', async () => {
    render(await VideoRulesPage());
    expect(screen.getByText(/share the two as one video.*private accounts and private spray walls too/)).toBeTruthy();
    expect(
      screen.getByText(/share it next to a video of their own.*before you delete yours stays with them/),
    ).toBeTruthy();
  });

  // With watching switched off the app has no list of a climber's own videos.
  it('has a way to delete a video that the app does not show', async () => {
    render(await VideoRulesPage());
    expect(screen.getByText(/You can delete your video whenever you want/)).toBeTruthy();
    expect(writeTo(/^Can't find your video in the app\? Email us/)).toBe('mailto:legal@boardsesh.com');
  });

  // Somebody else decides both, so the climber who posts has to know.
  it('says what the owner of a spray wall can do with a video on it', async () => {
    render(await VideoRulesPage());
    expect(screen.getByText(/watch it and see your name, even if your account is private/)).toBeTruthy();
    expect(screen.getByText(/Your log settings still apply to your notes, tries and date/)).toBeTruthy();
    expect(screen.queryByText(/This includes earlier posts/)).toBeNull();
    expect(screen.getByText(/If its owner makes the wall public, everyone can watch/)).toBeTruthy();
    expect(screen.getByText(/take your video off their wall.*We delete it 30 days later/)).toBeTruthy();
  });

  it('shows every sentence there is for the page', async () => {
    const { container } = render(await VideoRulesPage());
    const sentences = Object.values(catalog.videoRules).flatMap((entry) =>
      typeof entry === 'string' ? [entry] : Object.values(entry),
    );
    for (const sentence of sentences) {
      expect(container.textContent).toContain(sentence.replace('{{version}}', String(CLIMB_VIDEO_RULES_VERSION)));
    }
  });

  it('links to the privacy policy and stays out of search results', async () => {
    render(await VideoRulesPage());
    expect(screen.getByRole('link', { name: 'What we store and for how long' }).getAttribute('href')).toBe('/privacy');
    const metadata = await generateMetadata();
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.alternates?.canonical).toEqual(expect.stringContaining(CLIMB_VIDEO_RULES_PATH));
  });
});
