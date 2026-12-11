import React, { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import GymClaimCta from '../gym-claim-cta';
import GymDiscussion from '../gym-discussion';
import { requestGymClaim } from '../gym-claim-request';

vi.mock('react-i18next', () => ({
  useTranslation: (namespace: string) => ({ t: (key: string) => tFromCatalog(namespace, key) }),
}));
vi.mock('../gym-claim-runtime', () => ({
  default: ({ initialPlacement }: { initialPlacement?: string }) => (
    <div data-testid="claim-runtime">{initialPlacement}</div>
  ),
}));
vi.mock('../gym-discussion-runtime', () => ({
  default: () => <div data-testid="discussion-runtime" />,
}));

const claimProps = {
  gymUuid: 'gym-1',
  gymName: 'Crux',
  gymSlug: 'crux',
  canClaimByDomain: false,
  viewerState: 'signed-in' as const,
};
let intersect: IntersectionObserverCallback;
const observe = vi.fn();
const disconnect = vi.fn();
beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        intersect = callback;
      }
      observe = observe;
      disconnect = disconnect;
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('deferred gym interactions', () => {
  it('preserves the first click while loading the claim flow under StrictMode', async () => {
    render(
      <StrictMode>
        <GymClaimCta {...claimProps} />
      </StrictMode>,
    );
    expect(screen.queryByTestId('claim-runtime')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Claim this gym' }));
    expect((await screen.findByTestId('claim-runtime')).textContent).toBe('gym-page');
  });

  it('buffers a header intent before the claim host mounts', async () => {
    requestGymClaim('early-gym', 'gym-page-header');
    render(<GymClaimCta {...claimProps} gymUuid="early-gym" />);
    expect((await screen.findByTestId('claim-runtime')).textContent).toBe('gym-page-header');
  });

  it('activates immediately for a claim return URL', async () => {
    render(<GymClaimCta {...claimProps} claimParam="1" />);
    expect(await screen.findByTestId('claim-runtime')).toBeTruthy();
  });

  it('leaves an empty closed discussion unloaded until expansion', async () => {
    const { container } = render(
      <GymDiscussion gymUuid="gym-1" title="Discussion" summary="Start a discussion" hasComments={false} />,
    );
    expect(observe).not.toHaveBeenCalled();
    expect(screen.queryByTestId('discussion-runtime')).toBeNull();
    const details = container.querySelector('details');
    expect(details).not.toBeNull();
    await act(async () => {
      if (details) {
        details.open = true;
        fireEvent(details, new Event('toggle', { bubbles: true }));
      }
    });
    expect(await screen.findByTestId('discussion-runtime')).toBeTruthy();
  });

  it('loads existing comments only near the viewport', async () => {
    render(<GymDiscussion gymUuid="gym-1" title="Discussion" summary="Start a discussion" hasComments />);
    expect(screen.getByRole('heading', { name: 'Discussion' })).toBeTruthy();
    expect(observe).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('discussion-runtime')).toBeNull();
    await act(async () =>
      intersect([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver),
    );
    expect(await screen.findByTestId('discussion-runtime')).toBeTruthy();
    expect(disconnect).toHaveBeenCalled();
  });
});
