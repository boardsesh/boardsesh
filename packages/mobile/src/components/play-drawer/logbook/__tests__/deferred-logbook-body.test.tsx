// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  View: ({ testID, children }: { testID?: string; children?: ReactNode }) =>
    createElement('div', { 'data-testid': testID }, children),
  StyleSheet: { create: <Styles,>(styles: Styles) => styles },
}));
const idle = vi.hoisted(() => ({ tasks: new Set<() => void>() }));
vi.mock('../../../../lib/schedule-idle-task', () => ({
  scheduleIdleTask: (task: () => void) => {
    idle.tasks.add(task);
    return { cancel: () => idle.tasks.delete(task) };
  },
}));

import { DeferredLogbookBody } from '../DeferredLogbookBody';

type Gates = { climbUuid?: string; sectionsReady?: boolean; peeksOntoFirstScreen?: boolean };
const body = ({ climbUuid = 'climb-1', sectionsReady = false, peeksOntoFirstScreen = false }: Gates) => (
  <DeferredLogbookBody climbUuid={climbUuid} sectionsReady={sectionsReady} peeksOntoFirstScreen={peeksOntoFirstScreen}>
    <p>newest log</p>
  </DeferredLogbookBody>
);
const goIdle = () => act(() => idle.tasks.forEach((task) => task()));
const isFilledIn = () => screen.queryByText('newest log') !== null;

describe('DeferredLogbookBody', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    idle.tasks.clear();
  });
  afterEach(() => vi.useRealTimers());

  it('fills in on the first screen once the thread is idle, with no scroll', () => {
    render(body({ peeksOntoFirstScreen: true }));
    expect(isFilledIn()).toBe(false);
    expect(screen.queryByTestId('logbook-placeholder')).not.toBeNull();

    goIdle();
    expect(isFilledIn()).toBe(true);
    expect(screen.queryByTestId('logbook-placeholder')).toBeNull();
  });

  it('waits for the sections when it is further down or the drawer is closed', () => {
    const { rerender } = render(body({ peeksOntoFirstScreen: false }));
    goIdle();
    expect(isFilledIn()).toBe(false);

    rerender(body({ peeksOntoFirstScreen: false, sectionsReady: true }));
    expect(isFilledIn()).toBe(true);
  });

  it('waits again on the next climb', () => {
    const { rerender } = render(body({ peeksOntoFirstScreen: true }));
    goIdle();

    rerender(body({ peeksOntoFirstScreen: true, climbUuid: 'climb-2' }));
    expect(isFilledIn()).toBe(false);
    goIdle();
    expect(isFilledIn()).toBe(true);
  });
});
