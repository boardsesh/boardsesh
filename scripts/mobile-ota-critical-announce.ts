/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { preflightStagedPromotion } from './mobile-ota-promote-staged.ts';
import { verifyServedExport } from './mobile-ota-promote.ts';
import { PLATFORMS } from './lib/ota-stable.ts';
import { publishCriticalOtaAnnouncements } from './lib/critical-ota-announcement.ts';

/** Repair notification delivery without re-running any production publication. */
export async function announceCriticalStagedOta(options: {
  stage: string;
  sourceSha: string;
  manifestUrl: string;
  repository: string;
  token: string;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const evidence = JSON.parse(readFileSync(join(options.stage, 'critical-supersession.json'), 'utf8')) as unknown;
  if (
    typeof evidence !== 'object' ||
    evidence === null ||
    !('status' in evidence) ||
    evidence.status !== 'complete' ||
    !('sourceSha' in evidence) ||
    evidence.sourceSha !== options.sourceSha
  )
    throw new Error('A completed critical publication for this source SHA is required before notification.');
  const preflight = preflightStagedPromotion(options.stage, options.sourceSha);
  const fetchImpl = options.fetchImpl ?? fetch;
  // Recheck both live identities before creating either notification. A later
  // rollback or superseding publication must never resurrect stale advice.
  const announcements = await Promise.all(
    PLATFORMS.map(async (platform) => ({
      schemaVersion: 1 as const,
      platform,
      runtimeVersion: preflight.receipt.platforms[platform].runtimeVersion,
      updateId: await verifyServedExport(
        options.manifestUrl,
        preflight.exports[platform],
        preflight.receipt.platforms[platform].runtimeVersion,
        fetchImpl,
        'production',
      ),
      publishedAt: new Date().toISOString(),
    })),
  );
  await publishCriticalOtaAnnouncements({
    announcements,
    repository: options.repository,
    sourceSha: options.sourceSha,
    token: options.token,
    fetchImpl,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== '--stage' || args[2] !== '--source-sha' || !args[1] || !args[3]) {
    console.error('Usage: mobile-ota-critical-announce.ts --stage <restored-stage> --source-sha <published-sha>');
    process.exitCode = 1;
  } else {
    announceCriticalStagedOta({
      stage: args[1],
      sourceSha: args[3],
      manifestUrl: process.env.EXPO_UPDATES_URL ?? 'https://updates.boardsesh.com/manifest',
      repository: process.env.GITHUB_REPOSITORY ?? '',
      token: process.env.GITHUB_TOKEN ?? '',
    }).catch((error: unknown) => {
      console.error(`[ota-critical-announce] ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    });
  }
}
