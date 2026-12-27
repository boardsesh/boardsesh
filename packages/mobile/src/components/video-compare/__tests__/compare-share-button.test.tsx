// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { comparison } from '../../../lib/video-compare/__tests__/comparison-fixture';

const { app } = vi.hoisted(() => ({
  app: { hasReels: true, instagramUrl: null as string | null, asked: [] as { title: string; message?: string }[] },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('react-i18next', () => {
  const t = (key: string, values?: { name: string }) => (values ? `${key} ${values.name}` : key);
  return { useTranslation: () => ({ t }) };
});
vi.mock('../../../lib/graphql/hooks/use-social', () => ({
  usePublicProfile: (userId: string) => ({ data: userId === 'me' ? { instagramUrl: app.instagramUrl } : undefined }),
}));
vi.mock('../../../lib/instagram-share', () => ({ isReelVideoAvailable: async () => app.hasReels }));
vi.mock('../../../providers/dialog-provider', () => ({
  useChoose: () => async (options: { title: string; message?: string }) => void app.asked.push(options),
}));
vi.mock('../../AppMenu', () => ({
  AppMenu: ({ actions, onSelectIndex }: { actions: { label: string }[]; onSelectIndex: (index: number) => void }) =>
    actions.map(({ label }, index) => (
      <button key={label} onClick={() => onSelectIndex(index)}>
        {label}
      </button>
    )),
}));
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ accessibilityLabel, onPress }: { accessibilityLabel: string; onPress: () => void }) => (
    <button onClick={onPress}>{accessibilityLabel}</button>
  ),
}));

import { CompareShareButton } from '../CompareShareButton';

const onPick = vi.fn();
const show = async (other: ReturnType<typeof comparison>['other'], canSave = true) => {
  await act(async () => {
    render(<CompareShareButton comparison={comparison({ other })} canSave={canSave} onPick={onPick} />);
  });
  return screen.getAllByRole('button').map(({ textContent }) => textContent);
};

beforeEach(() => {
  onPick.mockClear();
  Object.assign(app, { hasReels: true, instagramUrl: null, asked: [] });
});
afterEach(cleanup);

describe('the share button of a comparison', () => {
  it('offers what this phone can do with two of their own', async () => {
    expect(await show({ kind: 'try' })).toEqual(['compareShare.photos', 'compareShare.reel', 'compareShare.more']);
    cleanup();
    app.hasReels = false;
    expect(await show({ kind: 'try' }, false)).toEqual(['compareShare.more']);
  });

  it('gives the handle for the mark, when they have one', async () => {
    app.instagramUrl = 'https://www.instagram.com/sam.climbs/';
    await show({ kind: 'try' });
    fireEvent.click(screen.getByText('compareShare.reel'));
    expect(onPick).toHaveBeenCalledWith('reel', 'sam.climbs');
    cleanup();
    app.instagramUrl = null;
    await show({ kind: 'try' });
    fireEvent.click(screen.getByText('compareShare.photos'));
    expect(onPick).toHaveBeenLastCalledWith('photos', null);
  });

  it('says why one with somebody else in it stays on the phone', async () => {
    for (const name of ['@samclimbs', null]) {
      await show({ kind: 'climber', name, reel: null, video: 'theirs' });
      fireEvent.click(screen.getByText('compareShare.button'));
      cleanup();
    }
    expect(app.asked.map(({ title, message }) => [title, message])).toEqual([
      ['compareShare.staysTitle', 'compareShare.staysBodyNamed @samclimbs'],
      ['compareShare.staysTitle', 'compareShare.staysBody'],
    ]);
    expect(onPick).not.toHaveBeenCalled();
  });
});
