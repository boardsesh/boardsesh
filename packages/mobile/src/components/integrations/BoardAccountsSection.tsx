import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { File } from 'expo-file-system';
import * as Clipboard from 'expo-clipboard';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { boardTypeLabel } from '@boardsesh/board-constants';
import { LinkBoardAccountModal, errorMessageFor } from './LinkBoardAccountModal';
import { MoonBoardLogbookImportEntry } from './MoonBoardLogbookImportEntry';
import {
  AURORA_CREDENTIALS_QUERY_KEY,
  AURORA_UNSYNCED_QUERY_KEY,
} from '../../lib/integrations/board-account-query-keys';
import { invalidateOwnDataAfterImport } from '../../lib/integrations/board-import-completion';
import { pendingSyncRefetchInterval } from '../../lib/integrations/use-board-account-credentials';
import { getImportPickerTypes } from '../../lib/integrations/import-picker-types';
import { circuitPlaylistSyncWarningKind } from '@boardsesh/shared-schema/sync-error-codes';
import {
  AURORA_BOARDS,
  parseAuroraExportJson,
  type AuroraBoardName,
  type AuroraExportPreview,
  type ImportProgressEvent,
  type ImportResult,
  type StrippedAuroraExportData,
} from '@boardsesh/shared-schema';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { OfflineState } from '../OfflineState';
import { SectionHeader } from '../SectionHeader';
import { StatusPill } from '../StatusPill';
import { Text } from '../Text';
import { useOfflineQueryState } from '../../hooks/use-offline-query-state';
import { useTheme } from '../../providers/theme-provider';
import { useToast } from '../../providers/toast-provider';
import { useConfirm } from '../../providers/dialog-provider';
import { useFeatureFlag, useMoonBoardLogbookImportEnabled } from '../../providers/feature-flags-provider';
import { useAuth } from '../../providers/auth-provider';
import { useMoonBoardImportStatus } from '../../lib/moonboard-import/use-moonboard-import-status';
import { moonBoardCardMode } from '../../lib/moonboard-import/moonboard-import-flow';
import { getHttpClient } from '../../lib/graphql/client';
import {
  REQUEST_PROVIDER_SYNC,
  type RequestProviderSyncMutationResponse,
  type RequestProviderSyncMutationVariables,
} from '../../lib/graphql/operations';
import { extractGraphqlCode, isGraphqlRateLimitedError } from '../../lib/graphql/extract-error-message';
import { borderRadius, spacing } from '../../theme/tokens';
import {
  deleteAuroraCredential,
  getAuroraCredentials,
  getAuroraUnsyncedCounts,
  streamAuroraImport,
  streamMoonBoardImport,
  type AuroraCredentialStatus,
  type MoonBoardImportProgressEvent,
  type MoonBoardImportResult,
  type StrippedMoonBoardExportData,
  type UnsyncedCounts,
} from '../../lib/aurora-credentials';

type ImportPhase = 'preview' | 'importing' | 'complete' | 'error';
type AuroraImportPhase = ImportPhase | 'selecting' | 'preparing';
type AuroraImportSession = {
  boardType: AuroraBoardName;
  pickerStarted: boolean;
  importStarted: boolean;
  canRetry: boolean;
};
type ImportStep = 'climbs' | 'resolving' | 'dedup' | 'ascents' | 'attempts' | 'circuits';
type MoonBoardExportPreview = {
  username?: string;
  rows: number;
  sends: number;
  flashes: number;
  attempts: number;
  projects: number;
  fails: number;
  angles: number[];
};

// Kilter renders two cards: `kilterAurora` for the legacy Aurora-built app (JSON
// import + data request) and `kilterNew` for the new Kilter Grips account, which
// links via username/password (ROPC). Every other board is a single `aurora` card.
type BoardAccountCardVariant = 'aurora' | 'kilterAurora' | 'kilterNew';

type ImportProgress = {
  step: ImportStep;
  current?: number;
  total?: number;
};

type MoonBoardProgress = {
  step: string;
  message?: string;
  current?: number;
  total?: number;
};

type ParsedMoonBoardExport = {
  data: StrippedMoonBoardExportData;
  preview: MoonBoardExportPreview;
};

type MoonBoardSharedSchemaModule = {
  decodeMoonBoardExportBytes?: (bytes: Uint8Array) => string;
  parseMoonBoardExportCsv?: (csv: string) => unknown | Promise<unknown>;
};

const MAX_IMPORT_SIZE_BYTES = 200 * 1024 * 1024;
const IMPORT_RESULT_LIMIT = 8;

// MoonBoard isn't an Aurora board, so it has no credential/sync flow.
const MOONBOARD_SUPPORT_EMAIL = 'moonboardsupport@moonclimbing.com';

const LINK_SOURCE = 'integrations' as const;

function getCredential(credentials: AuroraCredentialStatus[] | undefined, boardType: AuroraBoardName) {
  return credentials?.find((credential) => credential.boardType === boardType) ?? null;
}

function getUnsyncedCount(counts: UnsyncedCounts | undefined, boardType: AuroraBoardName) {
  return counts?.[boardType] ?? { ascents: 0, climbs: 0 };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readNumber(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
  }
  return undefined;
}

function readString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value;
    }
  }
  return undefined;
}

function readAngles(preview: Record<string, unknown>): number[] {
  const { angles } = preview;
  if (Array.isArray(angles)) {
    const numericAngles = angles.filter(
      (angle): angle is number => typeof angle === 'number' && Number.isFinite(angle),
    );
    if (numericAngles.length > 0) {
      return numericAngles;
    }
  }
  return [readNumber(preview, ['angle', 'boardAngle']) ?? 40];
}

function normalizeMoonBoardParsedExport(parsed: unknown): ParsedMoonBoardExport {
  if (!isRecord(parsed) || !('data' in parsed) || !isRecord(parsed.preview)) {
    throw new Error('moonboard_parser_invalid_result');
  }

  const preview = parsed.preview;
  return {
    data: parsed.data,
    preview: {
      username: readString(preview, ['username', 'userName']),
      rows: readNumber(preview, ['rows', 'rowCount', 'entries', 'totalRows']) ?? 0,
      sends: readNumber(preview, ['sends', 'ascents', 'sendCount']) ?? 0,
      flashes: readNumber(preview, ['flashes', 'flashCount']) ?? 0,
      attempts: readNumber(preview, ['attempts', 'attemptCount']) ?? 0,
      projects: readNumber(preview, ['projects', 'projectCount']) ?? 0,
      fails: readNumber(preview, ['fails', 'failures', 'failCount']) ?? 0,
      angles: readAngles(preview),
    },
  };
}

// Takes raw bytes because Moon's exports are sometimes Windows-1252, which a
// plain UTF-8 read turns into replacement characters ("Bj�rk").
async function parseMoonBoardCsvForImport(bytes: Uint8Array): Promise<ParsedMoonBoardExport> {
  const sharedSchema = (await import('@boardsesh/shared-schema')) as unknown as MoonBoardSharedSchemaModule;
  if (
    typeof sharedSchema.parseMoonBoardExportCsv !== 'function' ||
    typeof sharedSchema.decodeMoonBoardExportBytes !== 'function'
  ) {
    throw new Error('moonboard_parser_unavailable');
  }
  const csv = sharedSchema.decodeMoonBoardExportBytes(bytes);
  return normalizeMoonBoardParsedExport(await sharedSchema.parseMoonBoardExportCsv(csv));
}

// The i18n keys must stay literal in each builder (the linter hard-fails on
// `t(variable)`), so only the mailto string assembly is shared here. The body is
// optional: the MoonBoard GDPR letter is too long to survive URL-encoding into a
// mailto: URI on many clients, so it rides the clipboard instead and only the
// subject goes in the URI.
function dataRequestMailto(recipient: string, subject: string, body?: string): string {
  const query = body
    ? `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
    : `subject=${encodeURIComponent(subject)}`;
  return `mailto:${recipient}?${query}`;
}

function buildKilterDataRequestMailto(t: TFunction<'settings'>): string {
  const name = t('aurora.kilterEmail.namePlaceholder');
  const email = t('aurora.kilterEmail.emailPlaceholder');
  const subject = t('aurora.kilterEmail.subject');
  const body = t('aurora.kilterEmail.body', { name, email });
  return dataRequestMailto('peter@auroraclimbing.com', subject, body);
}

function buildMoonBoardDataRequestMailto(t: TFunction<'settings'>): string {
  const subject = t('aurora.moonboard.email.subject');
  return dataRequestMailto(MOONBOARD_SUPPORT_EMAIL, subject);
}

function totalImported(result: ImportResult): number {
  return result.climbs.imported + result.ascents.imported + result.attempts.imported + result.circuits.imported;
}

function totalMoonBoardImported(result: MoonBoardImportResult): number {
  return result.ascents.imported + result.attempts.imported;
}

function moonBoardUnresolvedClimbs(result: MoonBoardImportResult): string[] {
  return [
    ...new Set([
      ...result.unresolvedClimbs,
      ...(result.unresolvedAscentClimbs ?? []),
      ...(result.unresolvedAttemptClimbs ?? []),
    ]),
  ].sort();
}

function getMoonBoardProgressLabel(t: TFunction<'settings'>, progress: MoonBoardProgress | null): string {
  if (!progress) {
    return t('aurora.moonboard.csvImport.steps.resolving');
  }
  switch (progress.step) {
    case 'ascents':
      return t('aurora.moonboard.csvImport.steps.ascents');
    case 'attempts':
      return t('aurora.moonboard.csvImport.steps.attempts');
    case 'dedup':
      return t('aurora.moonboard.csvImport.steps.dedup');
    case 'resolving':
      return t('aurora.moonboard.csvImport.steps.resolving');
    case 'importing':
      return t('aurora.moonboard.csvImport.steps.importing');
    case 'recomputing':
      return t('aurora.moonboard.csvImport.steps.recomputing');
    default:
      return t('aurora.moonboard.csvImport.steps.importing');
  }
}

const SYNCABLE_SYNC_STATUSES = new Set(['pending', 'active', 'error']);

function requestProviderSync(boardType: AuroraBoardName) {
  return getHttpClient().request<RequestProviderSyncMutationResponse, RequestProviderSyncMutationVariables>(
    REQUEST_PROVIDER_SYNC,
    { boardType },
  );
}

function getSyncNowErrorMessage(t: TFunction<'settings'>, error: unknown): string {
  if (isGraphqlRateLimitedError(error)) {
    return t('aurora.mobile.syncNowRateLimited');
  }
  switch (extractGraphqlCode(error)) {
    case 'PROVIDER_SYNC_UNAVAILABLE':
      return t('aurora.mobile.syncNowUnavailable');
    case 'PROVIDER_NOT_LINKED':
      return t('aurora.mobile.syncNowNotLinked');
    default:
      return t('aurora.mobile.syncNowFailed');
  }
}

// Android's picker shows every file, so these messages are what tells a
// climber they picked the wrong one.
function getAuroraFileErrorMessage(t: TFunction<'settings'>, error: unknown): string {
  // JSON.parse throws a SyntaxError for anything that isn't JSON at all.
  if (error instanceof SyntaxError) {
    return t('aurora.mobile.importNotJson');
  }
  const errorCode = error instanceof Error ? error.message : '';
  if (errorCode === 'missing_user' || errorCode === 'invalid_json') {
    return t('aurora.mobile.importMissingUser');
  }
  return t('aurora.import.parseError');
}

function getMoonBoardFileErrorMessage(t: TFunction<'settings'>, error: unknown): string {
  const errorCode = error instanceof Error ? error.message : '';
  if (errorCode === 'moonboard_parser_unavailable') {
    return t('aurora.moonboard.csvImport.parserUnavailable');
  }
  // No row looked like a MoonBoard log header: not an export at all.
  if (errorCode === 'missing_moonboard_log_header') {
    return t('aurora.moonboard.csvImport.notMoonExport');
  }
  return t('aurora.moonboard.csvImport.parseError');
}

function getMoonBoardImportErrorMessage(t: TFunction<'settings'>, error: unknown): string {
  const resolveErrorCode = () => {
    if (error instanceof Error) {
      return error.message;
    }
    if (typeof error === 'string') {
      return error;
    }
    return '' as const;
  };
  const errorCode = resolveErrorCode();
  if (errorCode === 'moonboard_import_interrupted') {
    return t('aurora.moonboard.csvImport.interrupted');
  }
  return t('aurora.moonboard.csvImport.failed');
}

export function BoardAccountsSection() {
  const { t } = useTranslation('settings');
  const { t: tCommon } = useTranslation('common');
  const { systemColors, brandColors } = useTheme();
  const { showToast } = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();

  const credentialsQuery = useQuery({
    queryKey: AURORA_CREDENTIALS_QUERY_KEY,
    queryFn: getAuroraCredentials,
    refetchInterval: pendingSyncRefetchInterval,
  });
  const unsyncedQuery = useQuery({
    queryKey: AURORA_UNSYNCED_QUERY_KEY,
    queryFn: getAuroraUnsyncedCounts,
    enabled: credentialsQuery.isSuccess,
  });

  const kilterOauthLinkingEnabled = useFeatureFlag('kilter-oauth-linking') === true;

  const [linkBoard, setLinkBoard] = useState<AuroraBoardName | null>(null);
  const [importBoard, setImportBoard] = useState<AuroraBoardName | null>(null);
  const [importPreview, setImportPreview] = useState<AuroraExportPreview | null>(null);
  const [importData, setImportData] = useState<StrippedAuroraExportData | null>(null);
  const [importPhase, setImportPhase] = useState<AuroraImportPhase | null>(null);
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [importFileError, setImportFileError] = useState<string | null>(null);
  const [importWarning, setImportWarning] = useState<string | null>(null);
  const importSession = useRef<AuroraImportSession | null>(null);
  useEffect(
    () => () => {
      importSession.current = null;
    },
    [],
  );

  const deleteCredentialMutation = useMutation({
    mutationFn: deleteAuroraCredential,
    onSuccess: async (result, boardType) => {
      const boardName = boardTypeLabel(boardType);
      if (result.success) {
        showToast(t('aurora.mobile.unlinkSuccess', { boardName }), 'success');
      } else {
        showToast(t('aurora.mobile.unlinkPartial', { boardName }), 'warning');
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: AURORA_CREDENTIALS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: AURORA_UNSYNCED_QUERY_KEY }),
      ]);
    },
    onError: (error) => {
      showToast(errorMessageFor(error, t), 'error');
    },
  });

  // Boards with a Sync now request in flight. Per board, not the mutation's
  // own isPending/variables: one observer only remembers its latest call, so a
  // tap on a second board would re-enable the first and let it be sent again
  // against the shared 5-a-minute limit. A board leaves this set once its
  // request settled and the refetched card carries its pendingRunId.
  // The ref answers "already in flight?" synchronously for a double tap; the
  // state copy re-renders the cards.
  const syncRequestsInFlight = useRef(new Set<AuroraBoardName>());
  const [syncRequests, setSyncRequests] = useState<ReadonlySet<AuroraBoardName>>(() => new Set());
  const syncNowMutation = useMutation({
    mutationFn: requestProviderSync,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: AURORA_CREDENTIALS_QUERY_KEY });
    },
    onError: (error) => {
      showToast(getSyncNowErrorMessage(t, error), isGraphqlRateLimitedError(error) ? 'warning' : 'error');
    },
    // Hook-level, so it runs for every request, not only the latest one.
    onSettled: (_result, _error, boardType) => {
      syncRequestsInFlight.current.delete(boardType);
      setSyncRequests(new Set(syncRequestsInFlight.current));
    },
  });
  const { mutate: requestSync } = syncNowMutation;
  const handleSyncNow = useCallback(
    (boardType: AuroraBoardName) => {
      if (syncRequestsInFlight.current.has(boardType)) {
        return;
      }
      syncRequestsInFlight.current.add(boardType);
      setSyncRequests(new Set(syncRequestsInFlight.current));
      requestSync(boardType);
    },
    [requestSync],
  );

  const stepLabels = useMemo(
    () => ({
      climbs: t('aurora.import.steps.climbs'),
      resolving: t('aurora.import.steps.resolving'),
      dedup: t('aurora.import.steps.dedup'),
      ascents: t('aurora.import.steps.ascents'),
      attempts: t('aurora.import.steps.attempts'),
      circuits: t('aurora.import.steps.circuits'),
    }),
    [t],
  );

  const resetImport = useCallback(() => {
    importSession.current = null;
    setImportFileError(null);
    setImportWarning(null);
    setImportBoard(null);
    setImportPreview(null);
    setImportData(null);
    setImportPhase(null);
    setImportProgress(null);
    setImportResult(null);
  }, []);

  // The dialog owns its form state.
  const handleOpenLink = useCallback((boardType: AuroraBoardName) => {
    setLinkBoard(boardType);
  }, []);

  const handleRequestData = useCallback(() => {
    void Linking.openURL(buildKilterDataRequestMailto(t)).catch(() => {
      showToast(t('aurora.mobile.requestDataFailed'), 'error');
    });
  }, [showToast, t]);

  const handleUnlink = useCallback(
    async (boardType: AuroraBoardName) => {
      const boardName = boardTypeLabel(boardType);
      const confirmed = await confirm({
        title: t('aurora.card.unlinkConfirm.title'),
        message: t('aurora.card.unlinkConfirm.description', { boardName }),
        confirmLabel: t('aurora.card.unlink'),
        cancelLabel: tCommon('actions.cancel'),
        destructive: true,
      });
      if (!confirmed) {
        return;
      }
      deleteCredentialMutation.mutate(boardType);
    },
    [confirm, deleteCredentialMutation, t, tCommon],
  );

  const selectAuroraFile = useCallback(
    (session: AuroraImportSession) => {
      if (importSession.current !== session || session.pickerStarted) {
        return;
      }
      session.pickerStarted = true;
      void (async () => {
        let parsingFile = false;
        try {
          const DocumentPicker = await import('expo-document-picker');
          if (importSession.current !== session) {
            return;
          }
          const document = await DocumentPicker.getDocumentAsync({
            type: getImportPickerTypes('auroraJson', Platform.OS),
            copyToCacheDirectory: true,
          });
          if (importSession.current !== session) {
            return;
          }
          if (document.canceled) {
            resetImport();
            return;
          }

          const asset = document.assets[0];
          if (!asset) {
            throw new Error('missing_file');
          }
          if (asset.size != null && asset.size > MAX_IMPORT_SIZE_BYTES) {
            session.canRetry = true;
            setImportFileError(t('aurora.import.tooLarge'));
            setImportPhase('error');
            return;
          }

          setImportPhase('preparing');
          const text = await new File(asset.uri).text();
          if (importSession.current !== session) {
            return;
          }
          parsingFile = true;
          const parsedJson = JSON.parse(text) as unknown;
          if (!isRecord(parsedJson)) {
            throw new Error('invalid_json');
          }
          const parsed = parseAuroraExportJson(parsedJson, session.boardType);

          setImportWarning(
            parsed.boardMismatchLayoutName
              ? t('aurora.mobile.importBoardWarning', {
                  layoutName: parsed.boardMismatchLayoutName,
                  boardName: boardTypeLabel(session.boardType),
                })
              : null,
          );
          setImportData(parsed.data);
          setImportPreview(parsed.preview);
          setImportPhase('preview');
        } catch (error) {
          if (importSession.current !== session) {
            return;
          }
          session.canRetry = true;
          setImportFileError(parsingFile ? getAuroraFileErrorMessage(t, error) : t('aurora.import.readError'));
          setImportPhase('error');
        }
      })();
    },
    [resetImport, t],
  );

  const handleImportPress = useCallback(
    (boardType: AuroraBoardName) => {
      if (importSession.current) {
        return;
      }
      const session = { boardType, pickerStarted: false, importStarted: false, canRetry: false };
      importSession.current = session;
      setImportBoard(boardType);
      setImportPhase('selecting');
      // Browsers require the file chooser to start from the user's tap. Native
      // waits for onShow, so Files is presented above an already-visible host.
      if (Platform.OS === 'web') {
        selectAuroraFile(session);
      }
    },
    [selectAuroraFile],
  );

  const handleImportShown = useCallback(() => {
    if (importSession.current) {
      selectAuroraFile(importSession.current);
    }
  }, [selectAuroraFile]);

  const handleImportRetry = useCallback(() => {
    const previousSession = importSession.current;
    if (!previousSession?.canRetry) {
      return;
    }
    previousSession.canRetry = false;
    const session = {
      boardType: previousSession.boardType,
      pickerStarted: false,
      importStarted: false,
      canRetry: false,
    };
    importSession.current = session;
    setImportFileError(null);
    setImportWarning(null);
    setImportPhase('selecting');
    // The host is already presented when retry is tapped.
    selectAuroraFile(session);
  }, [selectAuroraFile]);

  const handleImportConfirm = useCallback(() => {
    const session = importSession.current;
    if (!session || session.importStarted || !importBoard || !importData) {
      return;
    }
    session.importStarted = true;

    setImportPhase('importing');
    setImportPreview(null);
    setImportProgress(null);
    setImportResult(null);

    void (async () => {
      try {
        await streamAuroraImport(importBoard, importData, (event: ImportProgressEvent) => {
          if (importSession.current !== session) {
            return;
          }
          if (event.type === 'progress') {
            setImportProgress({
              step: event.step,
              current: 'current' in event ? event.current : undefined,
              total: 'total' in event ? event.total : undefined,
            });
            return;
          }

          if (event.type === 'complete') {
            setImportResult(event.results);
            setImportPhase('complete');
            showToast(
              event.results.partialError
                ? t('aurora.mobile.importPartial')
                : t('aurora.import.successCount', { count: totalImported(event.results) }),
              event.results.partialError ? 'warning' : 'success',
            );
            void queryClient.invalidateQueries({ queryKey: AURORA_UNSYNCED_QUERY_KEY });
            invalidateOwnDataAfterImport(queryClient);
            return;
          }

          setImportPhase('error');
          showToast(t('aurora.mobile.importFailed'), 'error');
        });
      } catch {
        if (importSession.current === session) {
          setImportPhase('error');
        }
      } finally {
        if (importSession.current === session) {
          setImportData(null);
        }
      }
    })();
  }, [importBoard, importData, queryClient, showToast, t]);

  const credentials = credentialsQuery.data?.credentials;
  const hasKilterCredential = getCredential(credentials ?? [], 'kilter') !== null;
  // Show the new Kilter card when the `kilter-oauth-linking` flag is on, or whenever a
  // Kilter account is already linked (so it stays manageable if the flag flips off).
  const showKilterNew = kilterOauthLinkingEnabled || hasKilterCredential;
  const isLoading = credentialsQuery.isPending && !credentials;
  const hasLoadError = credentialsQuery.isError && !credentials;
  // With nothing cached and nothing reachable, `networkMode: 'offlineFirst'`
  // PAUSES this query: `isPending` stays true, so the skeletons above would sit
  // there forever pretending a fetch was on its way. Checked ahead of both
  // branches, and it names which side is down rather than saying "no signal" to
  // someone whose signal is fine.
  const offlineQuery = useOfflineQueryState({
    status: credentialsQuery.status,
    fetchStatus: credentialsQuery.fetchStatus,
    data: credentials,
  });
  // Only the three CONNECTIVITY reasons take the placard. A request that reached
  // a reachable server and failed anyway keeps the compact load-error card below,
  // whose Retry shows its own in-flight spinner — routing that case here too
  // would leave every ordinary failure without one.
  const showOfflinePlacard = offlineQuery.isBlocked && offlineQuery.reason !== null && offlineQuery.reason !== 'error';

  const cardConfigs = AURORA_BOARDS.flatMap<{
    key: string;
    boardType: AuroraBoardName;
    variant: BoardAccountCardVariant;
  }>((boardType) => {
    if (boardType !== 'kilter') {
      return [{ key: boardType, boardType, variant: 'aurora' }];
    }
    const kilterCards: { key: string; boardType: AuroraBoardName; variant: BoardAccountCardVariant }[] = [
      { key: 'kilter-aurora', boardType: 'kilter', variant: 'kilterAurora' },
    ];
    if (showKilterNew) {
      kilterCards.push({ key: 'kilter-new', boardType: 'kilter', variant: 'kilterNew' });
    }
    return kilterCards;
  });

  const renderAuroraAccountStates = () => {
    if (showOfflinePlacard && offlineQuery.reason) {
      return <OfflineState reason={offlineQuery.reason} />;
    }
    if (isLoading) {
      return AURORA_BOARDS.map((boardType, boardIndex) => (
        <BoardAccountSkeletonCard
          key={boardType}
          isLast={boardIndex === AURORA_BOARDS.length - 1}
          systemColors={systemColors}
        />
      ));
    }
    if (hasLoadError) {
      return (
        <BoardAccountsLoadError
          systemColors={systemColors}
          brandColors={brandColors}
          isRetrying={credentialsQuery.isFetching}
          onRetry={() => {
            void credentialsQuery.refetch();
          }}
        />
      );
    }
    return cardConfigs.map((cardConfig, cardIndex) => {
      // The legacy "Kilter (Aurora)" card never owns the linked-account state —
      // that belongs to the new card.
      const credential =
        cardConfig.variant === 'kilterAurora' ? null : getCredential(credentials ?? [], cardConfig.boardType);
      const unsynced = getUnsyncedCount(unsyncedQuery.data, cardConfig.boardType);
      return (
        <BoardAccountCard
          key={cardConfig.key}
          boardType={cardConfig.boardType}
          variant={cardConfig.variant}
          credential={credential}
          unsyncedCounts={unsynced}
          isLast={cardIndex === cardConfigs.length - 1}
          isRemoving={deleteCredentialMutation.isPending && deleteCredentialMutation.variables === cardConfig.boardType}
          isSyncing={Boolean(credential?.pendingRunId) || syncRequests.has(cardConfig.boardType)}
          onSyncNow={() => handleSyncNow(cardConfig.boardType)}
          systemColors={systemColors}
          brandColors={brandColors}
          onImport={() => handleImportPress(cardConfig.boardType)}
          onLink={() => handleOpenLink(cardConfig.boardType)}
          onRequestData={handleRequestData}
          onUnlink={() => handleUnlink(cardConfig.boardType)}
        />
      );
    });
  };
  return (
    <View style={styles.section}>
      <SectionHeader title={t('aurora.title')} />
      <MoonBoardAccountCard />
      {renderAuroraAccountStates()}

      <LinkBoardAccountModal boardType={linkBoard} source={LINK_SOURCE} onClose={() => setLinkBoard(null)} />

      <ImportDialog
        visible={importPhase !== null}
        phase={importPhase}
        fileError={importFileError}
        warning={importWarning}
        onShow={handleImportShown}
        onRetry={handleImportRetry}
        boardName={importBoard ? boardTypeLabel(importBoard) : ''}
        preview={importPreview}
        progress={importProgress}
        progressLabels={stepLabels}
        result={importResult}
        systemColors={systemColors}
        onCancel={resetImport}
        onConfirm={handleImportConfirm}
      />
    </View>
  );
}

// Standalone (no props), so memo skips re-renders when the query/import-state
// heavy BoardAccountsSection parent re-renders.
const MoonBoardAccountCard = memo(function MoonBoardAccountCard() {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  // On, and once the backend says the import is open, the card offers "Bring it
  // all over" in place of "Request your data" (the email to Moon Climbing).
  // Until then it stays as it was, so climbers keep a working way to get their
  // data. A climber who already linked can always reach their link.
  const logbookImportFlagOn = useMoonBoardLogbookImportEnabled();
  const { isAuthenticated } = useAuth();
  const { data: logbookImportStatus } = useMoonBoardImportStatus({
    enabled: logbookImportFlagOn && isAuthenticated,
  });
  const { showEntry: showLogbookImportEntry, replaceEmail: logbookImportReplacesEmail } = moonBoardCardMode(
    logbookImportFlagOn,
    logbookImportStatus,
  );
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [importPreview, setImportPreview] = useState<MoonBoardExportPreview | null>(null);
  const [importData, setImportData] = useState<StrippedMoonBoardExportData | null>(null);
  const [importPhase, setImportPhase] = useState<ImportPhase | null>(null);
  const [importProgress, setImportProgress] = useState<MoonBoardProgress | null>(null);
  const [importResult, setImportResult] = useState<MoonBoardImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const resetImport = useCallback(() => {
    if (importPhase === 'importing') {
      return;
    }
    setImportPreview(null);
    setImportData(null);
    setImportPhase(null);
    setImportProgress(null);
    setImportResult(null);
    setImportError(null);
  }, [importPhase]);

  const handleRequestData = useCallback(() => {
    // The GDPR letter is too long to encode into the mailto: body reliably, so
    // copy it to the clipboard and open a draft with just the subject.
    const openRequest = async () => {
      try {
        await Clipboard.setStringAsync(t('aurora.moonboard.email.body'));
      } catch {
        showToast(t('aurora.mobile.requestDataCopyFailed'), 'error');
        return;
      }
      // Surface the paste instruction in a dialog *before* opening the mail app.
      // A toast would be hidden by the app switch, leaving the user staring at a
      // blank draft (the mailto: has no body) with no prompt to paste.
      const shouldOpenEmail = await confirm({
        title: t('aurora.moonboard.requestDataDialog.title'),
        message: t('aurora.moonboard.requestDataDialog.message'),
        confirmLabel: t('aurora.moonboard.requestDataDialog.confirm'),
        cancelLabel: t('aurora.moonboard.requestDataDialog.cancel'),
      });
      // The letter is on the clipboard either way (the dialog said so), but if
      // the user asked to open their email and no client is installed, say so.
      if (shouldOpenEmail) {
        void Linking.openURL(buildMoonBoardDataRequestMailto(t)).catch(() => {
          showToast(t('aurora.mobile.requestDataFailed'), 'error');
        });
      }
    };
    void openRequest();
  }, [confirm, showToast, t]);

  const handleImportPress = useCallback(() => {
    void (async () => {
      try {
        const DocumentPicker = await import('expo-document-picker');
        const document = await DocumentPicker.getDocumentAsync({
          type: getImportPickerTypes('moonBoardCsv', Platform.OS),
          copyToCacheDirectory: true,
        });
        if (document.canceled) {
          return;
        }

        const asset = document.assets[0];
        if (!asset) {
          return;
        }
        if (asset.size != null && asset.size > MAX_IMPORT_SIZE_BYTES) {
          showToast(t('aurora.import.tooLarge'), 'error');
          return;
        }

        const parsed = await parseMoonBoardCsvForImport(await new File(asset.uri).bytes());
        setImportData(parsed.data);
        setImportPreview(parsed.preview);
        setImportPhase('preview');
        setImportProgress(null);
        setImportResult(null);
        setImportError(null);
      } catch (error) {
        showToast(getMoonBoardFileErrorMessage(t, error), 'error');
        setImportPreview(null);
        setImportData(null);
        setImportPhase(null);
      }
    })();
  }, [showToast, t]);

  const handleImportConfirm = useCallback(() => {
    if (!importData) {
      return;
    }

    setImportPhase('importing');
    setImportProgress(null);
    setImportPreview(null);
    setImportResult(null);
    setImportError(null);

    void (async () => {
      try {
        await streamMoonBoardImport(importData, (event: MoonBoardImportProgressEvent) => {
          if (event.type === 'progress') {
            setImportProgress({
              step: event.step,
              message: 'message' in event ? event.message : undefined,
              current: 'current' in event ? event.current : undefined,
              total: 'total' in event ? event.total : undefined,
            });
            return;
          }

          if (event.type === 'complete') {
            setImportResult(event.results);
            setImportPhase('complete');
            showToast(
              event.results.partialError
                ? t('aurora.moonboard.csvImport.partialWarning')
                : t('aurora.moonboard.csvImport.successCount', { count: totalMoonBoardImported(event.results) }),
              event.results.partialError ? 'warning' : 'success',
            );
            invalidateOwnDataAfterImport(queryClient);
            return;
          }

          const importErrorMessage = getMoonBoardImportErrorMessage(t, event.error);
          setImportError(importErrorMessage);
          setImportPhase('error');
          showToast(importErrorMessage, 'error');
        });
      } catch (error) {
        const importErrorMessage = getMoonBoardImportErrorMessage(t, error);
        setImportError(importErrorMessage);
        setImportPhase('error');
        showToast(importErrorMessage, 'error');
      } finally {
        setImportData(null);
      }
    })();
  }, [importData, queryClient, showToast, t]);

  return (
    <View
      style={[
        styles.card,
        styles.accountCard,
        styles.accountCardSpacing,
        { backgroundColor: systemColors.secondaryGroupedBackground },
      ]}
    >
      <View style={styles.accountHeader}>
        <View>
          <Text variant="headline">{t('aurora.moonboard.title')}</Text>
        </View>
      </View>
      <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.accountCopy}>
        {logbookImportReplacesEmail ? t('aurora.moonboard.logbookImport.card.copy') : t('aurora.moonboard.copy')}
      </Text>
      {showLogbookImportEntry ? <MoonBoardLogbookImportEntry /> : null}
      <View style={styles.actionRow}>
        <Button
          title={t('aurora.moonboard.import')}
          icon="upload"
          variant="outlined"
          size="small"
          loading={importPhase === 'importing'}
          disabled={importPhase === 'importing'}
          onPress={handleImportPress}
        />
        {logbookImportReplacesEmail ? null : (
          <Button
            title={t('aurora.moonboard.requestData')}
            icon="open.external"
            variant="text"
            size="small"
            onPress={handleRequestData}
          />
        )}
      </View>

      <MoonBoardImportDialog
        visible={importPhase !== null}
        phase={importPhase}
        preview={importPreview}
        progress={importProgress}
        result={importResult}
        error={importError}
        systemColors={systemColors}
        onCancel={resetImport}
        onConfirm={handleImportConfirm}
      />
    </View>
  );
});

type MoonBoardImportDialogProps = {
  visible: boolean;
  phase: ImportPhase | null;
  preview: MoonBoardExportPreview | null;
  progress: MoonBoardProgress | null;
  result: MoonBoardImportResult | null;
  error: string | null;
  systemColors: ReturnType<typeof useTheme>['systemColors'];
  onCancel: () => void;
  onConfirm: () => void;
};

function MoonBoardImportDialog({
  visible,
  phase,
  preview,
  progress,
  result,
  error,
  systemColors,
  onCancel,
  onConfirm,
}: MoonBoardImportDialogProps) {
  const { t } = useTranslation('settings');
  const { t: tCommon } = useTranslation('common');
  let title = t('aurora.moonboard.importDialog.errorTitle');
  if (phase === 'preview') {
    title = t('aurora.moonboard.importDialog.previewTitle');
  } else if (phase === 'importing') {
    title = t('aurora.moonboard.importDialog.importingTitle');
  } else if (phase === 'complete') {
    title = t('aurora.moonboard.importDialog.completeTitle');
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={phase === 'importing' ? undefined : onCancel}
    >
      <View style={styles.modalBackdrop}>
        <View style={[styles.modalCard, styles.importModalCard, { backgroundColor: systemColors.secondaryBackground }]}>
          <Text variant="headline" style={styles.modalTitle}>
            {title}
          </Text>

          {phase === 'preview' && preview ? (
            <>
              <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.modalCopy}>
                {preview.username
                  ? t('aurora.moonboard.importDialog.previewIntroWithUser', { username: preview.username })
                  : t('aurora.moonboard.importDialog.previewIntro')}
              </Text>
              <View style={[styles.summaryBox, { backgroundColor: systemColors.tertiaryBackground }]}>
                <SummaryLine label={t('aurora.moonboard.importDialog.rows', { count: preview.rows })} />
                <SummaryLine label={t('aurora.moonboard.importDialog.sends', { count: preview.sends })} />
                <SummaryLine label={t('aurora.moonboard.importDialog.flashes', { count: preview.flashes })} />
                <SummaryLine label={t('aurora.moonboard.importDialog.attempts', { count: preview.attempts })} />
                {preview.projects > 0 ? (
                  <SummaryLine label={t('aurora.moonboard.importDialog.projects', { count: preview.projects })} />
                ) : null}
                {preview.fails > 0 ? (
                  <SummaryLine label={t('aurora.moonboard.importDialog.fails', { count: preview.fails })} />
                ) : null}
                <SummaryLine
                  label={t('aurora.moonboard.importDialog.angleNote', { angle: preview.angles.join('° / ') })}
                />
              </View>
              <Text variant="footnote" color={systemColors.secondaryLabel}>
                {t('aurora.moonboard.importDialog.previewNote')}
              </Text>
              <View style={styles.modalActions}>
                <Button title={tCommon('actions.cancel')} variant="text" role="cancel" onPress={onCancel} />
                <Button title={t('aurora.import.dialog.confirm')} icon="upload" onPress={onConfirm} />
              </View>
            </>
          ) : null}

          {phase === 'importing' ? (
            <View style={styles.importProgressBlock}>
              <ActivityIndicator />
              <Text variant="subheadline" color={systemColors.secondaryLabel}>
                {getMoonBoardProgressLabel(t, progress)}
                {progress?.current != null && progress.total != null ? ` (${progress.current}/${progress.total})` : ''}
              </Text>
            </View>
          ) : null}

          {phase === 'complete' && result ? (
            <>
              <ScrollView style={styles.resultScroll}>
                <MoonBoardImportResultSummary result={result} />
              </ScrollView>
              <View style={styles.modalActions}>
                <Button title={tCommon('actions.done')} onPress={onCancel} />
              </View>
            </>
          ) : null}

          {phase === 'error' ? (
            <>
              <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.modalCopy}>
                {error ?? t('aurora.moonboard.csvImport.interrupted')}
              </Text>
              <View style={styles.modalActions}>
                <Button title={tCommon('actions.close')} onPress={onCancel} />
              </View>
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

function MoonBoardImportResultSummary({ result }: { result: MoonBoardImportResult }) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  const unresolvedNames = moonBoardUnresolvedClimbs(result);

  return (
    <View style={styles.resultList}>
      <ResultLine
        title={t('aurora.moonboard.importResults.ascents')}
        summary={t('aurora.moonboard.importResults.ascentsSummary', result.ascents)}
      />
      <ResultLine
        title={t('aurora.moonboard.importResults.attempts')}
        summary={t('aurora.moonboard.importResults.attemptsSummary', result.attempts)}
      />
      {result.partialError ? (
        <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.resultWarning}>
          {t('aurora.moonboard.importResults.partialBody')}
        </Text>
      ) : null}
      <UnresolvedList
        title={t('aurora.moonboard.importResults.unresolvedTitle', { count: unresolvedNames.length })}
        names={unresolvedNames}
      />
    </View>
  );
}

type BoardAccountSkeletonCardProps = {
  isLast: boolean;
  systemColors: ReturnType<typeof useTheme>['systemColors'];
};

function BoardAccountSkeletonCard({ isLast, systemColors }: BoardAccountSkeletonCardProps) {
  const skeletonBlockStyle = { backgroundColor: systemColors.fill };

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.card,
        styles.accountCard,
        !isLast && styles.accountCardSpacing,
        { backgroundColor: systemColors.secondaryGroupedBackground },
      ]}
    >
      <View style={styles.accountHeader}>
        <View style={styles.skeletonTitleGroup}>
          <View style={[styles.skeletonTitle, skeletonBlockStyle]} />
          <View style={[styles.skeletonSubtitle, skeletonBlockStyle]} />
        </View>
        <View style={[styles.skeletonPill, skeletonBlockStyle]} />
      </View>
      <View style={[styles.skeletonBodyLine, skeletonBlockStyle]} />
      <View style={styles.actionRow}>
        <View style={[styles.skeletonButton, skeletonBlockStyle]} />
        <View style={[styles.skeletonButtonSecondary, skeletonBlockStyle]} />
      </View>
    </View>
  );
}

type BoardAccountsLoadErrorProps = {
  systemColors: ReturnType<typeof useTheme>['systemColors'];
  brandColors: ReturnType<typeof useTheme>['brandColors'];
  isRetrying: boolean;
  onRetry: () => void;
};

function BoardAccountsLoadError({ systemColors, brandColors, isRetrying, onRetry }: BoardAccountsLoadErrorProps) {
  const { t } = useTranslation('settings');
  const { t: tCommon } = useTranslation('common');

  return (
    <View style={[styles.card, styles.loadErrorCard, { backgroundColor: systemColors.secondaryGroupedBackground }]}>
      <Icon name="warning" size={20} color={brandColors.warning} />
      <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.loadErrorText}>
        {t('aurora.mobile.loadFailed')}
      </Text>
      <Button
        title={tCommon('actions.retry')}
        variant="outlined"
        size="small"
        loading={isRetrying}
        disabled={isRetrying}
        onPress={onRetry}
      />
    </View>
  );
}

type BoardAccountCardProps = {
  boardType: AuroraBoardName;
  variant: BoardAccountCardVariant;
  credential: AuroraCredentialStatus | null;
  unsyncedCounts: { ascents: number; climbs: number };
  isLast: boolean;
  isRemoving: boolean;
  /** A sync of this account is queued or running. */
  isSyncing: boolean;
  systemColors: ReturnType<typeof useTheme>['systemColors'];
  brandColors: ReturnType<typeof useTheme>['brandColors'];
  onImport: () => void;
  onLink: () => void;
  onRequestData: () => void;
  onSyncNow: () => void;
  onUnlink: () => void;
};

function BoardAccountCard({
  boardType,
  variant,
  credential,
  unsyncedCounts,
  isLast,
  isRemoving,
  isSyncing,
  systemColors,
  brandColors,
  onImport,
  onLink,
  onRequestData,
  onSyncNow,
  onUnlink,
}: BoardAccountCardProps) {
  const { t } = useTranslation('settings');
  const boardName = boardTypeLabel(boardType);
  const resolveCardTitle = () => {
    if (variant === 'kilterAurora') {
      return t('aurora.card.kilterAuroraTitle');
    }
    if (variant === 'kilterNew') {
      return t('aurora.card.kilterNewTitle');
    }
    return boardName;
  };
  const cardTitle = resolveCardTitle();
  const totalUnsynced = unsyncedCounts.ascents + unsyncedCounts.climbs;
  const isExpired = credential?.syncStatus === 'expired';
  // Only a stored credential can sync: a bare mapping ('linked') or an expired
  // one needs the climber to (re)connect first. The backend also says whether
  // it runs "Sync now" for this board yet, so the button never promises a
  // sync that would only answer "not switched on".
  const canSyncNow = credential?.syncAvailable === true && SYNCABLE_SYNC_STATUSES.has(credential.syncStatus);
  // The sync daemons write a machine-readable code here for conditions the
  // client is expected to explain in the viewer's language (#3526). Everything
  // else in `sync_error` is still free text from an older path — those keep the
  // generic error pill rather than being swallowed.
  const circuitPlaylistWarning = circuitPlaylistSyncWarningKind(
    credential?.syncError ?? null,
    credential?.syncErrorReason,
  );
  const resolveCircuitPlaylistWarningCopy = () => {
    if (circuitPlaylistWarning === 'foreign') {
      return t('aurora.status.foreignAccountCircuits');
    }
    if (circuitPlaylistWarning === 'ambiguous') {
      return t('aurora.status.ambiguousAccountCircuits');
    }
    if (circuitPlaylistWarning === 'legacy') {
      return t('aurora.status.duplicateAccountCircuits');
    }
    return null;
  };
  const circuitPlaylistWarningCopy = resolveCircuitPlaylistWarningCopy();
  // A warning, not a failure: the credential is active and syncing, only the
  // playlist mirror is paused. Red text here would tell a healthy account it is
  // broken, with nothing to act on.
  const hasSyncFailure = Boolean(credential?.syncError) && !circuitPlaylistWarning;
  const connectedLabel = credential?.auroraUsername
    ? t('aurora.mobile.connectedAs', { name: credential.auroraUsername })
    : t('aurora.mobile.connected');
  // The legacy Kilter (Aurora) card is a data-import surface, not an account you
  // connect — so it drops the connection subtitle + status pill.
  const showStatus = variant !== 'kilterAurora';

  const resolveLabel = () => {
    if (!credential) {
      return t('aurora.mobile.notConnected');
    }
    if (isSyncing && !isExpired) {
      return t('aurora.status.syncing');
    }
    return t('aurora.status.connected');
  };
  const renderAccountConnectionState = () => {
    if (credential) {
      const renderCredentialFailureNotice = () => {
        if (isExpired) {
          return (
            <Text variant="footnote" color={brandColors.error} style={styles.accountCopy}>
              {t('aurora.status.expired')}
            </Text>
          );
        } else {
          if (hasSyncFailure) {
            return (
              <Text variant="footnote" color={brandColors.error} style={styles.accountCopy}>
                {t('aurora.status.error')}
              </Text>
            );
          } else {
            return null;
          }
        }
      };
      return (
        <>
          {renderCredentialFailureNotice()}
          {!isExpired && circuitPlaylistWarningCopy ? (
            <View
              style={[
                styles.warningBlock,
                {
                  backgroundColor: systemColors.tertiaryGroupedBackground,
                },
              ]}
            >
              <Icon name="warning" size={18} color={brandColors.warning} />
              <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.warningText}>
                {circuitPlaylistWarningCopy}
              </Text>
            </View>
          ) : null}
          {isSyncing && !isExpired ? (
            <View style={styles.syncingRow}>
              <ActivityIndicator size="small" />
              <Text variant="footnote" color={systemColors.secondaryLabel}>
                {t('aurora.status.syncingHint')}
              </Text>
            </View>
          ) : null}
          {totalUnsynced > 0 ? (
            <View
              style={[
                styles.warningBlock,
                {
                  backgroundColor: systemColors.tertiaryGroupedBackground,
                },
              ]}
            >
              <Icon name="warning" size={18} color={brandColors.warning} />
              <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.warningText}>
                {t('aurora.unsynced.title', {
                  count: totalUnsynced,
                })}
              </Text>
            </View>
          ) : null}
          <View style={styles.actionRow}>
            {isExpired ? <Button title={t('aurora.card.reconnect')} icon="link" size="small" onPress={onLink} /> : null}
            {canSyncNow ? (
              <Button
                title={t('aurora.card.syncNow')}
                icon="refresh"
                size="small"
                loading={isSyncing}
                disabled={isSyncing}
                onPress={onSyncNow}
              />
            ) : null}
            <Button title={t('aurora.card.import')} icon="upload" variant="outlined" size="small" onPress={onImport} />
            <Button
              title={t('aurora.card.unlink')}
              icon="delete"
              variant="text"
              size="small"
              role="destructive"
              loading={isRemoving}
              disabled={isRemoving}
              onPress={onUnlink}
            />
          </View>
        </>
      );
    }
    if (variant === 'kilterNew') {
      return (
        <>
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.accountCopy}>
            {t('aurora.card.kilterNewCopy')}
          </Text>
          <View style={styles.actionRow}>
            <Button title={t('aurora.card.kilterSignIn')} icon="link" size="small" onPress={onLink} />
            <Button title={t('aurora.card.import')} icon="upload" variant="outlined" size="small" onPress={onImport} />
          </View>
        </>
      );
    }
    if (variant === 'kilterAurora') {
      return (
        <>
          <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.accountCopy}>
            {t('aurora.card.kilterAuroraCopy')}
          </Text>
          <View style={styles.actionRow}>
            <Button title={t('aurora.card.import')} icon="upload" variant="outlined" size="small" onPress={onImport} />
            <Button
              title={t('aurora.card.requestData')}
              icon="open.external"
              variant="text"
              size="small"
              onPress={onRequestData}
            />
          </View>
        </>
      );
    }
    return (
      <>
        <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.accountCopy}>
          {t('aurora.card.notConnected', {
            boardName,
          })}
        </Text>
        <View style={styles.actionRow}>
          <Button title={t('aurora.card.link')} icon="link" size="small" onPress={onLink} />
          <Button title={t('aurora.card.import')} icon="upload" variant="outlined" size="small" onPress={onImport} />
        </View>
      </>
    );
  };
  return (
    <View
      style={[
        styles.card,
        styles.accountCard,
        !isLast && styles.accountCardSpacing,
        { backgroundColor: systemColors.secondaryGroupedBackground },
      ]}
    >
      <View style={styles.accountHeader}>
        <View>
          <Text variant="headline">{cardTitle}</Text>
          {showStatus ? (
            <Text variant="subheadline" color={systemColors.secondaryLabel}>
              {credential ? connectedLabel : t('aurora.mobile.notConnected')}
            </Text>
          ) : null}
        </View>
        {showStatus ? <StatusPill tone={credential ? 'positive' : 'neutral'} label={resolveLabel()} /> : null}
      </View>

      {renderAccountConnectionState()}
    </View>
  );
}

type ImportDialogProps = {
  fileError: string | null;
  warning: string | null;
  onShow: () => void;
  onRetry: () => void;
  visible: boolean;
  phase: AuroraImportPhase | null;
  boardName: string;
  preview: AuroraExportPreview | null;
  progress: ImportProgress | null;
  progressLabels: Record<ImportStep, string>;
  result: ImportResult | null;
  systemColors: ReturnType<typeof useTheme>['systemColors'];
  onCancel: () => void;
  onConfirm: () => void;
};

function ImportDialog({
  fileError,
  warning,
  onShow,
  onRetry,
  visible,
  phase,
  boardName,
  preview,
  progress,
  progressLabels,
  result,
  systemColors,
  onCancel,
  onConfirm,
}: ImportDialogProps) {
  const { t } = useTranslation('settings');
  const { t: tCommon } = useTranslation('common');
  let title = t('aurora.import.dialog.errorTitle');
  if (phase === 'selecting' || phase === 'preparing') {
    title = t('aurora.mobile.importPreparingTitle');
  } else if (phase === 'preview') {
    title = t('aurora.import.dialog.previewTitle');
  } else if (phase === 'importing') {
    title = t('aurora.import.dialog.importingTitle');
  } else if (phase === 'complete') {
    title = t('aurora.import.dialog.completeTitle');
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onShow={onShow}
      onRequestClose={phase === 'importing' || phase === 'selecting' ? undefined : onCancel}
    >
      <View style={styles.modalBackdrop}>
        <View style={[styles.modalCard, styles.importModalCard, { backgroundColor: systemColors.secondaryBackground }]}>
          <Text variant="headline" style={styles.modalTitle}>
            {title}
          </Text>

          {phase === 'selecting' || phase === 'preparing' ? (
            <View style={styles.importProgressBlock}>
              <ActivityIndicator />
              <Text variant="subheadline" color={systemColors.secondaryLabel}>
                {phase === 'selecting' ? t('aurora.mobile.importSelecting') : t('aurora.mobile.importPreparing')}
              </Text>
              <Button title={tCommon('actions.cancel')} variant="text" role="cancel" onPress={onCancel} />
            </View>
          ) : null}

          {phase === 'preview' && preview ? (
            <>
              <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.modalCopy}>
                {t('aurora.mobile.importPreviewIntro', { username: preview.username, boardName })}
              </Text>
              {warning ? <Text variant="subheadline">{warning}</Text> : null}
              <View style={[styles.summaryBox, { backgroundColor: systemColors.tertiaryBackground }]}>
                <SummaryLine label={t('aurora.import.dialog.draftClimbs', { count: preview.climbs })} />
                <SummaryLine label={t('aurora.import.dialog.ascents', { count: preview.ascents })} />
                <SummaryLine label={t('aurora.import.dialog.attempts', { count: preview.attempts })} />
                <SummaryLine label={t('aurora.import.dialog.circuits', { count: preview.circuits })} />
              </View>
              <Text variant="footnote" color={systemColors.secondaryLabel}>
                {t('aurora.import.dialog.previewNote')}
              </Text>
              <View style={styles.modalActions}>
                <Button title={tCommon('actions.cancel')} variant="text" role="cancel" onPress={onCancel} />
                <Button title={t('aurora.import.dialog.confirm')} icon="upload" onPress={onConfirm} />
              </View>
            </>
          ) : null}

          {phase === 'importing' ? (
            <View style={styles.importProgressBlock}>
              <ActivityIndicator />
              <Text variant="subheadline" color={systemColors.secondaryLabel}>
                {progress ? progressLabels[progress.step] : progressLabels.resolving}
                {progress?.current != null && progress.total != null ? ` (${progress.current}/${progress.total})` : ''}
              </Text>
            </View>
          ) : null}

          {phase === 'complete' && result ? (
            <>
              <ScrollView style={styles.resultScroll}>
                <ImportResultSummary result={result} />
              </ScrollView>
              <View style={styles.modalActions}>
                <Button title={tCommon('actions.done')} onPress={onCancel} />
              </View>
            </>
          ) : null}

          {phase === 'error' ? (
            <>
              <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.modalCopy}>
                {fileError ?? t('aurora.mobile.importInterrupted')}
              </Text>
              <View style={styles.modalActions}>
                <Button title={tCommon('actions.close')} onPress={onCancel} />
                {fileError ? <Button title={t('aurora.mobile.importChooseAnother')} onPress={onRetry} /> : null}
              </View>
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

function SummaryLine({ label }: { label: string }) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.summaryLine}>
      <Icon name="tick.outline" size={16} color={systemColors.secondaryLabel} />
      <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.summaryLineText}>
        {label}
      </Text>
    </View>
  );
}

function ImportResultSummary({ result }: { result: ImportResult }) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();

  return (
    <View style={styles.resultList}>
      <ResultLine
        title={t('aurora.import.results.draftClimbs')}
        summary={t('aurora.import.results.draftClimbsSummary', result.climbs)}
      />
      <ResultLine
        title={t('aurora.import.results.ascents')}
        summary={t('aurora.import.results.ascentsSummary', result.ascents)}
      />
      <ResultLine
        title={t('aurora.import.results.attempts')}
        summary={t('aurora.import.results.attemptsSummary', result.attempts)}
      />
      <ResultLine
        title={t('aurora.import.results.circuits')}
        summary={t('aurora.import.results.circuitsSummary', result.circuits)}
      />
      {result.partialError ? (
        <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.resultWarning}>
          {t('aurora.import.results.partialBody')}
        </Text>
      ) : null}
      <UnresolvedList
        title={t('aurora.import.results.unresolvedAscentsTitle', { count: result.unresolvedAscentClimbs.length })}
        names={result.unresolvedAscentClimbs}
      />
      <UnresolvedList
        title={t('aurora.import.results.unresolvedAttemptsTitle', { count: result.unresolvedAttemptClimbs.length })}
        names={result.unresolvedAttemptClimbs}
      />
      <UnresolvedList
        title={t('aurora.import.results.unresolvedCircuitsTitle', { count: result.unresolvedCircuitClimbs.length })}
        names={result.unresolvedCircuitClimbs}
      />
    </View>
  );
}

function ResultLine({ title, summary }: { title: string; summary: string }) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.resultLine}>
      <Text variant="subheadline">{title}</Text>
      <Text variant="footnote" color={systemColors.secondaryLabel}>
        {summary}
      </Text>
    </View>
  );
}

function UnresolvedList({ title, names }: { title: string; names: string[] }) {
  const { t } = useTranslation('settings');
  const { systemColors } = useTheme();
  if (names.length === 0) {
    return null;
  }

  const shown = names.slice(0, IMPORT_RESULT_LIMIT);
  const remaining = names.length - shown.length;

  return (
    <View style={styles.unresolvedBlock}>
      <Text variant="footnote" color={systemColors.secondaryLabel} style={styles.resultWarning}>
        {title}
      </Text>
      {shown.map((name) => (
        <Text key={name} variant="caption1" color={systemColors.secondaryLabel}>
          {name}
        </Text>
      ))}
      {remaining > 0 ? (
        <Text variant="caption1" color={systemColors.secondaryLabel}>
          {t('aurora.import.results.unresolvedMore', { count: remaining })}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    width: '100%',
    marginBottom: spacing[6],
  },
  card: {
    borderRadius: borderRadius.lg,
    marginHorizontal: spacing[4],
  },
  accountCard: {
    padding: spacing[4],
  },
  accountCardSpacing: {
    marginBottom: spacing[3],
  },
  accountHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing[3],
  },
  accountCopy: {
    marginTop: spacing[3],
  },
  warningBlock: {
    marginTop: spacing[3],
    borderRadius: borderRadius.md,
    padding: spacing[3],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  warningText: {
    flex: 1,
  },
  syncingRow: {
    marginTop: spacing[3],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing[2],
    marginTop: spacing[4],
  },
  skeletonTitleGroup: {
    flex: 1,
    minWidth: 0,
    gap: spacing[2],
  },
  skeletonTitle: {
    width: 92,
    height: 20,
    borderRadius: borderRadius.full,
    opacity: 0.55,
  },
  skeletonSubtitle: {
    width: '62%',
    height: 14,
    borderRadius: borderRadius.full,
    opacity: 0.4,
  },
  skeletonPill: {
    width: 86,
    height: 24,
    borderRadius: borderRadius.full,
    opacity: 0.45,
  },
  skeletonBodyLine: {
    width: '84%',
    height: 14,
    borderRadius: borderRadius.full,
    opacity: 0.35,
    marginTop: spacing[4],
  },
  skeletonButton: {
    width: 72,
    height: 32,
    borderRadius: borderRadius.full,
    opacity: 0.45,
  },
  skeletonButtonSecondary: {
    width: 86,
    height: 32,
    borderRadius: borderRadius.full,
    opacity: 0.32,
  },
  loadErrorCard: {
    padding: spacing[4],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  loadErrorText: {
    flex: 1,
    lineHeight: 18,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing[4],
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: borderRadius.lg,
    padding: spacing[4],
    gap: spacing[3],
  },
  importModalCard: {
    maxHeight: '86%',
  },
  modalTitle: {
    fontWeight: '700',
  },
  modalCopy: {
    lineHeight: 20,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing[2],
    marginTop: spacing[2],
  },
  summaryBox: {
    borderRadius: borderRadius.md,
    padding: spacing[3],
    gap: spacing[2],
  },
  summaryLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  summaryLineText: {
    flex: 1,
  },
  importProgressBlock: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing[8],
    gap: spacing[3],
  },
  resultScroll: {
    maxHeight: 420,
  },
  resultList: {
    gap: spacing[3],
  },
  resultLine: {
    gap: spacing[1],
  },
  resultWarning: {
    lineHeight: 18,
  },
  unresolvedBlock: {
    gap: spacing[1],
  },
});
