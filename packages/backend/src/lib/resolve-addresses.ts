import { Resolver } from 'node:dns/promises';

/**
 * Each lookup owns its resolver so its deadline cancels only its own DNS queries.
 * A and AAAA are asked separately: when one family fails (a broken AAAA
 * server, a timeout) the other family's answers still count. Only when neither
 * family answers does the lookup fail.
 */
export async function resolveAddresses(hostname: string): Promise<{ address: string; family: number }[]> {
  const resolver = new Resolver({ timeout: 2500, tries: 2 });
  const deadline = setTimeout(() => resolver.cancel(), 5000);
  deadline.unref();
  async function records(query: Promise<string[]>, family: number) {
    try {
      return (await query).map((address) => ({ address, family }));
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENODATA') return [];
      throw error;
    }
  }
  try {
    const answers = await Promise.allSettled([
      records(resolver.resolve4(hostname), 4),
      records(resolver.resolve6(hostname), 6),
    ]);
    const addresses = answers.flatMap((answer) => (answer.status === 'fulfilled' ? answer.value : []));
    if (!addresses.length) {
      const failure = answers.find((answer) => answer.status === 'rejected');
      const reason: unknown = failure?.status === 'rejected' ? failure.reason : undefined;
      throw reason instanceof Error ? reason : new Error('DNS returned no addresses');
    }
    return addresses;
  } finally {
    clearTimeout(deadline);
    resolver.cancel();
  }
}
