// @vitest-environment jsdom
import { onVideo } from './editor-harness';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../providers/theme-provider', () => ({ AlwaysDark: ({ children }: { children: unknown }) => children }));

import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import module from '../VideoEditor.stories';

const registry = buildStoryRegistry([{ path: 'video-editor/VideoEditor.stories.tsx', module }]);

describe('the stories of the editor', () => {
  it.each([
    ['trim', 'Trim', '0:24 of 0:24'],
    ['stickers', 'Stickers', 'Tap a sticker on the video to change it.'],
    ['chosen', 'Stickers', 'Whole video'],
    ['adjust', 'Stickers', 'Whole video'],
    ['before', 'Stickers', '0:00 / 0:26'],
    ['several', 'Text', 'Left foot stays on'],
    ['tries', 'Stickers', 'Sent in 6'],
    ['text', 'Text', 'Add text'],
    ['writing', 'Text', 'Violet'],
    ['layout', 'Layout', 'Drag the video to choose what shows.'],
    ['landscape', 'Layout', 'All of the video shows.'],
    ['cover', 'Cover', 'Climbers see this before they tap play.'],
    ['older-app', 'Trim', '0:24 of 0:24'],
  ])('%s opens on %s, with "%s"', (key, tab, words) => {
    const found = registry.find(({ id }) => id === `video-editor--${key}`);
    const onReady = vi.fn();
    render(<>{found?.story.render({ onReady, onError: () => {} })}</>);
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe(tab);
    expect(document.body.textContent).toContain(words);
    // The board has to be drawn before the picture is taken, and only where there is one.
    const waits = found?.story.readiness === 'explicit';
    expect(onReady).toHaveBeenCalledTimes(waits ? 1 : 0);
    if (waits) {
      expect(onVideo().queryByTestId('board-art')).toBeTruthy();
    } else {
      expect(screen.queryByTestId('board-art')).toBeNull();
    }
  });

  it('covers every story in the file', () => expect(registry).toHaveLength(13));
});
