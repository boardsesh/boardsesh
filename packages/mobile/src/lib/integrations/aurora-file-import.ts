// What the two places that bring an Aurora export file in share: Connected
// apps' import dialog and the "Bring your logbook" route. The size cap, the
// messages for a wrong file, the data-request emails and the result total.
import type { TFunction } from 'i18next';
import type { ImportProgressEvent, ImportResult } from '@boardsesh/shared-schema';

export const MAX_IMPORT_SIZE_BYTES = 200 * 1024 * 1024;

// MoonBoard isn't an Aurora board, so it has no credential/sync flow.
const MOONBOARD_SUPPORT_EMAIL = 'moonboardsupport@moonclimbing.com';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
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

export function buildKilterDataRequestMailto(t: TFunction<'settings'>): string {
  const name = t('aurora.kilterEmail.namePlaceholder');
  const email = t('aurora.kilterEmail.emailPlaceholder');
  const subject = t('aurora.kilterEmail.subject');
  const body = t('aurora.kilterEmail.body', { name, email });
  return dataRequestMailto('peter@auroraclimbing.com', subject, body);
}

export function buildMoonBoardDataRequestMailto(t: TFunction<'settings'>): string {
  const subject = t('aurora.moonboard.email.subject');
  return dataRequestMailto(MOONBOARD_SUPPORT_EMAIL, subject);
}

export function totalImported(result: ImportResult): number {
  return result.climbs.imported + result.ascents.imported + result.attempts.imported + result.circuits.imported;
}

// Android's picker shows every file, so these messages are what tells a
// climber they picked the wrong one.
export function getAuroraFileErrorMessage(t: TFunction<'settings'>, error: unknown): string {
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

type ImportStep = Extract<ImportProgressEvent, { type: 'progress' }>['step'];

/** The streamed step's label, e.g. "Importing ascents". */
export function auroraImportStepLabel(t: TFunction<'settings'>, step: ImportStep): string {
  switch (step) {
    case 'climbs':
      return t('aurora.import.steps.climbs');
    case 'resolving':
      return t('aurora.import.steps.resolving');
    case 'dedup':
      return t('aurora.import.steps.dedup');
    case 'ascents':
      return t('aurora.import.steps.ascents');
    case 'attempts':
      return t('aurora.import.steps.attempts');
    case 'circuits':
      return t('aurora.import.steps.circuits');
  }
}
