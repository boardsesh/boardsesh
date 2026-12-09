import { logger } from '../utils/logger';
import {
  button,
  deliverableEmailSchema,
  emailColors,
  escapeHtml,
  fromAddress,
  getTransporter,
  headerSafe,
  shell,
  webPublicUrl,
} from './email-service';

/**
 * The email a developer gets when someone changes where one of their partner
 * apps sends codes and tokens (its redirect URIs, its client secret, or the app
 * itself), changes what climbers read about it (its name, publisher, homepage
 * or privacy policy link), or registers a new app on their account (#7598). It
 * is how a developer whose session someone else holds finds out. The
 * registration sends it only to a verified address.
 *
 * Best-effort, like every transactional email here: the change is committed
 * before this runs, and a dead SMTP server must not undo it or fail the
 * developer's request. No secret ever goes in: the client ID is public, and a
 * redirect change is told as counts so the email carries no link someone else
 * chose. A deleted account's retired `.invalid` address gets nothing.
 */

/**
 * What happened, as the partner registration hands it over once committed. It
 * lives here, with the email that renders it, so this module never reaches into
 * `auth/partner/` (the boundary guard in `scripts/__tests__/better-auth-boundary.test.ts`).
 * Registering is not gated, so a new app is told too: it is how a developer
 * learns that someone holding their session registered one in their name.
 */
export type PartnerAppChangeNotice = {
  readonly developerEmail: string;
  readonly appName: string;
  readonly clientId: string;
  readonly changedAt: Date;
} & (
  | { readonly change: 'app_registered' }
  | {
      readonly change: 'redirect_uris_changed';
      readonly added: number;
      readonly removed: number;
      /** What the same edit changed on the consent screen, if anything. */
      readonly details?: readonly PartnerAppDetail[];
    }
  | { readonly change: 'details_changed'; readonly details: readonly PartnerAppDetail[] }
  | { readonly change: 'secret_rotated' }
  | { readonly change: 'app_deleted' }
);

/**
 * What climbers read about the app on the consent screen. A change is told by
 * name only: the email never repeats a value, so it carries no text or link
 * someone else chose.
 */
export type PartnerAppDetail = 'name' | 'publisher' | 'homepage' | 'privacy_policy';

const DETAIL_WORDS: Readonly<Record<PartnerAppDetail, string>> = {
  name: 'name',
  publisher: 'publisher',
  homepage: 'homepage link',
  privacy_policy: 'privacy policy link',
};

/** "name", "name and publisher", "name, publisher and homepage link". */
function detailList(details: readonly PartnerAppDetail[]): string {
  const words = details.map((detail) => DETAIL_WORDS[detail]);
  if (words.length <= 1) {
    return words.join('');
  }
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

function addedAndRemoved(added: number, removed: number): string {
  const addedText = `${added} redirect URI${added === 1 ? '' : 's'} added`;
  const removedText = `${removed} removed`;
  if (added > 0 && removed > 0) {
    return `${addedText} and ${removedText}`;
  }
  if (added > 0) {
    return addedText;
  }
  return `${removed} redirect URI${removed === 1 ? '' : 's'} removed`;
}

/** Subject, heading and one sentence, all plain text; the caller escapes. */
function describe(notice: PartnerAppChangeNotice): { subject: string; heading: string; what: string } {
  switch (notice.change) {
    case 'app_registered':
      return {
        subject: `New app registered on your Boardsesh account: ${notice.appName}`,
        heading: 'A new app was registered',
        what: 'It can ask climbers to connect it to their Boardsesh logbook. Nothing is shared until a climber approves it.',
      };
    case 'redirect_uris_changed': {
      const alsoChanged =
        notice.details && notice.details.length > 0 ? ` Its ${detailList(notice.details)} changed too.` : '';
      return {
        subject: `Redirect URIs changed for ${notice.appName} on Boardsesh`,
        heading: 'Your app’s redirect URIs changed',
        what:
          (notice.added > 0
            ? `${addedAndRemoved(notice.added, notice.removed)}. Climbers who approved the app see the consent screen again the next time it asks for their logbook.`
            : `${addedAndRemoved(notice.added, notice.removed)}.`) + alsoChanged,
      };
    }
    case 'details_changed':
      return {
        subject: `Details changed for ${notice.appName} on Boardsesh`,
        heading: 'Your app’s details changed',
        what: `Its ${detailList(notice.details)} changed. Climbers see the new details on the consent screen.`,
      };
    case 'secret_rotated':
      return {
        subject: `New client secret for ${notice.appName} on Boardsesh`,
        heading: 'Your app has a new client secret',
        what: 'The old secret stopped working at once. Token requests that use it now fail.',
      };
    case 'app_deleted':
      return {
        subject: `${notice.appName} was deleted from Boardsesh`,
        heading: 'Your app was deleted',
        what: 'Every climber connected to it was disconnected, and its tokens stopped working.',
      };
  }
}

/**
 * Where a developer asks about a suspension or a ban. The developer console names
 * the same address (`SUPPORT_EMAIL` in `@boardsesh/developer-docs`, which
 * `docs-limits-drift.test.ts` holds to this one).
 */
export const PARTNER_SUPPORT_EMAIL = 'support@boardsesh.com';

/** The longest message an admin may add for the developer. */
export const PARTNER_DEVELOPER_MESSAGE_MAX_LENGTH = 1000;

/**
 * What a global admin did to a developer's app or account, handed over once the
 * moderation has committed. The admin's reason is never in it: a suspension's
 * reason already shows on the app's card in the console, and the reasons for an
 * unsuspension or a ban are kept for admins. `developerMessage` is the only text
 * the admin writes for the email, and it is optional.
 */
export type PartnerModerationNotice = {
  readonly developerEmail: string;
  readonly at: Date;
  readonly developerMessage: string | null;
} & (
  | { readonly action: 'app_suspended'; readonly appName: string; readonly clientId: string }
  | { readonly action: 'app_unsuspended'; readonly appName: string; readonly clientId: string }
  | {
      readonly action: 'developer_banned';
      readonly apps: readonly { readonly name: string; readonly clientId: string }[];
    }
);

/** Subject, heading and paragraphs, all plain text; the caller escapes. */
function describeModeration(notice: PartnerModerationNotice): {
  subject: string;
  heading: string;
  paragraphs: string[];
  consoleLink: boolean;
} {
  const when = notice.at.toUTCString();
  switch (notice.action) {
    case 'app_suspended':
      return {
        subject: `Boardsesh suspended your app ${notice.appName}`,
        heading: 'Your app was suspended',
        paragraphs: [
          `Boardsesh suspended ${notice.appName} (client ID ${notice.clientId}) on ${when}.`,
          'While it is suspended, it gets no new tokens, the API refuses the tokens it already has, and no climber can connect it. You can’t change or delete it. Its connections are kept, so it works again if the suspension is lifted.',
          'The app’s card in the developer console shows why.',
        ],
        consoleLink: true,
      };
    case 'app_unsuspended':
      return {
        subject: `${notice.appName} works again on Boardsesh`,
        heading: 'Your app’s suspension was lifted',
        paragraphs: [
          `Boardsesh lifted the suspension on ${notice.appName} (client ID ${notice.clientId}) on ${when}.`,
          'It can get tokens again, and climbers who connected it before the suspension are connected again.',
        ],
        consoleLink: true,
      };
    case 'developer_banned': {
      const apps =
        notice.apps.length === 0
          ? 'The account owns no apps.'
          : `Every app the account owns is suspended: ${notice.apps.map((app) => `${app.name} (client ID ${app.clientId})`).join(', ')}. Suspended apps get no new tokens, and the API refuses the tokens they already have.`;
      return {
        subject: 'Boardsesh banned your account from the developer console',
        heading: 'Your account was banned from the developer console',
        paragraphs: [
          `Boardsesh banned this account from the developer console on ${when}.`,
          apps,
          'You can’t register, change or delete apps while the ban is in force. The rest of your Boardsesh account works as before.',
        ],
        consoleLink: false,
      };
    }
  }
}

/**
 * Tells a developer that a global admin suspended or unsuspended one of their
 * apps, or banned their account. Best-effort, like the change email above: the
 * moderation committed before this runs, and a failed send is logged by name
 * only and never undoes it.
 */
export async function sendPartnerModerationEmail(notice: PartnerModerationNotice): Promise<void> {
  try {
    const recipient = deliverableEmailSchema.parse(notice.developerEmail);
    const { subject, heading, paragraphs, consoleLink } = describeModeration(notice);
    const message = notice.developerMessage ? `Message from Boardsesh: ${notice.developerMessage}` : null;
    const contact = `If you have questions or think this is a mistake, email ${PARTNER_SUPPORT_EMAIL}.`;
    const consoleUrl = `${webPublicUrl()}/developers/apps`;
    const textParts = [...paragraphs, ...(message ? [message] : []), contact, ...(consoleLink ? [consoleUrl] : [])];
    const paragraph = (text: string, color: string) =>
      `<p style="color: ${color}; font-size: 16px; line-height: 1.5; white-space: pre-line;">${escapeHtml(text)}</p>`;
    await getTransporter().sendMail({
      from: fromAddress(),
      to: recipient,
      subject: headerSafe(subject),
      html: shell(
        escapeHtml(heading),
        `
        ${paragraphs.map((text) => paragraph(text, emailColors.textPrimary)).join('\n')}
        ${message ? paragraph(message, emailColors.textPrimary) : ''}
        ${paragraph(contact, emailColors.textSecondary)}
        ${consoleLink ? button(escapeHtml(consoleUrl), 'Open the developer console') : ''}
      `,
      ),
      text: textParts.join('\n\n'),
    });
  } catch (error) {
    // The name only: an SMTP error can quote the recipient.
    logger.warn('[PartnerApps] Failed to send the moderation email', {
      action: notice.action,
      errorName: error instanceof Error ? error.name : 'unknown',
    });
  }
}

export async function sendPartnerAppChangeEmail(notice: PartnerAppChangeNotice): Promise<void> {
  try {
    const recipient = deliverableEmailSchema.parse(notice.developerEmail);
    const { subject, heading, what } = describe(notice);
    const happened = notice.change === 'app_registered' ? 'was registered' : 'changed';
    const lead = `${notice.appName} (client ID ${notice.clientId}) ${happened} in the Boardsesh developer console on ${notice.changedAt.toUTCString()}.`;
    const consoleUrl = `${webPublicUrl()}/developers/apps`;
    const notYou =
      'If this wasn’t you, someone else may be signed in to your Boardsesh account. Change your password, check your apps in the developer console, and reply to this email so we can help.';
    await getTransporter().sendMail({
      from: fromAddress(),
      to: recipient,
      subject: headerSafe(subject),
      html: shell(
        escapeHtml(heading),
        `
        <p style="color: ${emailColors.textPrimary}; font-size: 16px; line-height: 1.5;">${escapeHtml(lead)}</p>
        <p style="color: ${emailColors.textPrimary}; font-size: 16px; line-height: 1.5;">${escapeHtml(what)}</p>
        <p style="color: ${emailColors.textSecondary}; font-size: 15px; line-height: 1.5;">${escapeHtml(notYou)}</p>
        ${button(escapeHtml(consoleUrl), 'Open the developer console')}
      `,
      ),
      text: `${lead}\n\n${what}\n\n${notYou}\n\n${consoleUrl}`,
    });
  } catch (error) {
    // The name only: an SMTP error can quote the recipient.
    logger.warn('[PartnerApps] Failed to send the app change email', {
      errorName: error instanceof Error ? error.name : 'unknown',
    });
  }
}
