import { registrationEmailHolders } from '@boardsesh/db/queries/account-email';
import { normalizeAccountEmail } from '../normalize-email';
import {
  CurrentStoreFoundationError,
  lockEmailKeyForCreation,
  type CurrentStoreTransaction,
} from './foundation-context';
import { insertCurrentStorePasswordIdentity, type PreparedPasswordRegistration } from './password-identity';

export {
  capturePreEnforcementContext as captureRegistrationContext,
  revalidatePreEnforcementContext as revalidateRegistrationContext,
  type PreEnforcementContext as RegistrationContext,
} from './pre-enforcement-context';
import {
  revalidatePreEnforcementContext as revalidateRegistrationContext,
  type PreEnforcementContext as RegistrationContext,
} from './pre-enforcement-context';

/**
 * Web and installed native registration share this write boundary. The precheck
 * before bcrypt is only an optimization: this locked check decides ownership.
 * Old OAuth/web replicas that never take the key remain a deployment fence.
 */
export async function insertPreEnforcementPasswordIdentity(
  transaction: CurrentStoreTransaction,
  context: RegistrationContext,
  email: string,
  prepared: PreparedPasswordRegistration | null,
  emailVerificationEnabled: boolean,
) {
  await revalidateRegistrationContext(transaction, context);
  const key = normalizeAccountEmail(email);
  await lockEmailKeyForCreation(transaction, key);
  const holders = await registrationEmailHolders(transaction, key);
  if (holders.length > 0) {
    return { outcome: 'exists' as const };
  }
  if (!prepared || prepared.email !== email) {
    throw new CurrentStoreFoundationError('RESERVATION_INCONSISTENT');
  }
  const identity = await insertCurrentStorePasswordIdentity(transaction, prepared, emailVerificationEnabled);
  await revalidateRegistrationContext(transaction, context);
  return { outcome: 'created' as const, identity };
}

export { registrationEmailHolders };
