// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VideoLibraryError, type LibraryAccess } from '../../../../modules/video-intake/src/library-contract';
import type { Archive } from '../../../lib/attempts/use-archive';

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

import { useFindVideos } from '../use-find-videos';

/** What the card at the top of Your videos shows, without its looks. */
function Found({ archive }: { archive: Archive }) {
  const { count, busy, title, detail, action, find } = useFindVideos(archive);
  if (!count) {
    return null;
  }
  return (
    <>
      <p>{title}</p>
      <p>{detail}</p>
      {action ? (
        <button onClick={find} disabled={busy}>
          {action}
        </button>
      ) : null}
    </>
  );
}

const links = {
  add: vi.fn(),
  wake: vi.fn(),
  within: vi.fn(),
  repair: vi.fn(),
  take: vi.fn(),
  countUnmatched: vi.fn(async () => phone.lost),
};
const archive = { key: 'key', current: () => true, links } as unknown as Archive;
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

describe('finding many at once', () => {
  const list = async () => {
    render(<Found archive={archive} />);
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
