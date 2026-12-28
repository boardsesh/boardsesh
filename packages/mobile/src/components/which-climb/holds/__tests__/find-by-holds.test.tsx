// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import type { MarkedHolds } from '../../../../lib/which-climb/marked-holds';
import type { BoardOverVideoProps } from '../BoardOverVideo';

const { app } = vi.hoisted(() => ({
  app: {
    isOffline: false,
    generation: 1,
    /** How many climbs the server has. Undefined while it hasn't said. */
    count: 3 as number | undefined,
    /** It is the answer to the marks before. */
    isOld: false,
    asked: [] as ClimbSearchInput[],
    over: null as BoardOverVideoProps | null,
  },
}));
vi.mock('react-native', async () => (await import('../../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('react-i18next', async () => (await import('../../../video-post/__tests__/english')).reactI18next);
vi.mock(
  'react-native-reanimated',
  async () => (await import('../../../video-compare/__tests__/fake-reanimated')).reanimated,
);
vi.mock('expo-video', async () => (await import('../../../video-compare/__tests__/fake-video')).expoVideo);
vi.mock('posthog-react-native', () => ({
  PostHogMaskView: ({ children }: { children?: ReactNode }) => <div data-testid="masked">{children}</div>,
}));
vi.mock('../../../../hooks/use-is-offline', () => ({ useIsOffline: () => app.isOffline }));
vi.mock('../../../../lib/auth-store', () => ({ captureAuthCredentialGeneration: () => app.generation }));
vi.mock('../../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../../lib/hold-color-overrides', () => ({ useHoldColorOverrides: () => ({ overrides: {} }) }));
vi.mock('../../../../lib/spray/use-spray-wall-token', () => ({ useSprayWallToken: () => 0 }));
vi.mock('../../../../lib/graphql/hooks', () => ({
  useSearchClimbsCount: (input: ClimbSearchInput, isOn: boolean) => {
    if (isOn) {
      app.asked.push(input);
    }
    return { data: isOn ? app.count : undefined, isPlaceholderData: app.isOld };
  },
}));
vi.mock('../../../video-compare/PlainVideo', () => ({ PlainVideo: () => <i data-testid="video" /> }));
vi.mock('../../../video-compare/use-deck', () => ({ preparePlayer: () => {} }));
vi.mock('../../../video-compare/CompareScrubber', () => ({
  CompareScrubber: ({ onSeek, accessibilityLabel }: { onSeek: (to: number) => void; accessibilityLabel: string }) => (
    <button aria-label={accessibilityLabel} onClick={() => onSeek(4)} />
  ),
}));
vi.mock('../BoardOverVideo', () => ({
  BoardOverVideo: (props: BoardOverVideoProps) => {
    app.over = props;
    return (
      <div aria-label={props.label}>
        {props.step}
        {props.children}
      </div>
    );
  },
}));
vi.mock('../../../AppMenu', () => ({
  AppMenu: ({ actions, onSelectIndex }: { actions: { label: string }[]; onSelectIndex: (index: number) => void }) =>
    actions.map(({ label }, index) => (
      <button key={label} onClick={() => onSelectIndex(index)}>
        {label}
      </button>
    )),
}));
vi.mock('../../../search/HoldFilterPicker', () => ({
  HoldFilterPicker: ({ onSelectType }: { onSelectType: (type: 'STARTING') => void }) => (
    <button onClick={() => onSelectType('STARTING')}>start</button>
  ),
}));
vi.mock(
  '../../../SegmentedControl',
  async () => (await import('../../../video-post/__tests__/fake-native')).controls.SegmentedControl,
);
vi.mock('../../../SheetTopBar', async () => (await import('../../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../../video-player/StageSays', () => ({
  StageSays: ({ notice }: { notice: { words: string } }) => <p>{notice.words}</p>,
}));
vi.mock('../../../Text', async () => (await import('../../../video-post/__tests__/fake-native')).controls.Text);

import { boardsAsBuilt } from '../../../../lib/which-climb/searched-boards';
import { newest, players } from '../../../video-compare/__tests__/fake-video';
import { CAVE, GARAGE } from '../../__tests__/logs-and-boards';
import { FindByHolds, type HoldsVideo } from '../FindByHolds';

const boards = boardsAsBuilt([GARAGE, CAVE]);
const onShow = vi.fn();
const onBroke = vi.fn();
const CLIP: HoldsVideo = { uri: 'file:///clip.mov', notice: null, width: 1080, height: 1920, seconds: 24, onBroke };

function Screen({ video = {} }: { video?: Partial<HoldsVideo> }) {
  const [draft, setDraft] = useState<MarkedHolds>({ board: boards[0], holds: {} });
  return (
    <FindByHolds
      boards={boards}
      draft={draft}
      onDraft={setDraft}
      onBack={() => {}}
      onShow={onShow}
      video={{ ...CLIP, ...video }}
    />
  );
}
const over = () => app.over!;
const words = () => screen.getByTestId('holds-words').textContent;
const next = () => screen.getByTestId<HTMLButtonElement>('sheet-top-bar-trailing');
const press = (name: string) => fireEvent.click(screen.getByText(name));
const tap = (index: number) => act(() => over().onHold(over().holds[index].id));
const isOn = (name: string) => screen.getByText(name).getAttribute('aria-checked');

beforeEach(() => {
  // The next account, who lined nothing up yet.
  app.generation += 1;
  Object.assign(app, { isOffline: false, count: 3, isOld: false, asked: [], over: null });
  players.length = 0;
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('finding a climb by the holds in the video', () => {
  it('lines the board up first, over a picture that session replay never sees', () => {
    render(<Screen />);
    expect(isOn('Line up')).toBe('true');
    expect(over().step).toBe('lineUp');
    expect(over().room.frameHeight).toBeCloseTo(1920 / 1080);
    expect(screen.getByTestId('masked').contains(screen.getByTestId('video'))).toBe(true);
    fireEvent.click(next());
    expect(over().step).toBe('mark');
    expect(next().disabled).toBe(true);
  });

  it('counts the climbs with the holds they tap, and shows those', () => {
    render(<Screen />);
    press('Mark holds');
    tap(0);
    tap(5);
    const [first, second] = [over().holds[0].id, over().holds[5].id];
    expect(next().textContent).toBe('Show 3');
    expect(words()).toBe('2 holds marked');
    expect(over().layers).toHaveLength(1);
    expect(app.asked.at(-1)?.holdsFilter).toEqual({ [first]: { ANY: 'include' }, [second]: { ANY: 'include' } });
    tap(5);
    fireEvent.click(next());
    expect(onShow).toHaveBeenCalledExactlyOnceWith({ board: boards[0], holds: { [first]: { ANY: 'include' } } }, 3);
  });

  it('says so when no climb has all of them, and has nothing to show', () => {
    app.count = 0;
    render(<Screen />);
    press('Mark holds');
    tap(0);
    expect(words()).toMatch(/^No climb/);
    expect(next().disabled).toBe(true);
  });

  it.each([{ count: undefined }, { count: 0, isOld: true }])('can show them before the count is here: %o', (state) => {
    Object.assign(app, state);
    render(<Screen />);
    press('Mark holds');
    tap(0);
    expect([next().textContent, next().disabled, words()]).toEqual(['Show', false, '1 hold marked']);
  });

  it('says what can’t be searched without a signal, instead of that there is none', () => {
    // What the phone answers for such a search.
    Object.assign(app, { count: 0, isOffline: true });
    render(<Screen />);
    press('Mark holds');
    press('start');
    expect(words()).toMatch(/^No signal/);
    tap(0);
    expect([words(), next().textContent, next().disabled]).toEqual([expect.stringMatching(/^No signal/), 'Show', true]);
    expect(app.asked).toEqual([]);
  });

  it('starts over on another board, which has other holds', () => {
    render(<Screen />);
    press('Mark holds');
    tap(0);
    const before = over().holds;
    press('Cave');
    expect([over().step, over().layers, over().holds === before]).toEqual(['lineUp', [], false]);
  });

  it('goes straight to marking in the next video from the same spot', () => {
    render(<Screen />);
    const moved = { ...over().opening };
    act(() => over().onLinedUp(moved));
    cleanup();
    render(<Screen video={{ uri: 'file:///next.mov' }} />);
    expect([over().step, over().opening === moved]).toEqual(['mark', true]);
    cleanup();
    render(<Screen video={{ uri: 'file:///wide.mov', width: 1920, height: 1080 }} />);
    expect(over().step).toBe('lineUp');
  });

  it('keeps the line-up when the video has to be opened again', () => {
    const { rerender } = render(<Screen />);
    const moved = { ...over().opening };
    act(() => over().onLinedUp(moved));
    rerender(<Screen video={{ uri: 'file:///again.mov' }} />);
    expect(over().opening).toBe(moved);
  });

  it('goes to another moment, and says when the phone can’t play it', () => {
    const { rerender } = render(<Screen />);
    fireEvent.click(screen.getByRole('button', { name: /moment|video/i }));
    expect(newest('clip.mov').currentTime).toBe(4);
    Object.assign(newest('clip.mov'), { status: 'error' });
    act(() => newest('clip.mov').emit('statusChange'));
    expect(onBroke).toHaveBeenCalledOnce();
    rerender(<Screen video={{ uri: null, notice: { words: 'It’s in iCloud' } }} />);
    expect(screen.getByText('It’s in iCloud')).toBeTruthy();
  });
});
