// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ComponentProps, type ReactNode, useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyTurns } from '../../../lib/attempts/copy-turns';
import { readTurns } from '../../../lib/attempts/read-ending';
import type { Archive } from '../../../lib/attempts/use-archive';
import type { ReviewPlayer } from '../ReviewPlayer';
import { ReviewTurns } from '../ReviewTurns';

const phone = vi.hoisted(() => ({
  change: (_state: string) => {},
  playable: true,
  pauseAt: vi.fn(() => 8.5),
}));
type Wrapper = { children?: ReactNode };
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (choices: { default?: unknown }) => choices.default },
  View: ({ children }: Wrapper) => <div>{children}</div>,
  ScrollView: ({ children }: Wrapper) => <div>{children}</div>,
  ActivityIndicator: () => null,
  StyleSheet: { create: (styles: object) => styles },
  AppState: {
    currentState: 'active',
    addEventListener: (_event: string, listener: typeof phone.change) => {
      phone.change = listener;
      return { remove: () => {} };
    },
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fields?: Record<string, number>) => [key, ...Object.values(fields ?? {})].join(' '),
  }),
}));
vi.mock('react-native-reanimated', () => ({ useReducedMotion: () => false }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: () => {} }));
vi.mock('../../../lib/attempts/read-ending', () => ({ readTurns: vi.fn() }));
vi.mock('../../../lib/attempts/copy-turns', () => ({ copyTurns: vi.fn() }));
vi.mock('../../Text', () => ({ Text: ({ children }: Wrapper) => <span>{children}</span> }));
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) => (
    <button disabled={disabled} onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock('../../SheetTopBar', () => ({ SheetTopBar: () => null }));
vi.mock('../ReviewPlayer', () => ({
  ReviewPlayer({ endingLoop, turnRange, onControl }: ComponentProps<typeof ReviewPlayer>) {
    useLayoutEffect(() => {
      if (phone.playable) {
        onControl?.({ pauseAt: phone.pauseAt });
      }
      return () => onControl?.(undefined);
    }, [onControl]);
    return <div data-testid="playing">{JSON.stringify([endingLoop, turnRange])}</div>;
  },
}));

const clip = {
  id: 'shared',
  addedAt: 1,
  filmedMs: null,
  durationMs: 90000,
  width: 720,
  height: 1280,
  bytes: 5120,
  project: null,
  outcome: null,
};
const props = {
  clip,
  archive: { current: () => true } as unknown as Archive,
  focused: true,
  back: vi.fn(),
  onAdded: vi.fn(),
  onReview: vi.fn(),
};
const breaks = {
  durationMs: 90000,
  count: 2,
  before0: 12000,
  split0: 20000,
  after0: 28000,
  before1: 46000,
  split1: 50000,
  after1: 54000,
};
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name: 'turns.' + name });
const tap = (name: string) => fireEvent.click(button(name));
const preview = () => screen.getByTestId('playing').textContent;
const scan = vi.mocked(readTurns);
const copy = vi.mocked(copyTurns);
const open = async () => {
  const page = render(<ReviewTurns {...props} />);
  await screen.findByTestId('playing');
  return page;
};

beforeEach(() => {
  vi.clearAllMocks();
  phone.playable = true;
  scan.mockResolvedValue(breaks);
  copy.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('check and split a shared recording', () => {
  it('shows either side of the same break and copies only the chosen full part', async () => {
    await open();
    expect(button('copy 0').disabled).toBe(true);
    tap('before');
    expect(preview()).toBe('[[10.75,13.25],[0,20]]');
    tap('after');
    expect(preview()).toBe('[[26.75,29.25],[20,50]]');
    tap('before');
    expect(preview()).toBe('[[10.75,13.25],[0,20]]');
    tap('next');
    tap('select');
    tap('copy 1');
    await waitFor(() => expect(props.onReview).toHaveBeenCalledTimes(1));
    expect(copy.mock.calls[0][2]).toEqual([{ startMs: 20000, endMs: 50000 }]);
  });

  it('invalidates the selection when a join or reset changes its boundaries', async () => {
    await open();
    tap('select');
    tap('join');
    expect(preview()).toBe('[[0,50],[0,50]]');
    expect(button('copy 0').disabled).toBe(true);
    tap('select');
    tap('reset');
    expect(preview()).toBe('[[0,20],[0,20]]');
    expect(button('copy 0').disabled).toBe(true);
    expect(copy).not.toHaveBeenCalled();
  });

  it('offers manual cuts even when the climbers change quickly without a pause', async () => {
    scan.mockResolvedValueOnce({ count: 0, durationMs: 90000 });
    await open();
    expect(screen.getByText('turns.none')).toBeDefined();
    phone.pauseAt.mockReturnValueOnce(0.2);
    tap('split');
    expect(screen.getByText('turns.short')).toBeDefined();
    tap('split');
    expect(preview()).toBe('[[0,8.5],[0,8.5]]');
    tap('next');
    expect(preview()).toBe('[[8.5,90],[8.5,90]]');
    expect(copy).not.toHaveBeenCalled();
  });

  it('waits for the decoder and permits a fresh scan after cooling', async () => {
    phone.playable = false;
    scan.mockResolvedValueOnce('cooling');
    await open();
    expect(screen.getByText('turns.cooling')).toBeDefined();
    expect(button('split').disabled).toBe(true);
    phone.playable = true;
    tap('retry');
    await screen.findByText('turns.part 1 3');
    expect(button('split').disabled).toBe(false);
  });

  it('stops a scan on exit and never copies anything by default', () => {
    scan.mockReturnValueOnce(new Promise<never>(() => {}));
    const { unmount } = render(<ReviewTurns {...props} />);
    const signal = scan.mock.calls[0][2];
    tap('stop');
    expect(signal.aborted).toBe(true);
    expect(props.back).toHaveBeenCalledOnce();
    unmount();
    expect(copy).not.toHaveBeenCalled();
  });

  it('cancels an export in the background without navigating away', async () => {
    copy.mockImplementationOnce(
      (_archive, _clip, _parts, signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve())),
    );
    await open();
    tap('select');
    tap('copy 1');
    expect(screen.getByText('turns.copying 1 1')).toBeDefined();
    await act(async () => phone.change('background'));
    expect(copy.mock.calls[0][3].aborted).toBe(true);
    expect(props.onReview).not.toHaveBeenCalled();
    expect(button('copy 1').disabled).toBe(false);
  });

  it('retains a completed copy and retries only the part that failed', async () => {
    copy.mockImplementationOnce(async (_archive, _clip, parts, _signal, saved) => {
      saved(parts[0], { ...clip, id: 'first' });
      throw new Error('space');
    });
    await open();
    tap('select');
    tap('next');
    tap('select');
    tap('copy 2');
    await screen.findByText('turns.copyFailed');
    expect(props.onAdded).toHaveBeenCalledOnce();
    expect(props.onReview).not.toHaveBeenCalled();
    tap('previous');
    expect(button('copied').disabled).toBe(true);
    tap('copy 1');
    await waitFor(() => expect(props.onReview).toHaveBeenCalledOnce());
    expect(copy.mock.calls[1][2]).toEqual([{ startMs: 20000, endMs: 50000 }]);
  });
});
