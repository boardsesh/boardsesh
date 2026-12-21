import { describe, it, expect, vi, beforeEach } from 'vitest';

type AlertButton = { text: string; onPress?: () => void };

const alertMock = vi.hoisted(() => vi.fn());
vi.mock('react-native', () => ({ Alert: { alert: alertMock } }));

import { chooseLadderImport, confirmNameConsent, resetNameConsentConfirmations } from '../comp-confirm';

const COPY = { title: 'Did the climbers agree?', body: 'body', confirm: 'They agreed', cancel: 'Not yet' };

/** Presses the alert button with this label on the latest alert. */
function press(label: string) {
  const buttons = alertMock.mock.calls.at(-1)?.[2] as AlertButton[];
  buttons.find((button) => button.text === label)?.onPress?.();
}

beforeEach(() => {
  alertMock.mockReset();
  resetNameConsentConfirmations();
});

describe('confirmNameConsent', () => {
  it('asks once per comp after the host confirms', async () => {
    const first = confirmNameConsent('comp-1', COPY);
    press('They agreed');
    await expect(first).resolves.toBe(true);
    await expect(confirmNameConsent('comp-1', COPY)).resolves.toBe(true);
    expect(alertMock).toHaveBeenCalledTimes(1);
  });

  it('asks again after a "not yet", and for another comp', async () => {
    const declined = confirmNameConsent('comp-1', COPY);
    press('Not yet');
    await expect(declined).resolves.toBe(false);
    const again = confirmNameConsent('comp-1', COPY);
    press('They agreed');
    await expect(again).resolves.toBe(true);
    const other = confirmNameConsent('comp-2', COPY);
    press('Not yet');
    await expect(other).resolves.toBe(false);
    expect(alertMock).toHaveBeenCalledTimes(3);
  });
});

describe('chooseLadderImport', () => {
  it.each([
    ['Add to the end', 'add'],
    ['Replace the ladder', 'replace'],
    ['Keep', null],
  ])('resolves %s as %s', async (label, expected) => {
    const choice = chooseLadderImport({
      title: 'Add 4 climbs?',
      body: 'body',
      add: 'Add to the end',
      replace: 'Replace the ladder',
      cancel: 'Keep',
    });
    press(label);
    await expect(choice).resolves.toBe(expected);
  });
});
