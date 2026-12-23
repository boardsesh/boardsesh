// FinderApp's search field: Enter, towns, the empty-focus rows and an open card.
import { describe, expect, it, vi } from 'vite-plus/test';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  BRISTOL,
  ENTER_WAIT_MS,
  MY_GARAGE,
  TITLES,
  app,
  cardFor,
  mocks,
  openWithEnter,
  renderApp,
  towns,
  townsAnswer,
} from './finder-app-harness';

describe('FinderApp search over an open card', () => {
  it('closes the card when the visitor types a new search, so Enter opens a gym they can see', () => {
    const field = renderApp();
    openWithEnter(field, 'near');
    expect(cardFor('Near Wall')).not.toBeNull();

    // The field kept focus while Enter opened the card: typing alone starts the next search.
    fireEvent.change(field, { target: { value: 'far' } });

    expect(cardFor('Near Wall')).toBeNull();
    expect(screen.getByText('Far Wall')).toBeTruthy();

    fireEvent.keyDown(field, { key: 'Enter' });

    expect(cardFor('Far Wall')).not.toBeNull();
  });

  it('closes the card when the visitor comes back to the search field', () => {
    const field = renderApp();
    openWithEnter(field, 'near');
    expect(cardFor('Near Wall')).not.toBeNull();

    fireEvent.focus(field);

    expect(cardFor('Near Wall')).toBeNull();
  });
});

describe('FinderApp h1 and lead under a takeover', () => {
  const panel = () => document.querySelector('[data-finder-panel]');

  it('keeps both in the document while a card owns the sheet', () => {
    const field = renderApp();
    expect(panel()?.getAttribute('data-takeover')).toBe('false');

    openWithEnter(field, 'near');

    expect(cardFor('Near Wall')).not.toBeNull();
    expect(panel()?.getAttribute('data-takeover')).toBe('true');
    expect(screen.getByRole('heading', { level: 1, name: TITLES.all })).toBeTruthy();
    expect(screen.getByText('All gyms.')).toBeTruthy();
  });

  it('marks the panel while suggestions list', () => {
    const field = renderApp();
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'far' } });

    expect(screen.getByText('Far Wall')).toBeTruthy();
    expect(panel()?.getAttribute('data-takeover')).toBe('true');
    expect(screen.getByText('All gyms.')).toBeTruthy();
  });
});

describe('FinderApp place card claim line', () => {
  const openNearWall = (viewerState: 'signed-in' | 'signed-out') => {
    mocks.cardDetail = { listingState: 'UNCLAIMED', website: null, canClaim: true };
    openWithEnter(renderApp({ viewerState }), 'near');
    expect(cardFor('Near Wall')).not.toBeNull();
  };

  it('offers the claim to a signed-in visitor', () => {
    openNearWall('signed-in');
    expect(screen.getByRole('link', { name: /Claim it/ })).toBeTruthy();
  });

  it('hides it from a signed-out visitor, as the app does', () => {
    openNearWall('signed-out');
    expect(screen.queryByRole('link', { name: /Claim it/ })).toBeNull();
  });
});

describe('FinderApp Enter before the towns arrive', () => {
  function enterWhileTownsLoad(query: string) {
    towns.status = 'loading';
    const view = render(app());
    const field = screen.getByRole('searchbox', { name: 'Search gyms or towns' });
    openWithEnter(field, query);
    expect(cardFor('Far Wall')).toBeNull();
    return { field, rerender: view.rerender };
  }

  it('opens row 1 once the towns arrive', () => {
    const { rerender } = enterWhileTownsLoad('far');

    townsAnswer('ready', rerender);

    expect(cardFor('Far Wall')).not.toBeNull();
  });

  it('opens row 1 when the town lookup fails', () => {
    const { rerender } = enterWhileTownsLoad('far');

    townsAnswer('error', rerender);

    expect(cardFor('Far Wall')).not.toBeNull();
  });

  it('acts on the rows as they stand when the towns take too long', () => {
    vi.useFakeTimers();
    enterWhileTownsLoad('far');

    act(() => {
      vi.advanceTimersByTime(ENTER_WAIT_MS - 100);
    });
    expect(cardFor('Far Wall')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(cardFor('Far Wall')).not.toBeNull();
  });

  it('drops the waiting Enter when the query changes, even back to the same text', () => {
    vi.useFakeTimers();
    const { field, rerender } = enterWhileTownsLoad('far');

    fireEvent.change(field, { target: { value: 'fa' } });
    fireEvent.change(field, { target: { value: 'far' } });
    townsAnswer('ready', rerender);
    act(() => {
      vi.advanceTimersByTime(ENTER_WAIT_MS * 2);
    });

    expect(cardFor('Far Wall')).toBeNull();
  });
});

describe('FinderApp town search without gym data', () => {
  it('still lists a town and flies there on Enter before any gym read', () => {
    // The snapshot failed and the map opened on a continent: no fallback read has run.
    mocks.snapshotFailed = true;
    mocks.view = { center: { lat: 52, lng: 0 }, zoom: 4, bounds: { north: 60, south: 44, east: 15, west: -15 } };
    towns.places = [BRISTOL];
    const field = renderApp();

    fireEvent.change(field, { target: { value: 'Bristol' } });
    expect(screen.getByText(/^Bristol/)).toBeTruthy();

    fireEvent.keyDown(field, { key: 'Enter' });
    expect(mocks.showPlace).toHaveBeenCalledWith({ lat: 51.4545, lng: -2.5879 });
  });
});

describe('FinderApp with an empty search field', () => {
  it('offers near me, your recent picks and your own gyms, in that order', () => {
    mocks.recents = [{ kind: 'gym', slug: 'far-wall', name: 'Far Wall' }];
    mocks.ownGyms = [MY_GARAGE];
    const field = renderApp();

    fireEvent.focus(field);

    const rows = screen.getAllByRole('button').map((button) => button.textContent);
    const order = ['Gyms near me', 'Far Wall', 'My Garage'].map((name) => rows.findIndex((row) => row?.includes(name)));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((left, right) => left - right)).toEqual(order);
  });

  it('asks for your location only when you click Gyms near me', () => {
    const field = renderApp();
    fireEvent.focus(field);
    expect(mocks.locate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Gyms near me' }));

    expect(mocks.locate).toHaveBeenCalledTimes(1);
  });

  it('opens a recent gym and keeps it first in Recent', () => {
    mocks.recents = [{ kind: 'gym', slug: 'far-wall', name: 'Far Wall' }];
    const field = renderApp();
    fireEvent.focus(field);

    fireEvent.click(screen.getByRole('button', { name: 'Far Wall' }));

    expect(cardFor('Far Wall')).not.toBeNull();
    expect(mocks.recordSearchRecent).toHaveBeenCalledWith({ kind: 'gym', slug: 'far-wall', name: 'Far Wall' });
    // The pick path: the camera claims the view, so a late location fix cannot fly away from the card.
    expect(mocks.showGym).toHaveBeenCalledWith(expect.objectContaining({ slug: 'far-wall' }));
  });

  it('opens the page of a recent gym the map no longer shows', () => {
    mocks.recents = [{ kind: 'gym', slug: 'gone-wall', name: 'Gone Wall' }];
    const field = renderApp();
    fireEvent.focus(field);

    fireEvent.click(screen.getByRole('button', { name: 'Gone Wall' }));

    expect(mocks.push).toHaveBeenCalledWith('/gym/gone-wall');
  });

  it('keeps a gym opened with Enter in Recent', () => {
    const field = renderApp();
    openWithEnter(field, 'near');
    expect(mocks.recordSearchRecent).toHaveBeenCalledWith({ kind: 'gym', slug: 'near-wall', name: 'Near Wall' });
  });

  it('offers Recent again on a click into the field that kept focus after Enter', () => {
    mocks.recents = [{ kind: 'gym', slug: 'near-wall', name: 'Near Wall' }];
    const field = renderApp();
    openWithEnter(field, 'near');
    expect(cardFor('Near Wall')).not.toBeNull();

    fireEvent.click(field);

    expect(cardFor('Near Wall')).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Recent' })).toBeTruthy();
  });

  it('shows your own home wall, which the public map hides', () => {
    mocks.ownGyms = [MY_GARAGE];
    renderApp();
    expect(screen.getByText('My Garage')).toBeTruthy();
  });

  it('opens one of your gyms through the pick path, which claims the camera', () => {
    mocks.ownGyms = [MY_GARAGE];
    const field = renderApp();
    fireEvent.focus(field);

    fireEvent.click(screen.getByRole('button', { name: /My Garage/ }));

    expect(cardFor('My Garage')).not.toBeNull();
    expect(mocks.showGym).toHaveBeenCalledWith(expect.objectContaining({ slug: 'my-garage' }));
  });
});
