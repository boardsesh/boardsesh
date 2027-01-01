// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Who can watch, for two sends with a log each. Their logs are on the server, which can refuse one of them.

const { server } = vi.hoisted(() => ({
  server: { refuses: '', saved: [] as string[] },
}));
vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../../lib/connectivity/use-connectivity', () => ({ useConnectivity: () => ({ effectiveOffline: false }) }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  usePrivacySettings: () => ({ data: { enabled: true, isPrivate: false, privacyRevision: 3 } }),
  useSetContentAudience: () => ({
    mutateAsync: async ({ entityId, audience }: { entityId: string; audience: string }) => {
      if (entityId === server.refuses) {
        throw new Error('refused');
      }
      server.saved.push(`${entityId} ${audience}`);
    },
  }),
}));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
vi.mock('../../privacy/AudiencePicker', () => ({
  SOCIAL_AUDIENCES: [],
  AudiencePicker: ({ audience, disabled, onChange }: PickerProps) => (
    <button disabled={disabled} onClick={() => onChange('only_me')}>{`now ${audience}`}</button>
  ),
}));
type PickerProps = { audience: string; disabled: boolean; onChange: (next: string) => void };
vi.mock('../AudienceChoice', () => ({ AudienceChoice: () => <p>one log</p> }));
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../SheetTopBar', async () => (await import('../../../test/sheet-top-bar-stub')).sheetTopBarModule);
vi.mock('../../Text', () => ({
  Text: ({ children, accessibilityRole }: { children?: string; accessibilityRole?: string }) => (
    <p role={accessibilityRole}>{children}</p>
  ),
}));

import AudienceSheet from '../AudienceSheet';
import type { PlaceOnDetails } from '../SendDetails';

const send = (name: string, audience: string) => ({
  id: name,
  name,
  still: null,
  place: { log: { audience }, picker: { kind: 'log', uuid: `log-${name}` } } as unknown as PlaceOnDetails,
});
const noop = () => {};
const OPENING = {};
const page = (...sends: ReturnType<typeof send>[]) => (
  <AudienceSheet sends={sends} opening={OPENING} visible onEdited={noop} onClose={noop} onFullyDismissed={noop} />
);
const settled = () => act(async () => new Promise((resolve) => setTimeout(resolve)));
const tap = async (role: string, name: string) => {
  fireEvent.click(screen.getByRole(role, { name }));
  await settled();
};
beforeEach(() => void Object.assign(server, { refuses: '', saved: [] }));
afterEach(cleanup);

it('saves one answer on both logs, and gives one back what it had', async () => {
  const view = render(page(send('A', 'public'), send('B', 'public')));
  await tap('button', 'now public');
  expect(server.saved).toEqual(['log-A only_me', 'log-B only_me']);
  view.rerender(page(send('A', 'only_me'), send('B', 'only_me')));
  await tap('togglebutton', 'B');
  expect(server.saved.slice(2)).toEqual(['log-B public']);
});

it('says so when one of them is refused, and tries only that one again', async () => {
  server.refuses = 'log-A';
  const view = render(page(send('A', 'public'), send('B', 'public')));
  await tap('button', 'now public');
  expect([server.saved, screen.getByRole('alert').textContent]).toEqual([['log-B only_me'], expect.any(String)]);
  view.rerender(page(send('A', 'public'), send('B', 'only_me')));
  server.refuses = '';
  await tap('button', 'now public');
  expect([server.saved, screen.queryByRole('alert')]).toEqual([['log-B only_me', 'log-A only_me'], null]);
});

it('changes nothing with a tick alone', async () => {
  render(page(send('A', 'public'), send('B', 'public')));
  await tap('togglebutton', 'B');
  expect(server.saved).toEqual([]);
  await tap('button', 'now public');
  expect(server.saved).toEqual(['log-A only_me']);
});

it('has no strip for one log', () => {
  render(page(send('A', 'public')));
  expect([screen.queryAllByRole('togglebutton').length, document.body.textContent]).toEqual([
    0,
    expect.stringContaining('one log'),
  ]);
});
