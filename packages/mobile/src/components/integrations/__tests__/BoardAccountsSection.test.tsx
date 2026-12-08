// @vitest-environment jsdom
vi.mock('../../AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, fireEvent, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { ImportProgressEvent, ImportResult } from '@boardsesh/shared-schema';
import {
  AMBIGUOUS_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR,
  DUPLICATE_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR,
  FOREIGN_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR,
  FOREIGN_BOARD_ACCOUNT_LOGBOOK_SYNC_ERROR,
} from '@boardsesh/shared-schema/sync-error-codes';
import {
  BoardAccountError,
  type AuroraCredentialStatus,
  type AuroraCredentialsResponse,
} from '../../../lib/aurora-credentials';

// --- Hoisted mock state, mutated per-test before render ---
const mocks = vi.hoisted(() => ({
  saveAurora: vi.fn(),
  saveKilterViaPassword: vi.fn(() => Promise.resolve()),
  deleteAurora: vi.fn(),
  streamImport: vi.fn(),
  streamMoonBoardImport: vi.fn(),
  parseMoonBoardCsv: vi.fn(),
  pickDocument: vi.fn(),
  fileText: vi.fn(),
  parseAurora: vi.fn(),
  autoShowModal: true,
  modalOnShow: undefined as (() => void) | undefined,
  platform: { OS: 'ios' } as { OS: string },
  showToast: vi.fn(),
  openURL: vi.fn((_url: string) => Promise.resolve()),
  setClipboard: vi.fn((_text: string) => Promise.resolve()),
  confirm: vi.fn(() => Promise.resolve(true)),
  invalidate: vi.fn(() => Promise.resolve()),
  refetch: vi.fn(() => Promise.resolve()),
  flags: {} as Record<string, boolean | undefined>,
  moonboardImportStatus: undefined as
    | { linked: boolean; importOpen: boolean; import: { status: string } | null }
    | undefined,
  credentials: [] as AuroraCredentialStatus[],
  auroraBoards: ['kilter', 'tension'],
  linkStarted: vi.fn(),
  linkSucceeded: vi.fn(),
  linkFailed: vi.fn(),
  requestSync: vi.fn((_document: unknown, _variables: unknown) =>
    Promise.resolve({ requestProviderSync: { runId: 'run-1', status: 'queued', coalesced: false } }),
  ),
}));

vi.mock('../../../lib/graphql/client', () => ({
  getHttpClient: () => ({ request: mocks.requestSync }),
}));

vi.mock('../../../lib/integrations/board-link-analytics', () => ({
  trackLinkStarted: mocks.linkStarted,
  trackLinkSucceeded: mocks.linkSucceeded,
  trackLinkFailed: mocks.linkFailed,
}));

vi.mock('expo-web-browser', () => ({ openAuthSessionAsync: vi.fn() }));
vi.mock('../../../lib/auth-interceptor', () => ({ authenticatedFetch: vi.fn() }));
vi.mock('../../../lib/env', () => ({ BACKEND_URL: 'https://backend.test' }));

vi.mock('../../../lib/aurora-credentials', async (importOriginal) => {
  const { BoardAccountError } = await importOriginal<typeof import('../../../lib/aurora-credentials')>();
  return {
    BoardAccountError,
    getAuroraCredentials: () => Promise.resolve({ credentials: [] }),
    getAuroraUnsyncedCounts: () => Promise.resolve({}),
    saveAuroraCredential: mocks.saveAurora,
    saveKilterCredentialViaPassword: mocks.saveKilterViaPassword,
    deleteAuroraCredential: mocks.deleteAurora,
    streamAuroraImport: mocks.streamImport,
    streamMoonBoardImport: mocks.streamMoonBoardImport,
  };
});

vi.mock('@boardsesh/shared-schema', () => ({
  AURORA_BOARDS: mocks.auroraBoards,
  parseAuroraExportJson: mocks.parseAurora,
  decodeMoonBoardExportBytes: (bytes: Uint8Array) => new TextDecoder().decode(bytes),
  parseMoonBoardExportCsv: mocks.parseMoonBoardCsv,
}));

type MutationOptions = {
  mutationFn: (vars: unknown) => unknown;
  onSuccess?: (result: unknown, vars: unknown) => unknown;
  onError?: (error: unknown, variables: unknown) => unknown;
  onSettled?: (result: unknown, error: unknown, variables: unknown) => unknown;
};

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate }),
  useQuery: (opts: { queryKey: readonly unknown[] }) => {
    const isCredentials = opts.queryKey[0] === 'auroraCredentials' && opts.queryKey[1] !== 'unsynced';
    return {
      data: isCredentials ? ({ credentials: mocks.credentials } as AuroraCredentialsResponse) : {},
      isPending: false,
      isError: false,
      isSuccess: true,
      isFetching: false,
      refetch: mocks.refetch,
    };
  },
  useMutation: (opts: MutationOptions) => ({
    mutate: (vars: unknown) => {
      // Like TanStack: hook-level callbacks run for every call, onSettled last.
      void Promise.resolve(opts.mutationFn(vars)).then(
        async (result) => {
          await opts.onSuccess?.(result, vars);
          await opts.onSettled?.(result, null, vars);
        },
        async (error) => {
          await opts.onError?.(error, vars);
          await opts.onSettled?.(undefined, error, vars);
        },
      );
    },
    isPending: false,
    variables: undefined,
  }),
}));

type RNProps = { children?: ReactNode; visible?: boolean; onShow?: () => void };
vi.mock('react-native', async () => {
  const { useEffect } = await import('react');
  return {
    View: ({ children }: RNProps) => createElement('div', {}, children),
    ScrollView: ({ children }: RNProps) => createElement('div', {}, children),
    KeyboardAvoidingView: ({ children }: RNProps) => createElement('div', {}, children),
    Modal: ({ visible, children, onShow }: RNProps) => {
      if (onShow) mocks.modalOnShow = onShow;
      useEffect(() => {
        if (visible && mocks.autoShowModal) onShow?.();
      }, [visible, onShow]);
      return visible ? createElement('div', { 'data-modal': 'true' }, children) : null;
    },
    ActivityIndicator: () => createElement('div', { 'data-spinner': 'true' }),
    TextInput: ({
      value,
      onChangeText,
      placeholder,
    }: {
      value?: string;
      onChangeText?: (next: string) => void;
      placeholder?: string;
    }) =>
      createElement('input', {
        value: value ?? '',
        'data-input': placeholder,
        onChange: (event: { target: { value: string } }) => onChangeText?.(event.target.value),
      }),
    StyleSheet: {
      flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
      create: (styles: Record<string, unknown>) => styles,
      hairlineWidth: 1,
    },
    Platform: mocks.platform,
    Linking: { openURL: mocks.openURL },
  };
});

vi.mock('expo-document-picker', () => ({ getDocumentAsync: mocks.pickDocument }));
vi.mock('expo-file-system', () => ({
  File: class File {
    private readonly uri: string;

    constructor(uri: string) {
      this.uri = uri;
    }

    text() {
      return mocks.fileText(this.uri);
    }

    async bytes() {
      return new TextEncoder().encode(await mocks.fileText(this.uri));
    }
  },
}));
vi.mock('expo-clipboard', () => ({ setStringAsync: mocks.setClipboard }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { name?: string }) => (opts?.name != null ? `${key}:${opts.name}` : key),
  }),
}));

vi.mock('../../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({
    systemColors: {
      secondaryBackground: '#fff',
      secondaryLabel: '#888',
      tertiaryBackground: '#eee',
      fill: '#ddd',
    },
    brandColors: { primary: '#6D28D9', primaryFill: '#eee', onPrimary: '#fff', error: '#C81E1E', warning: '#F59E0B' },
    colorScheme: 'light',
  }),
}));

vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => mocks.confirm }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => mocks.flags[key],
  useMoonBoardLogbookImportEnabled: () => mocks.flags['moonboard-logbook-import'] === true,
}));

vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: true }),
}));

// The card reads the backend's `importOpen` from the same status query the entry uses.
vi.mock('../../../lib/moonboard-import/use-moonboard-import-status', () => ({
  useMoonBoardImportStatus: ({ enabled }: { enabled: boolean }) => ({
    data: enabled ? mocks.moonboardImportStatus : undefined,
  }),
}));

vi.mock('../../../theme/tokens', () => ({
  opacity: { disabled: 0.5 },
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32 },
  borderRadius: { md: 8, lg: 12, full: 999 },
}));
vi.mock('../../../theme/ios-colors', () => ({ iosSystemColors: { white: '#fff' } }));

type TextProps = { children?: ReactNode; variant?: string };
vi.mock('../../StatusPill', () => ({
  StatusPill: ({ label, tone }: { label: string; tone?: string }) =>
    createElement('span', { 'data-tone': tone ?? 'neutral' }, label),
}));
vi.mock('../../Text', () => ({
  Text: ({ children, variant }: TextProps) => createElement('span', { 'data-text-variant': variant }, children),
}));
vi.mock('../../Icon', () => ({ Icon: () => createElement('span', { 'data-icon': 'true' }) }));
vi.mock('../../SectionHeader', () => ({
  SectionHeader: () => createElement('div', { 'data-section-header': 'true' }),
}));

type ButtonProps = { title: string; onPress?: () => void; disabled?: boolean };
vi.mock('../../Button', () => ({
  Button: ({ title, onPress, disabled }: ButtonProps) =>
    createElement('button', { 'data-button': title, disabled: !!disabled, onClick: onPress }),
}));

// The entry has its own status query and route; here it only has to be there or not.
vi.mock('../MoonBoardLogbookImportEntry', () => ({
  MoonBoardLogbookImportEntry: () => createElement('div', { 'data-moonboard-logbook-import-entry': 'true' }),
}));

import { BoardAccountsSection } from '../BoardAccountsSection';
import { LinkBoardAccountModal } from '../LinkBoardAccountModal';

const button = (root: HTMLElement, title: string) =>
  root.querySelector(`[data-button="${title}"]`) as HTMLButtonElement | null;

const input = (root: HTMLElement, placeholder: string) =>
  root.querySelector(`[data-input="${placeholder}"]`) as HTMLInputElement | null;

beforeEach(() => {
  mocks.auroraBoards.splice(0, mocks.auroraBoards.length, 'kilter', 'tension');
  mocks.platform.OS = 'ios';
  mocks.autoShowModal = true;
  mocks.modalOnShow = undefined;
  mocks.parseAurora.mockReset().mockReturnValue({
    data: { user: { username: 'aurora' }, ascents: [], attempts: [], circuits: [], climbs: [] },
    preview: { username: 'aurora', ascents: 3, attempts: 2, circuits: 1, climbs: 0 },
  });
});

describe('BoardAccountsSection — board cards', () => {
  beforeEach(() => {
    mocks.saveAurora.mockReset();
    mocks.saveKilterViaPassword.mockReset().mockResolvedValue(undefined);
    mocks.showToast.mockReset();
    mocks.invalidate.mockClear();
    mocks.flags = {};
    mocks.credentials = [];
  });

  it('renders the So iLL card heading with its canonical brand name', () => {
    mocks.auroraBoards.push('soill');
    const { getByText } = render(<BoardAccountsSection />);
    expect(getByText('So iLL', { selector: '[data-text-variant="headline"]' })).toBeTruthy();
  });

  it('shows the Kilter (new) sign-in card when the flag is on', () => {
    mocks.flags = { 'kilter-oauth-linking': true };
    const { container } = render(<BoardAccountsSection />);
    expect(button(container, 'aurora.card.kilterSignIn')).not.toBeNull();
    const notConnected = [...container.querySelectorAll('span[data-tone]')].find(
      (node) => node.textContent === 'aurora.mobile.notConnected',
    );
    expect(notConnected?.getAttribute('data-tone') ?? 'neutral').toBe('neutral');
  });

  it('hides the Kilter (new) card when the flag is off and nothing is linked', () => {
    mocks.flags = { 'kilter-oauth-linking': false };
    const { container } = render(<BoardAccountsSection />);
    expect(button(container, 'aurora.card.kilterSignIn')).toBeNull();
    // The legacy Kilter (Aurora) import path is still offered.
    expect(button(container, 'aurora.card.requestData')).not.toBeNull();
  });

  it('keeps the Kilter (new) card when the flag is off but an account is already linked', () => {
    // The core UX promise: a linked Kilter account stays manageable even after
    // the flag is switched off (showKilterNew = flag || hasKilterCredential).
    mocks.flags = { 'kilter-oauth-linking': false };
    mocks.credentials = [
      {
        boardType: 'kilter',
        auroraUsername: 'kilteruser',
        auroraUserId: null,
        lastSyncAt: null,
        syncStatus: 'synced',
        syncError: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const { container } = render(<BoardAccountsSection />);
    // The connected card (Unlink) shows; the sign-in button does not.
    expect(button(container, 'aurora.card.unlink')).not.toBeNull();
    expect(button(container, 'aurora.card.kilterSignIn')).toBeNull();
    const connectedPill = [...container.querySelectorAll('span[data-tone]')].find(
      (node) => node.textContent === 'aurora.status.connected',
    );
    expect(connectedPill?.getAttribute('data-tone')).toBe('positive');
  });

  it('links Kilter via the password grant when the sign-in form is submitted', async () => {
    mocks.flags = { 'kilter-oauth-linking': true };
    const { container } = render(<BoardAccountsSection />);

    fireEvent.click(button(container, 'aurora.card.kilterSignIn')!);

    fireEvent.change(input(container, 'aurora.kilterLinkDialog.emailPlaceholder')!, {
      target: { value: 'climber' },
    });
    fireEvent.change(input(container, 'aurora.linkDialog.passwordPlaceholder')!, {
      target: { value: 'secret' },
    });

    fireEvent.click(button(container, 'aurora.linkDialog.submit')!);

    await waitFor(() => {
      expect(mocks.saveKilterViaPassword).toHaveBeenCalledWith({ username: 'climber', password: 'secret' });
    });
    expect(mocks.saveAurora).not.toHaveBeenCalled();
  });

  it('reports invalid Kilter credentials as an email problem, not a username one', async () => {
    mocks.flags = { 'kilter-oauth-linking': true };
    mocks.saveKilterViaPassword.mockRejectedValue(new BoardAccountError('invalid_credentials'));
    const { container } = render(<BoardAccountsSection />);

    fireEvent.click(button(container, 'aurora.card.kilterSignIn')!);
    fireEvent.change(input(container, 'aurora.kilterLinkDialog.emailPlaceholder')!, {
      target: { value: 'climber@example.com' },
    });
    fireEvent.change(input(container, 'aurora.linkDialog.passwordPlaceholder')!, {
      target: { value: 'wrong' },
    });
    fireEvent.click(button(container, 'aurora.linkDialog.submit')!);

    await waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith('aurora.mobile.invalidCredentialsKilter', 'error');
    });
    expect(mocks.showToast).not.toHaveBeenCalledWith('aurora.mobile.invalidCredentials', 'error');
  });
});

describe('BoardAccountsSection — link funnel', () => {
  beforeEach(() => {
    mocks.saveAurora.mockReset().mockResolvedValue(null);
    mocks.showToast.mockReset();
    mocks.invalidate.mockClear();
    mocks.linkStarted.mockReset();
    mocks.linkSucceeded.mockReset();
    mocks.linkFailed.mockReset();
    mocks.flags = {};
    mocks.credentials = [];
  });

  const submitTensionLink = (container: HTMLElement) => {
    fireEvent.click(button(container, 'aurora.card.link')!);
    fireEvent.change(input(container, 'aurora.linkDialog.usernamePlaceholder')!, {
      target: { value: 'climber' },
    });
    fireEvent.change(input(container, 'aurora.linkDialog.passwordPlaceholder')!, {
      target: { value: 'secret' },
    });
    fireEvent.click(button(container, 'aurora.linkDialog.submit')!);
  };

  it('reports a start and a success, tagged with the board and the surface', async () => {
    const { container } = render(<BoardAccountsSection />);
    submitTensionLink(container);

    await waitFor(() => expect(mocks.linkSucceeded).toHaveBeenCalledTimes(1));
    expect(mocks.linkStarted).toHaveBeenCalledWith({ boardType: 'tension', source: 'integrations' });
    expect(mocks.linkSucceeded).toHaveBeenCalledWith({ boardType: 'tension', source: 'integrations' });
    expect(mocks.linkFailed).not.toHaveBeenCalled();
  });

  it('reports a failure with its reason, on the board the attempt was for', async () => {
    mocks.saveAurora.mockRejectedValue(new Error('offline'));
    const { container } = render(<BoardAccountsSection />);
    submitTensionLink(container);

    await waitFor(() => expect(mocks.linkFailed).toHaveBeenCalledTimes(1));
    expect(mocks.linkFailed).toHaveBeenCalledWith({ boardType: 'tension', source: 'integrations' }, 'request_failed');
    expect(mocks.linkStarted).toHaveBeenCalledTimes(1);
    expect(mocks.linkSucceeded).not.toHaveBeenCalled();
  });

  it.each(['invalid_credentials', 'account_already_linked'] as const)(
    'reports the server %s error code once without a success',
    async (code) => {
      mocks.saveAurora.mockRejectedValue(new BoardAccountError(code));
      const { container } = render(<BoardAccountsSection />);
      submitTensionLink(container);

      await waitFor(() => expect(mocks.linkFailed).toHaveBeenCalledTimes(1));
      expect(mocks.linkFailed).toHaveBeenCalledWith({ boardType: 'tension', source: 'integrations' }, code);
      expect(mocks.linkStarted).toHaveBeenCalledTimes(1);
      expect(mocks.linkSucceeded).not.toHaveBeenCalled();
    },
  );

  it('does not report a start when the dialog is opened but never submitted', () => {
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.card.link')!);
    expect(mocks.linkStarted).not.toHaveBeenCalled();
  });
});

describe('BoardAccountsSection — MoonBoard card', () => {
  beforeEach(() => {
    mocks.showToast.mockReset();
    mocks.openURL.mockReset().mockResolvedValue(undefined);
    mocks.setClipboard.mockReset().mockResolvedValue(undefined);
    mocks.streamMoonBoardImport.mockReset().mockResolvedValue(undefined);
    mocks.parseMoonBoardCsv.mockReset().mockReturnValue({
      data: { rows: [{ problemId: 123 }] },
      preview: {
        username: 'moonuser',
        rows: 3,
        sends: 1,
        flashes: 1,
        attempts: 2,
        projects: 1,
        fails: 0,
        angles: [25, 40],
      },
    });
    mocks.pickDocument.mockReset().mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file://moonboard.csv', size: 128 }],
    });
    mocks.fileText
      .mockReset()
      .mockResolvedValue('ProblemId,Grade,Tries,Attempts,Rating,Date\n123,6B+,Send,1,3,2026-01-01');
    mocks.confirm.mockReset().mockResolvedValue(true);
    mocks.flags = {};
    mocks.moonboardImportStatus = undefined;
    mocks.credentials = [];
  });

  it('renders the MoonBoard card with import and request-data actions', () => {
    const { container } = render(<BoardAccountsSection />);
    expect(button(container, 'aurora.moonboard.import')).not.toBeNull();
    expect(button(container, 'aurora.moonboard.requestData')).not.toBeNull();
    expect(container.querySelector('[data-moonboard-logbook-import-entry]')).toBeNull();
    expect(container.textContent).toContain('aurora.moonboard.copy');
  });

  it('swaps the Moon Climbing email for the logbook import once the flag is on and the backend is open', () => {
    mocks.flags = { 'moonboard-logbook-import': true };
    mocks.moonboardImportStatus = { linked: false, importOpen: true, import: null };
    const { container } = render(<BoardAccountsSection />);
    expect(container.querySelector('[data-moonboard-logbook-import-entry]')).not.toBeNull();
    expect(button(container, 'aurora.moonboard.requestData')).toBeNull();
    // The CSV import stays: a climber who already has an export can still use it.
    expect(button(container, 'aurora.moonboard.import')).not.toBeNull();
    expect(container.textContent).toContain('aurora.moonboard.logbookImport.card.copy');
    expect(container.textContent).not.toContain('aurora.moonboard.copy');
  });

  it('keeps the email while the backend is closed or its status is not in, even with the flag on', () => {
    mocks.flags = { 'moonboard-logbook-import': true };
    for (const status of [undefined, { linked: false, importOpen: false, import: null }]) {
      mocks.moonboardImportStatus = status;
      const { container, unmount } = render(<BoardAccountsSection />);
      expect(button(container, 'aurora.moonboard.requestData')).not.toBeNull();
      expect(container.querySelector('[data-moonboard-logbook-import-entry]')).toBeNull();
      expect(container.textContent).toContain('aurora.moonboard.copy');
      unmount();
    }
  });

  it('lets a linked climber reach their link while the backend is closed, and keeps the email', () => {
    mocks.flags = { 'moonboard-logbook-import': true };
    mocks.moonboardImportStatus = { linked: true, importOpen: false, import: null };
    const { container } = render(<BoardAccountsSection />);
    expect(container.querySelector('[data-moonboard-logbook-import-entry]')).not.toBeNull();
    expect(button(container, 'aurora.moonboard.requestData')).not.toBeNull();
  });

  it('keeps the email while the flag is unresolved or off', () => {
    mocks.moonboardImportStatus = { linked: false, importOpen: true, import: null };
    for (const value of [undefined, false]) {
      mocks.flags = { 'moonboard-logbook-import': value };
      const { container, unmount } = render(<BoardAccountsSection />);
      expect(button(container, 'aurora.moonboard.requestData')).not.toBeNull();
      expect(container.querySelector('[data-moonboard-logbook-import-entry]')).toBeNull();
      unmount();
    }
  });

  it('copies the request body and opens a subject-only MoonBoard email after confirming', async () => {
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.moonboard.requestData')!);
    await waitFor(() => {
      expect(mocks.setClipboard).toHaveBeenCalledWith('aurora.moonboard.email.body');
      expect(mocks.openURL).toHaveBeenCalledTimes(1);
    });
    // The paste instruction is shown in a dialog before the app switches away.
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    const mailto = mocks.openURL.mock.calls[0]?.[0] ?? '';
    expect(mailto).toContain('mailto:moonboardsupport@moonclimbing.com');
    // The long GDPR letter rides the clipboard, so it must not be encoded into
    // the mailto: body (which would blow past client URI limits).
    expect(mailto).not.toContain('body=');
  });

  it('opens a CSV picker and shows the MoonBoard preview from the selected file', async () => {
    const { container } = render(<BoardAccountsSection />);

    fireEvent.click(button(container, 'aurora.moonboard.import')!);

    await waitFor(() => {
      expect(mocks.pickDocument).toHaveBeenCalledWith({
        type: ['text/csv', 'text/plain', 'application/vnd.ms-excel'],
        copyToCacheDirectory: true,
      });
      expect(mocks.fileText).toHaveBeenCalledWith('file://moonboard.csv');
      expect(mocks.parseMoonBoardCsv).toHaveBeenCalledWith(
        'ProblemId,Grade,Tries,Attempts,Rating,Date\n123,6B+,Send,1,3,2026-01-01',
      );
      expect(button(container, 'aurora.import.dialog.confirm')).not.toBeNull();
      expect(container.textContent).toContain('aurora.moonboard.importDialog.flashes');
      expect(container.textContent).toContain('aurora.moonboard.importDialog.angleNote');
    });
  });

  // #5426: Drive and mail label CSVs application/octet-stream, so any MIME
  // list greys a real export out of the Android picker.
  it('opens the Android picker unfiltered so a Drive CSV can be picked', async () => {
    mocks.platform.OS = 'android';
    const { container } = render(<BoardAccountsSection />);

    fireEvent.click(button(container, 'aurora.moonboard.import')!);

    await waitFor(() => {
      expect(mocks.pickDocument).toHaveBeenCalledWith({ type: '*/*', copyToCacheDirectory: true });
    });
  });

  it('says the file is not a MoonBoard logbook when no MoonBoard header is found', async () => {
    mocks.parseMoonBoardCsv.mockImplementation(() => {
      throw new Error('missing_moonboard_log_header');
    });
    const { container } = render(<BoardAccountsSection />);

    fireEvent.click(button(container, 'aurora.moonboard.import')!);

    await waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith('aurora.moonboard.csvImport.notMoonExport', 'error');
    });
    expect(button(container, 'aurora.import.dialog.confirm')).toBeNull();
  });

  it('keeps the row-level parse message for a MoonBoard CSV with a bad row', async () => {
    mocks.parseMoonBoardCsv.mockImplementation(() => {
      throw new Error('missing_grade_line_3');
    });
    const { container } = render(<BoardAccountsSection />);

    fireEvent.click(button(container, 'aurora.moonboard.import')!);

    await waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith('aurora.moonboard.csvImport.parseError', 'error');
    });
  });

  it('copies the letter but leaves email unopened when the dialog is dismissed', async () => {
    mocks.confirm.mockReset().mockResolvedValueOnce(false);
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.moonboard.requestData')!);
    await waitFor(() => {
      expect(mocks.setClipboard).toHaveBeenCalledWith('aurora.moonboard.email.body');
      expect(mocks.confirm).toHaveBeenCalledTimes(1);
    });
    expect(mocks.openURL).not.toHaveBeenCalled();
  });

  it('shows an error toast when the mail draft fails to open after confirming', async () => {
    mocks.openURL.mockReset().mockRejectedValueOnce(new Error('no mail handler'));
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.moonboard.requestData')!);
    await waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith('aurora.mobile.requestDataFailed', 'error');
    });
  });

  it('shows a copy-failed toast and skips the dialog and email when the clipboard write fails', async () => {
    mocks.setClipboard.mockReset().mockRejectedValueOnce(new Error('no clipboard'));
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.moonboard.requestData')!);
    await waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith('aurora.mobile.requestDataCopyFailed', 'error');
    });
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.openURL).not.toHaveBeenCalled();
  });

  it('streams the MoonBoard import after preview confirmation', async () => {
    mocks.streamMoonBoardImport.mockImplementation(
      async (_data: unknown, onEvent: (event: { type: 'complete'; results: unknown }) => void) => {
        onEvent({
          type: 'complete',
          results: {
            ascents: { imported: 1, skipped: 0, failed: 0 },
            attempts: { imported: 2, skipped: 0, failed: 0 },
            unresolvedClimbs: [],
          },
        });
      },
    );
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.moonboard.import')!);
    await waitFor(() => {
      expect(button(container, 'aurora.import.dialog.confirm')).not.toBeNull();
    });

    fireEvent.click(button(container, 'aurora.import.dialog.confirm')!);

    await waitFor(() => {
      expect(mocks.streamMoonBoardImport).toHaveBeenCalledWith({ rows: [{ problemId: 123 }] }, expect.any(Function));
      expect(mocks.showToast).toHaveBeenCalledWith('aurora.moonboard.csvImport.successCount', 'success');
    });
  });

  it('shows the localized failed copy when the MoonBoard import stream rejects', async () => {
    mocks.streamMoonBoardImport.mockRejectedValueOnce(new Error('moonboard_import_failed'));
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.moonboard.import')!);
    await waitFor(() => {
      expect(button(container, 'aurora.import.dialog.confirm')).not.toBeNull();
    });

    fireEvent.click(button(container, 'aurora.import.dialog.confirm')!);

    await waitFor(() => {
      expect(mocks.showToast).toHaveBeenCalledWith('aurora.moonboard.csvImport.failed', 'error');
      expect(container.textContent).toContain('aurora.moonboard.csvImport.failed');
    });
    expect(container.textContent).not.toContain('aurora.moonboard.csvImport.interrupted');
  });

  it('closes the MoonBoard preview dialog via the Cancel button', async () => {
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.moonboard.import')!);
    await waitFor(() => {
      expect(button(container, 'actions.cancel')).not.toBeNull();
    });

    fireEvent.click(button(container, 'actions.cancel')!);
    expect(button(container, 'aurora.import.dialog.confirm')).toBeNull();
  });
});

describe('BoardAccountsSection — Aurora JSON import', () => {
  function deferred<Result>() {
    let resolve!: (result: Result) => void;
    const promise = new Promise<Result>((complete) => {
      resolve = complete;
    });
    return { promise, resolve };
  }

  beforeEach(() => {
    mocks.streamImport.mockReset();
    mocks.invalidate.mockClear();
    mocks.showToast.mockReset();
    mocks.flags = {};
    mocks.credentials = [];
    mocks.pickDocument.mockReset().mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file://export.json', size: 128 }],
    });
    mocks.fileText.mockReset().mockResolvedValue('{"user":{"username":"aurora"}}');
  });

  it('keeps the JSON filter on the iOS picker', async () => {
    const { container } = render(<BoardAccountsSection />);

    fireEvent.click(button(container, 'aurora.card.import')!);

    await waitFor(() => {
      expect(mocks.pickDocument).toHaveBeenCalledWith({ type: ['application/json'], copyToCacheDirectory: true });
    });
  });

  it('opens the Android picker unfiltered so a Drive export can be picked', async () => {
    mocks.platform.OS = 'android';
    const { container } = render(<BoardAccountsSection />);

    fireEvent.click(button(container, 'aurora.card.import')!);

    await waitFor(() => {
      expect(mocks.pickDocument).toHaveBeenCalledWith({ type: '*/*', copyToCacheDirectory: true });
    });
  });

  it('presents the native host before starting Files and keeps it through preview', async () => {
    mocks.autoShowModal = false;
    const selection = deferred<{ canceled: false; assets: { uri: string; size: number }[] }>();
    const fileContents = deferred<string>();
    mocks.pickDocument.mockReturnValue(selection.promise);
    mocks.fileText.mockReturnValue(fileContents.promise);
    const { container } = render(<BoardAccountsSection />);

    fireEvent.click(button(container, 'aurora.card.import')!);
    const host = container.querySelector('[data-modal]');
    expect(host?.textContent).toContain('aurora.mobile.importSelecting');
    expect(mocks.pickDocument).not.toHaveBeenCalled();

    act(() => mocks.modalOnShow?.());
    await waitFor(() => expect(mocks.pickDocument).toHaveBeenCalledTimes(1));
    await act(async () => selection.resolve({ canceled: false, assets: [{ uri: 'file://export.json', size: 128 }] }));
    expect(host?.textContent).toContain('aurora.mobile.importPreparing');
    expect(mocks.streamImport).not.toHaveBeenCalled();

    await act(async () => fileContents.resolve('{"user":{"username":"aurora"}}'));
    expect(container.querySelector('[data-modal]')).toBe(host);
    expect(host?.textContent).toContain('aurora.import.dialog.previewTitle');
    expect(button(container, 'aurora.import.dialog.confirm')).not.toBeNull();
    expect(mocks.streamImport).not.toHaveBeenCalled();
  });

  it('starts the web chooser from the tap without waiting for onShow', async () => {
    mocks.platform.OS = 'web';
    mocks.autoShowModal = false;
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.card.import')!);
    await waitFor(() => expect(mocks.pickDocument).toHaveBeenCalledTimes(1));
    expect(button(container, 'aurora.import.dialog.confirm')).not.toBeNull();
  });

  it('ignores duplicate import taps and repeated onShow callbacks', async () => {
    mocks.autoShowModal = false;
    const selection = deferred<{ canceled: true; assets: null }>();
    mocks.pickDocument.mockReturnValue(selection.promise);
    const { container } = render(<BoardAccountsSection />);
    const importButton = button(container, 'aurora.card.import')!;
    act(() => {
      fireEvent.click(importButton);
      fireEvent.click(importButton);
    });
    act(() => {
      mocks.modalOnShow?.();
      mocks.modalOnShow?.();
    });
    await waitFor(() => expect(mocks.pickDocument).toHaveBeenCalledTimes(1));
    await act(async () => selection.resolve({ canceled: true, assets: null }));
    expect(container.querySelector('[data-modal]')).toBeNull();
    expect(mocks.fileText).not.toHaveBeenCalled();
    expect(mocks.streamImport).not.toHaveBeenCalled();
  });

  it('ignores a file read that finishes after Cancel', async () => {
    const fileContents = deferred<string>();
    mocks.fileText.mockReturnValue(fileContents.promise);
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.card.import')!);
    await waitFor(() => expect(container.textContent).toContain('aurora.mobile.importPreparing'));
    fireEvent.click(button(container, 'actions.cancel')!);
    await act(async () => fileContents.resolve('{"user":{"username":"aurora"}}'));
    expect(container.querySelector('[data-modal]')).toBeNull();
    expect(mocks.parseAurora).not.toHaveBeenCalled();
    expect(mocks.streamImport).not.toHaveBeenCalled();
  });

  it('does not read a late selection after the screen unmounts', async () => {
    const selection = deferred<{ canceled: false; assets: { uri: string; size: number }[] }>();
    mocks.pickDocument.mockReturnValue(selection.promise);
    const { container, unmount } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.card.import')!);
    await waitFor(() => expect(mocks.pickDocument).toHaveBeenCalledTimes(1));
    unmount();
    await act(async () => selection.resolve({ canceled: false, assets: [{ uri: 'file://export.json', size: 128 }] }));
    expect(mocks.fileText).not.toHaveBeenCalled();
  });

  it('shows unreadable-file errors inside the host and retries once on double tap', async () => {
    mocks.fileText.mockRejectedValueOnce(new Error('native read failed'));
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.card.import')!);
    await waitFor(() => expect(container.textContent).toContain('aurora.import.readError'));
    const host = container.querySelector('[data-modal]');
    const retryButton = button(container, 'aurora.mobile.importChooseAnother')!;
    act(() => {
      fireEvent.click(retryButton);
      fireEvent.click(retryButton);
    });
    await waitFor(() => expect(button(container, 'aurora.import.dialog.confirm')).not.toBeNull());
    expect(mocks.pickDocument).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-modal]')).toBe(host);
    expect(container.textContent).not.toContain('native read failed');
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('shows an oversized file error before reading its contents', async () => {
    mocks.pickDocument.mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file://huge.json', size: 201 * 1024 * 1024 }],
    });
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.card.import')!);
    await waitFor(() => expect(container.textContent).toContain('aurora.import.tooLarge'));
    expect(button(container, 'aurora.mobile.importChooseAnother')).not.toBeNull();
    expect(mocks.fileText).not.toHaveBeenCalled();
    expect(mocks.streamImport).not.toHaveBeenCalled();
  });

  it('keeps picker errors visible and lets the climber close them', async () => {
    mocks.pickDocument.mockRejectedValue(new Error('native picker failed'));
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.card.import')!);
    await waitFor(() => expect(container.textContent).toContain('aurora.import.readError'));
    fireEvent.click(button(container, 'actions.close')!);
    expect(container.querySelector('[data-modal]')).toBeNull();
  });

  it('keeps a board mismatch warning beside the preview', async () => {
    mocks.parseAurora.mockReturnValue({
      data: { user: { username: 'aurora' }, ascents: [], attempts: [], circuits: [], climbs: [] },
      preview: { username: 'aurora', ascents: 3, attempts: 2, circuits: 1, climbs: 0 },
      boardMismatchLayoutName: 'Tension Board',
    });
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.card.import')!);
    await waitFor(() => expect(container.textContent).toContain('aurora.mobile.importBoardWarning'));
    expect(button(container, 'aurora.import.dialog.confirm')).not.toBeNull();
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('shows progress and results in the same host after a single confirmation', async () => {
    const finished = deferred<void>();
    let emitEvent!: (event: ImportProgressEvent) => void;
    mocks.streamImport.mockImplementation((_board: unknown, _export: unknown, onEvent: typeof emitEvent) => {
      emitEvent = onEvent;
      return finished.promise;
    });
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.card.import')!);
    await waitFor(() => expect(button(container, 'aurora.import.dialog.confirm')).not.toBeNull());
    const host = container.querySelector('[data-modal]');
    const confirmButton = button(container, 'aurora.import.dialog.confirm')!;
    act(() => {
      fireEvent.click(confirmButton);
      fireEvent.click(confirmButton);
    });
    expect(mocks.streamImport).toHaveBeenCalledTimes(1);
    act(() => emitEvent({ type: 'progress', step: 'ascents', current: 1, total: 3 }));
    expect(host?.textContent).toContain('aurora.import.steps.ascents (1/3)');
    const results: ImportResult = {
      ascents: { imported: 3, skipped: 0, failed: 0 },
      attempts: { imported: 2, skipped: 0, failed: 0 },
      circuits: { imported: 1, skipped: 0, failed: 0 },
      climbs: { imported: 0, skipped: 0, failed: 0 },
      unresolvedClimbs: [],
      unresolvedAscentClimbs: [],
      unresolvedAttemptClimbs: [],
      unresolvedCircuitClimbs: [],
    };
    await act(async () => {
      emitEvent({ type: 'complete', results });
      finished.resolve();
    });
    expect(container.querySelector('[data-modal]')).toBe(host);
    expect(host?.textContent).toContain('aurora.import.dialog.completeTitle');
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: ['auroraCredentials', 'unsynced'] });
    fireEvent.click(button(container, 'actions.done')!);
    expect(container.querySelector('[data-modal]')).toBeNull();
  });

  it('shows interrupted-import recovery when the server request fails', async () => {
    mocks.streamImport.mockRejectedValue(new Error('network lost'));
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.card.import')!);
    await waitFor(() => expect(button(container, 'aurora.import.dialog.confirm')).not.toBeNull());
    fireEvent.click(button(container, 'aurora.import.dialog.confirm')!);
    await waitFor(() => expect(container.textContent).toContain('aurora.mobile.importInterrupted'));
    expect(button(container, 'actions.close')).not.toBeNull();
    expect(button(container, 'aurora.mobile.importChooseAnother')).toBeNull();
  });

  it('says the file is not a JSON export when it is not JSON at all', async () => {
    mocks.platform.OS = 'android';
    mocks.fileText.mockResolvedValue('ProblemId,Grade\n123,6B+');
    const { container } = render(<BoardAccountsSection />);

    fireEvent.click(button(container, 'aurora.card.import')!);

    await waitFor(() => {
      expect(container.textContent).toContain('aurora.mobile.importNotJson');
      expect(button(container, 'aurora.mobile.importChooseAnother')).not.toBeNull();
    });
  });

  it('keeps missing-user validation errors inside the dialog', async () => {
    mocks.parseAurora.mockImplementation(() => {
      throw new Error('missing_user');
    });
    const { container } = render(<BoardAccountsSection />);
    fireEvent.click(button(container, 'aurora.card.import')!);
    await waitFor(() => expect(container.textContent).toContain('aurora.mobile.importMissingUser'));
    expect(button(container, 'aurora.mobile.importChooseAnother')).not.toBeNull();
    expect(mocks.streamImport).not.toHaveBeenCalled();
  });

  it('asks for an Aurora export when the JSON is not one', async () => {
    mocks.fileText.mockResolvedValue('[1, 2, 3]');
    const { container } = render(<BoardAccountsSection />);

    fireEvent.click(button(container, 'aurora.card.import')!);

    await waitFor(() => {
      expect(container.textContent).toContain('aurora.mobile.importMissingUser');
      expect(button(container, 'aurora.mobile.importChooseAnother')).not.toBeNull();
    });
  });
});

describe('BoardAccountsSection — sync_error on a connected board card (#3526)', () => {
  const connectedCredential = (syncError: string | null): AuroraCredentialStatus => ({
    boardType: 'tension',
    auroraUsername: 'climber',
    auroraUserId: 144574,
    lastSyncAt: '2026-07-25T00:00:00.000Z',
    // Actively syncing. The circuits guard refuses the playlist mirror without
    // failing the credential, so `active` + a sync_error is the normal shape.
    syncStatus: 'active',
    syncError,
    createdAt: '2026-01-01T00:00:00.000Z',
  });

  beforeEach(() => {
    mocks.flags = {};
    mocks.credentials = [];
  });

  it('explains a foreign-owned playlist without a bare red Error pill', () => {
    mocks.credentials = [connectedCredential(FOREIGN_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR)];
    const { container } = render(<BoardAccountsSection />);

    expect(container.textContent).toContain('aurora.status.foreignAccountCircuits');
    // The account is healthy and syncing — the generic failure copy would tell
    // this climber their board login is broken, with nothing to act on.
    expect(container.textContent).not.toContain('aurora.status.error');
    // And it never leaks the raw code to the card.
    expect(container.textContent).not.toContain(FOREIGN_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR);
  });

  it('uses distinct copy for an already cross-linked playlist', () => {
    mocks.credentials = [connectedCredential(AMBIGUOUS_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR)];
    const { container } = render(<BoardAccountsSection />);

    expect(container.textContent).toContain('aurora.status.ambiguousAccountCircuits');
    expect(container.textContent).not.toContain('aurora.status.foreignAccountCircuits');
    expect(container.textContent).not.toContain(AMBIGUOUS_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR);
  });

  it('keeps localising the legacy generic code already stored on credentials', () => {
    mocks.credentials = [connectedCredential(DUPLICATE_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR)];
    const { container } = render(<BoardAccountsSection />);

    expect(container.textContent).toContain('aurora.status.duplicateAccountCircuits');
    expect(container.textContent).not.toContain(DUPLICATE_BOARD_ACCOUNT_CIRCUITS_SYNC_ERROR);
  });

  it('tells the climber their sends are on another Boardsesh account (#6687)', () => {
    // Connected over an empty logbook used to be the whole story. A warning,
    // not the red error line: the credential is active and syncing.
    mocks.credentials = [connectedCredential(FOREIGN_BOARD_ACCOUNT_LOGBOOK_SYNC_ERROR)];
    const { container } = render(<BoardAccountsSection />);

    expect(container.textContent).toContain('aurora.status.foreignAccountLogbook');
    expect(container.textContent).not.toContain('aurora.status.error');
    expect(container.textContent).not.toContain('aurora.status.duplicateAccountCircuits');
    expect(container.textContent).not.toContain(FOREIGN_BOARD_ACCOUNT_LOGBOOK_SYNC_ERROR);
  });

  it('still shows the generic error copy for a sync_error it does not recognise', () => {
    // Legacy free-text values are written by other paths; swallowing them would
    // hide a real failure.
    mocks.credentials = [connectedCredential('Refresh token rejected by Keycloak')];
    const { container } = render(<BoardAccountsSection />);

    expect(container.textContent).toContain('aurora.status.error');
    expect(container.textContent).not.toContain('aurora.status.duplicateAccountCircuits');
  });

  it('shows no error affordance at all on a clean credential', () => {
    mocks.credentials = [connectedCredential(null)];
    const { container } = render(<BoardAccountsSection />);

    expect(container.textContent).not.toContain('aurora.status.error');
    expect(container.textContent).not.toContain('aurora.status.duplicateAccountCircuits');
  });
});

describe('BoardAccountsSection — Sync now', () => {
  const tensionCredential = (overrides: Partial<AuroraCredentialStatus> = {}): AuroraCredentialStatus => ({
    boardType: 'tension',
    auroraUsername: 'climber',
    auroraUserId: 144574,
    lastSyncAt: '2026-07-25T00:00:00.000Z',
    syncStatus: 'active',
    syncError: null,
    pendingRunId: null,
    syncAvailable: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  });

  beforeEach(() => {
    mocks.flags = {};
    mocks.credentials = [];
    mocks.showToast.mockReset();
    mocks.invalidate.mockClear();
    mocks.requestSync.mockClear();
  });

  it('asks the backend to sync the board and refreshes the card', async () => {
    mocks.credentials = [tensionCredential()];
    const { container } = render(<BoardAccountsSection />);

    fireEvent.click(button(container, 'aurora.card.syncNow')!);

    await waitFor(() => expect(mocks.requestSync).toHaveBeenCalledTimes(1));
    expect(mocks.requestSync.mock.calls[0][1]).toEqual({ boardType: 'tension' });
    await waitFor(() => expect(mocks.invalidate).toHaveBeenCalled());
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('shows the syncing state while a sync is waiting, and does not offer a second one', () => {
    mocks.credentials = [tensionCredential({ pendingRunId: 'run-1' })];
    const { container } = render(<BoardAccountsSection />);

    expect(container.textContent).toContain('aurora.status.syncingHint');
    expect(container.textContent).toContain('aurora.status.syncing');
    expect(button(container, 'aurora.card.syncNow')?.disabled).toBe(true);
  });

  it('asks the climber to slow down when the backend rate limits the request', async () => {
    mocks.credentials = [tensionCredential()];
    mocks.requestSync.mockRejectedValueOnce({ response: { errors: [{ extensions: { code: 'RATE_LIMITED' } }] } });
    const { container } = render(<BoardAccountsSection />);

    fireEvent.click(button(container, 'aurora.card.syncNow')!);

    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith('aurora.mobile.syncNowRateLimited', 'warning'));
  });

  it('keeps each board disabled until its own request settles, whatever is tapped after', async () => {
    mocks.credentials = [
      tensionCredential(),
      tensionCredential({ boardType: 'kilter', auroraUsername: 'kilter-climber' }),
    ];
    mocks.flags = { 'kilter-oauth-linking': true };
    const settleByBoard = new Map<string, () => void>();
    mocks.requestSync.mockImplementation(
      (_document: unknown, variables: unknown) =>
        new Promise((resolve) => {
          const { boardType } = variables as { boardType: string };
          settleByBoard.set(boardType, () =>
            resolve({ requestProviderSync: { runId: `run-${boardType}`, status: 'queued', coalesced: false } }),
          );
        }),
    );
    const { container } = render(<BoardAccountsSection />);
    const syncButtons = () =>
      Array.from(container.querySelectorAll('[data-button="aurora.card.syncNow"]')) as HTMLButtonElement[];
    expect(syncButtons()).toHaveLength(2);

    fireEvent.click(syncButtons()[0]);
    fireEvent.click(syncButtons()[1]);
    // A second tap on the first board while its request is still out does nothing.
    fireEvent.click(syncButtons()[0]);

    await waitFor(() => expect(mocks.requestSync).toHaveBeenCalledTimes(2));
    expect(syncButtons().map((syncButton) => syncButton.disabled)).toEqual([true, true]);

    await act(async () => {
      settleByBoard.get('kilter')?.();
    });
    // The other board's request is still out, so its button stays disabled.
    const stillDisabled = syncButtons().filter((syncButton) => syncButton.disabled);
    expect(stillDisabled).toHaveLength(1);

    await act(async () => {
      settleByBoard.get('tension')?.();
    });
    await waitFor(() => expect(syncButtons().every((syncButton) => !syncButton.disabled)).toBe(true));
  });

  it('offers no Sync now while the backend does not run it for this board', () => {
    mocks.credentials = [tensionCredential({ syncAvailable: false })];
    const { container } = render(<BoardAccountsSection />);

    expect(button(container, 'aurora.card.syncNow')).toBeNull();
  });

  it('offers no Sync now on an account that has to be reconnected first', () => {
    mocks.credentials = [tensionCredential({ syncStatus: 'expired' })];
    const { container } = render(<BoardAccountsSection />);

    expect(button(container, 'aurora.card.syncNow')).toBeNull();
    expect(button(container, 'aurora.card.reconnect')).not.toBeNull();
  });
});

describe('LinkBoardAccountModal host lifecycle', () => {
  beforeEach(() => {
    mocks.saveAurora.mockReset().mockResolvedValue(undefined);
    mocks.saveKilterViaPassword.mockReset().mockResolvedValue(undefined);
    mocks.invalidate.mockReset().mockResolvedValue(undefined);
    mocks.showToast.mockClear();
    mocks.linkStarted.mockClear();
    mocks.linkSucceeded.mockClear();
    mocks.linkFailed.mockClear();
  });

  it('clears credentials after closing and when changing the selected board', () => {
    const onClose = vi.fn();
    const { container, rerender } = render(
      <LinkBoardAccountModal boardType="tension" source="integrations" onClose={onClose} />,
    );
    fireEvent.change(input(container, 'aurora.linkDialog.usernamePlaceholder')!, { target: { value: 'first-user' } });
    fireEvent.change(input(container, 'aurora.linkDialog.passwordPlaceholder')!, { target: { value: 'first-secret' } });
    fireEvent.click(button(container, 'actions.cancel')!);
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(<LinkBoardAccountModal boardType={null} source="integrations" onClose={onClose} />);
    rerender(<LinkBoardAccountModal boardType="tension" source="integrations" onClose={onClose} />);
    expect(input(container, 'aurora.linkDialog.usernamePlaceholder')?.value).toBe('');
    expect(input(container, 'aurora.linkDialog.passwordPlaceholder')?.value).toBe('');

    fireEvent.change(input(container, 'aurora.linkDialog.usernamePlaceholder')!, { target: { value: 'second-user' } });
    fireEvent.change(input(container, 'aurora.linkDialog.passwordPlaceholder')!, {
      target: { value: 'second-secret' },
    });
    rerender(<LinkBoardAccountModal boardType="kilter" source="integrations" onClose={onClose} />);
    expect(input(container, 'aurora.kilterLinkDialog.emailPlaceholder')?.value).toBe('');
    expect(input(container, 'aurora.linkDialog.passwordPlaceholder')?.value).toBe('');
    expect(mocks.linkStarted).not.toHaveBeenCalled();
    expect(mocks.saveAurora).not.toHaveBeenCalled();
    expect(mocks.saveKilterViaPassword).not.toHaveBeenCalled();
  });

  it('shows the username field for a non-Kilter board, not the Kilter email field', () => {
    const { container } = render(<LinkBoardAccountModal boardType="tension" source="integrations" onClose={vi.fn()} />);
    expect(input(container, 'aurora.linkDialog.usernamePlaceholder')).not.toBeNull();
    expect(input(container, 'aurora.kilterLinkDialog.emailPlaceholder')).toBeNull();
  });

  it('shows the Kilter email field, not the generic username field', () => {
    const { container } = render(<LinkBoardAccountModal boardType="kilter" source="integrations" onClose={vi.fn()} />);
    expect(input(container, 'aurora.kilterLinkDialog.emailPlaceholder')).not.toBeNull();
    expect(input(container, 'aurora.linkDialog.usernamePlaceholder')).toBeNull();
  });

  it('notifies the host after both credential caches refresh with one linked outcome', async () => {
    let releaseInvalidations: () => void = () => {
      throw new Error('Invalidation promise not initialized');
    };
    const invalidations = new Promise<void>((resolve) => {
      releaseInvalidations = resolve;
    });
    mocks.invalidate.mockReturnValue(invalidations);
    const onClose = vi.fn();
    const onLinked = vi.fn();
    const { container } = render(
      <LinkBoardAccountModal boardType="tension" source="onboarding" onClose={onClose} onLinked={onLinked} />,
    );
    fireEvent.change(input(container, 'aurora.linkDialog.usernamePlaceholder')!, { target: { value: '  user  ' } });
    fireEvent.change(input(container, 'aurora.linkDialog.passwordPlaceholder')!, { target: { value: 'secret' } });
    fireEvent.click(button(container, 'aurora.linkDialog.submit')!);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mocks.saveAurora).toHaveBeenCalledWith({ boardType: 'tension', username: 'user', password: 'secret' });
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: ['auroraCredentials'] });
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: ['auroraCredentials', 'unsynced'] });
    expect(onLinked).not.toHaveBeenCalled();
    await act(async () => {
      releaseInvalidations();
      await invalidations;
    });
    expect(onLinked).toHaveBeenCalledExactlyOnceWith('tension');
    expect(mocks.linkStarted).toHaveBeenCalledExactlyOnceWith({ boardType: 'tension', source: 'onboarding' });
    expect(mocks.linkSucceeded).toHaveBeenCalledExactlyOnceWith({ boardType: 'tension', source: 'onboarding' });
    expect(mocks.linkFailed).not.toHaveBeenCalled();
  });
});
