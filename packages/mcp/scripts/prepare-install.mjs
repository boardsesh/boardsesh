// Run from a downloaded artifact outside the repository. Install the actual
// tarball as a dependency so the package manager creates the CLI shim too.
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const artifacts = fileURLToPath(new URL('.', import.meta.url));
const consumer = path.resolve(process.argv[2]);
const archives = (await readdir(artifacts)).filter((filename) => /^boardsesh-mcp-\d+\.\d+\.\d+\.tgz$/.test(filename));
if (archives.length !== 1) {
  throw new Error('Expected exactly one MCP package archive.');
}
const [archive] = archives;
await mkdir(consumer, { recursive: true });
for (const filename of [archive, 'smoke.mjs']) {
  await copyFile(path.join(artifacts, filename), path.join(consumer, filename));
}
await writeFile(
  path.join(consumer, 'package.json'),
  JSON.stringify({
    private: true,
    dependencies: { '@boardsesh/mcp': `file:./${archive}`, '@modelcontextprotocol/client': '2.4.0' },
  }),
);
