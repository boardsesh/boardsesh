// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Arrival } from '../../../lib/gym-arrival/arrival-store';

const phone = vi.hoisted(() => ({
  arrival: null as object | null,
  screenReader: false,
  switchesByItself: true,
  onAnswered: (): void => {},
}));
vi.mock('react-native', () => ({
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
  Platform: { OS: 'ios' },
  StyleSheet: { create: (styles: unknown) => styles },
  View: 'div',
}));
vi.mock('../../../theme/tokens', () => ({ spacing: {} }));
vi.mock('../../../hooks/use-screen-reader-enabled', () => ({ useScreenReaderEnabled: () => phone.screenReader }));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => 'me' }));
vi.mock('../../../settings', () => ({ useSetting: () => [phone.switchesByItself, () => undefined] }));
vi.mock('react-native-mmkv', () => ({ createMMKV: () => new Map() }));
vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../lib/gym-arrival/arrival-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/gym-arrival/arrival-store')>()),
  useArrival: () => phone.arrival,
}));
vi.mock('../ArrivalCard', () => ({
  ArrivalCard: ({ surface, onAnswered }: { surface: string; onAnswered: () => void }) => {
    phone.onAnswered = onAnswered;
    return createElement('p', { 'data-testid': 'card' }, surface);
  },
}));

import { beginClimbsVisit, noteClimbsTouched } from '../../../lib/gym-arrival/arrival-climbs-visit';
import { ClimbsArrivalCard } from '../ClimbsArrivalCard';
import { ASK, CARD, SWITCH } from './arrival-card-fixture';

const atTop = () => true;
function draw(arrival: Arrival | null, isListAtTop = atTop) {
  phone.arrival = arrival;
  return render(createElement(ClimbsArrivalCard, { isListAtTop }));
}

beforeEach(() => {
  Object.assign(phone, { arrival: null, screenReader: false, switchesByItself: true });
  beginClimbsVisit();
});
afterEach(cleanup);

it('draws nothing when nothing was found', () => {
  noteClimbsTouched();
  expect(draw(null).queryByTestId('card')).toBeNull();
});

it('waits on an untouched list, whose board may still change, and comes once they use it', () => {
  const { queryByTestId } = draw(SWITCH);
  expect(queryByTestId('card')).toBeNull();
  act(() => noteClimbsTouched());
  expect(queryByTestId('card')?.textContent).toBe('climbs_card');
});

it.each([
  ['several boards fit', ASK, {}],
  ['a position alone found it', CARD, {}],
  ['the setting is off', SWITCH, { switchesByItself: false }],
  ['a screen reader is on', SWITCH, { screenReader: true }],
] as const)('comes by itself on an untouched list when %s, as nothing will switch there', (_why, arrival, changes) => {
  Object.assign(phone, changes);
  const { queryByTestId, unmount } = draw({ ...arrival, settled: false });
  expect(queryByTestId('card')).toBeNull();
  unmount();
  expect(draw(arrival).queryByTestId('card')).not.toBeNull();
});

it('stays away from a list that is scrolled down', () => {
  noteClimbsTouched();
  expect(draw(SWITCH, () => false).queryByTestId('card')).toBeNull();
});

it('goes at its own buttons, though the finding may take a moment longer', () => {
  let isAtTop = true;
  const { queryByTestId, rerender } = draw(CARD, () => isAtTop);
  isAtTop = false;
  phone.arrival = null;
  act(() => phone.onAnswered());
  rerender(createElement(ClimbsArrivalCard, { isListAtTop: () => false }));
  expect(queryByTestId('card')).toBeNull();
});
