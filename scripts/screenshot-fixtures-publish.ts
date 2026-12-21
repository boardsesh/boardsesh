import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createFixtureSnapshotArchive } from './lib/screenshot-fixture-archive';
import { DEFAULT_SCREENSHOT_FIXTURES_DIR } from './lib/screenshot-fixtures';

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((argument) => argument !== '--');
  const archiveIndex = args.indexOf('--archive');
  let archivePath: string | undefined;
  if (archiveIndex !== -1) {
    archivePath = args[archiveIndex + 1];
    if (!archivePath || archivePath.startsWith('--')) {
      throw new Error('--archive requires an output path');
    }
    args.splice(archiveIndex, 2);
  }
  if (args.length > 1 || args.some((argument) => argument.startsWith('--'))) {
    throw new Error(
      'Usage: vp run mobile:screenshot-fixtures-publish -- [--archive output.json.gz] [recording-directory]',
    );
  }
  if (!archivePath) {
    throw new Error('Public upload of recorded fixtures is disabled. Use --archive for private review only.');
  }
  const directory = resolve(args[0] ?? DEFAULT_SCREENSHOT_FIXTURES_DIR);
  const { compressed, reference } = createFixtureSnapshotArchive(directory);
  writeFileSync(resolve(archivePath), compressed, { flag: 'wx', mode: 0o600 });
  console.log(JSON.stringify({ sha256: reference.sha256, bytes: reference.bytes, files: reference.files }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Fixture snapshot publishing failed');
  process.exitCode = 1;
});
