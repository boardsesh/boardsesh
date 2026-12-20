import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import type { S3Client } from '@aws-sdk/client-s3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FFMPEG_BIN, FFPROBE_BIN } from '../lib/help-clips';
import { loadProject, projectFrames, validateAssets, validateVideoId } from '../lib/marketing-video/project';
import { renderVideo } from '../lib/marketing-video/render';
import { createProject } from '../lib/marketing-video/scaffold';
import { renderOffline } from '../lib/marketing-video/sandbox';

const header = 'id = "recap"\nformat = "reel"\n';
const title = '[[scenes]]\ntype = "title"\ntext = "Your year on the wall"\nduration = 3\n';
const instagram = '[publish.instagram]\npost_id = "dec-2026"\ncaption = "caption.md"\nshare_to_feed = false\n';
const haveMediaTools = existsSync(FFMPEG_BIN) && existsSync(FFPROBE_BIN);
const scratch = resolve('.boardsesh/marketing-videos/tests');
let work: string;
let dir: string;

beforeEach(() => {
  mkdirSync(scratch, { recursive: true });
  work = mkdtempSync(join(scratch, 'render-'));
  dir = join(work, 'recap');
  createProject(dir, 'recap');
});

afterEach(() => rmSync(work, { force: true, recursive: true }));

function projectWith(source: string) {
  writeFileSync(join(dir, 'video.toml'), source);
  return loadProject(dir);
}

describe('Marketing video projects', () => {
  it('creates a complete template without a publishing instruction or any media', () => {
    const project = loadProject(dir);
    expect(project.instagram).toBeUndefined();
    expect(project.assets).toEqual({});
    expect(project.scenes.map((scene) => scene.type)).toEqual(['title', 'custom']);
    expect(projectFrames(project)).toBe(150);
    expect(() => createProject(dir, 'recap')).toThrow();
  });

  it('defaults to iOS and allows an Android scene in the same cut', () => {
    const story = '[[scenes]]\ntype = "app"\nstory = "year-recap-player--top-board"\nduration = 3\n';
    const project = projectWith(header + story + story + 'platform = "android"');
    expect(project.scenes).toMatchObject([{ platform: 'ios' }, { platform: 'android' }]);
    expect(() => projectWith(header + story.replace('3', '171'))).toThrow();
  });

  it('reads the reviewed caption only when publishing is explicit', () => {
    writeFileSync(join(dir, 'caption.md'), 'Try your next project!\n');
    expect(projectWith(header + title + instagram).instagram).toEqual({
      postId: 'dec-2026',
      shareToFeed: false,
      caption: 'Try your next project!',
    });
    writeFileSync(join(dir, 'caption.md'), ' ');
    expect(() => projectWith(header + title + instagram)).toThrow(/caption/);
    expect(() => projectWith(header + title)).not.toThrow();
  });

  it('checks Instagram tag limits without counting emails and URL fragments', () => {
    const caption = join(dir, 'caption.md');
    const atLimit = '#攀岩 '.repeat(30) + '@a.climber '.repeat(20) + 'crew@example.com https://example.com/#go';
    writeFileSync(caption, atLimit);
    expect(() => projectWith(header + title + instagram)).not.toThrow();
    for (const extra of ['#climbing', '@setter']) {
      writeFileSync(caption, atLimit + '\n' + extra);
      expect(() => projectWith(header + title + instagram)).toThrow(/30 hashtags and 20 @mentions/);
    }
    writeFileSync(caption, 'a'.repeat(2201));
    expect(() => projectWith(header + title + instagram)).toThrow(/2200/);
  });

  it.each([
    header.replace('recap', 'different') + title,
    header + title.replace('3', '2'),
    header + title + 'duraton = 8',
    header + title + instagram.replace('caption.md', '../caption.md'),
    header.replace('reel', 'landscape') + title + instagram,
    header + title + instagram.replace('post_id', 'postId'),
    header + title + '[[scenes]]\ntype="custom"\nfile="../secret.js"\nduration=5',
    header + title + '[[scenes]]\ntype="clip"\nasset="missing"\nduration=5',
  ])('rejects invalid, broken or ambiguous instructions (%#)', (recipe) => {
    expect(() => projectWith(recipe)).toThrow();
  });

  it('does not run custom scenes in Node and rejects symlinks in scene paths', () => {
    const path = join(dir, 'scenes/outro.js');
    writeFileSync(path, 'throw new Error("only in the renderer")');
    expect(() => loadProject(dir)).not.toThrow();
    renameSync(path, join(work, 'outside.js'));
    symlinkSync(join(work, 'outside.js'), path);
    expect(() => loadProject(dir)).toThrow(/symlinks/);
  });

  it('rejects unsafe paths and invalid asset metadata', () => {
    const clip = { sha256: '0'.repeat(64), ext: 'mp4' };
    expect(() => validateVideoId('../recap')).toThrow();
    expect(() => validateAssets({ '../clip': clip })).toThrow();
    expect(() => validateAssets({ clip: { ...clip, ext: 'js' } })).toThrow();
    expect(() => validateAssets({ clip: { ...clip, sha256: 'not-a-hash' } })).toThrow();
  });

  it('checks a cached clip against its committed SHA-256 before launching the encoder', async () => {
    const sha256 = '0'.repeat(64);
    writeFileSync(join(dir, 'assets.json'), JSON.stringify({ wall: { sha256, ext: 'mov' } }));
    writeFileSync(join(work, `${sha256}.mov`), 'wrong bytes');
    const project = projectWith(header + '[[scenes]]\ntype="clip"\nasset="wall"\nduration=4');
    await expect(
      renderVideo(project, { assetDir: work, output: join(work, 'out.mp4'), appClips: new Map() }),
    ).rejects.toThrow(/Checksum/);
  });
});

function makeAsset(ext: string, ...args: string[]) {
  const path = join(work, `source.${ext}`);
  execFileSync(FFMPEG_BIN, ['-loglevel', 'error', ...args, path]);
  const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
  renameSync(path, join(work, `${sha256}.${ext}`));
  return { sha256, ext };
}

describe('Marketing video media pipeline', () => {
  it.runIf(process.env.MARKETING_VIDEO_TEST_DOCKER === '1')(
    'renders a new project in the production sandbox without credentials',
    async () => {
      const client = {
        send: () => {
          throw new Error('Unexpected storage request');
        },
      } as unknown as S3Client;
      const result = await renderOffline(client, loadProject(dir), work);
      expect(result.toString('ascii', 4, 8)).toBe('ftyp');
      expect(result.indexOf('moov')).toBeGreaterThan(0);
      expect(result.indexOf('mdat')).toBeGreaterThan(result.indexOf('moov'));
    },
    180_000,
  );

  it.skipIf(!haveMediaTools)(
    'combines trimmed footage, app recording, still and looping music',
    async () => {
      const clip = makeAsset(
        'mp4',
        '-f',
        'lavfi',
        '-i',
        'color=red:s=320x240:r=24:d=2',
        '-f',
        'lavfi',
        '-i',
        'sine=d=2',
      );
      const photo = makeAsset('png', '-f', 'lavfi', '-i', 'color=blue:s=320x240', '-frames:v', '1');
      const music = makeAsset('wav', '-f', 'lavfi', '-i', 'sine=f=1000:d=0.5');
      writeFileSync(join(dir, 'assets.json'), JSON.stringify({ clip, photo, music }));
      const project = projectWith(
        header +
          `
      music="music"
      [[scenes]]
      type="clip"
      asset="clip"
      duration=1
      start=0.5
      fit="cover"
      [[scenes]]
      type="app"
      story="climbs--populated"
      duration=1
      [[scenes]]
      type="clip"
      asset="photo"
      duration=1`,
      );
      const appClips = new Map([[1, join(work, `${clip.sha256}.mp4`)]]);
      const output = join(work, 'mixed.mp4');
      await renderVideo(project, { output, appClips, assetDir: work });
      const bytes = readFileSync(output);
      expect(bytes.indexOf('moov')).toBeGreaterThan(0);
      expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat'));
      expect(bytes.subarray(0, bytes.indexOf('mdat')).includes('elst')).toBe(false);
      const pcm = execFileSync(FFMPEG_BIN, [
        '-loglevel',
        'error',
        '-ss',
        '2.3',
        '-t',
        '0.1',
        '-i',
        output,
        '-f',
        's16le',
        'pipe:1',
      ]);
      expect(pcm.some((byte) => byte !== 0)).toBe(true);
    },
    30_000,
  );

  it.runIf(process.env.MARKETING_VIDEO_TEST_BROWSER === '1')(
    'renders the starter Reel in offline Chromium',
    async () => {
      const output = join(work, 'template.mp4');
      await renderVideo(loadProject(dir), { output, appClips: new Map(), assetDir: work });
      expect(existsSync(output)).toBe(true);
    },
    60_000,
  );
});
