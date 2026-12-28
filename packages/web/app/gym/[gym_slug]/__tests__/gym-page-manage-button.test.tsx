import { describe, expect, it, vi } from 'vite-plus/test';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import GymPageManageButton from '../gym-page-manage-button-runtime';

vi.mock('react-i18next', () => ({
  useTranslation: (namespace?: string) => ({
    t: (key: string) => tFromCatalog(namespace, key),
    i18n: { language: 'en-US' },
  }),
}));

describe('GymPageManageButton', () => {
  it('renders the management link when mounted', () => {
    render(<GymPageManageButton gymSlug="test-gym" />);

    expect(screen.getByRole('link', { name: /manage gym/i }).getAttribute('href')).toBe('/gym/test-gym/manage');
  });

  it('puts Print your poster beside it for a public gym with a slug', () => {
    render(<GymPageManageButton gymSlug="test-gym" posterSlug="test-gym" />);

    expect(screen.getByRole('link', { name: /print your poster/i }).getAttribute('href')).toBe('/gym/test-gym/poster');
  });

  it('offers no poster for a private gym, or a slug-less gym reached by its uuid', () => {
    render(<GymPageManageButton gymSlug="9b2f4c1e-0000-4000-8000-000000000000" posterSlug={null} />);

    expect(screen.getByRole('link', { name: /manage gym/i }).getAttribute('href')).toBe(
      '/gym/9b2f4c1e-0000-4000-8000-000000000000/manage',
    );
    expect(screen.queryByRole('link', { name: /print your poster/i })).toBeNull();
  });
});
