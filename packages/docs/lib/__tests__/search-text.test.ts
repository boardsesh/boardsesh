import { describe, expect, it } from 'vitest';
import { searchableText } from '../search-text';

describe('documentation search snippets', () => {
  it('preserves translated control labels without their MDX wrappers', () => {
    expect(searchableText('点击<UiLabel>你正在控制岩壁</UiLabel>停止控制。')).toBe('点击你正在控制岩壁停止控制。');
    expect(searchableText('<Step>Tap the large Put on board button.</Step>')).toBe(
      'Tap the large Put on board button.',
    );
  });
  it('omits standalone media and diagram component records', () => {
    expect(searchableText('<HelpClip name="put-on-board-timed-drive" alt="A timed drive" />')).toBe('');
    expect(searchableText('<WallButtonStates />')).toBe('');
  });
  it('preserves API syntax and descriptive prose', () => {
    expect(searchableText('expires_in < 90; redirect_uri=https://example.com/callback')).toBe(
      'expires_in < 90; redirect_uri=https://example.com/callback',
    );
  });
});
