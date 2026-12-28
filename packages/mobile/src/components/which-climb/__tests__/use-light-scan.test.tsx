// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LineUp } from '../../../lib/which-climb/board-line-up';
import type { LitHoldTarget } from '../../../lib/which-climb/lit-targets';
import type { VideoGridFrame } from '../../../lib/which-climb/video-grid-frame';
import { useAutoGrid } from '../holds/use-auto-grid';
import { useLightScan } from '../use-light-scan';

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('../../../lib/auth-store', () => ({ subscribeAuthCredentialGenerationChanges: () => () => {} }));
vi.mock('../../../lib/spray/spray-wall-registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/spray/spray-wall-registry')>()),
  subscribeToSprayWallWithdrawals: () => () => {},
}));

const video = { uri: 'file:///clip.mov', seconds: 23, width: 1080, height: 1920, notice: null, onBroke: vi.fn() };
const source = { key: 'one', uri: video.uri };
const config = { boardName: 'spray' as const, layoutId: 4, sizeId: 4, setIds: '1', angle: 40 };
const board = { config, name: 'Wall', key: 'wall' };
const wall = { uuid: 'wall', version: 1 };
const target = { generation: 1, rows: null, board, wall } as LitHoldTarget;
const lineUp: LineUp = { board: [], frame: [] };
const leave = vi.fn();
const initialProps = { source, target };
const open = () =>
  renderHook((props) => useLightScan({ draft: board, missing: false }, [props.target], props.source, leave), {
    initialProps,
  });

afterEach(cleanup);

describe('keeping an accepted grid with the draft', () => {
  it('keeps explicit corrections and the last seek between editor visits, dropping the borrowed frame on Back', () => {
    const { result } = open();
    act(() => result.current.lights?.onScan(lineUp, 11.5, {} as VideoGridFrame));
    expect(result.current.lights?.accepted).toBeUndefined();
    act(() => result.current.closeScan());
    expect(result.current.scan).toBeUndefined();
    act(() => result.current.lights?.onAccept(lineUp, 11.5));
    expect(result.current.lights?.acceptedAt?.current).toBe(11.5);
    const editor = renderHook(() =>
      useAutoGrid({
        boardKey: board.key,
        alignment: 'wall:1',
        lights: result.current.lights,
        video,
        hasMarks: false,
      }),
    );
    expect(editor.result.current.searching).toBe(false);
    act(() => editor.result.current.onSeek(8));
    editor.unmount();
    const corrected = { ...lineUp };
    act(() => result.current.lights?.onAccept(corrected));
    expect(result.current.lights?.accepted).toBe(corrected);
    expect(result.current.lights?.acceptedAt?.current).toBe(8);
    act(() => result.current.lights?.onAccept(null));
    expect(result.current.lights?.accepted).toBeUndefined();
    expect(result.current.lights?.acceptedAt).toBeUndefined();
  });

  it.each([
    { source: { ...source, key: 'clip revision' } },
    { source: { ...source, uri: 'file:///elsewhere.mov' } },
    { target: { ...target, generation: 2 } },
    { target: { ...target, wall: { ...wall, version: 2 } } },
    { target: { ...target, wall: { ...wall, uuid: 'another' } } },
  ])('forgets a draft on recording, account or publication change (%#)', (changes) => {
    const { result, rerender } = open();
    act(() => result.current.lights?.onAccept(lineUp, 11.5));
    rerender({ source: { ...source }, target: { ...target } });
    expect(result.current.lights?.accepted).toBe(lineUp);
    rerender({ ...initialProps, ...changes });
    expect(result.current.lights?.accepted).toBeUndefined();
    rerender(initialProps);
    expect(result.current.lights?.accepted).toBeUndefined();
  });
});
