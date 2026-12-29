// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { scanRun } from '../../../lib/attempts/scan-run';

const awake = vi.hoisted(() => vi.fn());
vi.mock('react-native', () => ({ AppState: {}, Platform: { OS: 'android' } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../hooks/use-keep-awake-while', () => ({ useKeepAwakeWhile: awake }));
vi.mock('../../../lib/background-work/shared-work', () => ({ scanWork: {} }));
vi.mock('../../../lib/attempts/keep-scan-running', () => ({ keepScanRunning: vi.fn() }));
vi.mock('../../../notifications/scan-done-notice', () => ({ showScanDoneNotice: vi.fn() }));

import { KeepScanRunning } from '../KeepScanRunning';

it('keeps the phone awake while a check runs, with no review open', () => {
  render(<KeepScanRunning />);
  expect(awake).toHaveBeenLastCalledWith(false, 'ending-scan');
  let run = Symbol('none');
  act(() => {
    run = scanRun.begin({ checked: 0, total: 2 });
  });
  expect(awake).toHaveBeenLastCalledWith(true, 'ending-scan');
  act(() => scanRun.end(run, { finished: true, checked: 2, likely: 0 }));
  expect(awake).toHaveBeenLastCalledWith(false, 'ending-scan');
});
