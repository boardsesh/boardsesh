// The words for each state of the "Bring your logbook" route. Every key is a
// literal so the orphan check finds it; the branches mirror the model's.
import type { TFunction } from 'i18next';
import { boardTypeLabel } from '@boardsesh/board-constants';
import type { StatusPillProps } from '../StatusPill';
import { formatCountdown, secondsUntil, type SignInError } from '../../lib/logbook-import/logbook-import-errors';
import type { ImportPill, LogbookImportBrand } from '../../lib/logbook-import/logbook-import-model';
import {
  logbookOfferSinceFormat,
  type LogbookOfferBody,
  type LogbookOfferTitle,
} from '../../lib/logbook-import/logbook-offer-copy';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';

type T = TFunction<'settings'>;

export function brandName(brand: LogbookImportBrand): string {
  return boardTypeLabel(brand);
}

export function pillProps(t: T, pill: ImportPill): StatusPillProps {
  switch (pill.kind) {
    case 'queued':
      return { label: t('importLogbook.status.queued'), icon: 'clock' };
    case 'copying':
      return { label: t('importLogbook.status.copying'), icon: 'transfer' };
    case 'done':
      return {
        label:
          pill.ticksAdded > 0
            ? t('importLogbook.status.doneCount', { count: pill.ticksAdded })
            : t('importLogbook.status.done'),
        tone: 'positive',
        icon: 'checkmark.circle.fill',
      };
    case 'sign-in-again':
      return { label: t('importLogbook.status.signInAgain'), tone: 'warning', icon: 'warning' };
  }
}

export function signInBody(t: T, brand: LogbookImportBrand): string {
  return brand === 'moonboard' ? t('importLogbook.signIn.bodyMoonBoard') : t('importLogbook.signIn.bodyKeepsComing');
}

export function trustLine(t: T, brand: LogbookImportBrand): string {
  if (brand === 'kilter') {
    return t('importLogbook.signIn.trust.kilter');
  }
  return brand === 'moonboard' ? t('importLogbook.signIn.trust.moonboard') : t('importLogbook.signIn.trust.aurora');
}

export function worksWithLine(t: T, brand: LogbookImportBrand): string {
  switch (brand) {
    case 'kilter':
      return t('importLogbook.signIn.worksWith.kilter');
    case 'tension':
      return t('importLogbook.signIn.worksWith.tension');
    case 'moonboard':
      return t('importLogbook.signIn.worksWith.moonboard');
    case 'decoy':
    case 'touchstone':
    case 'grasshopper':
    case 'soill':
      return t('importLogbook.signIn.worksWith.aurora', { boardName: brandName(brand) });
  }
}

/** The account field's label: Kilter's app signs in with an email, Aurora's with a username. */
export function identifierLabel(t: T, brand: LogbookImportBrand): string {
  const boardName = brandName(brand);
  if (brand === 'kilter') {
    return t('importLogbook.signIn.email', { boardName });
  }
  return brand === 'moonboard'
    ? t('importLogbook.signIn.emailOrUsername', { boardName })
    : t('importLogbook.signIn.username', { boardName });
}

export function signInErrorMessage(t: T, error: SignInError, brand: LogbookImportBrand, now: number): string {
  const boardName = brandName(brand);
  switch (error.kind) {
    case 'wrong-login':
      return error.hint === 'username-not-email'
        ? t('importLogbook.signIn.errors.wrongLoginUsername', { boardName })
        : t('importLogbook.signIn.errors.wrongLogin', { boardName });
    case 'rate-limited':
      return t('importLogbook.signIn.errors.rateLimited', {
        time: formatCountdown(secondsUntil(error.retryAt, now)),
      });
    case 'unreachable':
      return t('importLogbook.signIn.errors.unreachable', {
        boardName,
        time: formatCountdown(secondsUntil(error.retryAt, now)),
      });
    case 'not-open':
      return t('importLogbook.signIn.errors.notOpen');
    case 'kilter-not-allowed':
      return t('importLogbook.signIn.errors.kilterNotAllowed');
    case 'already-linked':
      return t('importLogbook.signIn.errors.alreadyLinked', { boardName });
    case 'signed-out':
      return t('importLogbook.signIn.errors.signedOut');
    case 'network':
      return t('importLogbook.signIn.errors.network');
    case 'failed':
      return t('importLogbook.signIn.errors.failed');
  }
}

/** The offer page's title, from the audience the server picked. */
export function offerTitle(
  t: T,
  brand: LogbookImportBrand,
  title: LogbookOfferTitle,
  locale: string,
  now: Date,
): string {
  switch (title.kind) {
    case 'new-account':
      return t('importLogbook.offer.titleNewAccount', { boardName: brandName(brand) });
    case 'few-sends':
      return t('importLogbook.offer.titleFewSends', { count: title.sendCount });
    case 'sends-since':
      return t('importLogbook.offer.titleSendsSince', {
        count: title.sendCount,
        since: formatOfferSince(title.since, now, locale),
      });
    case 'climbing-since':
      return t('importLogbook.offer.titleClimbingSince', { since: formatOfferSince(title.since, now, locale) });
  }
}

function formatOfferSince(since: Date, now: Date, locale: string): string {
  return getCachedDateTimeFormat(locale, logbookOfferSinceFormat(since, now)).format(since);
}

export function offerBody(t: T, body: LogbookOfferBody): string {
  return body === 'moonboard' ? t('importLogbook.offer.bodyMoonBoard') : t('importLogbook.offer.body');
}
