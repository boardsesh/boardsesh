// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('../use-privacy-scoped-state', async () => {
  const { useState } = await import('react');
  return { usePrivacyScopedState: (initial: unknown) => useState(initial) };
});

import { useDeferredSheetData } from '../use-deferred-sheet-data';

const opened = () => {
  const hook = renderHook(() => useDeferredSheetData<string>());
  act(() => hook.result.current.open('one'));
  return hook.result;
};

it('keeps what the sheet shows until it has slid away', () => {
  const sheet = opened();
  expect(sheet.current).toMatchObject({ data: 'one', visible: true });
  act(() => sheet.current.close());
  expect(sheet.current).toMatchObject({ data: 'one', visible: false });
  act(() => sheet.current.clearIfClosed());
  expect(sheet.current.data).toBeNull();
});

it('lets go when the sheet reports itself gone in the same tick', () => {
  const sheet = opened();
  act(() => {
    sheet.current.close();
    sheet.current.clearIfClosed();
  });
  expect(sheet.current.data).toBeNull();
});

it('keeps what a sheet shows that was opened again on its way out, also in the same tick', () => {
  const sheet = opened();
  act(() => sheet.current.close());
  act(() => {
    sheet.current.open('two');
    sheet.current.clearIfClosed();
  });
  expect(sheet.current).toMatchObject({ data: 'two', visible: true });
});
