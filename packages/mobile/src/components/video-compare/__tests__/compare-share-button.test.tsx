// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { app } = vi.hoisted(() => ({
  app: { hasReels: true, instagramUrl: null as string | null, keptName: null as string | null },
}));
vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../../../lib/graphql/hooks/use-social', () => ({
  usePublicProfile: (userId: string) => ({
    data: userId === 'me' ? { instagramUrl: app.instagramUrl, displayName: 'Sam' } : undefined,
  }),
}));
vi.mock('../../../lib/header-profile-store', () => ({
  readHeaderProfile: () => (app.keptName ? { displayName: app.keptName, avatarUrl: null } : null),
}));
vi.mock('../../../lib/instagram-share', () => ({ isReelVideoAvailable: async () => app.hasReels }));
vi.mock('../../AppMenu', () => ({
  AppMenu: ({ actions, onSelectIndex }: { actions: { label: string }[]; onSelectIndex: (index: number) => void }) =>
    actions.map(({ label }, index) => (
      <button key={label} onClick={() => onSelectIndex(index)}>
        {label}
      </button>
    )),
}));

import { CompareShareButton } from '../CompareShareButton';

const onPick = vi.fn();
const show = async (canSave = true, owner = 'me') => {
  await act(async () => {
    render(<CompareShareButton owner={owner} canSave={canSave} onPick={onPick} />);
  });
  return screen.getAllByRole('button').map(({ textContent }) => textContent);
};

beforeEach(() => {
  onPick.mockClear();
  Object.assign(app, { hasReels: true, instagramUrl: null, keptName: null });
});
afterEach(cleanup);

describe('the share button of a comparison', () => {
  it('offers what this phone can do', async () => {
    expect(await show()).toEqual(['compareShare.photos', 'compareShare.reel', 'compareShare.more']);
    cleanup();
    app.hasReels = false;
    expect(await show(false)).toEqual(['compareShare.more']);
  });

  it('gives their name, and the handle for the mark when they have one', async () => {
    app.instagramUrl = 'https://www.instagram.com/sam.climbs/';
    await show();
    fireEvent.click(screen.getByText('compareShare.reel'));
    expect(onPick).toHaveBeenCalledWith('reel', { handle: 'sam.climbs', name: 'Sam' });
    cleanup();
    app.instagramUrl = null;
    await show();
    fireEvent.click(screen.getByText('compareShare.photos'));
    expect(onPick).toHaveBeenLastCalledWith('photos', { handle: null, name: 'Sam' });
    cleanup();
    // Their profile is still on its way.
    await show(true, 'not there yet');
    fireEvent.click(screen.getByText('compareShare.more'));
    expect(onPick).toHaveBeenLastCalledWith('more', { handle: null, name: null });
  });

  it('uses the name that the phone kept while there is no signal, and the loaded one once there is', async () => {
    app.keptName = 'Sam from last time';
    await show(true, 'not there yet');
    fireEvent.click(screen.getByText('compareShare.photos'));
    expect(onPick).toHaveBeenLastCalledWith('photos', { handle: null, name: 'Sam from last time' });
    cleanup();
    await show();
    fireEvent.click(screen.getByText('compareShare.photos'));
    expect(onPick).toHaveBeenLastCalledWith('photos', { handle: null, name: 'Sam' });
  });
});
