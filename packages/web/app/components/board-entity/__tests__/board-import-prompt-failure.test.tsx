import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import BoardImportPrompt from '../board-import-prompt';

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
  Trans: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
vi.mock('server-only', () => ({}));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/app/components/providers/snackbar-provider', () => ({ useSnackbar: () => ({ showMessage: vi.fn() }) }));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({
  useWsAuthToken: () => ({ token: 'test-token', isLoading: false, isAuthenticated: true, error: null }),
}));
vi.mock('@/app/lib/backend-url', () => ({ getBackendHttpUrl: () => 'https://backend.test' }));

/** What the dialog says when the backend refuses a request, through the real import stream. */

const FILE_PROBLEM = 'We couldn\'t read the ascent of "Proj" in this file: "angle" should be a whole number.';
const ascent = { climb: 'Proj', angle: 40, count: 1, climbed_at: '2026-01-02', created_at: '2026-01-02' };
const saved = { imported: 500, skipped: 0, failed: 0 };
const none = { imported: 0, skipped: 0, failed: 0 };
const firstRequestSaved = {
  type: 'complete',
  results: {
    ascents: saved,
    attempts: none,
    circuits: none,
    climbs: none,
    unresolvedClimbs: [],
    unresolvedAscentClimbs: [],
    unresolvedAttemptClimbs: [],
    unresolvedCircuitClimbs: [],
  },
};

const importAnswers = vi.fn<() => Response>();

beforeEach(() => {
  importAnswers.mockReset();
  vi.stubGlobal('fetch', async (url: string) =>
    String(url).endsWith('/api/aurora-import') ? importAnswers() : Response.json({ credentials: [] }),
  );
});

async function importFile(ascentCount: number) {
  render(<BoardImportPrompt boardType="kilter" />);
  await screen.findByText('Import');
  const contents = JSON.stringify({ user: { username: 'climber' }, ascents: Array(ascentCount).fill(ascent) });
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File([contents], 'export.json', { type: 'application/json' })] },
  });
  await screen.findByText('Import Aurora Data');
  fireEvent.click(screen.getAllByText('Import').find((element) => element.closest('[role="dialog"]'))!);
}

describe('an import the backend refuses', () => {
  it('says the import failed, and why, when nothing came in', async () => {
    importAnswers.mockReturnValueOnce(Response.json({ error: FILE_PROBLEM, code: 'BAD_USER_INPUT' }, { status: 400 }));
    await importFile(1);

    expect(await screen.findByText(FILE_PROBLEM)).toBeTruthy();
    expect(screen.getByText('Import Failed')).toBeTruthy();
    expect(screen.queryByText('Import Complete')).toBeNull();
    expect(screen.queryByText(/will fill in the gaps/)).toBeNull();
  });

  it('says the same file fills the gaps when we never got an answer', async () => {
    importAnswers.mockImplementationOnce(() => {
      throw new TypeError('Failed to fetch');
    });
    await importFile(1);

    expect(await screen.findByText('Import was interrupted')).toBeTruthy();
    expect(screen.getByText(/will fill in the gaps/)).toBeTruthy();
  });

  it.each([
    ['our side', 'SERVICE_UNAVAILABLE', 'Something went wrong on our end.', true],
    ['the file', 'BAD_USER_INPUT', FILE_PROBLEM, false],
  ])(
    'shows what did come in when a later request stops on %s',
    async (_side, code, error, isSameFileWorthAnotherTry) => {
      importAnswers
        .mockReturnValueOnce(new Response(JSON.stringify(firstRequestSaved)))
        .mockReturnValueOnce(new Response(JSON.stringify({ type: 'error', error, code })));
      await importFile(501);

      expect(await screen.findByText(error)).toBeTruthy();
      expect(screen.getByText('Import was interrupted')).toBeTruthy();
      expect(screen.getByText(/^500 imported/)).toBeTruthy();
      expect(screen.queryByText(/will fill in the gaps/) !== null).toBe(isSameFileWorthAnotherTry);
    },
  );
});
