import { describe, it, expect, vi } from 'vite-plus/test';
import { render } from '@testing-library/react';
import React from 'react';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import PlaylistLinkCard from '../playlist-link-card';

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
}));

vi.mock('../playlist-preview-square', () => ({ default: () => <div data-testid="preview-square" /> }));

const cardProps = { name: 'Crimp ladder', climbCount: 12, boardType: 'kilter', href: '/playlists/uuid-1' };

describe('PlaylistLinkCard', () => {
  it('credits the creator beside the climb count', () => {
    const { container } = render(<PlaylistLinkCard {...cardProps} creatorName="Alex Honnold" />);

    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe('/playlists/uuid-1');
    expect(link?.textContent).toContain(tFromCatalog('playlists', 'detail.climbCount', { count: 12 }));
    expect(link?.textContent).toContain(tFromCatalog('playlists', 'save.byCreator', { name: 'Alex Honnold' }));
  });

  it('prints no "by" line without a creator', () => {
    const { container } = render(<PlaylistLinkCard {...cardProps} creatorName={null} />);

    expect(container.textContent).not.toContain(tFromCatalog('playlists', 'save.byCreator', { name: '' }).trim());
  });
});
