// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { LogAscentSheet, type FilmedSend } from '../LogAscentSheet';

// What a video knows about its send has to reach the form. Without `isDayOnly` the form saves the start of the
// session as the time that a video was filmed, and nobody knows that time.

const form = vi.hoisted(() => ({ input: null as unknown }));

vi.mock('../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../play-drawer/QuickTickBar', () => ({ QuickTickBar: () => null }));
vi.mock('../LogAscentSheetView', () => ({ LogAscentSheetView: () => null }));
vi.mock('../play-drawer/use-quick-tick-form', () => ({
  useQuickTickForm: (input: unknown) => {
    form.input = input;
    return {};
  },
}));

it('hands the form everything that a video knows about its send', () => {
  const filmed: Required<FilmedSend> = {
    climbedOn: new Date('2026-12-14T18:02:00Z'),
    isDayOnly: true,
    tries: 3,
    isTried: true,
    onSaving: vi.fn(),
    onLogged: vi.fn(),
  };
  render(
    <LogAscentSheet
      visible
      onClose={vi.fn()}
      climbUuid="abc"
      boardName="kilter"
      angle={40}
      isMirror={false}
      isBenchmark={false}
      baseAscensionistCount={12}
      {...filmed}
    />,
  );
  const { climbedOn, isDayOnly, tries, isTried } = filmed;
  expect(form.input).toMatchObject({ climbedOn, isDayOnly, tries, isTried });
});
