import { projectHolds } from '@boardsesh/active-holds';
import { z } from 'zod';

const id = z.number().int().nonnegative();
const example = z.object({
  image: z.string().min(1),
  anchors: z.array(z.tuple([z.number(), z.number()])).length(4),
});

const map = z
  .object({
    geometry: z.object({
      boardWidth: z.number().positive(),
      boardHeight: z.number().positive(),
      holdTargets: z.array(z.object({ id, cx: z.number(), cy: z.number() })).min(4),
    }),
    references: z.array(id).length(4),
    lighting: z.enum(['glow', 'point', 'diffuse']),
    ledPosition: z.enum(['below', 'inset']).optional(),
    roles: z.array(id).min(1),
  })
  .refine((spec) => !spec.ledPosition || spec.lighting === 'point', 'LED positions apply only to point lights.')
  .refine(({ geometry, references }) => {
    // Check duplicates, missing IDs and degenerate reference quads in the
    // packer, before somebody opens the demo on their phone.
    try {
      projectHolds(
        512,
        512,
        [
          [10, 10],
          [500, 10],
          [500, 500],
          [10, 500],
        ],
        geometry,
        references,
      );
      return true;
    } catch {
      return false;
    }
  }, 'Choose four distinct reference holds on this layout, clockwise from top left.');

const common = z.object({ layout: z.string().min(1), catalogue: z.string().min(1) });
export const manifest = z.union([
  common.extend({
    rows: z.union([z.literal(12), z.literal(18)]),
    map: z.never().optional(),
    examples: z.array(example.extend({ top: z.number().int(), bottom: z.number().int() })).min(1),
  }),
  common.extend({
    rows: z.never().optional(),
    map,
    examples: z.array(example).min(1),
  }),
]);

export type MapSpec = z.infer<typeof map>;
export type Manifest = z.infer<typeof manifest>;
