import { z } from 'zod';
import { GraphQLError } from 'graphql';
import type { GymGuestWifiRow } from '@boardsesh/db/schema';
import type { GymGuestWifiPasswordAccess } from '@boardsesh/shared-schema/generated';

/** What a Wi-Fi standard lets a network be called and a password be. No message ever repeats one. */

const MAX_NAME_BYTES = 32;
// Characters no name is typed with, and halves of an emoji. Postgres refuses some of them.
const UNUSABLE_IN_NAME = /[\p{Cc}\p{Cs}]/u;
const HAS_SOMETHING_TO_READ = /[^\s\p{C}\p{Default_Ignorable_Code_Point}]/u;
// A WPA passphrase: printable ASCII. Phones refuse to join with anything else.
const PASSPHRASE = /^[\x20-\x7E]{8,63}$/;

export const PASSWORD_ACCESS: Record<GymGuestWifiRow['passwordAccess'], GymGuestWifiPasswordAccess> = {
  open: 'OPEN',
  shared: 'SHARED',
  ask_staff: 'ASK_STAFF',
};

const STORED_ACCESS = { OPEN: 'open', SHARED: 'shared', ASK_STAFF: 'ask_staff' } as const;

export const SaveGymGuestWifiSchema = z.object({
  gymUuid: z.uuid('Invalid gym id'),
  ssid: z.string(),
  passwordAccess: z.enum(['OPEN', 'SHARED', 'ASK_STAFF']),
  password: z.string().nullish(),
});

const refused = (message: string, code: string) => new GraphQLError(message, { extensions: { code } });

/**
 * The network as it will be stored, with the password still readable. Nothing is
 * trimmed or cut: a space at the end of a name or a password is part of it, so
 * whatever can't be used is refused.
 */
export function usableNetwork({ ssid, passwordAccess, password }: z.infer<typeof SaveGymGuestWifiSchema>) {
  if (ssid.length === 0 || Buffer.byteLength(ssid, 'utf8') > MAX_NAME_BYTES) {
    throw refused(
      `A Wi-Fi name is 1 to ${MAX_NAME_BYTES} bytes long. Accents and emoji take more than one each.`,
      'GYM_WIFI_NAME',
    );
  }
  if (UNUSABLE_IN_NAME.test(ssid) || !HAS_SOMETHING_TO_READ.test(ssid)) {
    throw refused("That Wi-Fi name can't be used. Type it as it shows on a phone.", 'GYM_WIFI_NAME');
  }
  if (passwordAccess !== 'SHARED') {
    if (password != null) {
      throw refused('Only send a password when you share it.', 'GYM_WIFI_PASSWORD');
    }
    return { ssid, passwordAccess: STORED_ACCESS[passwordAccess], password: null };
  }
  if (password == null || !PASSPHRASE.test(password)) {
    throw refused(
      'A Wi-Fi password is 8 to 63 characters long: letters without accents, numbers, symbols and spaces.',
      'GYM_WIFI_PASSWORD',
    );
  }
  return { ssid, passwordAccess: STORED_ACCESS.SHARED, password };
}
