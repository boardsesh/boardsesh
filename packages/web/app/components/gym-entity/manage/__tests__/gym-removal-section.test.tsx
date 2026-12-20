import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import type { Gym } from '@boardsesh/shared-schema';
import GymRemovalSection from '../gym-removal-section';

type DeleteState = { canDelete: boolean; deleteBlocker: string | null } | null;

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  execute: vi.fn(),
  push: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
  Trans: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

vi.mock('@/app/hooks/use-ws-auth-token', () => ({
  useWsAuthToken: () => ({ token: 'test-token', isLoading: false, error: null }),
}));
vi.mock('@/app/hooks/use-entity-mutation', () => ({
  useEntityMutation: () => ({ execute: mocks.execute, token: 'test-token' }),
}));
vi.mock('@/app/lib/graphql/client', () => ({
  createGraphQLHttpClient: () => ({ request: mocks.request }),
}));
vi.mock('@/app/lib/i18n/use-locale-router', () => ({
  useLocaleRouter: () => ({ push: mocks.push }),
}));
vi.mock('@/app/gym/[gym_slug]/gym-report-problem', () => ({
  GymReportProblemHost: () => <div data-testid="report-host" />,
  ReportGymButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));

function makeGym(): Gym {
  return { uuid: 'gym-uuid-1', slug: 'test-gym', name: 'Test Gym' } as unknown as Gym;
}

function answerWith(deleteState: DeleteState) {
  mocks.request.mockResolvedValue({ gym: deleteState });
}

function renderSection(reportsEnabled = true) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <GymRemovalSection gym={makeGym()} reportsEnabled={reportsEnabled} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.request.mockReset();
  mocks.execute.mockReset();
  mocks.push.mockReset();
});

describe('GymRemovalSection', () => {
  it('renders nothing while the delete state is unknown', async () => {
    answerWith(null);
    const { container } = renderSection();
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing for a non-owner', async () => {
    answerWith({ canDelete: false, deleteBlocker: null });
    const { container } = renderSection();
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
    expect(container.innerHTML).toBe('');
  });

  it('renders nothing for a blocker when directory reports are off', async () => {
    answerWith({ canDelete: false, deleteBlocker: 'OTHER_BOARDS' });
    const { container } = renderSection(false);
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
    expect(container.innerHTML).toBe('');
  });

  it('confirms, deletes by uuid and goes to the gym directory', async () => {
    answerWith({ canDelete: true, deleteBlocker: null });
    mocks.execute.mockResolvedValue({ deleteGym: true });
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Delete gym' }));
    expect(screen.getByText('Delete Test Gym?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/gyms'));
    expect(mocks.execute).toHaveBeenCalledWith({ gymUuid: 'gym-uuid-1' });
  });

  it('does not delete when the confirmation is cancelled', async () => {
    answerWith({ canDelete: true, deleteBlocker: null });
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Delete gym' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByText('Delete Test Gym?')).toBeNull());
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('stays put and refetches the delete state when the delete fails', async () => {
    answerWith({ canDelete: true, deleteBlocker: null });
    mocks.execute.mockResolvedValue(undefined);
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Delete gym' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('swaps Delete gym for Ask us to remove it when the fresh answer is a blocker', async () => {
    mocks.request.mockResolvedValueOnce({ gym: { canDelete: true, deleteBlocker: null } });
    mocks.request.mockResolvedValue({ gym: { canDelete: false, deleteBlocker: 'OTHER_BOARDS' } });
    mocks.execute.mockResolvedValue(undefined);
    renderSection();

    fireEvent.click(await screen.findByRole('button', { name: 'Delete gym' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByRole('button', { name: 'Ask us to remove it' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete gym' })).toBeNull();
  });

  it('shows the other-boards reason with Ask us to remove it', async () => {
    answerWith({ canDelete: false, deleteBlocker: 'OTHER_BOARDS' });
    renderSection();

    expect(await screen.findByText(/Other climbers' boards are listed here/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ask us to remove it' })).toBeTruthy();
    expect(screen.getByTestId('report-host')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete gym' })).toBeNull();
  });

  it('shows the claimed reason', async () => {
    answerWith({ canDelete: false, deleteBlocker: 'CLAIMED' });
    renderSection();

    expect(await screen.findByText(/You run this gym through a claim/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ask us to remove it' })).toBeTruthy();
  });
});
