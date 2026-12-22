import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import FinderFilters from '../finder-filters';
import type { FinderFilterActions } from '../use-finder-filter';
import { finderGym, translateEnUs } from './finder-fixtures';

const actions: FinderFilterActions = {
  toggleBoardType: vi.fn(),
  toggleLayout: vi.fn(),
  toggleSize: vi.fn(),
  toggleAngle: vi.fn(),
  setIncludeUnconfirmed: vi.fn(),
  setMultiBoardType: vi.fn(),
  setShowHomeWalls: vi.fn(),
  reset: vi.fn(),
};

const manyKilters = Array.from({ length: 1234 }, (_, index) => finderGym(`wall-${index}`));

function renderFilters(locale: string) {
  render(
    <FinderFilters
      filter={{}}
      actions={actions}
      gymsInView={manyKilters}
      isVisibleType={() => true}
      translate={translateEnUs}
      locale={locale}
      closeLabel="Close filters"
      onClose={() => {}}
    />,
  );
}

afterEach(() => {
  cleanup();
});

describe('FinderFilters', () => {
  it('formats each count for the page’s locale', () => {
    renderFilters('de');
    expect(screen.getByRole('checkbox', { name: /^Kilter/ }).textContent).toContain('1.234');
  });

  it('groups thousands in English too', () => {
    renderFilters('en-US');
    expect(screen.getByRole('checkbox', { name: /^Kilter/ }).textContent).toContain('1,234');
  });
});
