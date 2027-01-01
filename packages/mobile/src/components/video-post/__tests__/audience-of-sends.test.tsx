// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Who can read the logs for several sends. The logs are on the server, which can be slow, refuse one of them,
// or save one without this phone hearing what it is now.

type Save = { entityId: string; audience: string };
const { server, confirm } = vi.hoisted(() => ({
  confirm: vi.fn(async () => true),
  server: {
    refuses: '',
    newPrivateLogs: false,
    /** Saves, and the answer that the screen reads stays the old one. */
    isStale: false,
    saved: [] as string[],
    /** Each save waits for the next of these. */
    isHeld: false,
    held: [] as (() => void)[],
    cache: null as null | ((name: string, audience: string) => void),
  },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => confirm }));
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));
vi.mock('@shopify/flash-list', async () => ({
  FlashList: (await import('../../video-player/__tests__/fake-list')).List,
}));
vi.mock('../../create-climb/use-create-climb-presentation', () => ({ useCreateClimbPresentation: () => 'cover' }));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({ useConnectivity: () => ({ effectiveOffline: false }) }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  usePrivacySettings: () => ({ data: { enabled: true, isPrivate: server.newPrivateLogs, privacyRevision: 3 } }),
  useSetContentAudience: () => ({
    mutateAsync: async ({ entityId: name, audience }: Save) => {
      if (server.isHeld) {
        await new Promise<void>((resolve) => server.held.push(resolve));
      }
      if (name === server.refuses) {
        throw new Error('refused');
      }
      server.saved.push(`${name} ${audience}`);
      if (!server.isStale) {
        server.cache?.(name, audience);
      }
    },
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
type PickerProps = {
  confirmPublic: boolean;
  reconfirmPublic: boolean;
  audience: string;
  disabled: boolean;
  onChange: (next: string) => void;
};
vi.mock('../../privacy/AudiencePicker', () => ({
  SOCIAL_AUDIENCES: [],
  AudiencePicker: ({ audience, disabled, onChange, confirmPublic, reconfirmPublic }: PickerProps) => (
    <>
      <p>{`now ${audience}`}</p>
      {confirmPublic && reconfirmPublic ? <p>Confirm before making logs public</p> : null}
      {['public', 'only_me'].map((next) => (
        <button key={next} disabled={disabled} onClick={() => onChange(next)}>
          {next}
        </button>
      ))}
    </>
  ),
}));
vi.mock('../AudienceChoice', () => ({
  AudienceChoice: ({ disabled }: { disabled: boolean }) => <button disabled={disabled}>one log</button>,
}));
vi.mock('../NewLogForm', () => ({ NewLogStatus: () => null, NewLogTries: () => null }));
vi.mock('../use-climb-caption', async () => (await import('./fake-native')).controls.ClimbCaption);
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../ArtRow', async () => (await import('./fake-native')).controls.ArtRow);
vi.mock('../../BottomActionBar', async () => (await import('./fake-native')).controls.BottomActionBar);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../InsetGroupedList', async () => (await import('./fake-native')).controls.InsetGroupedList);
vi.mock('../../NavigationChevron', async () => (await import('./fake-native')).controls.NavigationChevron);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../ReadableColumn', async () => (await import('./fake-native')).controls.ReadableColumn);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', () => ({
  Text: ({ children, accessibilityRole }: { children?: string; accessibilityRole?: string }) => (
    <span role={accessibilityRole}>{children}</span>
  ),
}));

import { SendDetails, type PlaceOnDetails } from '../SendDetails';
import { targetWithoutClimb } from '../video-post-target';

const target = (name: string) =>
  targetWithoutClimb({ boardName: 'kilter', uuid: name, name, angle: 40, isMirror: false }, '6a/V3');
const noop = () => {};

function Page({ first }: { first: Record<string, string> }) {
  const [audiences, setAudiences] = useState(first);
  server.cache = (name, audience) => setAudiences((before) => ({ ...before, [name]: audience }));
  return (
    <SendDetails
      sends={Object.entries(audiences).map(([name, audience]) => ({
        id: name,
        target: target(name),
        still: null,
        place: {
          log: { on: { kind: 'unseen' }, audience },
          watchers: audience,
          picker: server.newPrivateLogs
            ? {
                kind: 'new',
                privacy: {
                  isPrivate: true,
                  revisionChanged: false,
                  chooseAudience: (next: string) => server.cache?.(name, next),
                },
              }
            : { kind: 'log', uuid: name },
          newLog: null,
          problem: null,
          isReady: true,
          boards: null,
        } as unknown as PlaceOnDetails,
        problem: null,
        onPress: null,
      }))}
      leading={{ kind: 'back', onPress: noop }}
      number={2}
      isLinked={false}
      isBusy={false}
      onPost={noop}
    />
  );
}
const settled = () =>
  act(async () => {
    await vi.dynamicImportSettled();
    await new Promise((resolve) => setTimeout(resolve));
  });
const open = async (first: Record<string, string>) => {
  const view = render(<Page first={first} />);
  await settled();
  return view;
};
const tap = async (role: string, name: string) => {
  fireEvent.click(screen.getByRole(role, { name }));
  await settled();
};
const openRow = async (row: number) => {
  fireEvent.click(screen.getAllByTestId('details-watchers')[row]);
  await settled();
};
/** The server answers the one it is working on. */
const answerOne = async () => {
  server.held.shift()?.();
  await settled();
};
const isLocked = (role: string, name: string) => screen.getByRole<HTMLButtonElement>(role, { name }).disabled;
beforeEach(
  () =>
    void Object.assign(server, {
      refuses: '',
      newPrivateLogs: false,
      isStale: false,
      isHeld: false,
      saved: [],
      held: [],
    }),
);
afterEach(cleanup);

it('requires confirmation even when a saved log belongs to a public profile', async () => {
  await open({ A: 'only_me', B: 'only_me' });
  await openRow(0);
  expect(screen.getByText('Confirm before making logs public')).toBeTruthy();
});

it('keeps a newly private log private when undoing the change is declined', async () => {
  await open({ A: 'public', B: 'public' });
  await openRow(0);
  await tap('button', 'only_me');
  confirm.mockResolvedValueOnce(false);
  await tap('togglebutton', 'B');
  expect(server.saved).toEqual(['A only_me', 'B only_me']);
  expect(screen.getByRole('togglebutton', { name: 'B' }).getAttribute('aria-checked')).toBe('true');
});

it('does not make an excluded log public on reselect without confirmation', async () => {
  await open({ A: 'only_me', B: 'only_me' });
  await openRow(0);
  await tap('togglebutton', 'B');
  await tap('button', 'public');
  confirm.mockResolvedValueOnce(false);
  await tap('togglebutton', 'B');
  expect(server.saved).toEqual(['A public']);
  await tap('togglebutton', 'B');
  expect(server.saved).toEqual(['A public', 'B public']);
});

it('keeps an excluded new log on a private account restricted when confirmation is declined', async () => {
  server.newPrivateLogs = true;
  await open({ A: 'followers', B: 'followers' });
  await openRow(0);
  await tap('togglebutton', 'B');
  await tap('button', 'public');
  confirm.mockResolvedValueOnce(false);
  await tap('togglebutton', 'B');
  expect(screen.getByRole('togglebutton', { name: 'B' }).getAttribute('aria-checked')).toBe('false');
  expect(screen.getAllByTestId('details-watchers').map((row) => row.getAttribute('aria-label'))).toEqual([
    'public, 1 send: A',
    'followers, 1 send: B',
  ]);
});

it('saves one answer on both logs, and gives one back what it had', async () => {
  await open({ A: 'public', B: 'public' });
  await openRow(0);
  await tap('button', 'only_me');
  expect(server.saved).toEqual(['A only_me', 'B only_me']);
  await tap('togglebutton', 'B');
  expect(server.saved.slice(2)).toEqual(['B public']);
});

it('gives one back what it had when the phone still thinks that it has it', async () => {
  await open({ A: 'only_me', B: 'only_me' });
  await openRow(0);
  server.isStale = true;
  await tap('button', 'public');
  await tap('togglebutton', 'B');
  expect(server.saved).toEqual(['A public', 'B public', 'B only_me']);
});

it('says so when one of them is refused, and tries only that one again', async () => {
  server.refuses = 'A';
  await open({ A: 'public', B: 'public' });
  await openRow(0);
  await tap('button', 'only_me');
  expect([server.saved, screen.getByRole('alert').textContent]).toEqual([['B only_me'], expect.any(String)]);
  server.refuses = '';
  await tap('button', 'only_me');
  expect([server.saved, screen.queryByRole('alert')]).toEqual([['B only_me', 'A only_me'], null]);
});

it('changes nothing with a tick alone', async () => {
  await open({ A: 'public', B: 'public' });
  await openRow(0);
  await tap('togglebutton', 'B');
  expect(server.saved).toEqual([]);
  await tap('button', 'only_me');
  expect(server.saved).toEqual(['A only_me']);
});

it('takes no other answer until all of them are saved, also after the sheet was closed', async () => {
  server.isHeld = true;
  await open({ A: 'only_me', B: 'only_me', C: 'only_me' });
  await openRow(0);
  await tap('button', 'public');
  expect([isLocked('togglebutton', 'B'), isLocked('button', 'only_me')]).toEqual([true, true]);
  await answerOne();
  await tap('button', 'close');
  // A is public by now, so the second row has the others.
  await openRow(1);
  expect([isLocked('togglebutton', 'B'), isLocked('button', 'only_me')]).toEqual([true, true]);
  expect(screen.getByTestId<HTMLButtonElement>('details-post').disabled).toBe(true);
  await answerOne();
  await answerOne();
  expect([isLocked('togglebutton', 'B'), isLocked('button', 'only_me')]).toEqual([false, false]);
  server.isHeld = false;
  await tap('button', 'only_me');
  expect(server.saved).toEqual(['A public', 'B public', 'C public', 'B only_me', 'C only_me']);
  expect(screen.getByTestId<HTMLButtonElement>('details-post').disabled).toBe(false);
});

it('keeps the sheet of one log locked as well', async () => {
  server.isHeld = true;
  await open({ A: 'only_me', B: 'only_me' });
  await openRow(0);
  await tap('button', 'public');
  await answerOne();
  await tap('button', 'close');
  await openRow(1);
  expect(isLocked('button', 'one log')).toBe(true);
  await answerOne();
});

it('stops with the page: what was not saved yet stays what it was', async () => {
  server.isHeld = true;
  const page = await open({ A: 'only_me', B: 'only_me', C: 'only_me' });
  await openRow(0);
  await tap('button', 'public');
  page.unmount();
  await answerOne();
  await answerOne();
  expect([server.saved, server.held.length]).toEqual([['A public'], 0]);
});

it('has no strip for one log', async () => {
  await open({ A: 'public' });
  await openRow(0);
  expect([screen.queryAllByRole('togglebutton').length, isLocked('button', 'one log')]).toEqual([0, false]);
});
