// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({ phone: { canDraw: true, tracked: [] as unknown[] } }));
vi.mock('react-native', async () => (await import('../../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../../lib/settings-analytics', () => ({
  trackSettingChanged: (...changed: unknown[]) => void phone.tracked.push(changed),
}));
vi.mock('../../../../lib/video-edit/exporter', () => ({ canDrawOnVideo: () => phone.canDraw }));
// Android's native rows, which can be read without drawing them.
vi.mock('../../../section-layout/use-movable-form-rows', () => ({
  useMovableFormRows: ({ rows, onMove }: { rows: { id: string }[]; onMove: (id: string, by: 1 | -1) => boolean }) => ({
    kind: 'native',
    rows: rows.map((row, index) => ({ ...row, canMoveUp: index > 0, canMoveDown: index < rows.length - 1 })),
    onMove: ({ id }: { id: string }, by: 1 | -1) => onMove(id, by),
  }),
}));

import { editorTabsStore } from '../../../../lib/video-edit/editor-tabs';
import { getSetting, setSetting } from '../../../../settings/hooks';
import { useEditorSettings } from '../use-editor-settings';

const open = () => {
  const { result } = renderHook(useEditorSettings);
  const rows = (section: string) => result.current.find(({ key }) => key === section)?.rows ?? [];
  const row = <Kind extends 'select' | 'toggle' | 'button'>(kind: Kind, key: string) => {
    const found = result.current.flatMap((section) => section.rows).find((each) => each.key === key);
    if (found?.kind !== kind) {
      throw new Error(`no ${kind} row ${key}`);
    }
    return found as Extract<typeof found, { kind: Kind }>;
  };
  const tabs = () => rows('editorTabs').flatMap((each) => (each.kind === 'toggle' ? [each.label] : []));
  return { sections: () => result.current.map(({ key }) => key), row, tabs };
};

beforeEach(() => {
  Object.assign(phone, { canDraw: true, tracked: [] });
  setSetting('videoFirstSticker', 'board');
  editorTabsStore.restoreDefaults();
});
afterEach(cleanup);

describe('the first sticker', () => {
  it('starts as the board, and changes with a tap', () => {
    const { row } = open();
    const first = () => row('select', 'videoFirstSticker');
    expect([first().selectedKey, first().options.map(({ label }) => label)]).toEqual([
      'board',
      ['Board', 'Name and grade', 'None'],
    ]);
    act(() => first().onSelect('nameGrade'));
    // The same one again is no change.
    act(() => first().onSelect('nameGrade'));
    expect([first().selectedKey, getSetting('videoFirstSticker')]).toEqual(['nameGrade', 'nameGrade']);
    expect(phone.tracked).toEqual([['videos', 'videoFirstSticker', 'nameGrade']]);
  });
});

describe('the tabs of the editor', () => {
  it('can be hidden and moved, and restored in one tap', () => {
    const { row, tabs } = open();
    expect(tabs()).toEqual(['Trim', 'Stickers', 'Text', 'Layout', 'Cover']);
    expect(row('button', 'restoreEditorTabs').disabled).toBe(true);
    act(() => row('toggle', 'editorTab.text').onValueChange(false));
    act(() => row('toggle', 'editorTab.cover').actions?.[0].onPress());
    expect([row('toggle', 'editorTab.text').value, tabs()]).toEqual([
      false,
      ['Trim', 'Stickers', 'Text', 'Cover', 'Layout'],
    ]);
    act(() => row('button', 'restoreEditorTabs').onPress());
    expect([row('toggle', 'editorTab.text').value, tabs().at(-1)]).toEqual([true, 'Cover']);
    expect(phone.tracked).toEqual([
      ['videos', 'editorTab.text', false],
      ['videos', 'editorTab.moveUp', 'cover'],
      ['videos', 'editorTab.preset', 'default'],
    ]);
  });

  it('are left out of an app that has only two of them', () => {
    phone.canDraw = false;
    expect(open().sections()).toEqual(['firstSticker']);
  });
});
