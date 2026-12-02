import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { renderToMarkdown } from 'fumadocs-core/server';
import { describe, expect, it } from 'vitest';
import {
  Callout,
  HelpClip,
  HelpWalkthrough,
  InstallLinks,
  Screenshot,
  Step,
  Steps,
  SwipeDiagram,
  Tab,
  Tabs,
  UiLabel,
  WallButtonStates,
} from '../help';
import { helpVideoSources, resolveHelpAssetUrl } from '../../lib/help-media';

describe('help components in agent Markdown', () => {
  it('keeps clip captions, alternatives and immutable playback URLs', async () => {
    const markdown = await renderToMarkdown(
      createElement(HelpClip, {
        name: 'wall-swipe-to-drive',
        alt: 'Swipe the [wall] button',
        caption: 'Swipe to drive.',
        unsupported: 'Play this clip.',
      }),
    );
    const sources = helpVideoSources('wall-swipe-to-drive');
    expect(markdown).toContain('![Swipe the \\[wall\\] button]');
    expect(markdown).toContain(`[Swipe to drive.](${sources.mp4})`);
    expect(markdown).toContain(sources.poster);
    expect(markdown).toContain(sources.webm);
    expect(markdown).not.toContain('<HelpClip');
  });

  it('keeps both walkthrough orientations without rendering client tabs', async () => {
    const markdown = await renderToMarkdown(
      createElement(HelpWalkthrough, {
        name: 'spray-holds-editor',
        alt: 'Edit holds',
        unsupported: 'Play video',
        wideLabel: 'Computer',
        phoneLabel: 'Phone',
      }),
    );
    expect(markdown).toContain(`[Computer](${helpVideoSources('spray-holds-editor-landscape').mp4})`);
    expect(markdown).toContain(`[Phone](${helpVideoSources('spray-holds-editor').mp4})`);
    expect(markdown).not.toMatch(/<Tabs|<Tab|<HelpWalkthrough/);
  });

  it('keeps screenshot alternative text and captions', async () => {
    const markdown = await renderToMarkdown(
      createElement(Screenshot, { shot: 'board-sheet', alt: 'Board controls', caption: 'Disconnect here.' }),
    );
    expect(markdown).toContain(`![Board controls](${resolveHelpAssetUrl('/images/help/board-sheet.webp')})`);
    expect(markdown).toContain('Disconnect here.');
  });

  it('keeps every wall state label and its explanation', async () => {
    const markdown = await renderToMarkdown(
      createElement(WallButtonStates, {
        states: [
          {
            shot: 'preview',
            label: 'Looking',
            title: 'Put on board',
            body: 'Nothing lights.',
            alt: 'Preview',
            driving: false,
          },
          {
            shot: 'drive-open',
            label: 'Swipe to drive',
            title: 'No clock',
            body: 'Lights until stopped.',
            alt: 'Driving',
            driving: true,
          },
        ],
      }),
    );
    expect(markdown).toContain('### Put on board');
    expect(markdown).toContain('Looking: Nothing lights.');
    expect(markdown).toContain('Swipe to drive: Lights until stopped.');
    expect(markdown).toContain(resolveHelpAssetUrl('/images/help/drive-open.webp'));
  });

  it('keeps the accessible diagram description and both flow sequences', async () => {
    const markdown = await renderToMarkdown(
      createElement(SwipeDiagram, {
        labels: {
          description: 'A swipe follows your list.',
          listCaption: 'From a list',
          listPrevious: 'Previous',
          listCurrent: 'Current',
          listNext: 'Next',
          wallCaption: 'From the wall',
          preview: 'Preview',
          putOnBoard: 'Put on board',
          onWall: 'Lit climb',
          upNext: 'Queue',
          thenFrom: 'Source list',
          endCard: 'End',
        },
      }),
    );
    expect(markdown).toContain('A swipe follows your list.');
    expect(markdown).toContain('Previous ← Current → Next');
    expect(markdown).toContain('Preview → Put on board → Lit climb → Queue → Source list → End');
  });

  it('renders labels, notices, steps and every tab as ordinary Markdown', async () => {
    const markdown = await renderToMarkdown(
      createElement(
        Callout,
        { title: 'Before you climb' },
        createElement(UiLabel, null, 'Put on board'),
        createElement(
          Steps,
          null,
          createElement(Step, null, 'Pick your board.'),
          createElement(Step, null, 'Allow Bluetooth.'),
        ),
        createElement(
          Tabs,
          { items: ['Phone', 'Computer'] },
          createElement(Tab, { value: 'Phone' }, 'Phone instructions.'),
          createElement(Tab, { value: 'Computer' }, 'Computer instructions.'),
        ),
      ),
    );
    expect(markdown).toContain('**Before you climb**');
    expect(markdown).toContain('**Put on board**');
    expect(markdown).toContain('1. Pick your board.');
    expect(markdown).toContain('2. Allow Bluetooth.');
    expect(markdown).toContain('Phone instructions.');
    expect(markdown).toContain('Computer instructions.');
    expect(markdown).not.toMatch(/<Callout|<UiLabel|<Steps|<Step|<Tabs|<Tab/);
  });

  it('keeps store links and their original attribution placement', async () => {
    const markdown = await renderToMarkdown(
      createElement(InstallLinks, {
        placement: 'help-spray',
        iosLabel: 'App Store',
        androidLabel: 'Google Play',
      }),
    );
    expect(markdown).toContain('[App Store](https://apps.apple.com/');
    expect(markdown).toContain('ct=help-spray');
    expect(markdown).toContain('[Google Play](https://play.google.com/');
    expect(markdown).toContain('utm_content=help-spray');
  });

  it('still renders the HTML video controls outside Markdown mode', () => {
    const html = renderToStaticMarkup(
      createElement(HelpClip, {
        name: 'wall-swipe-to-drive',
        alt: 'Swipe to drive',
        caption: 'Swipe left.',
        unsupported: 'Play video.',
      }),
    );
    expect(html).toContain('<video');
    expect(html).toContain('controls=""');
    expect(html).toContain('<figcaption>Swipe left.</figcaption>');
  });
});
