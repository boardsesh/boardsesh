// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { createRef, type ComponentProps, type RefObject } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ReadPlace } from '../../video-player/WatchPlayer';
import { ClipPage, type ClipPageHandle } from '../ClipPage';

type Drawn = { place: RefObject<ReadPlace>; hasControls: boolean };
const page = vi.hoisted(() => ({ drawn: null as unknown }));
vi.mock('../../video-player/VideoPage', () => ({
  VideoPage: (props: unknown) => {
    page.drawn = props;
    return null;
  },
}));
vi.mock('../../video-player/read-limits', () => ({ limitsFor: () => ({}) }));
afterEach(cleanup);

const drawn = () => page.drawn as Drawn;
const where = () => drawn().place.current();
const start = { opening: { at: 4, rate: 1 }, runs: true };
type Props = ComponentProps<typeof ClipPage>;
const base = { page: {}, watchable: null, notice: null, seconds: 10, start, isActive: true, isCovered: false };
const props = (patch: Partial<Props> = {}) => ({ ...base, ...patch }) as unknown as Props;

it('starts where it is told, and stops there under another screen', () => {
  const ref = createRef<ClipPageHandle>();
  const view = render(<ClipPage {...props()} ref={ref} />);
  expect(where()).toEqual(start);
  expect(ref.current?.at()).toBe(4);
  view.rerender(<ClipPage {...props({ isCovered: true })} ref={ref} />);
  expect(where()).toEqual({ opening: start.opening, runs: false });
});

it('says where they were when the page goes to the back or closes', () => {
  const onLeave = vi.fn();
  const view = render(<ClipPage {...props({ onLeave })} />);
  // What the player writes down as it goes.
  act(() => {
    drawn().place.current = () => ({ opening: { at: 7.5, rate: 1 }, runs: true });
  });
  view.rerender(<ClipPage {...props({ onLeave, isActive: false })} />);
  expect(onLeave).toHaveBeenCalledExactlyOnceWith(7.5);
  view.rerender(<ClipPage {...props({ onLeave })} />);
  view.unmount();
  expect(onLeave).toHaveBeenLastCalledWith(4);
});

it('puts no controls over a notice', () => {
  const view = render(<ClipPage {...props({ notice: { words: 'File missing' } })} />);
  expect(drawn().hasControls).toBe(false);
  view.rerender(<ClipPage {...props({ notice: 'loading' })} />);
  expect(drawn().hasControls).toBe(true);
});
