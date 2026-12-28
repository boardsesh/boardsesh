// CLI for local, explicitly labelled images. No network requests or catalogue access.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import {
  DEFAULT_THRESHOLD,
  diffuseConfidence,
  features,
  glowFeatures,
  projectHolds,
  predict,
  projectGrid,
  scanSize,
  automaticHolds,
} from '@boardsesh/active-holds';
import { fit, type Observation } from './fit';

const common = z.object({
  image: z.string().min(1),
  anchors: z.array(z.tuple([z.number(), z.number()])).length(4),
  active: z.array(z.number().int().nonnegative()),
  ignore: z.array(z.number().int().nonnegative()).default([]),
  split: z.enum(['train', 'test']),
});

const sample = z.union([
  common.extend({
    lighting: z.literal('point').default('point'),
    geometry: z.never().optional(),
    rows: z.union([z.literal(12), z.literal(18)]),
    top: z.number().int(),
    bottom: z.number().int(),
  }),
  common.extend({
    lighting: z.enum(['point', 'glow', 'diffuse']),
    geometry: z.object({
      boardWidth: z.number().positive(),
      boardHeight: z.number().positive(),
      holdTargets: z.array(z.object({ id: z.number().int().nonnegative(), cx: z.number(), cy: z.number() })).min(4),
    }),
    references: z.array(z.number().int().nonnegative()).length(4),
  }),
]);

async function run(file: string) {
  const entries = z
    .array(sample)
    .min(1)
    .parse(JSON.parse(await readFile(file, 'utf8')));
  const { lighting } = entries[0];
  const modelName = { point: 'model', glow: 'glowModel', diffuse: 'diffuseModel' }[lighting];
  const examples: Observation[] = [];
  const validation: (Observation & { ignored: boolean; cap: number })[][] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const path = resolve(dirname(file), entry.image);
    if (entry.lighting !== lighting) {
      throw new Error('Train each lighting type separately.');
    }
    const positions = entry.geometry ? new Set(entry.geometry.holdTargets.map((hold) => hold.id)) : null;
    if (
      [...entry.active, ...entry.ignore].some((id) =>
        'rows' in entry ? id < 1 || id > entry.rows * 11 : !positions?.has(id),
      )
    ) {
      throw new Error('Label outside grid.');
    }
    const photo = sharp(path);
    const { autoOrient } = await photo.metadata();
    const { width, height, toScanPoint } = scanSize(autoOrient.width, autoOrient.height);
    const pixels = await photo
      .autoOrient()
      .resize(width, height, { fit: 'fill' })
      .toColourspace('srgb')
      .ensureAlpha()
      .raw()
      .toBuffer();
    const image = { width, height, data: new Uint8ClampedArray(pixels) };
    const fingerprint = createHash('sha256').update(pixels).digest('hex');
    if (seen.has(fingerprint)) {
      throw new Error('Use each image once, in one split.');
    }
    seen.add(fingerprint);
    const anchors = entry.anchors.map(toScanPoint);
    const grid =
      'rows' in entry
        ? projectGrid(width, height, anchors, entry.rows, entry.top, entry.bottom)
        : projectHolds(width, height, anchors, entry.geometry, entry.references);
    const observations = grid.map((cell) => ({
      ignored: entry.ignore.includes(cell.holdId),
      cap: entry.lighting === 'diffuse' ? diffuseConfidence(image, cell) : 1,
      vector: lighting === 'point' ? features(image, cell) : glowFeatures(image, cell),
      lit: entry.active.includes(cell.holdId),
    }));
    if (entry.split === 'train') {
      examples.push(...observations.filter((cell) => !cell.ignored));
    } else {
      validation.push(observations);
    }
  }
  const model = fit(examples);
  const counts = (samples: (typeof validation)[number]) => {
    const measured = samples.filter((sample) => !sample.ignored);
    const positives = measured.filter((sample) => sample.lit).length;
    const scanned = samples.map(({ vector, cap }, index) => ({
      holdId: index + 1,
      score: Math.min(cap, predict(model, vector)),
    }));
    const ids = automaticHolds(scanned);
    const selected = samples.filter((sample, index) => !sample.ignored && ids.has(index + 1));
    const hits = selected.filter((sample) => sample.lit).length;
    const raw = scanned.filter((cell) => cell.score >= DEFAULT_THRESHOLD).length;
    return { cells: measured.length, positives, hits, missed: positives - hits, extra: selected.length - hits, raw };
  };
  console.error({ trainingCells: examples.length, test: validation.map(counts) });
  console.log(`export const ${modelName} = ${JSON.stringify(model, null, 2)};`);
}

run(process.argv[2]).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Could not train.');
  process.exitCode = 1;
});
