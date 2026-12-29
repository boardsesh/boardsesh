import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { File } from 'expo-file-system';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { boardTypeLabel } from '@boardsesh/board-constants';
import {
  parseAuroraExportJson,
  type AuroraBoardName,
  type AuroraExportPreview,
  type StrippedAuroraExportData,
} from '@boardsesh/shared-schema';
import { streamAuroraImport } from '../aurora-credentials';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import {
  MAX_IMPORT_SIZE_BYTES,
  auroraImportStepLabel,
  getAuroraFileErrorMessage,
  isRecord,
  totalImported,
} from '../integrations/aurora-file-import';
import { AURORA_UNSYNCED_QUERY_KEY } from '../integrations/board-account-query-keys';
import { invalidateOwnDataAfterImport } from '../integrations/board-import-completion';
import { getImportPickerTypes } from '../integrations/import-picker-types';
import {
  trackLogbookFileImportFailed,
  trackLogbookFileImportStarted,
  trackLogbookFileImportSucceeded,
} from './logbook-import-analytics';
import { fileImportTask, type FileImport, type ImportStep } from '../long-tasks/adapters/file-logbook-import';
import { useScreenTask } from '../long-tasks/use-screen-task';
import { isLogbookImportOnboardingLive } from './logbook-import-flag';
import { LOGBOOK_IMPORTS_QUERY_KEY } from './use-logbook-imports';

/** Where bringing one export file in stands. */
export type AuroraFileImportPhase =
  | { kind: 'idle' }
  /** The picker is open or the chosen file is being read. */
  | { kind: 'reading' }
  | { kind: 'preview'; preview: AuroraExportPreview; warning: string | null }
  /** `stepLabel` is the streamed step ("Importing ascents"), null before the first one. */
  | { kind: 'importing'; stepLabel: string | null; step?: ImportStep }
  | { kind: 'complete'; imported: number; partial: boolean }
  /** `wasImporting`: it went wrong on its way in, and not while the file was read. */
  | { kind: 'error'; message: string; wasImporting?: boolean };

const IDLE: AuroraFileImportPhase = { kind: 'idle' };

/** Null while nothing is brought in: choosing and reading a file takes a moment, and waits for the climber. */
function importNow(phase: AuroraFileImportPhase): FileImport['now'] | null {
  switch (phase.kind) {
    case 'importing':
      return { is: 'importing', step: phase.step ?? null };
    case 'complete':
      return { is: 'complete', imported: phase.imported, partial: phase.partial };
    case 'error':
      return phase.wasImporting ? { is: 'failed' } : null;
    default:
      return null;
  }
}

/**
 * Pick an Aurora export file, preview its counts, then stream it in with the
 * real step labels. One picker or import at a time; a session token drops the
 * answers of one the climber has since walked away from.
 */
export function useAuroraFileImport(brand: AuroraBoardName) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<AuroraFileImportPhase>(IDLE);
  const session = useRef<object | null>(null);
  const parsedData = useRef<StrippedAuroraExportData | null>(null);
  // True while the picker is open, a file is read or an import streams.
  const busy = useRef(false);

  // A new brand or a closed page forgets the file.
  useEffect(() => {
    session.current = null;
    parsedData.current = null;
    busy.current = false;
    setPhase(IDLE);
    return () => {
      session.current = null;
      parsedData.current = null;
    };
  }, [brand]);

  const pickFile = useCallback(() => {
    if (busy.current) {
      return;
    }
    busy.current = true;
    const token = {};
    session.current = token;
    parsedData.current = null;
    const current = () => session.current === token;
    setPhase({ kind: 'reading' });
    void (async () => {
      let parsingFile = false;
      try {
        const DocumentPicker = await import('expo-document-picker');
        const document = await DocumentPicker.getDocumentAsync({
          type: getImportPickerTypes('auroraJson', Platform.OS),
          copyToCacheDirectory: true,
        });
        if (!current()) {
          return;
        }
        const asset = document.canceled ? undefined : document.assets[0];
        if (!asset) {
          setPhase(IDLE);
          return;
        }
        if (asset.size != null && asset.size > MAX_IMPORT_SIZE_BYTES) {
          throw new RangeError('too_large');
        }
        const text = await new File(asset.uri).text();
        if (!current()) {
          return;
        }
        parsingFile = true;
        const json = JSON.parse(text) as unknown;
        if (!isRecord(json)) {
          throw new Error('invalid_json');
        }
        const parsed = parseAuroraExportJson(json, brand);
        parsedData.current = parsed.data;
        setPhase({
          kind: 'preview',
          preview: parsed.preview,
          warning: parsed.boardMismatchLayoutName
            ? t('aurora.mobile.importBoardWarning', {
                layoutName: parsed.boardMismatchLayoutName,
                boardName: boardTypeLabel(brand),
              })
            : null,
        });
      } catch (error) {
        if (!current()) {
          return;
        }
        trackLogbookFileImportFailed(brand, 'file');
        const resolveMessage = () => {
          if (error instanceof RangeError) {
            return t('aurora.import.tooLarge');
          }
          return parsingFile ? getAuroraFileErrorMessage(t, error) : t('aurora.import.readError');
        };
        setPhase({ kind: 'error', message: resolveMessage() });
      } finally {
        if (current()) {
          busy.current = false;
        }
      }
    })();
  }, [brand, t]);

  const confirmImport = useCallback(() => {
    const token = session.current;
    const data = parsedData.current;
    if (busy.current || !token || !data) {
      return;
    }
    busy.current = true;
    parsedData.current = null;
    const current = () => session.current === token;
    setPhase({ kind: 'importing', stepLabel: null });
    trackLogbookFileImportStarted(brand);
    // One ending per start, sent even after the climber left the page: the
    // stream runs on, and the server keeps what it copied. Not sent once
    // another account has signed in (it would land on that climber) or the
    // flag has been switched off since.
    const generation = captureAuthCredentialGeneration();
    let ended = false;
    const end = (partial: boolean | null) => {
      if (ended) {
        return;
      }
      ended = true;
      if (!isAuthCredentialGenerationCurrent(generation) || !isLogbookImportOnboardingLive()) {
        return;
      }
      if (partial === null) {
        trackLogbookFileImportFailed(brand, 'import');
      } else {
        trackLogbookFileImportSucceeded(brand, partial);
      }
    };
    void (async () => {
      try {
        await streamAuroraImport(brand, data, (event) => {
          if (event.type === 'complete') {
            end(Boolean(event.results.partialError));
          } else if (event.type !== 'progress') {
            end(null);
          }
          if (!current()) {
            return;
          }
          if (event.type === 'progress') {
            setPhase({ kind: 'importing', stepLabel: auroraImportStepLabel(t, event.step), step: event.step });
            return;
          }
          if (event.type === 'complete') {
            setPhase({
              kind: 'complete',
              imported: totalImported(event.results),
              partial: Boolean(event.results.partialError),
            });
            void queryClient.invalidateQueries({ queryKey: AURORA_UNSYNCED_QUERY_KEY });
            void queryClient.invalidateQueries({ queryKey: LOGBOOK_IMPORTS_QUERY_KEY });
            invalidateOwnDataAfterImport(queryClient);
            return;
          }
          setPhase({ kind: 'error', message: t('aurora.mobile.importFailed'), wasImporting: true });
        });
      } catch {
        end(null);
        if (current()) {
          setPhase({ kind: 'error', message: t('aurora.mobile.importFailed'), wasImporting: true });
        }
      } finally {
        if (current()) {
          busy.current = false;
        }
      }
    })();
  }, [brand, queryClient, t]);

  const now = importNow(phase);
  useScreenTask(now && fileImportTask({ brand, path: '/import-logbook', now }));

  return { phase, pickFile, confirmImport };
}
