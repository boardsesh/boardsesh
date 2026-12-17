// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_FILTERS } from '../../../lib/climb-filter-types';
import { BetaVideoFilterMenu } from '../BetaVideoFilterMenu';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../AppMenu', () => ({
  AppMenu: ({ actions, onSelectIndex }: import('../../AppMenu.types').AppMenuProps) => (
    <div>
      {actions.map((action, index) => (
        <button key={action.label} aria-pressed={action.selected} onClick={() => onSelectIndex(index)}>
          {action.label}
        </button>
      ))}
    </div>
  ),
}));

describe('the filter sheet beta menu', () => {
  it('checks the current choice and publishes another mode', () => {
    const onChange = vi.fn();
    const screen = render(
      <BetaVideoFilterMenu
        filters={{ ...DEFAULT_FILTERS, betaVideoFilter: 'without_beta' }}
        isAuthenticated
        onChange={onChange}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'mobile.filter.betaVideoFilter.without_beta' }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'mobile.filter.betaVideoFilter.without_my_beta' }));
    expect(onChange).toHaveBeenCalledWith({ betaVideoFilter: 'without_my_beta', onlyWithBetaVideos: undefined });
  });

  it('removes the personal choice after sign-out', () => {
    const onChange = vi.fn();
    const screen = render(<BetaVideoFilterMenu filters={DEFAULT_FILTERS} isAuthenticated onChange={onChange} />);
    screen.rerender(<BetaVideoFilterMenu filters={DEFAULT_FILTERS} isAuthenticated={false} onChange={onChange} />);
    expect(screen.queryByRole('button', { name: 'mobile.filter.betaVideoFilter.without_my_beta' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'mobile.filter.betaVideoFilter.any' }));
    expect(onChange).toHaveBeenCalledWith({ betaVideoFilter: undefined, onlyWithBetaVideos: undefined });
  });
});
