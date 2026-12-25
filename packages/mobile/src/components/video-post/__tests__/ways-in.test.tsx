// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';

const { phone } = vi.hoisted(() => ({
  phone: {
    canPost: true,
    rulesAccepted: true,
    /** What happens once they agree to the rules. Null until they are asked. */
    agree: null as (() => void) | null,
    picking: false,
    takesLong: false,
    picked: [] as unknown[],
    busy: [] as unknown[],
    attached: [] as unknown[],
    refuse: null as unknown,
    questions: 0,
    mounts: 0,
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('expo-haptics', () => ({ selectionAsync: async () => {} }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: { primary: '#000000' } }),
}));
vi.mock('../../../providers/dialog-provider', () => {
  const confirm = async () => {
    phone.questions += 1;
    return false;
  };
  return { useConfirm: () => confirm };
});
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {}, hapticSuccess: () => {} }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useAttachBetaLink: () => ({
    isPending: false,
    mutate: (link: unknown, { onSuccess, onError }: { onSuccess: () => void; onError: (error: unknown) => void }) => {
      if (phone.refuse) {
        onError(phone.refuse);
        return;
      }
      phone.attached.push(link);
      onSuccess();
    },
  }),
}));
vi.mock('../../play-drawer/route-player-handoff', () => ({
  useReportRoutePlayerBusy: (...report: unknown[]) => phone.busy.push(report),
}));
vi.mock('../use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ canPost: phone.canPost, canWatch: true }),
}));
vi.mock('../use-pick-video-to-post', () => ({
  usePickVideoToPost: () => ({ picking: phone.picking, takesLong: phone.takesLong, pick }),
}));
vi.mock('../use-video-rules', () => ({
  useVideoRules: () => ({
    rulesAccepted: phone.rulesAccepted,
    ask: (onAgreed: () => void) => (phone.agree = onAgreed),
    sheet: null,
    isOpen: phone.agree !== null,
  }),
}));
vi.mock('../video-post-target', () => ({
  videoPostTarget: ({ uuid }: Climb, board: unknown, isMirror: boolean) => ({ uuid, board, isMirror }),
}));
vi.mock('../../climb-videos/use-beta-videos', () => ({
  useBetaVideos: () => ({ items: [], inTheLine: null, isKnown: true }),
}));
vi.mock('../../play-drawer/BetaVideosSection', () => ({ BetaVideosSection: () => <p>the videos</p> }));
vi.mock('../../CollapsibleSection', () => ({
  CollapsibleSection: ({ title, headerAction, children }: Record<'title' | 'headerAction' | 'children', ReactNode>) => (
    <section>
      <h2>{title}</h2>
      {headerAction}
      {children}
    </section>
  ),
}));
vi.mock('../../beta-link/BetaUrlField', () => ({
  BetaUrlField: ({ value, invalid, placeholder, onChangeText }: FieldProps) => (
    <input
      aria-label={placeholder}
      aria-invalid={invalid}
      value={value}
      onChange={({ target }) => onChangeText(target.value)}
    />
  ),
}));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: function ModalSheet({ visible, header, children, onFullyDismissed }: SheetProps) {
    useEffect(() => {
      if (!visible) {
        onFullyDismissed();
      }
    }, [visible, onFullyDismissed]);
    return visible ? (
      <dialog open>
        {header}
        {children}
      </dialog>
    ) : null;
  },
}));
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../ActivityIndicator', async () => (await import('./fake-native')).controls.ActivityIndicator);
vi.mock('../../CardActionRow', async () => (await import('./fake-native')).controls.CardActionRow);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../InlineSheetError', async () => (await import('./fake-native')).controls.InlineSheetError);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);

import { BetaVideosCard } from '../../play-drawer/BetaVideosCard';
import { ReelLinkLine } from '../ReelLinkLine';
import { VideoPostHost } from '../VideoPostHost';
import { resetNative } from './fake-native';

type FieldProps = { value: string; invalid: boolean; placeholder: string; onChangeText: (text: string) => void };
type SheetProps = { visible: boolean; header: ReactNode; children: ReactNode; onFullyDismissed: () => void };

const pick = (target: unknown) => void phone.picked.push(target);
const climb = { uuid: 'abc', name: 'Floats Your Boat' } as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };
const openSheet = vi.fn();
const card = {
  climb,
  ...board,
  isMirrored: true,
  readyToRender: true,
  mayAskForLine: true,
  onOpenClimberProfile: undefined,
  persistKey: 'beta',
};

function Player() {
  useEffect(() => {
    phone.mounts += 1;
  }, []);
  return (
    <>
      <BetaVideosCard {...card} onAdd={openSheet} />
      <ReelLinkLine boardName="kilter" climbUuid="abc" angle={40} />
    </>
  );
}
const player = (
  <VideoPostHost>
    <Player />
  </VideoPostHost>
);
const buttons = () =>
  screen.queryAllByRole('button').map((each) => each.getAttribute('aria-label') ?? each.textContent);
const settled = () => act(async () => {});

beforeEach(() => {
  resetNative();
  openSheet.mockClear();
  Object.assign(phone, {
    canPost: true,
    rulesAccepted: true,
    agree: null,
    picking: false,
    takesLong: false,
    picked: [],
    busy: [],
    attached: [],
    refuse: null,
    questions: 0,
    mounts: 0,
  });
});
afterEach(cleanup);

describe('for a climber who can not post', () => {
  it('has the + it always had, and no line about links', () => {
    phone.canPost = false;
    render(player);
    expect(buttons()).toEqual(['Attach a beta video']);
    fireEvent.click(screen.getByRole('button'));
    expect([openSheet.mock.calls.length, phone.picked]).toEqual([1, []]);
  });

  it('is the same without a host around the player, as on the web', () => {
    render(<Player />);
    expect(buttons()).toEqual(['Attach a beta video']);
  });

  it('has no + where there was none', () => {
    render(<BetaVideosCard {...card} onAdd={undefined} />);
    expect(buttons()).toEqual([]);
  });
});

describe('for a climber who can', () => {
  it('goes from + straight to the picker, for this climb as it is shown', () => {
    render(player);
    fireEvent.click(screen.getByRole('button', { name: 'Add video' }));
    expect(phone.picked).toEqual([{ uuid: 'abc', board, isMirror: true }]);
    expect(openSheet).not.toHaveBeenCalled();
  });

  it('asks them to agree to the rules first, and only then opens the picker', () => {
    phone.rulesAccepted = false;
    const { rerender } = render(player);
    fireEvent.click(screen.getByRole('button', { name: 'Add video' }));
    expect(phone.picked).toEqual([]);
    rerender(
      <VideoPostHost>
        <Player />
      </VideoPostHost>,
    );
    // Nothing may close the player under the sheet.
    expect(phone.busy.at(-1)).toEqual(['post', true, true]);
    phone.agree?.();
    expect(phone.picked).toEqual([{ uuid: 'abc', board, isMirror: true }]);
  });

  it('waits while a video is on its way out of the picker, and holds the player open', () => {
    phone.picking = true;
    const { rerender } = render(player);
    const disabled = (name: string) => screen.getByRole('button', { name }).hasAttribute('disabled');
    expect(disabled('Getting your video from Photos')).toBe(true);
    phone.takesLong = true;
    rerender(
      <VideoPostHost>
        <Player />
      </VideoPostHost>,
    );
    expect(
      disabled('Getting your video from Photos. A long video can take a minute. One in iCloud downloads first.'),
    ).toBe(true);
    expect(phone.busy.at(-1)).toEqual(['post', true, true]);
  });

  it('keeps the player as it is when the answer comes in', () => {
    phone.canPost = false;
    const { rerender } = render(player);
    phone.canPost = true;
    rerender(
      <VideoPostHost>
        <Player />
      </VideoPostHost>,
    );
    expect([buttons()[0], phone.mounts]).toEqual(['Add video', 1]);
  });
});

describe('a reel that is on Instagram already', () => {
  const field = () => screen.queryByRole('textbox', { name: 'Paste Instagram or TikTok link' });
  const type = (link: string) => {
    const input = field();
    if (!input) {
      throw new Error('no field');
    }
    fireEvent.change(input, { target: { value: link } });
  };
  const add = () => screen.getByTestId('sheet-top-bar-trailing');
  async function openLink() {
    render(player);
    expect(screen.getByText('Already posted a reel?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add the link' }));
    // The sheet comes in its own file, which can take more than the usual second on a busy machine.
    await vi.waitFor(() => expect(field()).toBeTruthy(), { timeout: 4000 });
  }

  it('gets its link from a small sheet, which goes when the link is on the climb', async () => {
    await openLink();
    expect(screen.getByTestId('sheet-top-bar-title').textContent).toBe('Add a reel link');
    expect(phone.busy.at(-1)).toEqual(['post', true, true]);
    expect(add().hasAttribute('disabled')).toBe(true);
    type('https://example.com/not-a-reel');
    expect([add().hasAttribute('disabled'), field()?.getAttribute('aria-invalid')]).toEqual([true, 'true']);
    type(' https://www.instagram.com/reel/DAbCdEfGhIj/ ');
    fireEvent.click(add());
    await settled();
    expect(phone.attached).toEqual([
      { boardType: 'kilter', climbUuid: 'abc', link: 'https://www.instagram.com/reel/DAbCdEfGhIj/', angle: 40 },
    ]);
    expect(field()).toBeNull();
    expect(phone.busy.at(-1)).toEqual(['post', false, true]);
  });

  it('keeps the link when it did not work', async () => {
    phone.refuse = new Error('offline');
    await openLink();
    type('https://www.instagram.com/reel/DAbCdEfGhIj/');
    fireEvent.click(add());
    await settled();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect((field() as HTMLInputElement).value).toContain('DAbCdEfGhIj');
  });

  it.each([
    ['taken off everywhere', 'BETA_LINK_TAKEN_OFF', 'We took this video off Boardsesh, so it can’t go on a climb.'],
    [
      'taken off this climb',
      'BETA_LINK_NOT_THIS_CLIMB',
      'This video doesn’t show this climb. Add it to the climb it shows.',
    ],
    ['on another climb already', 'INSTAGRAM_BETA_VALIDATION', 'The server’s own words.'],
  ])('says why when the video was %s', async (_what, code, words) => {
    phone.refuse = { response: { errors: [{ message: 'The server’s own words.', extensions: { code } }] } };
    await openLink();
    type('https://www.instagram.com/reel/DAbCdEfGhIj/');
    fireEvent.click(add());
    await settled();
    expect(screen.getByRole('alert').textContent).toBe(words);
  });

  it('asks before Cancel throws a link away', async () => {
    await openLink();
    type('https://www.instagram.com/reel/DAbCdEfGhIj/');
    fireEvent.click(screen.getByTestId('sheet-top-bar-leading'));
    await settled();
    expect(phone.questions).toBe(1);
    expect(field()).toBeTruthy();
    type('');
    fireEvent.click(screen.getByTestId('sheet-top-bar-leading'));
    await settled();
    expect(field()).toBeNull();
  });
});
