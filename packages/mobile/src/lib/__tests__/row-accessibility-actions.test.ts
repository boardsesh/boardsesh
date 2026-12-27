import { describe, expect, it, vi } from 'vitest';

// `activate` is Android-only on purpose: on iOS UIAccessibility already routes a
// double-tap to onAccessibilityTap, and an unlabelled entry would make VoiceOver
// read a developer-facing "activate" on every row.
const platform = vi.hoisted(() => ({ OS: 'android' }));
vi.mock('react-native', () => ({ Platform: platform }));

const {
  ACTIVATE_ACCESSIBILITY_ACTIONS,
  ADJUST_ACCESSIBILITY_ACTIONS,
  rowAccessibilityActionsWith,
  swipeActionsMissingFrom,
} = await import('../row-accessibility-actions');

describe('rowAccessibilityActionsWith', () => {
  it('prepends activate to a single nested action', () => {
    expect(rowAccessibilityActionsWith({ name: 'moreActions', label: 'More' })).toEqual([
      { name: 'activate' },
      { name: 'moreActions', label: 'More' },
    ]);
  });

  // A row can own more than one nested button — the board card publishes both its
  // ownership action and its download glyph, neither of which VoiceOver can reach
  // inside the card's `accessible` container.
  it('keeps every nested action, in order', () => {
    expect(
      rowAccessibilityActionsWith(
        { name: 'boardAction', label: 'Edit Marco garage' },
        { name: 'download', label: 'Make Marco garage available offline' },
      ).map((entry) => entry.name),
    ).toEqual(['activate', 'boardAction', 'download']);
  });

  it('returns just activate when a caller passes none', () => {
    expect(rowAccessibilityActionsWith()).toEqual([{ name: 'activate' }]);
  });

  it('exposes the shared activate-only list for rows with no nested button', () => {
    expect(ACTIVATE_ACCESSIBILITY_ACTIONS).toEqual([{ name: 'activate' }]);
  });
});

describe('ADJUST_ACCESSIBILITY_ACTIONS', () => {
  it('publishes both steps on Android', () => {
    expect(ADJUST_ACCESSIBILITY_ACTIONS).toEqual([{ name: 'increment' }, { name: 'decrement' }]);
  });

  it('publishes none of the unlabelled actions on iOS, which would read out their names', async () => {
    vi.resetModules();
    platform.OS = 'ios';
    const onIos = await import('../row-accessibility-actions');
    platform.OS = 'android';
    expect(onIos.ADJUST_ACCESSIBILITY_ACTIONS).toEqual([]);
    expect(onIos.ACTIVATE_ACCESSIBILITY_ACTIONS).toBeUndefined();
    expect(onIos.rowAccessibilityActionsWith()).toEqual([]);
  });
});

describe('swipeActionsMissingFrom', () => {
  const playNext = { name: 'playNext', label: 'Play next' };
  const playlist = { name: 'playlist', label: 'Add to Playlist' };

  it('leaves out a swipe the menu already publishes, so it is never read twice', () => {
    expect(swipeActionsMissingFrom([{ name: 'queue' }, playlist], [playNext, playlist])).toEqual([playNext]);
  });

  it('publishes both swipes on a row with no menu, and none the row does not have', () => {
    expect(swipeActionsMissingFrom([], [playNext, playlist])).toEqual([playNext, playlist]);
    expect(swipeActionsMissingFrom([], [false, playlist])).toEqual([playlist]);
  });
});
