// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

type ImportEvent = { type: string; step?: string; results?: unknown };

const mocks = vi.hoisted(() => ({
  track: vi.fn(),
  generation: 1,
  flagLive: true,
  fileText: vi.fn(() => Promise.resolve('{"user":{}}')),
  getDocument: vi.fn(() => Promise.resolve({ canceled: false, assets: [{ uri: 'file:///export.json', size: 100 }] })),
  stream: vi.fn((_brand: string, _data: unknown, _onEvent: (event: ImportEvent) => void) => Promise.resolve()),
}));

vi.mock('../../analytics', () => ({ track: mocks.track }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('expo-file-system', () => ({
  File: class {
    text() {
      return mocks.fileText();
    }
  },
}));
vi.mock('expo-document-picker', () => ({ getDocumentAsync: mocks.getDocument }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@boardsesh/shared-schema', () => ({
  parseAuroraExportJson: () => ({
    data: { user: {}, climbs: [], ascents: [], attempts: [], circuits: [] },
    preview: { ascents: 1 },
    boardMismatchLayoutName: null,
  }),
}));
vi.mock('../../aurora-credentials', () => ({ streamAuroraImport: mocks.stream }));
vi.mock('../../integrations/board-import-completion', () => ({ invalidateOwnDataAfterImport: vi.fn() }));
vi.mock('../../integrations/import-picker-types', () => ({ getImportPickerTypes: () => ['application/json'] }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => mocks.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === mocks.generation,
}));
vi.mock('../logbook-import-flag', () => ({ isLogbookImportOnboardingLive: () => mocks.flagLive }));
vi.mock('../use-logbook-imports', () => ({ LOGBOOK_IMPORTS_QUERY_KEY: ['logbook-imports'] }));

import { useAuroraFileImport } from '../use-aurora-file-import';

const RESULTS = {
  climbs: { imported: 0 },
  ascents: { imported: 3 },
  attempts: { imported: 0 },
  circuits: { imported: 0 },
};

const fileEvents = () =>
  mocks.track.mock.calls.filter(([name]) => name === 'Logbook File Import').map(([, props]) => props);

async function pickedFile() {
  const hook = renderHook(() => useAuroraFileImport('kilter'));
  act(() => hook.result.current.pickFile());
  await waitFor(() => expect(hook.result.current.phase.kind).toBe('preview'));
  return hook;
}

describe('useAuroraFileImport analytics', () => {
  beforeEach(() => {
    mocks.track.mockReset();
    mocks.generation = 1;
    mocks.flagLive = true;
    mocks.fileText.mockReset().mockResolvedValue('{"user":{}}');
    mocks.stream.mockReset().mockResolvedValue(undefined);
  });

  it('sends started on Import, then one succeeded', async () => {
    mocks.stream.mockImplementation(async (_brand, _data, onEvent) => {
      onEvent({ type: 'progress', step: 'ascents' });
      onEvent({ type: 'complete', results: { ...RESULTS, partialError: 'chunk 2 failed' } });
    });
    const { result } = await pickedFile();
    expect(fileEvents()).toEqual([]);
    act(() => result.current.confirmImport());
    await waitFor(() => expect(result.current.phase.kind).toBe('complete'));
    expect(fileEvents()).toEqual([
      { boardType: 'kilter', outcome: 'started', stage: null, partial: null },
      { boardType: 'kilter', outcome: 'succeeded', stage: null, partial: true },
    ]);
  });

  it('sends one failed when the stream reports an error and then throws', async () => {
    mocks.stream.mockImplementation(async (_brand, _data, onEvent) => {
      onEvent({ type: 'error' });
      throw new Error('import_failed');
    });
    const { result } = await pickedFile();
    act(() => result.current.confirmImport());
    await waitFor(() => expect(result.current.phase.kind).toBe('error'));
    expect(fileEvents().map((props) => [props.outcome, props.stage])).toEqual([
      ['started', null],
      ['failed', 'import'],
    ]);
  });

  // The stream's ending, held until the test lets it land.
  function deferredStream(): () => void {
    let finish: () => void = () => {};
    mocks.stream.mockImplementation(
      (_brand, _data, onEvent) =>
        new Promise<void>((resolve) => {
          finish = () => {
            onEvent({ type: 'complete', results: RESULTS });
            resolve();
          };
        }),
    );
    return () => finish();
  }

  it('still ends the import it started after the climber leaves the page, same account', async () => {
    const finish = deferredStream();
    const { result, unmount } = await pickedFile();
    act(() => result.current.confirmImport());
    unmount();
    await act(async () => finish());
    expect(fileEvents().map((props) => [props.outcome, props.partial])).toEqual([
      ['started', null],
      ['succeeded', false],
    ]);
  });

  it('sends no ending once another account has signed in', async () => {
    const finish = deferredStream();
    const { result, unmount } = await pickedFile();
    act(() => result.current.confirmImport());
    unmount();
    // A signs out and B signs in: two new credential generations.
    mocks.generation += 2;
    await act(async () => finish());
    expect(fileEvents().map((props) => props.outcome)).toEqual(['started']);
  });

  it('sends no ending once the flag was switched off before it finished', async () => {
    const finish = deferredStream();
    const { result } = await pickedFile();
    act(() => result.current.confirmImport());
    mocks.flagLive = false;
    await act(async () => finish());
    expect(fileEvents().map((props) => props.outcome)).toEqual(['started']);
  });

  it('sends no failed ending under another account either', async () => {
    mocks.stream.mockImplementation(async () => {
      mocks.generation += 1;
      throw new Error('import_failed');
    });
    const { result } = await pickedFile();
    act(() => result.current.confirmImport());
    await waitFor(() => expect(result.current.phase.kind).toBe('error'));
    expect(fileEvents().map((props) => props.outcome)).toEqual(['started']);
  });

  it('sends failed at the file stage for a file it cannot read, with no started', async () => {
    mocks.fileText.mockResolvedValue('not json');
    const { result } = renderHook(() => useAuroraFileImport('tension'));
    act(() => result.current.pickFile());
    await waitFor(() => expect(result.current.phase.kind).toBe('error'));
    expect(fileEvents()).toEqual([{ boardType: 'tension', outcome: 'failed', stage: 'file', partial: null }]);
  });
});
