// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  VideoLibraryError,
  type LibraryAccess,
  type LibraryErrorCode,
} from '../../../../modules/video-intake/src/library-contract';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { LinkState } from '../../../lib/attempts/types';

const phone = vi.hoisted(() => ({
  access: 'all' as string,
  lost: 0,
  library: { access: vi.fn(), ask: vi.fn(), extend: vi.fn(), room: vi.fn() },
  intake: { pick: vi.fn(), release: vi.fn(), pending: vi.fn() },
  confirm: vi.fn<(question: { title: string }) => Promise<boolean>>(),
  settings: vi.fn(),
  said: vi.fn(),
  returns: (_state: string) => {},
  shares: () => {},
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ActivityIndicator: () => <i data-testid="busy" />,
  StyleSheet: { create: (styles: unknown) => styles },
  Platform: { OS: 'android', select: (options: { default?: unknown }) => options.default },
  AppState: {
    addEventListener: (_event: string, listener: typeof phone.returns) => {
      phone.returns = listener;
      return { remove: () => {} };
    },
  },
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string, fields?: object) => [key, ...Object.values(fields ?? {})].join(' ') };
  return { useTranslation: () => words };
});
vi.mock('../../../../modules/video-intake/src', () => ({ videoIntake: phone.intake }));
vi.mock('../../../../modules/video-intake/src/library', () => ({ videoLibrary: phone.library }));
vi.mock('../../../lib/share-video/shared-video-store', () => ({
  onceSharedVideoOpens: (listener: () => void) => {
    phone.shares = listener;
    return () => {};
  },
}));
vi.mock('../../../lib/attempts/use-archive', () => ({ useArchiveRevision: () => 0 }));
vi.mock('../../../lib/open-app-settings', () => ({ openAppSettings: phone.settings }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: phone.said }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => phone.confirm }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children: ReactNode }) => <p>{children}</p> }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) => (
    <button onClick={onPress} disabled={disabled}>
      {title}
    </button>
  ),
}));

import { CantPlay } from '../CantPlay';
import { FindVideos } from '../FindVideos';

const links = {
  add: vi.fn(),
  wake: vi.fn(),
  within: vi.fn(),
  repair: vi.fn(),
  take: vi.fn(),
  countUnmatched: vi.fn(async () => phone.lost),
};
const archive = { key: 'key', current: () => true, links } as unknown as Archive;
const again = vi.fn();
const onRemove = vi.fn();
const settled = () => act(async () => {});
const press = (title: string) => act(async () => void fireEvent.click(screen.getByText(title)));
const allow = (access: LibraryAccess) => (phone.access = access);

beforeEach(() => {
  vi.resetAllMocks();
  allow('all');
  phone.lost = 0;
  phone.library.access.mockImplementation(async () => phone.access);
  phone.library.extend.mockResolvedValue({ chosen: [], skipped: 0 });
  phone.library.room.mockResolvedValue(null);
  phone.intake.pick.mockResolvedValue({ job: 'job', items: [{ index: 0 }] });
  phone.intake.release.mockResolvedValue(undefined);
  phone.intake.pending.mockResolvedValue(null);
  links.wake.mockResolvedValue(undefined);
  links.add.mockResolvedValue([]);
  links.take.mockResolvedValue([]);
  links.within.mockResolvedValue(new Set());
  links.countUnmatched.mockImplementation(async () => phone.lost);
});
afterEach(cleanup);

const show = async (code: LibraryErrorCode, link: LinkState) => {
  const panel = (now: LinkState) => (
    <CantPlay archive={archive} attempt={{ id: 'one', link: now }} code={code} again={again} onRemove={onRemove} />
  );
  const { rerender } = render(panel(link));
  await settled();
  return (now: LinkState) => rerender(panel(now));
};

describe('a video that can not play', () => {
  it('is picked again, and the pick is closed afterwards', async () => {
    links.repair.mockResolvedValue('done');
    await show('gone', 'gone');
    expect(phone.said).toHaveBeenCalledWith('linked.gone');
    await press('linked.pickAgain');
    expect(phone.intake.pick).toHaveBeenCalledWith({ owner: 'key/find', limit: 1 });
    // What an import left behind is not the answer to this question.
    expect(phone.intake.pending).not.toHaveBeenCalled();
    expect(links.repair).toHaveBeenCalledExactlyOnceWith('one', 'job');
    expect(phone.intake.release).toHaveBeenCalledWith('job');
    expect(again).toHaveBeenCalledOnce();
    await press('bulk.removeAction');
    expect(onRemove).toHaveBeenCalledOnce();
  });

  it.each([true, false])('asks before a different video takes its place (%s)', async (isSure) => {
    links.repair.mockResolvedValueOnce('different').mockResolvedValueOnce('done');
    phone.confirm.mockImplementation(async () => {
      // The phone only links it while the pick is open.
      expect(phone.intake.release).not.toHaveBeenCalled();
      return isSure;
    });
    await show('gone', 'gone');
    await press('linked.pickAgain');
    expect(phone.confirm.mock.calls[0][0].title).toBe('linked.differentTitle');
    expect(links.repair).toHaveBeenCalledTimes(isSure ? 2 : 1);
    expect(again).toHaveBeenCalledTimes(isSure ? 1 : 0);
  });

  it.each([
    ['taken', 'linked.taken'],
    ['cloud', 'linked.notOnPhone'],
    ['room', 'linked.room'],
    ['unsupported', 'linked.unsupported'],
    ['access', 'linked.needsAccess'],
    ['nothing', 'linked.notFound'],
  ])('says why a pick did not help: %s', async (repaired, words) => {
    links.repair.mockResolvedValue(repaired);
    await show('gone', 'unmatched');
    await press('linked.findOne');
    expect(screen.getByText(words)).toBeTruthy();
    expect(again).not.toHaveBeenCalled();
  });

  it('says nothing when they go back out of the picker, or another app shares a video', async () => {
    phone.intake.pick.mockResolvedValueOnce(null);
    await show('gone', 'gone');
    await press('linked.pickAgain');
    phone.intake.pick.mockReturnValueOnce(new Promise(() => {}));
    await press('linked.pickAgain');
    await act(async () => phone.shares());
    expect(screen.queryAllByText(/linked\./).map(({ textContent }) => textContent)).toEqual([
      'linked.gone',
      'linked.pickAgain',
    ]);
    expect(screen.getByText('linked.pickAgain')).toHaveProperty('disabled', false);
  });

  it("opens Apple's own selection where they only gave us some videos", async () => {
    allow('limited');
    phone.library.extend.mockResolvedValue({ chosen: ['new'], skipped: 0 });
    await show('gone', 'gone');
    await press('linked.giveAccess');
    expect(phone.intake.pick).not.toHaveBeenCalled();
    expect(links.add).toHaveBeenCalledWith(['new'], { onlyKnown: true });
    expect(screen.getByText('linked.notFound')).toBeTruthy();
    // That didn't bring it back, so now they point at it.
    links.repair.mockResolvedValue('done');
    await press('linked.giveAccess');
    expect(phone.library.extend).toHaveBeenCalledOnce();
    expect(links.repair).toHaveBeenCalledWith('one', 'job');
    expect(again).toHaveBeenCalledOnce();
  });

  it("says nothing when they close Apple's own selection as it was", async () => {
    allow('limited');
    await show('access', 'access');
    await press('linked.giveAccess');
    expect(phone.library.extend).toHaveBeenCalledOnce();
    expect(screen.queryByText('linked.notFound')).toBeNull();
    await press('linked.giveAccess');
    expect(phone.library.extend).toHaveBeenCalledOnce();
    expect(phone.intake.pick).toHaveBeenCalledOnce();
  });

  it("lets them point at it after Apple's own selection failed", async () => {
    allow('limited');
    phone.library.extend.mockRejectedValueOnce(new Error('No screen'));
    await show('access', 'access');
    await press('linked.giveAccess');
    expect(screen.getByText('linked.broken')).toBeTruthy();
    await press('linked.giveAccess');
    expect(phone.intake.pick).toHaveBeenCalledOnce();
  });

  it('opens no other screen of the phone once they left', async () => {
    allow('limited');
    const repaired = Promise.withResolvers<string>();
    links.repair.mockReturnValueOnce(repaired.promise);
    await show('gone', 'unmatched');
    await press('linked.findOne');
    cleanup();
    await act(async () => repaired.resolve('access'));
    expect(phone.library.extend).not.toHaveBeenCalled();
    expect(phone.intake.release).toHaveBeenCalledOnce();
  });

  it('starts once, also when the list shows its old row for a moment', async () => {
    links.repair.mockResolvedValue('done');
    const change = await show('gone', 'gone');
    await press('linked.pickAgain');
    change('gone');
    change('here');
    expect(again).toHaveBeenCalledOnce();
  });

  it('plays again when the same video was ticked again', async () => {
    allow('limited');
    links.within.mockResolvedValue(new Set(['one']));
    await show('access', 'access');
    await press('linked.giveAccess');
    expect(phone.intake.pick).not.toHaveBeenCalled();
    expect(again).toHaveBeenCalledOnce();
  });

  it('opens the picker first for one from another phone, and gives access to that one while it is open', async () => {
    allow('limited');
    links.repair.mockResolvedValueOnce('access').mockResolvedValueOnce('done');
    phone.library.extend.mockImplementation(async () => {
      expect(phone.intake.release).not.toHaveBeenCalled();
      return { chosen: [], skipped: 0 };
    });
    await show('gone', 'unmatched');
    await press('linked.findOne');
    expect(links.repair.mock.calls).toEqual([
      ['one', 'job'],
      ['one', 'job'],
    ]);
    expect(phone.library.extend).toHaveBeenCalledOnce();
    expect(again).toHaveBeenCalledOnce();
  });

  it('points at the video again where Android took back the access to that one', async () => {
    links.repair.mockResolvedValue('done');
    await show('access', 'access');
    expect(phone.said).toHaveBeenCalledWith('linked.gone');
    await press('linked.pickAgain');
    expect(links.repair).toHaveBeenCalledOnce();
    expect(again).toHaveBeenCalledOnce();
  });

  it('asks and plays nothing any more once they left', async () => {
    const repaired = Promise.withResolvers<string>();
    links.repair.mockReturnValueOnce(repaired.promise);
    await show('gone', 'gone');
    await press('linked.pickAgain');
    cleanup();
    await act(async () => repaired.resolve('different'));
    expect(phone.confirm).not.toHaveBeenCalled();
    expect(links.repair).toHaveBeenCalledOnce();
    expect(phone.intake.release).toHaveBeenCalledOnce();
    expect(again).not.toHaveBeenCalled();
  });

  it('lets the phone ask, and opens it after a yes', async () => {
    allow('unasked');
    phone.library.ask.mockImplementation(async () => ({ access: allow('all'), chosen: ['ticked'] }));
    await show('access', 'access');
    expect(screen.queryByText('bulk.removeAction')).toBeNull();
    await press('linked.continue');
    expect(phone.library.ask).toHaveBeenCalledWith({ readChosen: true });
    // What they ticked in that question counts, and is no import.
    expect(links.add).toHaveBeenCalledWith(['ticked'], { onlyKnown: true });
    expect(links.wake).toHaveBeenCalled();
    expect(again).toHaveBeenCalledOnce();
  });

  it('shows the way to Settings after a no, and tries again when they come back with access', async () => {
    allow('unasked');
    phone.library.ask.mockImplementation(async () => ({ access: allow('denied'), chosen: [] }));
    await show('access', 'access');
    await press('linked.continue');
    expect(again).not.toHaveBeenCalled();
    await press('linked.openSettings');
    expect(phone.settings).toHaveBeenCalledOnce();
    allow('all');
    await act(async () => phone.returns('active'));
    expect(again).toHaveBeenCalledOnce();
  });

  it('has no button where somebody else manages the access', async () => {
    allow('blocked');
    await show('access', 'access');
    expect(screen.getByText('linked.photosBlocked')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('tries again when the video turned up by itself', async () => {
    const change = await show('gone', 'gone');
    change('here');
    expect(again).toHaveBeenCalledOnce();
    // It still doesn't open, and the list reads an old row for a moment. Trying forever helps nobody.
    change('gone');
    change('here');
    expect(again).toHaveBeenCalledOnce();
  });

  it('still starts by itself after an earlier try that did not help', async () => {
    const change = await show('unreadable', 'here');
    await press('actions.retry');
    again.mockClear();
    change('gone');
    change('here');
    expect(again).toHaveBeenCalledOnce();
  });

  it('says so when the picker does not open', async () => {
    phone.intake.pick.mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'busy' }));
    links.repair.mockRejectedValueOnce(new VideoLibraryError('unavailable'));
    await show('gone', 'gone');
    await press('linked.pickAgain');
    expect(screen.getByText('bulk.arriving.noPicker')).toBeTruthy();
  });
});

describe('finding many at once', () => {
  const list = async () => {
    render(<FindVideos archive={archive} />);
    await settled();
  };

  it('is not there without lost videos', async () => {
    await list();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('takes only what was here before, and says how many it found and how many are left', async () => {
    phone.lost = 300;
    links.take.mockImplementation(async () => {
      phone.lost = 2;
      return [];
    });
    await list();
    expect(screen.getByText('linked.missing 300')).toBeTruthy();
    await press('linked.findMany');
    expect(phone.intake.pick).toHaveBeenCalledWith({ owner: 'key/find', limit: 600 });
    expect(links.take).toHaveBeenCalledWith('job', { onlyKnown: true });
    expect(phone.intake.release).toHaveBeenCalledWith('job');
    expect(phone.said).toHaveBeenCalledWith('linked.found 298 linked.left 2');
  });

  it('needs no picker when the phone finds them all once it may look', async () => {
    phone.lost = 3;
    allow('unasked');
    phone.library.ask.mockImplementation(async () => ({ access: allow('all'), chosen: [] }));
    links.wake.mockImplementation(async () => void (phone.lost = 0));
    await list();
    expect(screen.getByText('linked.ask')).toBeTruthy();
    await press('linked.findMany');
    expect(phone.intake.pick).not.toHaveBeenCalled();
    expect(phone.said).toHaveBeenCalledWith('linked.found 3');
  });

  it('opens no second screen after they chose some in the question of the phone', async () => {
    phone.lost = 3;
    allow('unasked');
    phone.library.ask.mockImplementation(async () => ({ access: allow('limited'), chosen: ['one'] }));
    links.add.mockImplementation(async () => (phone.lost = 2));
    await list();
    await press('linked.findMany');
    expect(phone.library.ask).toHaveBeenCalledWith({ readChosen: true });
    expect(links.add).toHaveBeenCalledWith(['one'], { onlyKnown: true });
    expect(phone.library.extend).not.toHaveBeenCalled();
    expect(phone.intake.pick).not.toHaveBeenCalled();
    expect(phone.said).toHaveBeenCalledWith('linked.found 1 linked.left 2');
  });

  it('asks access for the ones it may not read yet, and takes the same pick once more', async () => {
    phone.lost = 3;
    allow('limited');
    links.take.mockResolvedValueOnce([{ index: 0, reason: 'access' }]).mockImplementationOnce(async () => {
      phone.lost = 0;
      return [{ index: 0, saved: { id: 'one', isRepeat: true, isBack: true } }];
    });
    await list();
    await press('linked.findMany');
    expect(phone.library.extend).toHaveBeenCalledOnce();
    expect(links.take).toHaveBeenCalledTimes(2);
    expect(phone.said).toHaveBeenCalledWith('linked.found 3');
  });

  it('says what kept the others out', async () => {
    phone.lost = 3;
    links.take.mockImplementation(async () => {
      phone.lost = 2;
      return [
        { index: 0, saved: { id: 'one', isRepeat: true, isBack: true } },
        { index: 1, reason: 'cloud' },
        { index: 2, reason: 'cloud' },
        { index: 3, reason: 'unsupported' },
      ];
    });
    await list();
    await press('linked.findMany');
    expect(phone.said).toHaveBeenCalledWith('linked.found 1 linked.left 2 linked.manyNotOnPhone');
  });

  it('says that none match, and what kept the others out', async () => {
    phone.lost = 3;
    links.take.mockResolvedValue([
      { index: 0, saved: null },
      { index: 1, saved: null },
      { index: 2, reason: 'cloud' },
    ]);
    await list();
    await press('linked.findMany');
    expect(phone.said).toHaveBeenLastCalledWith('linked.noneFound linked.manyNotOnPhone');
    links.take.mockResolvedValue([{ index: 0, reason: 'unsupported' }]);
    await press('linked.findMany');
    // None of these could be looked at.
    expect(phone.said).toHaveBeenLastCalledWith('linked.manyUnsupported');
  });

  it("keeps what it found when Apple's own selection fails", async () => {
    phone.lost = 3;
    allow('limited');
    phone.library.extend.mockRejectedValue(new Error('No screen'));
    links.take.mockImplementation(async () => {
      phone.lost = 2;
      return [
        { index: 0, saved: { id: 'one', isRepeat: true, isBack: true } },
        { index: 1, reason: 'access' },
      ];
    });
    await list();
    await press('linked.findMany');
    expect(phone.said).toHaveBeenCalledWith('linked.found 1 linked.left 2 linked.manyNeedAccess');
    expect(phone.intake.release).toHaveBeenCalledWith('job');
  });

  it('uses what they chose before Android ended the app', async () => {
    phone.lost = 3;
    phone.intake.pending.mockResolvedValue({ job: 'earlier', items: [{ index: 0 }] });
    links.take.mockImplementation(async () => {
      phone.lost = 0;
      return [];
    });
    await list();
    await press('linked.findMany');
    expect(phone.intake.pending).toHaveBeenCalledWith('key/find');
    expect(phone.intake.pick).not.toHaveBeenCalled();
    expect(links.take).toHaveBeenCalledWith('earlier', { onlyKnown: true });
    expect(phone.intake.release).toHaveBeenCalledWith('earlier');
  });

  it('says that the phone keeps no more links when that is why its picker stays closed', async () => {
    phone.lost = 3;
    phone.intake.pick.mockRejectedValue(Object.assign(new Error('unavailable'), { code: 'unavailable' }));
    phone.library.room.mockResolvedValue({ used: 512, most: 512 });
    await list();
    await press('linked.findMany');
    expect(screen.getByText('linked.room')).toBeTruthy();
    phone.library.room.mockResolvedValue({ used: 4, most: 512 });
    await press('linked.findMany');
    expect(screen.getByText('bulk.arriving.noPicker')).toBeTruthy();
  });

  it('says when none of them match, and shows the way to Settings without access', async () => {
    phone.lost = 3;
    await list();
    await press('linked.findMany');
    expect(screen.getByText('linked.noneFound')).toBeTruthy();
    allow('denied');
    await act(async () => phone.returns('active'));
    await press('linked.openSettings');
    expect(phone.settings).toHaveBeenCalledOnce();
    expect(phone.intake.pick).toHaveBeenCalledOnce();
  });
});
