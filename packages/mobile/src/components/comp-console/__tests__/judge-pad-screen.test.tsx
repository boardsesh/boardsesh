// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { STORY_PAD_CLIMBER_UP } from '../../../dev/fixtures/comp-console';
import type { JudgePadViewProps } from '../JudgePadView';

type HeaderActionProps = { label: string; onPress: () => void; disabled?: boolean };

const harness = vi.hoisted(() => ({
  isHost: true,
  waitingCount: 0,
  lastUndoableEventId: 'story-tap-3' as string | null,
  score: vi.fn((_kind: 'top' | 'fall') => 'tap-new' as string | null),
  undo: vi.fn(),
  dismissRefusal: vi.fn((_tapId: string) => {}),
  run: vi.fn(async () => {}),
  viewProps: null as JudgePadViewProps | null,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('expo-router', () => ({ Stack: { Screen: () => null } }));
vi.mock('../../../hooks/use-header-actions', () => ({ useHeaderActions: vi.fn() }));
vi.mock('../../../hooks/use-stack-screen-options', () => ({ useStackScreenOptions: () => ({}) }));
vi.mock('../../comp-setup/use-comp-setup-screen', () => ({
  useCompSetupScreen: () => ({
    params: { compUuid: 'comp-1' },
    enabled: true,
    isHost: harness.isHost,
    router: { back: vi.fn() },
    query: { isLoading: false, isError: false, refetch: vi.fn() },
  }),
}));
vi.mock('../../../lib/comps/use-judge-pad', () => ({
  useJudgePad: () => ({
    snapshot: {
      categories: [
        {
          categoryUuid: STORY_PAD_CLIMBER_UP.categoryUuid,
          status: 'live',
          revision: 7,
          liveRung: { rungUuid: 'r2', position: 2, inCount: 3, throughCount: 1, complete: false, hasNextRung: true },
        },
      ],
    },
    model: { ...STORY_PAD_CLIMBER_UP, lastUndoableEventId: harness.lastUndoableEventId },
    actions: {
      score: harness.score,
      withdraw: vi.fn(() => 'tap-withdraw'),
      undo: harness.undo,
      retry: vi.fn(),
      discardWaiting: vi.fn(),
      dismissRefusal: harness.dismissRefusal,
    },
    isWaiting: false,
    waitingCount: harness.waitingCount,
    blocked: false,
    signedIn: true,
    applySnapshot: vi.fn(),
  }),
}));
vi.mock('../../../lib/comps/use-comp-control', () => ({
  useCompControl: () => ({ run: harness.run, pending: null, notice: null, clearNotice: vi.fn() }),
}));
vi.mock('../../comp-setup/CompHeaderAction', () => ({
  CompHeaderAction: ({ label, onPress, disabled }: HeaderActionProps) =>
    createElement('button', { type: 'button', onClick: onPress, disabled }, label),
}));
vi.mock('../../comp-setup/CompSetupScreenState', () => ({ CompSetupScreenState: () => null }));
vi.mock('../../comp-setup/comp-confirm', () => ({ confirmCompAction: vi.fn(async () => true) }));
vi.mock('../comp-control-confirm', () => ({ confirmControlMove: vi.fn(async () => true) }));
vi.mock('../judge-pad-copy', () => ({
  padName: (_t: unknown, entrant: { name: string | null }) => entrant.name ?? 'climber',
  controlNotice: () => null,
}));
vi.mock('../JudgePadView', () => ({
  JudgePadView: (props: JudgePadViewProps) => {
    harness.viewProps = props;
    return createElement('button', { type: 'button', onClick: props.onFell }, 'pad.fell');
  },
}));

import JudgePadScreen from '../JudgePadScreen';

beforeEach(() => {
  harness.isHost = true;
  harness.waitingCount = 0;
  harness.lastUndoableEventId = 'story-tap-3';
  harness.score.mockClear();
  harness.undo.mockClear();
  harness.run.mockClear();
  harness.viewProps = null;
});
afterEach(cleanup);

describe('JudgePadScreen', () => {
  it('gives a host Next climb, sent with the server’s revision', async () => {
    render(createElement(JudgePadScreen));
    await act(async () => {
      fireEvent.click(screen.getByText('pad.next'));
    });
    expect(harness.run).toHaveBeenCalledWith(
      'advanceCompRung',
      expect.objectContaining({ categoryUuid: STORY_PAD_CLIMBER_UP.categoryUuid, revision: 7 }),
    );
  });

  it('gives a judge the pad without Next climb', () => {
    harness.isHost = false;
    render(createElement(JudgePadScreen));
    expect(screen.queryByText('pad.next')).toBeNull();
    expect(screen.getByText('pad.fell')).toBeTruthy();
  });

  it('holds Next climb while this phone has taps waiting', () => {
    harness.waitingCount = 2;
    render(createElement(JudgePadScreen));
    expect((screen.getByText('pad.next') as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers Undo for a tap while it is still the last one, and voids that tap', () => {
    harness.lastUndoableEventId = 'tap-new';
    render(createElement(JudgePadScreen));
    fireEvent.click(screen.getByText('pad.fell'));
    expect(harness.score).toHaveBeenCalledWith('fall');
    expect(harness.viewProps?.undoNotice?.tapId).toBe('tap-new');
    act(() => harness.viewProps?.onUndoNotice());
    expect(harness.undo).toHaveBeenCalledWith('tap-new');
    expect(harness.viewProps?.undoNotice).toBeNull();
  });

  it('dismisses a refusal line through the outbox, naming the tap', () => {
    render(createElement(JudgePadScreen));
    act(() => harness.viewProps?.onDismissRefusal('tap-refused'));
    expect(harness.dismissRefusal).toHaveBeenCalledWith('tap-refused');
  });

  it('hides Undo once a later tap moved past it', () => {
    harness.lastUndoableEventId = 'someone-else';
    render(createElement(JudgePadScreen));
    fireEvent.click(screen.getByText('pad.fell'));
    expect(harness.viewProps?.undoNotice).toBeNull();
  });
});
