import { join } from 'node:path';
import sharp from 'sharp';
import { PRESENTATION_ROOT } from './screenshot-presentation';

export function escapeMarkup(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

/** Load pinned faces through Pango, including the italic face used inside a headline. */
export async function renderShowcaseText(
  text: string,
  size: number,
  width: number,
  color: string,
  options: {
    bold?: boolean;
    emphasis?: string;
    accent?: string;
  } = {},
) {
  const fonts = join(PRESENTATION_ROOT, 'fonts');
  if (options.emphasis) {
    if (!text.includes(options.emphasis)) {
      throw new Error('Showcase emphasis must appear in its headline');
    }
  }
  let markup = escapeMarkup(text);
  if (options.emphasis) {
    markup = markup.replace(
      escapeMarkup(options.emphasis),
      `<span font_family="Instrument Serif" style="italic" weight="normal" foreground="${options.accent ?? color}">${escapeMarkup(options.emphasis)}</span>`,
    );
  }
  return sharp({
    text: {
      text: `<span foreground="${color}">${markup}</span>`,
      font: `Inter Tight ${options.bold ? 'Bold ' : ''}${size}`,
      fontfile: join(fonts, `InterTight-${options.bold ? 'Bold' : 'Regular'}.ttf`),
      width,
      dpi: 72,
      rgba: true,
      wrap: 'word',
      spacing: 0,
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
}
