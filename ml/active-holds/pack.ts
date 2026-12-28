// Produce a single HTML file on stdout. Optionally include local examples.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { z } from 'zod';
import { parseCatalogue } from './search';

const root = dirname(fileURLToPath(import.meta.url));

const manifest = z.object({
  layout: z.string().min(1),
  rows: z.union([z.literal(12), z.literal(18)]),
  catalogue: z.string(),
  examples: z
    .array(
      z.object({
        image: z.string(),
        anchors: z.array(z.tuple([z.number(), z.number()])).length(4),
        top: z.number().int(),
        bottom: z.number().int(),
      }),
    )
    .min(1),
});

async function embedExamples(path: string) {
  const { layout, rows, catalogue, examples } = manifest.parse(JSON.parse(await readFile(path, 'utf8')));
  const climbs = parseCatalogue(await readFile(resolve(dirname(path), catalogue), 'utf8'), rows);
  const photos = await Promise.all(
    examples.map(async ({ image, ...grid }) => {
      const bytes = await readFile(resolve(dirname(path), image));
      if (bytes.readUInt16BE(0) !== 0xffd8) {
        throw new Error('Use JPEG demo photos.');
      }
      return { ...grid, image: 'data:image/jpeg;base64,' + bytes.toString('base64') };
    }),
  );
  // Keep untrusted climb names inside the JSON literal, even in a script tag.
  const payload = JSON.stringify({ layout, rows, catalogue: climbs, examples: photos }).replaceAll('<', '\\u003c');
  return 'globalThis.activeHoldsDemo=' + payload + ';';
}

async function pack(path?: string) {
  const result = await build({
    configFile: false,
    root,
    logLevel: 'silent',
    build: {
      write: false,
      lib: { entry: resolve(root, 'lab.ts'), name: 'ActiveHolds', formats: ['iife'] },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  const script = outputs
    .flatMap((output) => ('output' in output ? output.output : []))
    .find((chunk) => chunk.type === 'chunk');
  if (!script || script.type !== 'chunk') {
    throw new Error('Could not build lab script.');
  }
  const css = await readFile(resolve(root, 'lab.css'), 'utf8');
  const html = await readFile(resolve(root, 'index.html'), 'utf8');
  const demo = path ? await embedExamples(path) : '';
  process.stdout.write(
    html
      .replace('<link rel="stylesheet" href="./lab.css" />', () => '<style>' + css + '</style>')
      .replace('<script type="module" src="./lab.ts"></script>', () => '<script>' + demo + script.code + '</script>'),
  );
}

pack(process.argv[2]).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Could not pack the lab.');
  process.exitCode = 1;
});
