// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OfflineQueryInput } from '../../../hooks/use-offline-query-state';

const phone = vi.hoisted(() => ({ connectivity: { effectiveOffline: false, reason: null as string | null } }));

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/connectivity/use-connectivity', () => ({ useConnectivity: () => phone.connectivity }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => <i role="progressbar" /> }));
vi.mock('../../Button', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.Button);
vi.mock('../../EmptyState', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.EmptyState);
vi.mock('../../OfflineState', () => ({
  OfflineState: ({ reason, onRetry }: { reason: string; onRetry: () => void }) => (
    <button onClick={onRetry}>{`placard: ${reason}`}</button>
  ),
}));

import { useQueuePlacard } from '../use-queue-placard';

const retry = vi.fn();
const Placard = (queue: OfflineQueryInput) => useQueuePlacard(queue, retry);
const show = (queue: OfflineQueryInput) => render(<Placard {...queue} />);
const text = () => document.body.textContent;

beforeEach(() => {
  phone.connectivity = { effectiveOffline: false, reason: null };
  retry.mockClear();
});
afterEach(cleanup);

describe('in place of the cards of a queue', () => {
  it('it loads', () => {
    show({ status: 'pending', fetchStatus: 'fetching' });
    expect(screen.getByRole('progressbar')).toBeDefined();
  });

  it('there is no signal, which is never shown as loading', () => {
    phone.connectivity = { effectiveOffline: true, reason: 'device_offline' };
    show({ status: 'pending', fetchStatus: 'paused' });
    expect(screen.queryByRole('progressbar')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'placard: offline' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('it did not load, and can be asked for again', () => {
    // It had an answer before, so this is not about the signal.
    show({ status: 'error', fetchStatus: 'idle', data: { pages: [] } });
    expect(text()).toContain('The reports didn’t load.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('the server doesn’t know the queue yet, which is no fault of the signal and nothing to try again', () => {
    const errors = [{ extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }];
    const error = Object.assign(new Error('Cannot query field'), { response: { errors } });
    show({ status: 'error', fetchStatus: 'idle', error });
    expect(text()).toBe('Our server can’t show this yet. Try again later.');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('there is nothing to say once the server has answered', () => {
    show({ status: 'success', fetchStatus: 'idle', data: { pages: [] } });
    expect(text()).toBe('');
  });
});
