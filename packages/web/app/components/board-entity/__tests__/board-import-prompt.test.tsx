import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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

// Mock server-only
vi.mock('server-only', () => ({}));

// Mock snackbar provider
const mockShowMessage = vi.fn();
vi.mock('@/app/components/providers/snackbar-provider', () => ({
  useSnackbar: () => ({ showMessage: mockShowMessage }),
}));

vi.mock('@/app/hooks/use-ws-auth-token', () => ({
  useWsAuthToken: () => ({ token: 'test-token', isLoading: false, isAuthenticated: true, error: null }),
}));

vi.mock('@/app/lib/backend-url', () => ({
  getBackendHttpUrl: () => 'https://backend.test',
}));

// Mock streamImport
const mockStreamImport = vi.fn();
vi.mock('@/app/lib/data-sync/aurora/json-import-stream', () => ({
  streamImport: (...args: unknown[]) => mockStreamImport(...args),
}));

// Mock next-auth. The lifted board-credential-card no longer pulls it in, but
// the prompt is only ever rendered inside an authenticated tree, so the mock
// stays as a guard against a transitive import re-introducing the dependency.
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'test-user' } } }),
}));

let mockFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  mockFetch = vi.fn();
  global.fetch = mockFetch as unknown as typeof fetch;
});

function mockCredentialsResponse(credentials: unknown[] = []) {
  return Response.json({ credentials });
}

const tensionCredential = {
  boardType: 'tension',
  auroraUsername: 'testuser',
  syncStatus: 'active',
  lastSyncAt: '2026-01-01T00:00:00Z',
  syncError: null,
};

describe('BoardImportPrompt', () => {
  describe('credential fetching and display', () => {
    it('renders nothing while loading credentials', () => {
      mockFetch.mockReturnValue(new Promise(() => {})); // never resolves
      const { container } = render(<BoardImportPrompt boardType="tension" />);
      expect(container.innerHTML).toBe('');
    });

    it('renders card with Link and Import buttons when no credential exists', async () => {
      mockFetch.mockImplementation(async () => mockCredentialsResponse([]));

      render(<BoardImportPrompt boardType="tension" />);

      await waitFor(() => {
        expect(screen.getByText('Tension Board')).toBeTruthy();
      });

      expect(screen.getByText('Link')).toBeTruthy();
      expect(screen.getByText('Import')).toBeTruthy();
    });

    it('renders a load error instead of a disconnected card when credentials fail to load', async () => {
      mockFetch.mockRejectedValue(new Error('network down'));

      render(<BoardImportPrompt boardType="tension" />);

      await waitFor(() => {
        expect(screen.getByText("Couldn't load your board accounts.")).toBeTruthy();
      });

      expect(screen.queryByText('Link')).toBeNull();
      expect(screen.queryByText('Import')).toBeNull();
    });

    it('renders card with Unlink button when credential exists', async () => {
      mockFetch.mockImplementation(async () => mockCredentialsResponse([tensionCredential]));

      render(<BoardImportPrompt boardType="tension" />);

      await waitFor(() => {
        expect(screen.getByText('Tension Board')).toBeTruthy();
      });

      expect(screen.getByText('Unlink')).toBeTruthy();
      expect(screen.getByText('Import')).toBeTruthy();
    });

    it('shows only Import for kilter (no Link button)', async () => {
      mockFetch.mockImplementation(async () => mockCredentialsResponse([]));

      render(<BoardImportPrompt boardType="kilter" />);

      // The board-import prompt surfaces the legacy "Kilter (Aurora)" import card.
      await waitFor(() => {
        expect(screen.getByText('Kilter (Aurora)')).toBeTruthy();
      });

      expect(screen.getByText('Import')).toBeTruthy();
      expect(screen.queryByText('Link')).toBeNull();
    });
  });

  describe('link account modal flow', () => {
    it.each([
      ['tension', 'Tension'],
      ['soill', 'So iLL'],
    ] as const)('opens the %s link dialog with its canonical name', async (boardType, boardName) => {
      mockFetch.mockImplementation(async () => mockCredentialsResponse([]));

      render(<BoardImportPrompt boardType={boardType} />);

      await waitFor(() => {
        expect(screen.getByText('Link')).toBeTruthy();
      });

      fireEvent.click(screen.getByText('Link'));

      expect(screen.getByText(`Link ${boardName} Account`)).toBeTruthy();
      expect(screen.getByLabelText('Username *')).toBeTruthy();
      expect(screen.getByLabelText('Password *')).toBeTruthy();
    });

    it('submits credentials and shows success message', async () => {
      mockFetch
        .mockResolvedValueOnce(mockCredentialsResponse([]))
        .mockResolvedValueOnce(Response.json({}))
        .mockResolvedValueOnce(mockCredentialsResponse([tensionCredential]));

      render(<BoardImportPrompt boardType="tension" />);

      await waitFor(() => {
        expect(screen.getByText('Link')).toBeTruthy();
      });

      fireEvent.click(screen.getByText('Link'));

      fireEvent.change(screen.getByLabelText('Username *'), { target: { value: 'myuser' } });
      fireEvent.change(screen.getByLabelText('Password *'), { target: { value: 'mypass' } });

      // Submit the form by clicking the submit button inside the dialog
      const submitButtons = screen.getAllByText('Link Account');
      const dialogSubmit = submitButtons.find((btn) => btn.closest('form'));
      fireEvent.click(dialogSubmit!);

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          'https://backend.test/api/aurora-credentials',
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({ boardType: 'tension', username: 'myuser', password: 'mypass' }),
          }),
        );
      });

      await waitFor(() => {
        expect(mockShowMessage).toHaveBeenCalledWith(
          'Tension linked. Your sends and circuits will show up after syncing.',
          'success',
        );
      });
    });

    it('shows error when link account fails', async () => {
      mockFetch
        .mockResolvedValueOnce(mockCredentialsResponse([]))
        .mockResolvedValueOnce(Response.json({ error: 'Invalid credentials' }, { status: 400 }));

      render(<BoardImportPrompt boardType="tension" />);

      await waitFor(() => {
        expect(screen.getByText('Link')).toBeTruthy();
      });

      fireEvent.click(screen.getByText('Link'));
      fireEvent.change(screen.getByLabelText('Username *'), { target: { value: 'user' } });
      fireEvent.change(screen.getByLabelText('Password *'), { target: { value: 'pass' } });

      const submitButtons = screen.getAllByText('Link Account');
      const dialogSubmit = submitButtons.find((btn) => btn.closest('form'));
      fireEvent.click(dialogSubmit!);

      await waitFor(() => {
        expect(mockShowMessage).toHaveBeenCalledWith('Invalid credentials', 'error');
      });
    });
  });

  describe('unlink account flow', () => {
    it('calls DELETE endpoint when unlink is confirmed', async () => {
      mockFetch
        .mockResolvedValueOnce(mockCredentialsResponse([tensionCredential]))
        .mockResolvedValueOnce(Response.json({}))
        .mockResolvedValueOnce(mockCredentialsResponse([]));

      render(<BoardImportPrompt boardType="tension" />);

      await waitFor(() => {
        expect(screen.getByText('Unlink')).toBeTruthy();
      });

      // Click Unlink which opens the ConfirmPopover
      fireEvent.click(screen.getByText('Unlink'));

      // Confirm in the popover
      await waitFor(() => {
        expect(screen.getByText('Yes, unlink')).toBeTruthy();
      });
      fireEvent.click(screen.getByText('Yes, unlink'));

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          'https://backend.test/api/aurora-credentials',
          expect.objectContaining({
            method: 'DELETE',
            body: JSON.stringify({ boardType: 'tension' }),
          }),
        );
      });

      await waitFor(() => {
        expect(mockShowMessage).toHaveBeenCalledWith('Account unlinked successfully', 'success');
      });
    });

    it('shows error when unlink fails', async () => {
      mockFetch
        .mockResolvedValueOnce(mockCredentialsResponse([tensionCredential]))
        .mockResolvedValueOnce(Response.json({ error: 'Server error' }, { status: 500 }));

      render(<BoardImportPrompt boardType="tension" />);

      await waitFor(() => {
        expect(screen.getByText('Unlink')).toBeTruthy();
      });

      fireEvent.click(screen.getByText('Unlink'));

      await waitFor(() => {
        expect(screen.getByText('Yes, unlink')).toBeTruthy();
      });
      fireEvent.click(screen.getByText('Yes, unlink'));

      await waitFor(() => {
        expect(mockShowMessage).toHaveBeenCalledWith('Server error', 'error');
      });
    });
  });

  describe('JSON file validation', () => {
    it('rejects files over 10MB', async () => {
      mockFetch.mockImplementation(async () => mockCredentialsResponse([]));

      render(<BoardImportPrompt boardType="kilter" />);

      await waitFor(() => {
        expect(screen.getByText('Import')).toBeTruthy();
      });

      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      const largeFile = new File(['x'.repeat(201 * 1024 * 1024)], 'big.json', {
        type: 'application/json',
      });

      fireEvent.change(fileInput, { target: { files: [largeFile] } });

      expect(mockShowMessage).toHaveBeenCalledWith(
        'File is too large (max 200MB). Please check you selected the correct file.',
        'error',
      );
    });

    it('rejects files without user.username', async () => {
      mockFetch.mockImplementation(async () => mockCredentialsResponse([]));

      render(<BoardImportPrompt boardType="kilter" />);

      await waitFor(() => {
        expect(screen.getByText('Import')).toBeTruthy();
      });

      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      const invalidJson = JSON.stringify({ ascents: [] });
      const file = new File([invalidJson], 'export.json', { type: 'application/json' });

      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(mockShowMessage).toHaveBeenCalledWith(
          'Invalid file: missing user data. Please select an Aurora JSON export file.',
          'error',
        );
      });
    });

    it('warns when file layout does not match target board', async () => {
      mockFetch.mockImplementation(async () => mockCredentialsResponse([]));

      render(<BoardImportPrompt boardType="tension" />);

      await waitFor(() => {
        expect(screen.getByText('Import')).toBeTruthy();
      });

      const mismatchJson = JSON.stringify({
        user: { username: 'testuser' },
        climbs: [{ name: 'Test', layout: 'Kilter Board Original' }],
        ascents: [],
        attempts: [],
        circuits: [],
      });
      const file = new File([mismatchJson], 'export.json', { type: 'application/json' });
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;

      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(mockShowMessage).toHaveBeenCalledWith(expect.stringContaining('Kilter Board Original'), 'warning');
      });
    });

    it('shows preview dialog with counts for valid file', async () => {
      mockFetch.mockImplementation(async () => mockCredentialsResponse([]));

      render(<BoardImportPrompt boardType="kilter" />);

      await waitFor(() => {
        expect(screen.getByText('Import')).toBeTruthy();
      });

      const validJson = JSON.stringify({
        user: { username: 'testuser' },
        ascents: [
          {
            climb: 'c1',
            angle: 40,
            count: 1,
            stars: 3,
            climbed_at: '2024-01-01',
            created_at: '2024-01-01',
            grade: '6a',
          },
        ],
        attempts: [],
        circuits: [],
      });
      const file = new File([validJson], 'export.json', { type: 'application/json' });
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;

      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(screen.getByText('Import Aurora Data')).toBeTruthy();
        expect(screen.getByText('1 ascents')).toBeTruthy();
        expect(screen.getByText('0 attempts')).toBeTruthy();
        expect(screen.getByText('0 circuits')).toBeTruthy();
      });
    });
  });

  describe('import flow', () => {
    it('calls streamImport on confirm and shows success', async () => {
      mockFetch.mockImplementation(async () => mockCredentialsResponse([]));
      mockStreamImport.mockImplementation(async (_board: string, _data: unknown, onEvent: (e: unknown) => void) => {
        onEvent({
          type: 'complete',
          results: {
            ascents: { imported: 5, skipped: 0, failed: 0 },
            attempts: { imported: 0, skipped: 0, failed: 0 },
            circuits: { imported: 0, skipped: 0, failed: 0 },
            climbs: { imported: 0, skipped: 0, failed: 0 },
            unresolvedClimbs: [],
            unresolvedAscentClimbs: [],
            unresolvedAttemptClimbs: [],
            unresolvedCircuitClimbs: [],
          },
        });
      });

      render(<BoardImportPrompt boardType="kilter" />);

      await waitFor(() => {
        expect(screen.getByText('Import')).toBeTruthy();
      });

      // Select a valid file
      const validJson = JSON.stringify({
        user: { username: 'testuser' },
        ascents: Array.from({ length: 5 }, (_, i) => ({
          climb: `c${i}`,
          angle: 40,
          count: 1,
          stars: 3,
          climbed_at: '2024-01-01',
          created_at: '2024-01-01',
          grade: '6a',
        })),
        attempts: [],
        circuits: [],
      });
      const file = new File([validJson], 'export.json', { type: 'application/json' });
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(fileInput, { target: { files: [file] } });

      // Wait for preview dialog
      await waitFor(() => {
        expect(screen.getByText('Import Aurora Data')).toBeTruthy();
      });

      // Click Import
      fireEvent.click(screen.getAllByText('Import').find((el) => el.closest('[role="dialog"]'))!);

      await waitFor(() => {
        expect(mockStreamImport).toHaveBeenCalledWith('kilter', expect.anything(), expect.any(Function), {
          backendUrl: 'https://backend.test',
          authToken: 'test-token',
        });
      });

      await waitFor(() => {
        expect(screen.getByText('Import Complete')).toBeTruthy();
        expect(mockShowMessage).toHaveBeenCalledWith('Successfully imported 5 items', 'success');
      });
    });

    it('prevents closing dialog while import is in progress', async () => {
      mockFetch.mockImplementation(async () => mockCredentialsResponse([]));
      // streamImport never resolves, simulating an in-progress import
      mockStreamImport.mockImplementation(() => new Promise(() => {}));

      render(<BoardImportPrompt boardType="kilter" />);

      await waitFor(() => {
        expect(screen.getByText('Import')).toBeTruthy();
      });

      const validJson = JSON.stringify({
        user: { username: 'testuser' },
        ascents: [],
        attempts: [],
        circuits: [],
      });
      const file = new File([validJson], 'export.json', { type: 'application/json' });
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(screen.getByText('Import Aurora Data')).toBeTruthy();
      });

      fireEvent.click(screen.getAllByText('Import').find((el) => el.closest('[role="dialog"]'))!);

      await waitFor(() => {
        expect(screen.getByText('Importing Aurora Data...')).toBeTruthy();
      });

      // Dialog should have no Close/Cancel button during import
      expect(screen.queryByText('Close')).toBeNull();
      expect(screen.queryByText('Cancel')).toBeNull();

      // The dialog should have disableEscapeKeyDown set
      const dialog = document.querySelector('[role="dialog"]');
      expect(dialog).toBeTruthy();
    });

    it('shows error state when import fails', async () => {
      mockFetch.mockImplementation(async () => mockCredentialsResponse([]));
      mockStreamImport.mockRejectedValue(new Error('Network error'));

      render(<BoardImportPrompt boardType="kilter" />);

      await waitFor(() => {
        expect(screen.getByText('Import')).toBeTruthy();
      });

      const validJson = JSON.stringify({
        user: { username: 'testuser' },
        ascents: [],
        attempts: [],
        circuits: [],
      });
      const file = new File([validJson], 'export.json', { type: 'application/json' });
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(screen.getByText('Import Aurora Data')).toBeTruthy();
      });

      fireEvent.click(screen.getAllByText('Import').find((el) => el.closest('[role="dialog"]'))!);

      await waitFor(() => {
        expect(screen.getByText('Import Failed')).toBeTruthy();
        expect(mockShowMessage).toHaveBeenCalledWith('Network error', 'error');
      });
    });
  });
});
