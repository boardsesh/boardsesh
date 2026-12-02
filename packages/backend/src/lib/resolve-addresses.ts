import { Resolver } from 'node:dns/promises';

/** Each address family gets this long; both run at once, well inside the callers' 5 s budgets. */
export const DNS_FAMILY_DEADLINE_MS = 2000;

class DnsFamilyTimeout extends Error {
  readonly code = 'ETIMEOUT';
  constructor(family: number) {
    super(`DNS lookup for IPv${family} addresses timed out`);
  }
}

/**
 * A and AAAA are asked separately, each on its own resolver with its own
 * deadline, so a family that fails or hangs (a broken AAAA server) never costs
 * the other family's answers. Only when neither family answers does the lookup
 * fail. Each resolver is cancelled when its family settles, so nothing is left
 * running after the call returns.
 */
export async function resolveAddresses(hostname: string): Promise<{ address: string; family: number }[]> {
  async function family(familyNumber: 4 | 6) {
    const resolver = new Resolver({ timeout: 1000, tries: 2 });
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      const query = familyNumber === 4 ? resolver.resolve4(hostname) : resolver.resolve6(hostname);
      const timedOut = new Promise<never>((_resolve, reject) => {
        deadline = setTimeout(() => reject(new DnsFamilyTimeout(familyNumber)), DNS_FAMILY_DEADLINE_MS);
        deadline.unref();
      });
      return (await Promise.race([query, timedOut])).map((address) => ({ address, family: familyNumber }));
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENODATA') return [];
      throw error;
    } finally {
      clearTimeout(deadline);
      resolver.cancel();
    }
  }
  const answers = await Promise.allSettled([family(4), family(6)]);
  const addresses = answers.flatMap((answer) => (answer.status === 'fulfilled' ? answer.value : []));
  if (!addresses.length) {
    const failure = answers.find((answer) => answer.status === 'rejected');
    const reason: unknown = failure?.status === 'rejected' ? failure.reason : undefined;
    throw reason instanceof Error ? reason : new Error('DNS returned no addresses');
  }
  return addresses;
}
