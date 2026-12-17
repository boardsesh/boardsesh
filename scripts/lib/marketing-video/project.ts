import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parse } from 'smol-toml';
import { z } from 'zod';

export const MAX_VIDEO_BYTES = 300_000_000;
export const VIDEO_FPS = 30;
const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'Use lowercase letters, numbers and hyphens for IDs');
const assetName = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/, 'Use a short asset name without spaces or slashes')
  .refine((name) => !Object.hasOwn(Object.prototype, name), 'Reserved asset name');
const asset = z.strictObject({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  ext: z.enum(['mp4', 'mov', 'webm', 'm4v', 'png', 'jpg', 'jpeg', 'webp', 'wav', 'mp3', 'm4a', 'aac', 'flac']),
});
const assetList = z.record(assetName, asset);
const duration = z
  .number()
  .min(1 / VIDEO_FPS)
  .max(900);
const scene = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('title'),
    text: z.string().trim().min(1).max(100),
    subtitle: z.string().trim().min(1).max(100).optional(),
    duration,
  }),
  z.strictObject({
    type: z.literal('app'),
    // Match mobile-stories.ts without importing the Metro harness into CI.
    story: z
      .string()
      .max(128)
      .regex(/^[a-z0-9]+(?:--?[a-z0-9]+)*$/),
    platform: z.enum(['ios', 'android']).default('ios'),
    duration: duration.max(170),
  }),
  z.strictObject({
    type: z.literal('clip'),
    asset: assetName,
    duration,
    start: z.number().nonnegative().default(0),
    fit: z.enum(['contain', 'cover']).default('contain'),
    muted: z.boolean().default(false),
  }),
  z.strictObject({
    type: z.literal('custom'),
    file: z.string().regex(/^scenes\/[a-zA-Z0-9_-]+\.js$/, 'Use scenes/<name>.js'),
    duration,
  }),
]);
const recipe = z.strictObject({
  id,
  format: z.enum(['reel', 'landscape']),
  music: assetName.optional(),
  scenes: z.array(scene).min(1).max(200),
  publish: z
    .strictObject({
      instagram: z.strictObject({
        post_id: id,
        caption: z.string().regex(/^[a-zA-Z0-9_-]+\.(md|txt)$/, 'Use a caption file beside video.toml'),
        share_to_feed: z.boolean().default(true),
      }),
    })
    .optional(),
});

export type VideoScene = z.infer<typeof scene>;
export type AppScene = Extract<VideoScene, { type: 'app' }>;
export type Project = Omit<z.infer<typeof recipe>, 'publish'> & {
  dir: string;
  assets: Record<string, { sha256: string; ext: string }>;
  instagram?: { postId: string; caption: string; shareToFeed: boolean };
};

export function validateVideoId(input: string): string {
  return id.parse(input);
}

export function validateAssetName(input: string): string {
  return assetName.parse(input);
}

export function validateAssets(input: unknown): Project['assets'] {
  return assetList.parse(input);
}

export function sceneFrames(scene: VideoScene): number {
  return Math.round(scene.duration * VIDEO_FPS);
}

export function projectFrames(project: Pick<Project, 'scenes'>): number {
  return project.scenes.reduce((frames, scene) => frames + sceneFrames(scene), 0);
}

// CI reads these files before rendering. Keep all paths inside the reviewed project
// and never execute a custom script while loading a recipe or promoting a video.
export function readProjectText(dir: string, file: string): string {
  const segments = file.split('/');
  let path = dir;
  for (const segment of segments) {
    if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(segment)) {
      throw new Error(`Invalid project path: ${file}`);
    }
    path = join(path, segment);
    if (lstatSync(path).isSymbolicLink()) {
      throw new Error(`Project paths cannot include symlinks: ${file}`);
    }
  }
  const stats = lstatSync(path);
  if (!stats.isFile() || stats.size > 256 * 1024) {
    throw new Error(`Expected a text file of at most 256 KiB: ${file}`);
  }
  return readFileSync(path, 'utf8');
}

export function loadProject(directory: string): Project {
  const dir = resolve(directory);
  if (!lstatSync(dir).isDirectory()) {
    throw new Error(`Expected a project directory: ${dir}`);
  }
  const raw = parse(readProjectText(dir, 'video.toml'), { unsafeKeyBehaviour: 'throw', maxDepth: 10 });
  const { publish, ...config } = recipe.parse(raw);
  if (config.id !== basename(dir)) {
    throw new Error('Video ID must match the project folder');
  }
  const assets = existsSync(join(dir, 'assets.json'))
    ? validateAssets(JSON.parse(readProjectText(dir, 'assets.json')))
    : {};
  const project: Project = { ...config, dir, assets };
  const frames = projectFrames(project);
  if (frames > VIDEO_FPS * 900 || (config.format === 'reel' && frames < VIDEO_FPS * 3)) {
    throw new Error('Videos must be at most 15 minutes. Reels must last at least 3 seconds.');
  }
  const required = config.music ? [config.music] : [];
  for (const scene of config.scenes) {
    if (scene.type === 'clip') {
      required.push(scene.asset);
    }
    if (scene.type === 'custom') {
      readProjectText(dir, scene.file);
    }
  }
  for (const name of required) {
    if (!Object.hasOwn(assets, name)) {
      throw new Error(`Missing ${name} in assets.json. Import it with video:add.`);
    }
  }
  if (publish) {
    if (config.format !== 'reel') {
      throw new Error('Only a reel can request Instagram publishing');
    }
    const { post_id, caption, share_to_feed } = publish.instagram;
    const captionText = readProjectText(dir, caption).trim();
    if (captionText.length === 0 || Array.from(captionText).length > 2200 || captionText.includes('\0')) {
      throw new Error('Supply an Instagram caption between 1 and 2200 characters');
    }
    // Count clear tags without treating email addresses or URL anchors as tags.
    // https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media#query-string-parameters
    const hashtags = captionText.match(/(?:^|[\s(,])#[\p{L}\p{N}_]+/gu);
    const mentions = captionText.match(/(?:^|[\s(,])@[a-zA-Z0-9_][a-zA-Z0-9._]*/g);
    if ((hashtags?.length ?? 0) > 30 || (mentions?.length ?? 0) > 20) {
      throw new Error('Instagram captions allow up to 30 hashtags and 20 @mentions');
    }
    project.instagram = { postId: post_id, caption: captionText, shareToFeed: share_to_feed };
  }
  return project;
}
