import type { Browser, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { brandColorsDark, marketingSurfaces } from '../../../packages/shared/velvet-tokens/src/index';
import { readProjectText, sceneFrames, type VideoScene } from './project';

export type Dimensions = { width: number; height: number };
type CanvasScene = Extract<VideoScene, { type: 'custom' | 'title' }>;
type Frame = Dimensions & {
  frame: number;
  frames: number;
  progress: number;
  colors: typeof brandColorsDark;
  ctx: CanvasRenderingContext2D;
};

function font(name: string): string {
  const path = new URL(`../../../marketing/showcase-video/fonts/${name}.woff2`, import.meta.url);
  return `url(data:font/woff2;base64,${readFileSync(path).toString('base64')})`;
}

async function prepareStage(page: Page, { width, height }: Dimensions): Promise<void> {
  // The document has an opaque origin. Never open a PR-supplied file:// page,
  // import a scene in Node or expose local files via an HTTP server.
  await page.setContent(`<!doctype html>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">
    <style>
      @font-face { font-family: 'Inter Tight'; src: ${font('InterTight-latin-var')}; font-weight: 100 900; }
      @font-face { font-family: 'Instrument Serif'; src: ${font('InstrumentSerif-Italic-latin')}; font-style: italic; }
    </style>
    <canvas width="${width}" height="${height}"></canvas>`);
  await page.evaluate(async () => {
    await document.fonts.load('800 96px "Inter Tight"');
    await document.fonts.load('italic 64px "Instrument Serif"');
  });
}

// This function runs in Chromium. The title reveal and illuminated holds are
// functions of the frame index so late or slow frames never change the timing.
function paintFrame({
  dimensions,
  scene,
  frame,
  frames,
  colors,
  surface,
}: {
  dimensions: Dimensions;
  scene: CanvasScene;
  frame: number;
  frames: number;
  colors: typeof brandColorsDark;
  surface: typeof marketingSurfaces.dark;
}): string {
  const { width, height } = dimensions;
  const progress = frame / Math.max(1, frames - 1);
  const canvas = document.querySelector('canvas')!;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.reset();
  if (scene.type === 'custom') {
    const { drawFrame } = window as unknown as { drawFrame: (input: Frame) => unknown };
    if (typeof drawFrame !== 'function') {
      throw new Error(`${scene.file} must define window.drawFrame`);
    }
    const result = drawFrame({ ctx, width, height, colors, frame, frames, progress });
    if (result instanceof Promise || canvas.width !== width || canvas.height !== height) {
      throw new Error('Custom scenes must draw synchronously and preserve the canvas dimensions');
    }
  } else {
    const unit = Math.min(width, height);
    const reveal = 1 - (1 - Math.min(progress * 4, 1)) ** 4;
    const glow = ctx.createRadialGradient(width * 0.88, 0, 0, width * 0.88, 0, height);
    glow.addColorStop(0, surface.tertiaryBackground);
    glow.addColorStop(1, surface.background);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    // Two arcs of lit holds sweep around the title without crossing the copy.
    const center = height * (height > width ? 0.39 : 0.5);
    for (let index = 0; index < 34; index++) {
      const angle = Math.PI * (0.25 + (index % 17) / 32 + Math.floor(index / 17));
      const offset = Math.sin(angle * 8 + progress * 3) * unit * 0.015;
      const lit = (index + 2) % 17 === Math.floor(progress * 17);
      ctx.beginPath();
      ctx.arc(
        width / 2 + Math.cos(angle) * (width * 0.51 + offset),
        center + Math.sin(angle) * (height * 0.34 + offset),
        unit * 0.014,
        0,
        2 * Math.PI,
      );
      ctx.strokeStyle = lit ? colors.accent : colors.primary;
      ctx.globalAlpha = lit ? 1 : 0.45;
      ctx.lineWidth = unit * 0.005;
      ctx.stroke();
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.translate(width / 2, center + (1 - reveal) * unit * 0.06);
    ctx.globalAlpha = 0.3 + reveal * 0.7;
    const maxWidth = width * 0.77;
    const lines: string[] = [];
    const size = unit * 0.104;
    ctx.font = `800 ${size}px "Inter Tight"`;
    let line = '';
    for (const word of scene.text.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    lines.push(line);
    if (lines.length > (height > width ? 5 : 3)) {
      throw new Error('Title is too long for the frame. Use a shorter title or another scene.');
    }
    const top = -((lines.length - 1) * size) / 2;
    ctx.fillStyle = colors.primary;
    ctx.font = `700 ${unit * 0.046}px "Inter Tight"`;
    ctx.fillText('Boardsesh', 0, top - size * 1.1);
    ctx.fillStyle = surface.label;
    ctx.font = `800 ${size}px "Inter Tight"`;
    for (const [index, text] of lines.entries()) {
      ctx.fillText(text, 0, top + index * size, maxWidth);
    }
    if (scene.subtitle) {
      ctx.fillStyle = surface.secondaryLabel;
      ctx.font = `italic ${unit * 0.063}px "Instrument Serif"`;
      ctx.fillText(scene.subtitle, 0, size * 1.1 - top, maxWidth);
    }
  }
  return canvas.toDataURL('image/jpeg', 0.97).split(',')[1];
}

export async function* canvasFrames(
  browser: Browser,
  dir: string,
  scene: CanvasScene,
  dimensions: Dimensions,
): AsyncGenerator<Buffer> {
  const context = await browser.newContext({ viewport: dimensions, offline: true, serviceWorkers: 'block' });
  try {
    await context.route('**/*', (route) => route.abort());
    const page = await context.newPage();
    let scriptError: Error | undefined;
    page.on('pageerror', (error) => {
      scriptError = error;
    });
    await prepareStage(page, dimensions);
    if (scene.type === 'custom') {
      await page.addScriptTag({ content: readProjectText(dir, scene.file) });
    }
    const frames = sceneFrames(scene);
    for (let frame = 0; frame < frames; frame++) {
      const jpeg = await page.evaluate(paintFrame, {
        scene,
        dimensions,
        frame,
        frames,
        colors: brandColorsDark,
        surface: marketingSurfaces.dark,
      });
      if (scriptError) {
        throw scriptError;
      }
      yield Buffer.from(jpeg, 'base64');
    }
  } finally {
    await context.close();
  }
}
