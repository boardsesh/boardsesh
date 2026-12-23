import { describe, expect, it, vi } from 'vite-plus/test';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';

vi.mock('react-i18next', () => ({
  useTranslation: (namespace?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: { language: 'en-US' },
  }),
}));
// The footer has its own tests and needs the consent provider the layout mounts.
vi.mock('@/app/components/site-chrome/site-footer', () => ({ default: () => null }));

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    disconnect() {}
  },
);

const { default: FinderFrame } = await import('../finder-frame');

function renderFrame() {
  render(
    <FinderFrame title="Climbing gyms" lead={<p>Lead</p>} chips={null} search={<input aria-label="Search gyms" />}>
      <p>Newly listed</p>
    </FinderFrame>,
  );
  return document.querySelector('[data-finder-panel]');
}

describe('FinderFrame', () => {
  it('collapses to the search strip and opens again from the chevron', () => {
    const panel = renderFrame();

    fireEvent.click(screen.getByRole('button', { name: 'Hide the gym list' }));
    expect(panel?.getAttribute('data-collapsed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Show the gym list' }));
    expect(panel?.getAttribute('data-collapsed')).toBe('false');
  });

  it('opens a collapsed panel when the search field takes focus, so suggestions show', () => {
    const panel = renderFrame();

    fireEvent.click(screen.getByRole('button', { name: 'Hide the gym list' }));
    fireEvent.focus(screen.getByRole('textbox', { name: 'Search gyms' }));
    expect(panel?.getAttribute('data-collapsed')).toBe('false');
  });
});
