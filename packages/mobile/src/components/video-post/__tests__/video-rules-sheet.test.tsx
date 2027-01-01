// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RulesTrouble } from '../../../lib/video-post/video-rules';

const app = vi.hoisted(() => ({
  account: 1,
  version: 3,
  isOffline: false,
  /** How agreeing ends. Null is a yes. */
  agree: async (): Promise<RulesTrouble | null> => null,
  asked: [] as number[],
  links: [] as string[],
}));

vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('@tanstack/react-query', () => {
  const client = {};
  return { useQueryClient: () => client };
});
vi.mock('../../../hooks/use-auth-generation', () => ({ useAuthGeneration: () => app.account }));
vi.mock('../../../hooks/use-privacy-scoped-state', async () => {
  const { useState } = await import('react');
  return { usePrivacyScopedState: useState };
});
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => generation === app.account,
}));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: app.isOffline }),
}));
vi.mock('../../../lib/open-url', () => ({ openExternalUrl: (url: string) => app.links.push(url) }));
vi.mock('../../../lib/video-post/video-rules', () => ({
  agreeToRules: (_client: object, _account: number, access: { rulesVersion: number }) => {
    app.asked.push(access.rulesVersion);
    return app.agree();
  },
  videoRulesUrl: (language: string) => `rules in ${language}`,
}));
vi.mock('../use-climb-video-access', () => ({
  useClimbVideoAccess: () => ({ rulesAccepted: false, rulesVersion: app.version }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../InlineSheetError', async () => (await import('./fake-native')).controls.InlineSheetError);
vi.mock('../../InsetGroupedActionRow', async () => (await import('./fake-native')).controls.InsetGroupedActionRow);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);

import { useVideoRules } from '../use-video-rules';

const pick = vi.fn();
const settled = () => act(async () => await vi.dynamicImportSettled());
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const tap = async (name: string) => {
  fireEvent.click(button(name));
  await settled();
};
const isUp = () => screen.queryByRole('dialog') !== null;

function Player() {
  const { ask, sheet, isOpen } = useVideoRules();
  return (
    <>
      <button onClick={() => ask(pick)}>{isOpen ? 'the player waits' : 'Post your beta'}</button>
      {sheet}
    </>
  );
}
async function open() {
  render(<Player />);
  await tap('Post your beta');
}

beforeEach(() => {
  Object.assign(app, { account: 1, version: 3, isOffline: false, agree: async () => null, asked: [], links: [] });
  pick.mockClear();
});
afterEach(cleanup);

describe('Before you post', () => {
  it('says the four things to know', async () => {
    await open();
    const text = screen.getByRole('dialog').textContent;
    expect(text).toContain('Before you post');
    expect(text).toContain(
      'On a public climb, anyone can watch your beta video and see your name, even if your account is private. Wall restrictions and the privacy settings on logs and comments still apply.',
    );
    expect(text).toContain('Climbers who can watch your video can share it next to one of theirs.');
    expect(text).toContain('Ask everyone you can recognise. For kids, ask a parent.');
    expect(text).toContain('Climbers can report a video or a comment. We take down ones that break the rules.');
    await tap('Read the rules');
    expect([app.links, isUp()]).toEqual([['rules in en-US'], true]);
  });

  it('goes on with what they were doing once they agree, and the sheet is gone', async () => {
    pick.mockImplementation(() => expect(isUp()).toBe(false));
    await open();
    await tap('Agree');
    expect([app.asked, pick.mock.calls.length, isUp()]).toEqual([[3], 1, false]);
    expect(button('Post your beta')).toBeDefined();
  });

  it('does nothing for one who thinks better of it', async () => {
    await open();
    await tap('cancel');
    expect([app.asked, pick.mock.calls.length, isUp()]).toEqual([[], 0, false]);
  });

  it.each<[RulesTrouble, string]>([
    ['newer', 'The rules changed just now. Read them, then agree.'],
    ['busy', 'That was a lot at once. Try again in a minute.'],
    ['failed', 'That didn’t save. Try again.'],
  ])('stays open when it did not go through: %s', async (trouble, words) => {
    app.agree = async () => trouble;
    await open();
    await tap('Agree');
    expect([screen.getByRole('alert').textContent, pick.mock.calls.length]).toEqual([words, 0]);
    app.agree = async () => null;
    await tap('Agree');
    expect(pick).toHaveBeenCalledOnce();
  });

  it('asks for an app update instead of accepting rules the app cannot show', async () => {
    app.version = 99;
    await open();
    expect(screen.getByRole('alert').textContent).toContain('Update Boardsesh');
    expect(button('Agree').disabled).toBe(true);
    expect(app.asked).toEqual([]);
  });

  it('asks once for two quick taps', async () => {
    let end = (_trouble: null) => {};
    app.agree = () => new Promise((resolve) => (end = resolve));
    await open();
    const agree = button('Agree');
    act(() => {
      agree.click();
      agree.click();
    });
    expect(agree.disabled).toBe(true);
    await act(async () => end(null));
    expect(app.asked).toHaveLength(1);
  });

  it('waits for a signal', async () => {
    app.isOffline = true;
    await open();
    expect(button('Agree').disabled).toBe(true);
    expect(screen.getByRole('dialog').textContent).toContain('Connect to agree.');
  });

  it('opens nothing for an account that signed out meanwhile', async () => {
    app.agree = async () => {
      app.account = 2;
      return null;
    };
    await open();
    await tap('Agree');
    expect(pick).not.toHaveBeenCalled();
  });
});
