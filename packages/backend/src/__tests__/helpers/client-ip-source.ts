import { randomInt } from 'node:crypto';

const ADDRESSES_IN_NETWORK = 65_536;

/**
 * Hands out the addresses of one /16 (`'203.0'`), none twice until all 65,536
 * are used, so no test meets a limiter bucket another test filled. Drawing each
 * address at random does not promise that: two draws can be alike.
 *
 * Redis limiter keys outlive a run by up to two minutes, so each run starts at
 * its own place. Test files that a worker runs one after another share its
 * Redis database: two that count the same limit are best given a network each.
 */
export function clientIpSource(network: string): () => string {
  let position = randomInt(ADDRESSES_IN_NETWORK);
  return () => {
    position = (position + 1) % ADDRESSES_IN_NETWORK;
    return `${network}.${position >> 8}.${position & 255}`;
  };
}
