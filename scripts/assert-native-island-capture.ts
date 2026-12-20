import { readFileSync } from 'node:fs';
import { extractScreenshotIsland } from './lib/screenshot-island';

// Validate the expanded system surface, not merely a nonempty phone screenshot.
const file = process.argv[2];
if (!file) {
  throw new Error('Expected the native screenshot filename');
}
extractScreenshotIsland(readFileSync(file)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
