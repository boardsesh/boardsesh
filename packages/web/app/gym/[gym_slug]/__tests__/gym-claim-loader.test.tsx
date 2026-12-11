import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vite-plus/test';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import GymClaimCta from '../gym-claim-cta';
const mocks = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('../gym-claim-loader', () => ({ loadGymClaimRuntime: mocks.load }));
vi.mock('react-i18next', () => ({
  useTranslation: (namespace: string) => ({ t: (key: string) => tFromCatalog(namespace, key) }),
}));
afterEach(cleanup);
it('retries a failed chunk without losing the first keyboard-activated claim', async () => {
  mocks.load.mockRejectedValueOnce(new Error('Chunk unavailable')).mockResolvedValueOnce({
    default: ({ initialPlacement }: { initialPlacement: string }) => <p>{initialPlacement}</p>,
  });
  render(
    <GymClaimCta gymUuid="retry-gym" gymName="Crux" gymSlug="crux" canClaimByDomain={false} viewerState="signed-in" />,
  );
  const claim = screen.getByRole('button', { name: 'Claim this gym' });
  claim.focus();
  fireEvent.click(claim);
  const retry = await screen.findByRole('button', { name: 'Try again' });
  retry.focus();
  expect(document.activeElement).toBe(retry);
  fireEvent.click(retry);
  expect(await screen.findByText('gym-page')).toBeTruthy();
  expect(mocks.load).toHaveBeenCalledTimes(2);
});
