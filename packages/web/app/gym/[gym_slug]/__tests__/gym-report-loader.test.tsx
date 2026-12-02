import React, { useState } from 'react';
import Dialog from '@mui/material/Dialog';
import Button from '@mui/material/Button';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vite-plus/test';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import { GymReportProblemHost, ReportGymButton } from '../gym-report-problem';
const mocks = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('../gym-report-loader', () => ({ loadGymReportRuntime: mocks.load }));
vi.mock('react-i18next', () => ({
  useTranslation: (namespace: string) => ({ t: (key: string) => tFromCatalog(namespace, key) }),
}));
afterEach(cleanup);

it('restores the original report trigger after a failed chunk, keyboard retry and dialog close', async () => {
  function LoadedReport() {
    const [open, setOpen] = useState(true);
    return (
      <Dialog open={open} onClose={() => setOpen(false)}>
        <Button onClick={() => setOpen(false)}>Close</Button>
      </Dialog>
    );
  }
  mocks.load.mockRejectedValueOnce(new Error('Chunk unavailable')).mockResolvedValueOnce({ default: LoadedReport });
  render(
    <>
      <GymReportProblemHost
        gym={{
          uuid: 'focus-gym',
          name: 'Crux',
          slug: 'crux',
          canClaim: false,
          listingState: 'RUN_BY_GYM',
          latitude: null,
          longitude: null,
        }}
        boards={[]}
      />
      <ReportGymButton gymUuid="focus-gym" />
    </>,
  );
  const trigger = screen.getByRole('button', { name: 'Report a problem' });
  trigger.focus();
  fireEvent.click(trigger);
  const retry = await screen.findByRole('button', { name: 'Try again' });
  retry.focus();
  fireEvent.click(retry);
  const close = await screen.findByRole('button', { name: 'Close' });
  fireEvent.click(close);
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(mocks.load).toHaveBeenCalledTimes(2);
});
