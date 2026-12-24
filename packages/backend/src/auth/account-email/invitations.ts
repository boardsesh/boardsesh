import { createHash } from 'node:crypto';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import { canVerifyAccountEmail, verificationInvitation, type EmailMessage } from '@boardsesh/email';

export interface InvitationAccount {
  id: string;
  email: string;
  hasPassword: boolean;
  deleted: boolean;
  proofEmail: string | null;
  outstandingRequest: boolean;
  locale: string | null;
}

export interface Invitation {
  key: string;
  message: EmailMessage;
}

/** Count *all* holders before applying eligibility, including provider-only accounts. */
export function passwordInvitations(accounts: readonly InvitationAccount[]): Invitation[] {
  const holders = new Map<string, number>();
  for (const account of accounts) {
    const address = normalizeAccountEmail(account.email);
    holders.set(address, (holders.get(address) ?? 0) + 1);
  }
  const invitations: Invitation[] = [];
  for (const account of accounts) {
    const address = normalizeAccountEmail(account.email);
    if (
      !account.hasPassword ||
      account.deleted ||
      account.outstandingRequest ||
      account.proofEmail === address ||
      holders.get(address) !== 1 ||
      !canVerifyAccountEmail(address) ||
      /@(?:example\.(?:com|net|org)|localhost)$|\.(?:test|example|localhost)$/i.test(address)
    ) {
      continue;
    }
    const message = verificationInvitation(address, account.locale ?? 'en');
    // Bind the reviewed audience and exact email copy. A transferred mailbox,
    // a new address or changed wording cannot join an already approved batch.
    const key = createHash('sha256')
      .update(JSON.stringify([account.id, message]))
      .digest('hex');
    invitations.push({ key, message });
  }
  return invitations;
}

export async function deliverInvitations(
  eligible: readonly Invitation[],
  approved: ReadonlySet<string>,
  limit: number,
  claim: (key: string) => boolean,
  send: (message: EmailMessage) => Promise<void>,
) {
  let sent = 0;
  for (const { key, message } of eligible) {
    if (sent >= limit) {
      break;
    }
    // Claim before SMTP. An interrupted send may have been accepted, so
    // never retry it automatically or continue after a delivery failure.
    if (approved.has(key) && claim(key)) {
      await send(message);
      sent++;
    }
  }
  return sent;
}
