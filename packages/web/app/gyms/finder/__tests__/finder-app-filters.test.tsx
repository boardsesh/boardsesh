// FinderApp's filters: chips, the Filters view, server search rows and the same-spot list.
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, fireEvent, screen, within } from '@testing-library/react';
import type { ClusterMarker, FinderGym } from '@boardsesh/gym-finder';
import { FAR, NEAR, TENSION, TITLES, chip, heading, mocks, renderApp, serverSections } from './finder-app-harness';

describe('FinderApp chips and the Filters view', () => {
  it('toggles a board chip in place, and the h1 and the URL follow the filter', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState');
    window.location.hash = '#map=11/51.51/-0.12';
    renderApp();
    expect(screen.getByText('Tension Wall')).toBeTruthy();

    fireEvent.click(chip('Kilter'));

    expect(chip('Kilter').getAttribute('aria-pressed')).toBe('true');
    expect(heading()).toBe(TITLES.kilter);
    expect(screen.queryByText('Tension Wall')).toBeNull();
    expect(screen.getByText('Near Wall')).toBeTruthy();
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/gyms/kilter#map=11/51.51/-0.12');
    // The server's Newly listed list is all gyms: it waits for the next page load.
    expect(serverSections().closest('[hidden]')).not.toBeNull();
  });

  describe('a filter that clears the URL’s board', () => {
    const address = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const fromBoardTypeParam = () => {
      window.history.replaceState(null, '', '/gyms?boardType=kilter#map=11/51.51/-0.12');
      renderApp({ initialFilter: { boardTypes: ['kilter'] } });
    };

    it('drops ?boardType= on Reset, keeping the map hash', () => {
      fromBoardTypeParam();
      fireEvent.click(screen.getByRole('button', { name: 'Filters · 1' }));

      fireEvent.click(screen.getByRole('button', { name: 'Reset' }));

      expect(address()).toBe('/gyms#map=11/51.51/-0.12');
    });

    it('drops ?boardType= when the board’s chip turns off', () => {
      fromBoardTypeParam();

      fireEvent.click(chip('Kilter'));

      expect(address()).toBe('/gyms#map=11/51.51/-0.12');
      expect(heading()).toBe(TITLES.all);
    });

    it('gives the server’s URL back when the filter returns to it', () => {
      fromBoardTypeParam();
      fireEvent.click(chip('Kilter'));

      fireEvent.click(chip('Kilter'));

      expect(address()).toBe('/gyms?boardType=kilter#map=11/51.51/-0.12');
      expect(serverSections().closest('[hidden]')).toBeNull();
    });

    it('leaves a facet page’s URL alone while nothing changes', () => {
      window.history.replaceState(null, '', '/gyms/kilter');
      const replaceState = vi.spyOn(window.history, 'replaceState');

      renderApp({ facet: 'kilter' });

      expect(replaceState).not.toHaveBeenCalled();
      expect(address()).toBe('/gyms/kilter');
    });
  });

  it('keeps the URL and the h1 while the filter is no facet page', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState');
    renderApp({ facet: 'kilter' });

    // Two boards: no page says that.
    fireEvent.click(chip('Tension'));
    expect(heading()).toBe(TITLES.kilter);
    expect(replaceState).not.toHaveBeenCalled();
    expect(serverSections().closest('[hidden]')).toBeNull();

    // Tension alone is its page.
    fireEvent.click(chip('Kilter'));
    expect(heading()).toBe(TITLES.tension);
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/gyms/tension');

    // A board plus another filter is no page: both stay on Tension.
    fireEvent.click(screen.getByRole('button', { name: 'Filters · 1' }));
    fireEvent.click(screen.getByLabelText(/Show home walls/));
    expect(screen.getByRole('button', { name: 'Filters · 2' })).toBeTruthy();
    expect(heading()).toBe(TITLES.tension);
    expect(replaceState).toHaveBeenCalledTimes(1);
  });

  it('starts from the page’s board and lets you turn it off', () => {
    renderApp({ facet: 'kilter' });
    expect(chip('Kilter').getAttribute('aria-pressed')).toBe('true');
    expect(heading()).toBe(TITLES.kilter);

    fireEvent.click(chip('Kilter'));

    expect(heading()).toBe(TITLES.all);
    expect(screen.getByText('Tension Wall')).toBeTruthy();
  });

  it('counts each board over the gyms in view and resets in place', () => {
    renderApp({ facet: 'kilter' });
    fireEvent.click(screen.getByRole('button', { name: 'Filters · 1' }));

    const filters = within(screen.getByRole('region', { name: 'Filters' }));
    expect(filters.getByRole('status').textContent).toBe('2 gyms');
    expect(filters.getByRole('checkbox', { name: /Kilter\s*2/ }).getAttribute('aria-checked')).toBe('true');
    expect(filters.getByRole('checkbox', { name: /Tension\s*1/ }).getAttribute('aria-checked')).toBe('false');
    expect(filters.getByText('0 home walls')).toBeTruthy();

    fireEvent.click(filters.getByRole('button', { name: 'Reset' }));

    expect(filters.getByRole('status').textContent).toBe('3 gyms');
    fireEvent.click(filters.getByRole('button', { name: 'Close filters' }));
    expect(screen.queryByRole('region', { name: 'Filters' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Filters' })).toBeTruthy();
  });
});

describe('FinderApp Filters view and the keyboard', () => {
  const filtersView = () => screen.queryByRole('region', { name: 'Filters' });

  it('moves focus into the view on open and back to the chip on Escape', () => {
    renderApp();
    const filtersChip = screen.getByRole('button', { name: 'Filters' });

    fireEvent.click(filtersChip);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close filters' }));

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });

    expect(filtersView()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Filters' }));
  });

  it('closes on Escape from a row inside the view', () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));

    fireEvent.keyDown(screen.getByRole('checkbox', { name: /^Kilter/ }), { key: 'Escape' });

    expect(filtersView()).toBeNull();
  });

  it('puts focus back on the Filters chip when ✕ closes the view', () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));

    fireEvent.click(screen.getByRole('button', { name: 'Close filters' }));

    expect(filtersView()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Filters' }));
  });
});

describe('FinderApp server search results and the filter', () => {
  const serverRowsShown = () => serverSections().closest('[hidden]') === null;

  it('searches the map’s own gyms once a filter differs from the server’s', () => {
    renderApp({ facet: 'kilter', serverQuery: 'wall' });
    expect(serverRowsShown()).toBe(true);
    expect(screen.queryByText('Tension Wall')).toBeNull();

    fireEvent.click(chip('Tension'));

    expect(serverRowsShown()).toBe(false);
    expect(screen.getByText('Tension Wall')).toBeTruthy();
  });

  it('shows the server’s rows again when the filter is back to the server’s', () => {
    renderApp({ facet: 'kilter', serverQuery: 'wall' });
    fireEvent.click(chip('Tension'));
    expect(serverRowsShown()).toBe(false);

    fireEvent.click(chip('Tension'));

    expect(serverRowsShown()).toBe(true);
    expect(screen.queryByText('Tension Wall')).toBeNull();
  });
});

describe('FinderApp same-spot list', () => {
  const openSpot = (members: FinderGym[]) => {
    mocks.spotMembers = members;
    act(() => mocks.onClusterSelect?.({} as ClusterMarker<FinderGym>));
  };
  const spotHeading = () => screen.queryByRole('heading', { level: 2, name: /share(s)? this spot/ });

  afterEach(() => {
    mocks.spotMembers = null;
  });

  it('drops the gyms a chip filters out, count included', () => {
    renderApp();
    openSpot([NEAR, TENSION]);
    expect(spotHeading()?.textContent).toBe('2 gyms share this spot');

    fireEvent.click(chip('Kilter'));

    expect(spotHeading()?.textContent).toBe('1 gym shares this spot');
    expect(screen.queryByText('Tension Wall')).toBeNull();
    expect(screen.getByText('Near Wall')).toBeTruthy();
  });

  it('opens a gym from the list through the pick path, which claims the camera', () => {
    renderApp();
    openSpot([NEAR, FAR]);

    fireEvent.click(screen.getByRole('link', { name: /Far Wall/ }));

    expect(mocks.showGym).toHaveBeenCalledWith(expect.objectContaining({ slug: 'far-wall' }));
  });

  it('closes when the filter leaves none of its gyms', () => {
    renderApp();
    openSpot([NEAR, FAR]);

    fireEvent.click(chip('Tension'));

    expect(spotHeading()).toBeNull();
    expect(screen.getByText('Tension Wall')).toBeTruthy();
    // Turning the chip back off does not bring the closed list back.
    fireEvent.click(chip('Tension'));
    expect(spotHeading()).toBeNull();
  });
});
