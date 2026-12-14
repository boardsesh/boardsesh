import { Resolver } from 'node:dns/promises';

/** In tolerant mode each address family gets this long; both run at once. */
export const DNS_FAMILY_DEADLINE_MS = 2000;

type ResolvedAddress = { address: string; family: number };

async function records(query: Promise<string[]>, family: number): Promise<ResolvedAddress[]> {
  try {
    return (await query).map((address) => ({ address, family }));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENODATA') {
      return [];
    }
    throw error;
  }
}

/**
 * Each lookup owns its resolver so its deadline cancels only its own DNS queries.
 *
 * By default a failure in either family fails the lookup. `safe-image-fetch`
 * checks these answers and then lets `fetch` resolve the host again, so an
 * answer it never saw could be a private address. Callers that pin the
 * connection to an address from this very answer (the webhook transport's
 * `getPublicHttps`) may pass `tolerateOneFamily`: A and AAAA then run on
 * separate resolvers with 2 s each, and one family failing or hanging no longer
 * costs the other family's answers.
 */
export async function resolveAddresses(
  hostname: string,
  { tolerateOneFamily = false }: { tolerateOneFamily?: boolean } = {},
): Promise<ResolvedAddress[]> {
  if (tolerateOneFamily) {
    return resolveEachFamily(hostname);
  }
  const resolver = new Resolver({ timeout: 2500, tries: 2 });
  const deadline = setTimeout(() => resolver.cancel(), 5000);
  deadline.unref();
  try {
    const addresses = (
      await Promise.all([records(resolver.resolve4(hostname), 4), records(resolver.resolve6(hostname), 6)])
    ).flat();
    if (!addresses.length) {
      throw new Error('DNS returned no addresses');
    }
    return addresses;
  } finally {
    clearTimeout(deadline);
    resolver.cancel();
  }
}

class DnsFamilyTimeout extends Error {
  readonly code = 'ETIMEOUT';
  constructor(family: number) {
    super(`DNS lookup for IPv${family} addresses timed out`);
  }
}

async function resolveEachFamily(hostname: string): Promise<ResolvedAddress[]> {
  async function family(familyNumber: 4 | 6) {
    const resolver = new Resolver({ timeout: 1000, tries: 2 });
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      const query = familyNumber === 4 ? resolver.resolve4(hostname) : resolver.resolve6(hostname);
      const timedOut = new Promise<never>((_resolve, reject) => {
        deadline = setTimeout(() => reject(new DnsFamilyTimeout(familyNumber)), DNS_FAMILY_DEADLINE_MS);
        deadline.unref();
      });
      return await records(Promise.race([query, timedOut]), familyNumber);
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
