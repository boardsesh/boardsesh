import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const packageRoot = fileURLToPath(new URL('..', import.meta.url));
export const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
manifest.version = process.env.MCP_RELEASE_VERSION ?? manifest.version;
// The release planner produces stable semver only. Reject invalid input before
// interpolating a version into any path or tag.
if (!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(manifest.version)) {
  throw new Error('Invalid MCP package version.');
}
