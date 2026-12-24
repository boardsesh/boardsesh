import { describe, expect, it, vi } from 'vite-plus/test';
import { render, screen } from '@testing-library/react';
import { CLIMB_VIDEO_RULES_PATH } from '@boardsesh/shared-schema';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';

vi.mock('react-i18next', () => ({
  useTranslation: (namespace?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: { language: 'en-US' },
  }),
  Trans: () => null,
}));

const { default: LegalContent } = await import('../legal-content');

describe('the legal page, videos on climbs', () => {
  it('links to the rules a climber accepts, and says who to write to', () => {
    render(<LegalContent />);
    const heading = screen.getByRole('heading', { name: 'Videos on climbs' });
    expect(heading.closest('section')?.textContent).toContain('legal@boardsesh.com');
    expect(screen.getByRole('link', { name: 'Read the video rules' }).getAttribute('href')).toBe(
      CLIMB_VIDEO_RULES_PATH,
    );
  });
});
