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
    expect(screen.getByRole('link', { name: 'legal@boardsesh.com' }).getAttribute('href')).toBe(
      'mailto:legal@boardsesh.com',
    );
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
