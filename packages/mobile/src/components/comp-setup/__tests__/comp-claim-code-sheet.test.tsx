// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import i18next from 'i18next';
import comps from '@boardsesh/i18n/locales/en-US/comps.json';
import type { CompClaimCodeState } from '../../../lib/comps/comp-claim-code';

// The claim code sheet staff show a walk-in (epic #8916): the QR only while the
// code works, Close leading, and a new code from the top bar once it ran out.
// Nothing in the body is a button.

type Children = { children?: ReactNode };
type BarAction = { label?: string; kind?: string; onPress: () => void; testID?: string };

vi.mock('react-native', () => ({
  View: ({ children, testID, accessibilityLabel }: Children & { testID?: string; accessibilityLabel?: string }) =>
    createElement('div', { 'data-testid': testID, 'aria-label': accessibilityLabel }, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-native-qrcode-svg', () => ({
  default: ({ value }: { value: string }) => createElement('img', { 'data-testid': 'qr', 'data-value': value }),
}));
vi.mock('react-i18next', async () => {
  const i18n = (await import('i18next')).default;
  const catalog = (await import('@boardsesh/i18n/locales/en-US/comps.json')).default;
  const instance = i18n.createInstance();
  await instance.init({
    lng: 'en-US',
    resources: { 'en-US': { comps: catalog } },
    interpolation: { escapeValue: false },
  });
  return { useTranslation: (ns: string) => ({ t: instance.getFixedT('en-US', ns) }) };
});
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { label: '#fff', secondaryLabel: '#999', tertiaryFill: '#333' } }),
}));
vi.mock('../../../theme/tokens', () => ({
  spacing: new Proxy({}, { get: (_target, key) => Number(String(key)) * 4 }),
  borderRadius: new Proxy({}, { get: () => 8 }),
}));
vi.mock('../../sheet-snap-points', () => ({ MEDIUM_LARGE_SNAP_POINTS: ['50%', '90%'] }));
vi.mock('../../Text', () => ({
  Text: ({ children, testID }: Children & { testID?: string }) =>
    createElement('p', { 'data-testid': testID }, children),
}));
vi.mock('../../Icon', () => ({ Icon: ({ name }: { name: string }) => createElement('i', { 'data-icon': name }) }));
vi.mock('../../ActivityIndicator', () => ({
  ActivityIndicator: ({ accessibilityLabel }: { accessibilityLabel: string }) =>
    createElement('span', { role: 'progressbar', 'aria-label': accessibilityLabel }),
}));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: ({ children, header, visible }: Children & { header: ReactNode; visible: boolean }) =>
    visible ? createElement('section', null, header, children) : null,
}));
vi.mock('../../SheetTopBar', () => ({
  SheetTopBar: ({ title, leading, trailing }: { title: string; leading: BarAction; trailing?: BarAction }) =>
    createElement(
      'header',
      null,
      createElement('button', { type: 'button', onClick: leading.onPress, 'data-kind': leading.kind }, 'close'),
      createElement('h2', null, title),
      trailing
        ? createElement(
            'button',
            { type: 'button', onClick: trailing.onPress, 'data-testid': trailing.testID, 'data-kind': trailing.kind },
            trailing.label,
          )
        : null,
    ),
}));

import { CompClaimCodeSheetView } from '../CompClaimCodeSheet';

const LINK = 'com.boardsesh.app://comps/claim?token=abc.sig&comp=comp-1';
const english = i18next.createInstance();
void english.init({
  lng: 'en-US',
  resources: { 'en-US': { comps } },
  interpolation: { escapeValue: false },
  initAsync: false,
});
const t = english.getFixedT('en-US', 'comps');

function renderSheet(state: CompClaimCodeState) {
  const onRenew = vi.fn();
  const onDismiss = vi.fn();
  render(<CompClaimCodeSheetView visible name="Lucía Ortega" state={state} onRenew={onRenew} onDismiss={onDismiss} />);
  return { onRenew, onDismiss };
}

const status = () => screen.getByTestId('comp-claim-code-status').textContent;

afterEach(cleanup);

describe('CompClaimCodeSheetView', () => {
  it('shows the QR of the claim link, the name, what scanning does and the minutes left', () => {
    renderSheet({ kind: 'ready', link: LINK, minutesLeft: 15 });
    expect(screen.getByTestId('qr').getAttribute('data-value')).toBe(LINK);
    expect(screen.getByTestId('comp-claim-code-qr').getAttribute('aria-label')).toBe('Claim code for Lucía Ortega');
    expect(screen.getByText('Lucía Ortega')).toBeTruthy();
    expect(screen.getByText(t('claimCode.body'))).toBeTruthy();
    expect(status()).toBe('Works for 15 more minutes');
    expect(screen.getByRole('heading').textContent).toBe('Claim code');
  });

  it('says one more minute in the last minute', () => {
    renderSheet({ kind: 'ready', link: LINK, minutesLeft: 1 });
    expect(status()).toBe('Works for 1 more minute');
  });

  it('offers only Close while the code works', () => {
    const { onDismiss } = renderSheet({ kind: 'ready', link: LINK, minutesLeft: 9 });
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('hides the QR once the code ran out and makes a new one from the top bar', () => {
    const { onRenew } = renderSheet({ kind: 'expired' });
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(status()).toBe(t('claimCode.expired'));
    const renew = screen.getByTestId('comp-claim-code-renew');
    expect(renew.textContent).toBe('New code');
    expect(renew.getAttribute('data-kind')).toBe('forward');
    fireEvent.click(renew);
    expect(onRenew).toHaveBeenCalledTimes(1);
  });

  it('offers Try again in the top bar when no code could be made', () => {
    const { onRenew } = renderSheet({ kind: 'failed' });
    expect(status()).toBe(t('claimCode.failed'));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRenew).toHaveBeenCalledTimes(1);
  });

  it('shows a spinner and no action while a code is on its way', () => {
    renderSheet({ kind: 'making' });
    expect(screen.getByRole('progressbar', { name: 'Making a code' })).toBeTruthy();
    expect(screen.queryByTestId('comp-claim-code-renew')).toBeNull();
  });

  it('says the entry is linked, with no code and no explanation of scanning', () => {
    renderSheet({ kind: 'linked' });
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(screen.queryByText(t('claimCode.body'))).toBeNull();
    expect(status()).toBe("Lucía Ortega's entry is linked to an account. Their comp climbs go to their logbook.");
    expect(screen.queryByTestId('comp-claim-code-renew')).toBeNull();
  });
});
