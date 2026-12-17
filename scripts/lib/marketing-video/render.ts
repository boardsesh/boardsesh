import type { Browser } from '@playwright/test';
import { execFile, spawn } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { FFMPEG_BIN, FFPROBE_BIN } from '../help-clips';
import { MAX_VIDEO_BYTES, projectFrames, sceneFrames, VIDEO_FPS, type Project, type VideoScene } from './project';
import { canvasFrames, type Dimensions } from './scenes';
import { fileDigest } from './storage';

const execute = promisify(execFile);
const common = ['-hide_banner', '-loglevel', 'error', '-xerror'];
const stills = new Set(['png', 'jpg', 'jpeg', 'webp']);
const audio = new Set(['wav', 'mp3', 'm4a', 'aac', 'flac']);
type RenderOptions = { output: string; assetDir: string; appClips: Map<number, string> };

// Restrict the demuxer *before* inspecting a file. Playlists and manifests can
// reference other files or network resources. The renderer accepts neither.
function inputOptions(path: string) {
  if (!lstatSync(path).isFile()) {
    throw new Error('Expected a regular media file');
  }
  const ext = extname(path).slice(1).toLowerCase();
  let format: string;
  if (stills.has(ext)) {
    return [
      '-protocol_whitelist',
      'file',
      '-f',
      'image2',
      '-pattern_type',
      'none',
      '-loop',
      '1',
      '-framerate',
      String(VIDEO_FPS),
    ];
  } else if (ext === 'webm') {
    format = 'matroska';
  } else if (['mp4', 'm4a', 'm4v', 'mov'].includes(ext)) {
    format = 'mov';
  } else if (audio.has(ext)) {
    format = ext;
  } else {
    throw new Error(`Unsupported media format: ${ext}`);
  }
  return ['-protocol_whitelist', 'file', '-f', format];
}

type Stream = {
  codec_type: string;
  codec_name: string;
  duration?: string;
  nb_frames?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  sample_rate?: string;
  channels?: number;
};

async function inspectMedia(path: string) {
  const { stdout } = await execute(FFPROBE_BIN, [
    '-v',
    'error',
    ...inputOptions(path),
    '-i',
    path,
    '-show_entries',
    'format=duration:stream=codec_type,codec_name,duration,nb_frames,width,height,pix_fmt,sample_rate,channels',
    '-of',
    'json',
  ]);
  const metadata = JSON.parse(stdout) as { format: { duration?: string }; streams: Stream[] };
  return {
    seconds: Number(metadata.format?.duration),
    video: metadata.streams.find((stream) => stream.codec_type === 'video'),
    audio: metadata.streams.find((stream) => stream.codec_type === 'audio'),
  };
}

function dimensionsFor(project: Project): Dimensions {
  return project.format === 'reel' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
}

export async function verifyVideo(project: Project, path: string): Promise<void> {
  if (lstatSync(path).size > MAX_VIDEO_BYTES) {
    throw new Error('Video exceeds 300 MB. Trim the cut or simplify the footage.');
  }
  const { video, audio, seconds } = await inspectMedia(path);
  const { width, height } = dimensionsFor(project);
  const frames = projectFrames(project);
  if (
    !video ||
    video.width !== width ||
    video.height !== height ||
    video.codec_name !== 'h264' ||
    video.pix_fmt !== 'yuv420p' ||
    Number(video.nb_frames) !== frames ||
    !Number.isFinite(seconds) ||
    Math.abs(seconds - frames / VIDEO_FPS) > 0.1 ||
    audio?.codec_name !== 'aac' ||
    audio.channels !== 2 ||
    audio.sample_rate !== '48000'
  ) {
    throw new Error(
      `Invalid MP4. Expected ${frames} H.264 frames at ${width}×${height} and stereo AAC audio. Found ${JSON.stringify({ video, audio, seconds })}`,
    );
  }
}

async function encode(args: string[], frames?: AsyncGenerator<Buffer>) {
  const encoder = spawn(FFMPEG_BIN, [...common, ...args], { stdio: ['pipe', 'ignore', 'pipe'] });
  let diagnostics = '';
  encoder.stderr.on('data', (chunk: Buffer) => {
    diagnostics = (diagnostics + chunk.toString()).slice(-4000);
  });
  const finished = new Promise<void>((resolve, reject) => {
    encoder.once('error', reject);
    encoder.once('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg stopped (${code}): ${diagnostics}`));
      }
    });
  });
  try {
    if (frames) {
      await Promise.all([finished, pipeline(frames, encoder.stdin)]);
    } else {
      encoder.stdin.end();
      await finished;
    }
  } finally {
    if (encoder.exitCode === null) {
      encoder.kill();
    }
  }
}

async function encodeScene(
  output: string,
  scene: VideoScene,
  { width, height }: Dimensions,
  source: string | AsyncGenerator<Buffer>,
) {
  const seconds = sceneFrames(scene) / VIDEO_FPS;
  const inputs: string[] = [];
  let useOriginalAudio = false;
  if (typeof source === 'string') {
    const still = stills.has(extname(source).slice(1));
    const start = scene.type === 'clip' ? scene.start : 0;
    if (still && start) {
      throw new Error('A still image cannot have a start time');
    }
    if (!still) {
      const media = await inspectMedia(source);
      const available = Number(media.video?.duration ?? media.seconds);
      if (!media.video || !Number.isFinite(available) || available + 0.1 < start + seconds) {
        throw new Error(`Expected at least ${start + seconds} seconds of footage in ${source}`);
      }
      useOriginalAudio = scene.type === 'clip' && !scene.muted && !!media.audio;
    }
    inputs.push(...inputOptions(source), '-ss', String(start), '-t', String(seconds), '-i', source);
  } else {
    inputs.push('-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', String(VIDEO_FPS), '-i', 'pipe:0');
  }
  if (!useOriginalAudio) {
    inputs.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
  }
  const cover = scene.type === 'clip' && scene.fit === 'cover';
  const fit = cover ? 'increase' : 'decrease';
  const size = `${width}:${height}`;
  const crop = cover ? `crop=${size}` : `pad=${size}:(ow-iw)/2:(oh-ih)/2`;
  const videoFilter = [
    'setpts=PTS-STARTPTS',
    `fps=${VIDEO_FPS}`,
    `scale=${size}:force_original_aspect_ratio=${fit}:force_divisible_by=2:out_range=tv:out_color_matrix=bt709`,
    'setsar=1',
    crop,
    'format=yuv420p',
    'tpad=stop_mode=clone:stop_duration=0.1',
  ];
  // Keep PCM between cuts. Encoding AAC per scene would introduce a small
  // encoder delay at every splice, eventually drifting away from the picture.
  await encode(
    [
      ...inputs,
      '-map',
      '0:v:0',
      '-map',
      useOriginalAudio ? '0:a:0' : '1:a:0',
      '-vf',
      videoFilter.join(','),
      '-af',
      'asetpts=PTS-STARTPTS,apad',
      '-t',
      String(seconds),
      '-c:v',
      'libx264',
      '-color_range',
      'tv',
      '-colorspace',
      'bt709',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-preset',
      'fast',
      '-crf',
      '18',
      '-maxrate',
      '20M',
      '-bufsize',
      '20M',
      '-bf',
      '0',
      '-c:a',
      'pcm_s16le',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-map_metadata',
      '-1',
      output,
    ],
    typeof source === 'string' ? undefined : source,
  );
}

async function assemble(project: Project, work: string, soundtrack: string | undefined) {
  const files = project.scenes.map((_, index) => `file '${index}.mov'\n`).join('');
  const list = join(work, 'segments.txt');
  writeFileSync(list, files);
  const track: string[] = [];
  if (soundtrack) {
    if (!(await inspectMedia(soundtrack)).audio) {
      throw new Error('Music must contain an audio track');
    }
    track.push(
      '-stream_loop',
      '-1',
      ...inputOptions(soundtrack),
      '-i',
      soundtrack,
      '-filter_complex',
      '[1:a:0]volume=0.22[music];[0:a:0][music]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95:level=false[mix]',
      '-map',
      '[mix]',
    );
  } else {
    track.push('-map', '0:a:0');
  }
  const output = join(work, 'result.mp4');
  await execute(FFMPEG_BIN, [
    ...common,
    '-f',
    'concat',
    '-safe',
    '1',
    '-i',
    list,
    ...track,
    '-map',
    '0:v:0',
    '-t',
    String(projectFrames(project) / VIDEO_FPS),
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ac',
    '2',
    '-ar',
    '48000',
    '-movflags',
    '+faststart',
    '-use_editlist',
    '0',
    output,
  ]);
  await verifyVideo(project, output);
  return output;
}

export async function renderVideo(project: Project, { output, assetDir, appClips }: RenderOptions): Promise<void> {
  const verified = new Map<string, string>();
  for (const [name, { sha256, ext }] of Object.entries(project.assets)) {
    const path = resolve(assetDir, `${sha256}.${ext}`);
    if (!lstatSync(path).isFile() || (await fileDigest(path)) !== sha256) {
      throw new Error(`Checksum mismatch for ${name}`);
    }
    verified.set(name, path);
  }
  mkdirSync(dirname(output), { recursive: true });
  const work = mkdtempSync(join(dirname(output), '.render-'));
  const dimensions = dimensionsFor(project);
  let browser: Browser | undefined;
  try {
    for (const [index, scene] of project.scenes.entries()) {
      let source: string | AsyncGenerator<Buffer> | undefined;
      if (scene.type === 'clip') {
        source = verified.get(scene.asset);
      } else if (scene.type === 'app') {
        source = appClips.get(index);
      } else {
        const { chromium } = await import('@playwright/test');
        browser ??= await chromium.launch({ args: ['--font-render-hinting=none'] });
        source = canvasFrames(browser, project.dir, scene, dimensions);
      }
      if (!source) {
        throw new Error(`No footage for scene ${index + 1}`);
      }
      await encodeScene(join(work, `${index}.mov`), scene, dimensions, source);
    }
    const result = await assemble(project, work, project.music ? verified.get(project.music) : undefined);
    renameSync(result, output);
  } finally {
    await browser?.close();
    rmSync(work, { recursive: true, force: true });
  }
}
