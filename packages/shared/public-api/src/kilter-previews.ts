import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

extendZodWithOpenApi(z);

export const KILTER_PREVIEWS_PER_ADDRESS = 60;

const uuid = z
  .string()
  .regex(/^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/)
  .openapi({
    description: 'Public Kilter climb ID from the shared link, in lowercase. Preserve its hyphens if present.',
    example: '9c148ce710184d489401fc7c17caee4c',
  });

/** Check for duplicate keys before converting the query to an object. */
export const KilterPreviewQuerySchema = z.strictObject({
  uuid,
  angle: z
    .string()
    .regex(/^(?:0|5|[1-6][05]|70)$/)
    .openapi({
      description: 'Board angle in degrees from 0 through 70 in steps of 5, without leading zeroes.',
      example: '35',
    }),
});

export const KilterPreviewSchema = z
  .strictObject({
    uuid,
    angle: z.number().int().min(0).max(70).multipleOf(5).openapi({ multipleOf: 5 }),
    layoutId: z
      .union([z.literal(1), z.literal(8)])
      .openapi({ description: '1 for Kilter Original, 8 for Kilter Homewall.' }),
    sizeId: z
      .number()
      .int()
      .positive()
      .openapi({ description: 'Smallest compatible product size on this layout, ranked by height then width.' }),
    setIds: z
      .array(z.number().int().positive())
      .min(1)
      .openapi({ description: 'Required hold sets on the selected size, in catalogue order.' }),
    setup: z.string().min(1).openapi({ description: 'Readable layout, size and hold sets shown in the diagram.' }),
    name: z.string().min(1).max(100),
    setter: z.string().min(1).max(100).openapi({ description: 'Public setter name as it appears on the climb.' }),
    title: z.string().min(1).openapi({ description: 'Open Graph title for the shared angle.' }),
    description: z.string().min(1).openapi({ description: 'Open Graph description of the climb.' }),
    url: z
      .string()
      .url()
      .startsWith('https://www.boardsesh.com/kilter/')
      .openapi({ description: 'Boardsesh climb permalink (og:url).' }),
    shortUrl: z
      .string()
      .regex(/^https:\/\/bse\.sh\/c\/[A-Za-z0-9]{8}$/)
      .nullable()
      .optional()
      .openapi({ description: 'Optional short link from POST. Use url if absent or null.' }),
    image: z.string().url().startsWith('https://api.boardsesh.com/v1/previews/kilter.jpg?').nullable().openapi({
      description: 'Aura card (og:image), or null when images are disabled or the climb cannot be drawn.',
    }),
  })
  .openapi('KilterPreview', {
    additionalProperties: true,
    example: {
      uuid: '9c148ce710184d489401fc7c17caee4c',
      angle: 35,
      layoutId: 8,
      sizeId: 26,
      setIds: [26, 28, 29],
      setup: 'Homewall · 10×12 · Mainline + both kickers',
      name: '#GFO Scheune - A tribute to Thüringen',
      setter: 'Matthiashas',
      title: '#GFO Scheune - A tribute to Thüringen, V5 (6c+) Kilter climb at 35°',
      description:
        '#GFO Scheune - A tribute to Thüringen is V5 (6c+) on Kilter Board Homewall · 10×12 · Mainline + both kickers at 35°, set by Matthiashas. 4 sends, rated 3 of 5. Light it on your board with Boardsesh.',
      url: 'https://www.boardsesh.com/kilter/homewall/10x12-mainline/main-kicker_main_aux-kicker/35/view/gfo-scheune-a-tribute-to-thringen-9c148ce710184d489401fc7c17caee4c',
      image: 'https://api.boardsesh.com/v1/previews/kilter.jpg?uuid=9c148ce710184d489401fc7c17caee4c&angle=35',
    },
  });
export type KilterPreview = z.infer<typeof KilterPreviewSchema>;

export const PublicShareQuerySchema = z.strictObject({
  path: z.string().min(2).max(2048).startsWith('/').openapi({
    description:
      'Public Boardsesh path or /share-links/{prefix}/{code} for a bse.sh link. No host, private link or credentials.',
    example: '/setter/Matthiashas',
  }),
});
export const PublicSharePreviewSchema = z
  .strictObject({
    name: z.string().min(1),
    title: z.string().min(1),
    description: z.string().min(1),
    url: z.union([
      z.string().url().startsWith('https://www.boardsesh.com/'),
      z.string().regex(/^https:\/\/bse\.sh\/[cputsgb]\/[A-Za-z0-9]{8}$/),
    ]),
    image: z.string().url().startsWith('https://api.boardsesh.com/v1/previews/share.jpg?').nullable(),
  })
  .openapi('PublicSharePreview', {
    additionalProperties: true,
    example: {
      name: 'Training day',
      title: 'Training day · 12',
      description: '12 climbs · Kilter playlist',
      url: 'https://www.boardsesh.com/playlists/62c90c59-f077-47ec-8fa9-d8b427bc78f6',
      image: 'https://api.boardsesh.com/v1/previews/share.jpg?path=%2Fplaylists%2F62c90c59-f077-47ec-8fa9-d8b427bc78f6',
    },
  });
