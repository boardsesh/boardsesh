// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { MoreFormModel } from '../../../MoreForm.types';

const { drawn } = vi.hoisted(() => ({ drawn: { model: null as MoreFormModel | null } }));
vi.mock('react-i18next', async () => (await import('../../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../MoreForm', () => ({
  MoreForm: ({ model }: { model: MoreFormModel }) => {
    drawn.model = model;
    return null;
  },
}));

import { buildStoryRegistry } from '../../../../dev/stories/registry-core';
import notices from '../VideoNoticeSettings.stories';

const registry = buildStoryRegistry([{ path: 'settings/videos/VideoNoticeSettings.stories.tsx', module: notices }]);
/** The switches that are on, and what else it says. */
function draw(id: string) {
  const found = registry.find((story) => story.id === `video-notice-settings--${id}`);
  render(<>{found?.story.render({ onReady: () => {}, onError: () => {} })}</>);
  const rows = drawn.model?.sections.flatMap((section) => section.rows) ?? [];
  const isOn = rows.flatMap((row) => (row.kind === 'toggle' ? [row.value] : []));
  const says = rows.flatMap((row) => {
    if (row.kind === 'button') {
      return [row.label];
    }
    return row.kind === 'toggle' ? [row.subtitle] : [];
  });
  return [isOn, says.filter(Boolean)];
}
afterEach(cleanup);

it('has every state of the switches for notices', () => {
  const phoneOff = 'Notifications are off for Boardsesh on this phone.';
  const seen: Record<string, unknown> = {
    'all-on': [[true, true, true], []],
    'comments-off': [[true, false, false], ['Turn on comments and replies first.']],
    'no-signal': [[true, true, true], Array(3).fill('Connect to change this.')],
    'phone-not-asked': [
      [true, true, true],
      [phoneOff, 'Allow notifications'],
    ],
    'phone-off': [
      [true, true, true],
      [phoneOff, 'Open Settings'],
    ],
    'push-off': [[true, true, false], []],
  };
  expect(registry.map(({ id }) => id)).toEqual(Object.keys(seen).map((id) => `video-notice-settings--${id}`));
  for (const [id, look] of Object.entries(seen)) {
    expect(draw(id)).toEqual(look);
  }
});
