// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatDateForDisplay } from '../../logbook/climbed-at';
import { useQuickTickForm, type QuickTickFormInput } from '../use-quick-tick-form';

type Saved = { onSaved: (tickUuid: string | null) => void };
const { save, toast } = vi.hoisted(() => ({ save: vi.fn(), toast: { showToast: () => {} } }));
vi.mock('react-i18next', () => {
  const words = { t: (key: string) => key };
  return { useTranslation: () => words };
});
vi.mock('../../../hooks/use-climb-opinion', () => ({ useClimbOpinion: () => null }));
vi.mock('../../../lib/graphql/hooks', () => ({ useGrades: () => ({ data: undefined }) }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => toast }));
vi.mock('../use-spray-tick-stats', () => ({ useSprayTickStats: () => ({ requiresGrade: false }) }));
vi.mock('../use-tick-saver', () => ({
  useHasPriorTickHistory: () => false,
  useTickSaver: () => ({ save, tickBoardName: 'kilter', isPending: false }),
}));

const filmed = new Date('2026-12-20T18:12:00Z');
const props = {
  visible: true,
  climbUuid: 'climb',
  boardName: 'kilter',
  angle: 40,
  isMirror: false,
  isBenchmark: false,
  onDismiss: vi.fn(),
} as unknown as QuickTickFormInput;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-21T09:00:00Z') });
  vi.clearAllMocks();
});
afterEach(() => vi.useRealTimers());

it('opens a filmed send on its own moment and try, and says which log it became', () => {
  const onLogged = vi.fn();
  const { result } = renderHook(() => useQuickTickForm({ ...props, climbedOn: filmed, tries: 4, onLogged }));
  expect(result.current.climbedAt).toEqual(filmed);
  // The sheet stays open a while, and the moment does not drift to now.
  act(() => void vi.advanceTimersByTime(10 * 60_000));
  expect(result.current.climbedAt).toEqual(filmed);
  act(() => result.current.onSave());
  const [tick, { onSaved }] = save.mock.calls[0] as [Record<string, unknown>, Saved];
  expect(tick).toMatchObject({ status: 'send', attemptCount: 4, climbedAtIso: filmed.toISOString() });
  expect(onLogged).not.toHaveBeenCalled();
  act(() => onSaved('tick'));
  expect(onLogged).toHaveBeenCalledWith('tick');
  expect(props.onDismiss).toHaveBeenCalledTimes(1);
});

it('says only the day of a send that nobody knows the time of, until they pick one', () => {
  const open = () => renderHook(() => useQuickTickForm({ ...props, climbedOn: filmed, isDayOnly: true })).result;
  const first = open();
  expect(first.current.climbedAt).toEqual(filmed);
  act(() => first.current.onSave());
  expect(save.mock.calls[0][0]).toMatchObject({
    climbedAtIso: filmed.toISOString(),
    reportingTime: { precision: 'day', date: formatDateForDisplay(filmed) },
  });
  const second = open();
  act(() => second.current.onClimbedAtChange(new Date('2026-12-20T17:00:00Z'), 'time'));
  act(() => second.current.onSave());
  expect(save.mock.calls[1][0]).toMatchObject({ reportingTime: { precision: 'instant' } });
});

it('still opens on now with one try without a film', () => {
  const { result } = renderHook(() => useQuickTickForm(props));
  expect(result.current.climbedAt).toEqual(new Date());
  expect(result.current.tickState.attemptCount).toBe(1);
  act(() => result.current.onSave());
  expect(save.mock.calls[0][0]).toMatchObject({ status: 'flash', dateChanged: false });
});

it('never offers a flash after an earlier go, and tells when a save starts and fails', () => {
  const onSaving = vi.fn();
  save.mockReturnValueOnce(true).mockReturnValueOnce(false);
  const { result } = renderHook(() =>
    useQuickTickForm({ ...props, climbedOn: filmed, tries: 1, isTried: true, onSaving }),
  );
  act(() => result.current.onSave());
  expect(save.mock.calls[0][0]).toMatchObject({ status: 'send', attemptCount: 1, dateChanged: false });
  expect(onSaving.mock.calls).toEqual([[true]]);
  act(() => (save.mock.calls[0][1] as { onFailed: (message: string) => void }).onFailed('no'));
  expect(onSaving.mock.calls).toEqual([[true], [false]]);
  act(() => result.current.onSave());
  expect(onSaving).toHaveBeenCalledTimes(2);
});
