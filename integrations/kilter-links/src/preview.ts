import { contentFor } from './reply.ts';
import { matchShare } from './match.ts';
import { resolveShare } from './catalogue.ts';

// Read-only replay. No Reddit SDK, credentials or writes.
for (const input of process.argv.slice(2)) {
  const share = matchShare({ title: input });
  try {
    const card = share && (await resolveShare(share));
    const result = share && card && contentFor(share, card);
    console.log(result ? JSON.stringify(result) : 'Skip: no single verified share');
  } catch {
    console.error('Lookup failed. No reply.');
    process.exitCode = 1;
  }
}
