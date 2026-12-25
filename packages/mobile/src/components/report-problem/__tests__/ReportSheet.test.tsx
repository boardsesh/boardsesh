// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The form that the reports on a video and on a climber share, with the real guard for what they wrote. What is
// sent, and when, is in use-report.test.tsx.
const app = vi.hoisted(() => ({ asked: [] as string[] }));

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../providers/dialog-provider', () => ({
  useConfirm:
    () =>
    async ({ title }: { title: string }) => {
      app.asked.push(title);
      return false;
    },
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);
type SheetProps = { header: ReactNode; children: ReactNode; enablePanDownToClose: boolean; onClose: () => void };
vi.mock('../../ModalSheet', () => ({
  ModalSheet: ({ header, children, enablePanDownToClose, onClose }: SheetProps) => (
    <div role="dialog">
      {header}
      {children}
      <button disabled={!enablePanDownToClose} onClick={onClose}>
        swipe down
      </button>
    </div>
  ),
}));
vi.mock('../../RadioGroup', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.RadioGroup);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../SwitchRow', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.SwitchRow);
vi.mock('../../Text', async () => (await import('../../video-post/__tests__/fake-native')).controls.Text);
vi.mock('../../tick', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.tick);

import { native, resetNative } from '../../video-post/__tests__/fake-native';
import { ReportSheet } from '../ReportSheet';
import type { ReportState } from '../use-report';

const REASONS = [
  { value: 'BULLYING', label: 'Bullying or threats' },
  { value: 'OTHER', label: 'Something else' },
] as const;
const WRITING: ReportState = { kind: 'writing', trouble: null };
const FAILED: ReportState = { kind: 'writing', trouble: 'failed' };
const NOT_BLOCKED: ReportState = { kind: 'sent', wasGone: false, block: 'failed' };
const onClose = vi.fn();
const onBlockAgain = vi.fn();

const sheet = (state: ReportState, isOffline: boolean) => (
  <ReportSheet
    title="Report climber"
    subject="Sam"
    reasons={REASONS}
    climberName="Sam"
    sent="Thanks."
    wasGone="Sam is gone."
    state={state}
    isOffline={isOffline}
    onSend={() => {}}
    onBlockAgain={onBlockAgain}
    onClose={onClose}
    testID="report"
  />
);
function show(state: ReportState = WRITING, isOffline = false) {
  const { rerender } = render(sheet(state, isOffline));
  return { become: (next: ReportState) => rerender(sheet(next, isOffline)) };
}
const text = () => document.body.textContent ?? '';
const tap = (name: string, role = 'button') => act(async () => void fireEvent.click(screen.getByRole(role, { name })));
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const cancel = () => screen.getByTestId('sheet-top-bar-leading');
/** Everything they can touch in the form, whether or not it takes a touch. */
const locked = () =>
  [...screen.getAllByRole('radio'), screen.getByRole('switch'), screen.getByRole('textbox')].map((each) =>
    each.hasAttribute('disabled'),
  );

beforeEach(() => {
  resetNative();
  app.asked = [];
  onClose.mockClear();
  onBlockAgain.mockClear();
});
afterEach(cleanup);

describe('the form', () => {
  it('says who or what it is about', () => {
    show();
    expect(screen.getByTestId('report-subject').textContent).toBe('Sam');
  });

  it('can be swiped away while it is empty', async () => {
    show();
    await tap('swipe down');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a reason', 'Bullying or threats', 'radio'],
    ['Also block', 'Also block Sam', 'switch'],
  ])('asks before it throws away %s', async (_what, name, role) => {
    show();
    await tap(name, role);
    expect(button('swipe down').disabled).toBe(true);
    await act(async () => void fireEvent.click(cancel()));
    expect(app.asked).toEqual(['Discard changes?']);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('is locked while the report is on its way', async () => {
    const { become } = show();
    await tap('Something else', 'radio');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'In every comment.' } });
    expect([locked(), button('Send').disabled]).toEqual([[false, false, false, false], false]);
    become({ kind: 'sending' });
    expect([locked(), button('Send').disabled]).toEqual([[true, true, true, true], true]);
    expect(button('swipe down').disabled).toBe(true);
    await act(async () => void fireEvent.click(cancel()));
    expect([app.asked, onClose.mock.calls]).toEqual([[], []]);
  });
});

describe('a report on something that nobody can say whose it is', () => {
  it('has no block, and its own words for who sees it', () => {
    render(
      <ReportSheet
        title="Report link"
        subject={null}
        reasons={REASONS}
        climberName={null}
        isBlocked
        whoSees="Only the team sees it."
        sent="Thanks."
        wasGone="It is gone."
        state={WRITING}
        isOffline={false}
        onSend={() => {}}
        onBlockAgain={onBlockAgain}
        onClose={onClose}
        testID="report"
      />,
    );
    expect(screen.queryByRole('switch')).toBeNull();
    expect(text()).toContain('Only the team sees it.');
    expect(text()).not.toContain('won’t know it was you');
  });
});

describe('a reason with thanks of its own', () => {
  const send = async (wasGone: boolean) => {
    const own = [{ value: 'NOT_THE_CLIMB', label: 'Wrong climb', sent: 'Off this climb.' }] as const;
    const form = (state: ReportState) => (
      <ReportSheet
        title="Report link"
        subject={null}
        reasons={own}
        climberName={null}
        sent="Thanks."
        wasGone="It is gone."
        state={state}
        isOffline={false}
        onSend={() => {}}
        onBlockAgain={onBlockAgain}
        onClose={onClose}
        testID="report"
      />
    );
    const { rerender } = render(form(WRITING));
    await tap('Wrong climb', 'radio');
    rerender(form({ kind: 'sent', wasGone, block: 'not-asked' }));
  };

  it('gives them', async () => {
    await send(false);
    expect(text()).toContain('Off this climb.');
  });

  it('says that it was gone already when it was', async () => {
    await send(true);
    expect(text()).toContain('It is gone.');
    expect(text()).not.toContain('Off this climb.');
  });
});

describe('the block that did not go through', () => {
  it('can be tried again without the form coming back', async () => {
    const { become } = show(NOT_BLOCKED);
    expect(text()).toContain('Thanks. The block didn’t go through.');
    await tap('Block Sam');
    expect(onBlockAgain).toHaveBeenCalledTimes(1);
    become({ kind: 'blocking', wasGone: false });
    expect(screen.queryAllByRole('radio')).toEqual([]);
    expect(text()).toContain('Thanks.');
    expect(text()).not.toContain('didn’t go through');
    expect([button('Block Sam').disabled, button('Done').disabled, button('swipe down').disabled]).toEqual([
      true,
      true,
      true,
    ]);
    become({ kind: 'sent', wasGone: false, block: 'blocked' });
    expect(text()).toContain('Thanks. Sam is blocked.');
    expect(button('Done').disabled).toBe(false);
  });

  it('says why it can’t be tried without a signal', () => {
    show(NOT_BLOCKED, true);
    expect(button('Block Sam').disabled).toBe(true);
    expect(text()).toContain('Needs a connection');
    cleanup();
    show(NOT_BLOCKED);
    expect(text()).not.toContain('Needs a connection');
  });
});

describe('with a screen reader', () => {
  it('hears that it failed, each time, and then that it arrived', () => {
    const failed = 'Your report didn’t go through. Try again.';
    const { become } = show();
    expect(native.said).toEqual([]);
    become(FAILED);
    // Over the form: under it, it can be behind the keyboard.
    expect(text()).toContain(`${failed}What's wrong?`);
    become({ kind: 'sending' });
    expect(text()).not.toContain(failed);
    become(FAILED);
    become({ kind: 'sending' });
    become({ kind: 'sent', wasGone: false, block: 'not-asked' });
    expect(native.said).toEqual([failed, failed, 'Thanks.']);
  });

  it('hears how a second try at the block ended, and nothing while it goes on', () => {
    const { become } = show(NOT_BLOCKED);
    become({ kind: 'blocking', wasGone: false });
    become(NOT_BLOCKED);
    expect(native.said).toEqual(Array(2).fill('Thanks. The block didn’t go through.'));
  });

  it('leaves it to the live regions on Android', () => {
    native.os = 'android';
    const { become } = show(FAILED);
    become({ kind: 'sent', wasGone: false, block: 'not-asked' });
    expect(native.said).toEqual([]);
  });
});
