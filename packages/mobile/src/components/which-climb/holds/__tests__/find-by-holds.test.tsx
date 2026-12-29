// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    seek: (_to: number) => {},
    over: null as BoardOverVideoProps | null,
    find: vi.fn(),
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
vi.mock('expo-image', () => ({ Image: () => <i data-testid="still" /> }));
vi.mock('../../../../lib/which-climb/board-video', () => ({ findBoardFrame: app.find }));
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
  CompareScrubber: ({ onSeek, accessibilityLabel }: { onSeek: (to: number) => void; accessibilityLabel: string }) => {
    app.seek = onSeek;
    return <button aria-label={accessibilityLabel} onClick={() => onSeek(4)} />;
  },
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
vi.mock('react-native-svg', () => ({
  default: ({ children }: { children?: ReactNode }) => <svg>{children}</svg>,
  Path: () => null,
  Circle: ({ cx, cy, stroke }: { cx: number; cy: number; stroke?: string }) => (
    <circle cx={cx} cy={cy} data-testid={stroke ? 'to-tap' : 'tapped'} />
  ),
}));
vi.mock('../../../TextAction', () => ({
  TextAction: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock('../../../Text', async () => (await import('../../../video-post/__tests__/fake-native')).controls.Text);

import { getCreateBoardHolds, parseSetIdsParam } from '../../../../lib/create-board-holds';
import type { HoldSteps } from '../../use-hold-search';
import { boardsAsBuilt } from '../../../../lib/which-climb/searched-boards';
import { newest, players } from '../../../video-compare/__tests__/fake-video';
import { CAVE, GARAGE } from '../../__tests__/logs-and-boards';
import { EditorLayer } from '../EditorLayer';
import { FindByHolds, type HoldsVideo } from '../FindByHolds';

const boards = boardsAsBuilt([GARAGE, CAVE]);
const onShow = vi.fn();
const onBroke = vi.fn();
const CLIP: HoldsVideo = { uri: 'file:///clip.mov', notice: null, width: 1080, height: 1920, seconds: 24, onBroke };

function Screen({ video = {}, lights }: { video?: Partial<HoldsVideo>; lights?: HoldSteps['lights'] }) {
  const [draft, setDraft] = useState<MarkedHolds>({ board: lights?.target.board ?? boards[0], holds: {} });
  const [accepted, onAccept] = useState(lights?.accepted ?? null);
  return (
    <FindByHolds
      boards={boards}
      lights={lights && { ...lights, accepted: accepted ?? undefined, onAccept }}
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
/** Where the four corners are in the picture, from the top left on. */
const CORNERS = [
  [0.1, 0.3],
  [0.9, 0.3],
  [0.9, 1.3],
  [0.1, 1.3],
] as const;
const spot = ([x, y]: readonly [number, number]) => act(() => over().onSpot(x, y));
const lineItUp = () => CORNERS.forEach(spot);
/** Lines the board up and goes on to the holds. */
const goMark = () => {
  lineItUp();
  fireEvent.click(next());
};
const toTap = () => screen.getByTestId('to-tap');
const placeOf = (own: Element) => [Number(own.getAttribute('cx')), Number(own.getAttribute('cy'))];
const isOn = (name: string) => screen.getByText(name).getAttribute('aria-checked');

beforeEach(() => {
  // The next account, who lined nothing up yet.
  app.generation += 1;
  Object.assign(app, { isOffline: false, count: 3, isOld: false, asked: [], over: null });
  players.length = 0;
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('automatic alignment in a downloaded layout', () => {
  const board = boards[0];
  const geometry = getCreateBoardHolds({ ...board.config, setIds: parseSetIdsParam(board.config.setIds) })!;
  const source = { key: 'share', uri: CLIP.uri! };
  const target = { board, label: board.name, rows: null, generation: 1, geometry };
  const lights = { source, target, onScan: vi.fn() };
  const frame = { width: 720, height: 1280, data: new Uint8ClampedArray(), still: { release: vi.fn() } };
  const lineUp = { board: CORNERS, frame: CORNERS };
  const best = { lineUp, frame, atSeconds: 11.5, score: 0.9, confident: true };
  const editor = (covered: boolean) => (
    <EditorLayer covered={covered}>
      <Screen lights={lights} />
    </EditorLayer>
  );

  it('opens a confident result once, retains the time and corners on Back and forgets the guess after leaving', async () => {
    app.find.mockResolvedValueOnce(best);
    const view = render(editor(false));
    const surface = screen.getByTestId('video');
    await waitFor(() => expect(lights.onScan).toHaveBeenCalledExactlyOnceWith(lineUp, best.atSeconds, frame));
    view.rerender(editor(true));
    view.rerender(editor(false));
    expect(over().step).toBe('lineUp');
    expect(over().lineUp).toBe(lineUp);
    expect(newest('clip.mov').currentTime).toBe(best.atSeconds);
    expect(screen.getByTestId('video')).toBe(surface);
    expect(screen.getByTestId('masked').contains(screen.getByTestId('still'))).toBe(true);
    expect(app.find).toHaveBeenCalledOnce();
    expect(lights.onScan).toHaveBeenCalledOnce();
    expect(frame.still.release).not.toHaveBeenCalled();
    view.unmount();
    expect(frame.still.release).toHaveBeenCalledOnce();
    render(<Screen video={{ uri: 'file:///another.mov' }} />);
    expect(over().lineUp.frame).toEqual([]);
  });

  it('lets them correct one corner of a suggested grid and scan the same still again', async () => {
    app.find.mockResolvedValueOnce({ ...best, confident: false });
    const view = render(editor(false));
    await screen.findByText('Scan lights');
    expect(lights.onScan).not.toHaveBeenCalled();
    const moved = { ...over().lineUp, frame: over().lineUp.frame.slice() };
    moved.frame[0] = [0.12, 0.3];
    act(() => over().onLineUp(moved));
    press('Scan lights');
    expect(lights.onScan).toHaveBeenCalledExactlyOnceWith(moved, best.atSeconds, frame);
    view.rerender(editor(true));
    view.rerender(editor(false));
    expect(over().lineUp).toBe(moved);
    expect(newest('clip.mov').currentTime).toBe(best.atSeconds);
    press('Start over');
    expect(over().lineUp.frame).toEqual([]);
    expect(app.find).toHaveBeenCalledOnce();
  });

  it('leaves manual marking and the board map usable when no grid fits', async () => {
    app.find.mockResolvedValueOnce(null);
    render(editor(false));
    await screen.findByText('I can’t see it');
    expect(screen.getByText('Pick on the board map')).toBeTruthy();
    lineItUp();
    fireEvent.click(next());
    tap(0);
    expect(words()).toContain('1 hold marked');
    expect(lights.onScan).not.toHaveBeenCalled();
  });

  it.each(['mark', 'scan'])('keeps an accepted grid when scrubbing after %s', async (choice) => {
    app.find.mockResolvedValueOnce({ ...best, confident: false });
    const view = render(editor(false));
    await screen.findByText('Scan lights');
    if (choice === 'mark') {
      fireEvent.click(next());
      tap(0);
    } else {
      press('Scan lights');
      view.rerender(editor(true));
      view.rerender(editor(false));
    }
    act(() => app.seek(9));
    expect(newest('clip.mov').currentTime).toBe(9);
    expect(over().lineUp).toBe(lineUp);
    expect(app.find).toHaveBeenCalledOnce();
    expect(frame.still.release).toHaveBeenCalledOnce();
    press('Scan lights');
    expect(lights.onScan).toHaveBeenLastCalledWith(lineUp, 9);
    const accepted = over().lineUp;
    view.unmount();
    const reopened = render(<Screen lights={{ ...lights, accepted, acceptedAt: { current: 9 } }} />);
    expect(newest('clip.mov').currentTime).toBe(9);
    expect(over().lineUp).toBe(accepted);
    reopened.unmount();
    render(<Screen />);
    expect(over().lineUp.frame).toEqual([]);
  });
});

describe('finding a climb by the holds in the video', () => {
  it('asks for the corners first, over a picture that session replay never sees', () => {
    render(<Screen />);
    expect(isOn('Line up')).toBe('true');
    expect(over().frameHeight).toBeCloseTo(1920 / 1080);
    expect(screen.getByTestId('masked').contains(screen.getByTestId('video'))).toBe(true);
    const asked = CORNERS.map((corner) => {
      expect([next().disabled, over().step]).toEqual([true, 'lineUp']);
      const asks = [words(), placeOf(toTap())];
      spot(corner);
      return asks;
    });
    expect(asked.map(([said]) => said)).toEqual([
      expect.stringContaining('top left'),
      expect.stringContaining('top right'),
      expect.stringContaining('bottom right'),
      expect.stringContaining('bottom left'),
    ]);
    // What they tapped goes with the hold that the map showed.
    expect(over().lineUp).toEqual({ board: asked.map(([, place]) => place), frame: CORNERS });
    expect(screen.queryByTestId('to-tap')).toBeNull();
    expect(words()).toMatch(/^Are the rings on the holds/);
    fireEvent.click(next());
    expect(over().step).toBe('mark');
    expect(next().disabled).toBe(true);
  });

  it('asks for another hold when a corner isn’t in the picture', () => {
    render(<Screen />);
    const corner = placeOf(toTap());
    press('I can’t see it');
    const other = placeOf(toTap());
    expect(other).not.toEqual(corner);
    expect(words()).toContain('on the map');
    spot(CORNERS[0]);
    expect(over().lineUp.board).toEqual([other]);
    // The next one starts at its own corner again.
    expect(words()).toContain('top right');
  });

  it('keeps asking for that hold when they put an earlier corner right', () => {
    render(<Screen />);
    spot(CORNERS[0]);
    press('I can’t see it');
    const asked = placeOf(toTap());
    act(() => over().onLineUp({ ...over().lineUp, frame: [[0.12, 0.31]] }));
    expect(placeOf(toTap())).toEqual(asked);
  });

  it('doesn’t take a corner that can’t be right, and starts over when they want', () => {
    render(<Screen />);
    expect(screen.queryByText('Start over')).toBeNull();
    spot(CORNERS[0]);
    spot(CORNERS[0]);
    expect(words()).toMatch(/^That doesn’t fit/);
    expect(over().lineUp.frame).toHaveLength(1);
    spot(CORNERS[1]);
    expect([over().lineUp.frame.length, words()]).toEqual([2, expect.stringContaining('bottom right')]);
    press('Start over');
    expect([over().lineUp.frame.length, words()]).toEqual([0, expect.stringContaining('top left')]);
  });

  it('counts the climbs with the holds they tap, and shows those', () => {
    render(<Screen />);
    goMark();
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

  it('keeps asking for bottom left when it would overlap the top left handle', () => {
    render(<Screen />);
    CORNERS.slice(0, 3).forEach(spot);
    spot([0.07, 0.335]);
    expect(words()).toMatch(/^That doesn’t fit/);
    expect(over().lineUp.frame).toEqual(CORNERS.slice(0, 3));
    spot(CORNERS[3]);
    expect(over().lineUp.frame).toEqual(CORNERS);
  });

  it('says so when no climb has all of them, and has nothing to show', () => {
    app.count = 0;
    render(<Screen />);
    goMark();
    tap(0);
    expect(words()).toMatch(/^No climb/);
    expect(next().disabled).toBe(true);
  });

  it.each([{ count: undefined }, { count: 0, isOld: true }])('can show them before the count is here: %o', (state) => {
    Object.assign(app, state);
    render(<Screen />);
    goMark();
    tap(0);
    expect([next().textContent, next().disabled, words()]).toEqual(['Show', false, '1 hold marked']);
  });

  it('says what can’t be searched without a signal, instead of that there is none', () => {
    // What the phone answers for such a search.
    Object.assign(app, { count: 0, isOffline: true });
    render(<Screen />);
    goMark();
    press('start');
    expect(words()).toMatch(/^No signal/);
    tap(0);
    expect([words(), next().textContent, next().disabled]).toEqual([expect.stringMatching(/^No signal/), 'Show', true]);
    expect(app.asked).toEqual([]);
  });

  it('starts over on another board, which has other holds', () => {
    render(<Screen />);
    goMark();
    tap(0);
    const before = over().holds;
    press('Cave');
    expect([over().step, over().layers, over().holds === before]).toEqual(['lineUp', [], false]);
  });

  it('goes straight to marking in the next video from the same spot', () => {
    render(<Screen />);
    lineItUp();
    const [topLeft, ...others] = over().lineUp.frame;
    const moved = { ...over().lineUp, frame: [[topLeft[0] + 0.02, topLeft[1]] as [number, number], ...others] };
    act(() => over().onLineUp(moved));
    expect(over().lineUp).toBe(moved);
    cleanup();
    render(<Screen video={{ uri: 'file:///next.mov' }} />);
    expect([over().step, over().lineUp === moved]).toEqual(['mark', true]);
    cleanup();
    render(<Screen video={{ uri: 'file:///wide.mov', width: 1920, height: 1080 }} />);
    expect([over().step, over().lineUp.frame]).toEqual(['lineUp', []]);
  });

  it('can line it up again, and has nothing to mark until that is done', () => {
    render(<Screen />);
    goMark();
    press('Line up');
    press('Start over');
    expect([over().step, next().disabled]).toEqual(['lineUp', true]);
    cleanup();
    render(<Screen video={{ uri: 'file:///next.mov' }} />);
    expect(over().lineUp.frame).toEqual([]);
    goMark();
    expect(over().step).toBe('mark');
  });

  it('keeps the corners when the video has to be opened again', () => {
    const { rerender } = render(<Screen />);
    spot(CORNERS[0]);
    const { lineUp } = over();
    rerender(<Screen video={{ uri: 'file:///again.mov' }} />);
    expect(over().lineUp).toBe(lineUp);
  });

  it('keeps the rings on LEDs below Tension Original holds through the final alignment check', () => {
    const board = boards[1];
    const geometry = getCreateBoardHolds({ ...board.config, setIds: parseSetIdsParam(board.config.setIds) })!;
    const lights = {
      target: { board, label: board.name, rows: null, generation: 1, geometry },
      onScan: vi.fn(),
    };
    render(<Screen lights={lights} />);
    expect(words()).toBe('Tap the LED hole below the marked hold.');
    lineItUp();
    expect(words()).toMatch(/rings line up with the LEDs/);
    expect(screen.getByText('Scan lights')).toBeTruthy();
    cleanup();
    render(<Screen />);
    press('Cave');
    expect(over().lineUp.frame).toEqual([]);
  });

  it('sends the actual adjusted corners and scrubber moment to the local scan without a count request', () => {
    const board = boards[0];
    const geometry = getCreateBoardHolds({ ...board.config, setIds: parseSetIdsParam(board.config.setIds) })!;
    const onScan = vi.fn();
    const lights = {
      target: { board, label: board.name, rows: null, generation: 1, geometry },
      onScan,
    };
    const editor = (covered: boolean) => (
      <EditorLayer covered={covered}>
        <Screen lights={lights} />
      </EditorLayer>
    );
    const { rerender } = render(editor(false));
    expect(screen.queryByText('Scan lights')).toBeNull();
    press('Pick on the board map');
    expect(onScan).toHaveBeenCalledWith(null, 0);
    fireEvent.click(screen.getByRole('button', { name: /moment|video/i }));
    press('I can’t see it');
    lineItUp();
    const moved = { ...over().lineUp, frame: over().lineUp.frame.map(([x, y]): [number, number] => [x + 0.01, y]) };
    act(() => over().onLineUp(moved));
    press('Scan lights');
    expect(onScan).toHaveBeenLastCalledWith(moved, 4);
    // A queued seek must not move the frame behind the scan or after going back.
    const player = newest('clip.mov');
    const surface = screen.getByTestId('video');
    const pendingSeek = app.seek;
    rerender(editor(true));
    act(() => pendingSeek(7));
    expect(player.currentTime).toBe(4);
    expect(screen.getByTestId('video')).toBe(surface);
    rerender(editor(false));
    act(() => pendingSeek(8));
    expect(screen.getByTestId('video')).toBe(surface);
    expect(newest('clip.mov')).toBe(player);
    expect(player.currentTime).toBe(4);
    expect(over().lineUp).toEqual(moved);
    press('Scan lights');
    expect(onScan).toHaveBeenLastCalledWith(moved, 4);
    expect(app.asked).toEqual([]);
    expect(onShow).not.toHaveBeenCalled();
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
