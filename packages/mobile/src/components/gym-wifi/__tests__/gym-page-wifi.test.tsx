// @vitest-environment jsdom
import {
  arriveAt,
  client,
  coverPage,
  draw,
  everythingSaid,
  NAME,
  NETWORK,
  PASSWORD,
  phone,
  reveals,
  server,
  shares,
} from './wifi-harness';
import { cleanup, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import { useIsWifiRowAnswered } from '../../../lib/guest-wifi/answered-wifi-rows';
import { onItsWay, refused, settled, tap, text } from '../../moderation/__tests__/queue-on-screen';
import { GymPageWifiSection, useGymPageWifi } from '../../gym-page/GymPageWifi';
import sectionStories from '../GymWifiSection.stories';

const edit = vi.fn();
/** The gym's page, as far as its Wi-Fi goes. */
function Page() {
  const { wifi, canShare } = useGymPageWifi('cellar', phone.viewerId ?? undefined);
  return (
    <>
      {canShare ? <p>can share</p> : null}
      {wifi ? <GymPageWifiSection wifi={wifi} onEdit={edit} /> : null}
    </>
  );
}
async function open() {
  const drawn = draw(<Page />);
  await settled();
  return drawn;
}
const has = (name: string) => screen.queryByRole('button', { name }) !== null;
const JOIN = 'Join the gym’s Wi-Fi';
const SHOW = 'Show the Wi-Fi password';
const COPY = 'Copy the Wi-Fi password';
const STAFF = { ...NETWORK, viewerCanRemove: true };

describe('what the page shows', () => {
  it('has nothing with guest Wi-Fi switched off, for staff as well', async () => {
    shares(null, false);
    await open();
    expect(text()).toBe('');
  });

  it('has nothing on a server that knows no guest Wi-Fi, and asks nothing as nobody', async () => {
    server.GymPageGuestWifi.mockRejectedValue(refused('GRAPHQL_VALIDATION_FAILED'));
    await open();
    await settled();
    expect(text()).toBe('');
    cleanup();
    server.GymPageGuestWifi.mockClear();
    phone.viewerId = null;
    await open();
    expect(server.GymPageGuestWifi).not.toHaveBeenCalled();
  });

  it('has the name away from the gym, with nothing to join and no password asked for', async () => {
    await open();
    expect(text()).toContain(`Gym Wi-Fi${NAME}PasswordShown at the gym`);
    expect([has(JOIN), has(SHOW), has(COPY)]).toEqual([false, true, false]);
    expect(server.RevealGymGuestWifiPassword).not.toHaveBeenCalled();
  });

  it.each([
    ['OPEN', 'No password needed', true],
    ['ASK_STAFF', 'Ask at the desk', false],
  ] as const)('says what %s means', async (passwordAccess, words, canJoin) => {
    arriveAt('cellar');
    shares({ ...NETWORK, passwordAccess });
    await open();
    expect(text()).toContain(words);
    expect([has(JOIN), has(SHOW)]).toEqual([canJoin, false]);
  });
});

describe('the password', () => {
  it('comes on a tap, can be copied, and is in nothing that outlives the page', async () => {
    arriveAt('cellar');
    const { container, unmount } = await open();
    await tap(SHOW);
    const shown = screen.getByTestId('gym-wifi-password');
    expect(shown.textContent).toBe(PASSWORD);
    for (const secret of [PASSWORD, NAME]) {
      const holder = [...container.querySelectorAll('span')].find((words) => words.textContent === secret);
      expect(holder?.closest('[data-masked]')).not.toBeNull();
    }
    await tap(COPY);
    expect(phone.clipboard).toHaveBeenCalledWith(PASSWORD, expect.objectContaining({ ios: expect.anything() }));
    expect(screen.getByTestId('gym-wifi-news').textContent).toBe('Password copied.');
    expect(phone.events).toEqual([{ name: 'Gym Wi-Fi Password Copied', surface: 'gym_page', from: 'button' }]);
    expect([everythingSaid().includes(PASSWORD), everythingSaid().includes(NAME)]).toEqual([false, false]);
    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map(({ state }) => state.data),
      ),
    ).not.toContain(PASSWORD);
    expect(client.getMutationCache().getAll()).toEqual([]);
    unmount();
    await open();
    expect(screen.queryByTestId('gym-wifi-password')).toBeNull();
  });

  it('joins with the one that is shown, without asking again', async () => {
    arriveAt('cellar');
    await open();
    await tap(SHOW);
    await tap(JOIN);
    expect(server.RevealGymGuestWifiPassword).toHaveBeenCalledOnce();
    expect(phone.join).toHaveBeenCalledWith({ ssid: NAME, passphrase: PASSWORD });
    expect(screen.getByTestId('gym-wifi-news').textContent).toBe('You’re on the gym’s Wi-Fi.');
    expect([has(JOIN), phone.toasts]).toEqual([false, []]);
  });

  it('goes when staff change the network, and for another account', async () => {
    await open();
    await tap(SHOW);
    shares({ ...NETWORK, updatedAt: '2027-01-02T09:00:00.000Z' });
    await client.invalidateQueries();
    await settled();
    expect(screen.queryByTestId('gym-wifi-password')).toBeNull();
  });

  it('comes with the name it is for, and the page catches up without losing either', async () => {
    arriveAt('cellar');
    await open();
    const renamed = { ...NETWORK, ssid: 'Cellar_New', updatedAt: '2027-01-02T09:00:00.000Z' };
    reveals('new-password', 'Cellar_New');
    const read = onItsWay<object>();
    server.GymPageGuestWifi.mockReturnValue(read.answer);
    await tap(SHOW);
    const isPair = () => [text().includes('Cellar_New'), text().includes('new-password'), text().includes(NAME)];
    expect(isPair()).toEqual([true, true, false]);
    await read.arrive({ gymGuestWifi: renamed, gym: { uuid: 'cellar', viewerCanShareGuestWifi: false } });
    expect(isPair()).toEqual([true, true, false]);
    await tap(JOIN);
    expect(phone.join).toHaveBeenCalledWith({ ssid: 'Cellar_New', passphrase: 'new-password' });
    // The next change takes the password away again.
    shares({ ...renamed, updatedAt: '2027-01-03T09:00:00.000Z' });
    await client.invalidateQueries();
    await settled();
    expect(isPair()).toEqual([true, false, false]);
  });

  it('means they are there, so that they can join as well', async () => {
    await open();
    expect(has(JOIN)).toBe(false);
    await tap(SHOW);
    expect(has(JOIN)).toBe(true);
  });

  it('stays away when the server can’t tell that they are there', async () => {
    reveals(null);
    await open();
    await tap(SHOW);
    expect(screen.getByTestId('gym-wifi-news').textContent).toContain('ask at the desk');
    expect(screen.queryByTestId('gym-wifi-password')).toBeNull();
  });
});

describe('a climber who leaves', () => {
  const password = { revealGymGuestWifiPassword: { ssid: NAME, password: PASSWORD } };
  async function joinSlowly() {
    arriveAt('cellar');
    const answer = onItsWay<object>();
    server.RevealGymGuestWifiPassword.mockReturnValue(answer.answer);
    const drawn = await open();
    await tap(JOIN);
    return { answer, ...drawn };
  }

  it.each([
    ['is gone', (page: { unmount: () => void }) => page.unmount()],
    ['is under another', coverPage],
  ])('joins nothing once the page %s', async (_how, leave) => {
    const { answer, ...page } = await joinSlowly();
    leave(page);
    await answer.arrive(password);
    expect([phone.join.mock.calls, phone.dialogs, phone.events]).toEqual([[], [], []]);
  });

  it('isn’t asked about a join that failed after that, and one that worked is kept', async () => {
    arriveAt('cellar');
    for (const [result, dialogs, isKept] of [
      [{ outcome: 'failed' }, [], false],
      [{ outcome: 'joined', confirmed: true }, [], true],
    ] as const) {
      const system = onItsWay<object>();
      phone.join.mockReturnValue(system.answer);
      const { unmount } = await open();
      await tap(JOIN);
      unmount();
      await system.arrive(result);
      expect(phone.dialogs).toEqual(dialogs);
      expect(phone.events.at(-1)).toMatchObject({ outcome: result.outcome });
      const { result: answered, unmount: done } = renderHook(() => useIsWifiRowAnswered('me', NETWORK));
      expect(answered.current).toBe(isKept);
      done();
    }
  });
});

describe('staff', () => {
  it('see their own password anywhere, and send nothing about where they are', async () => {
    shares(STAFF, true);
    await open();
    expect(has(JOIN)).toBe(true);
    await tap(SHOW);
    expect(server.RevealGymGuestWifiPassword).toHaveBeenCalledWith({ input: { gymUuid: 'cellar' } });
    expect(phone.position).not.toHaveBeenCalled();
  });

  it('hear when it has to be saved again', async () => {
    shares(STAFF, true);
    server.RevealGymGuestWifiPassword.mockRejectedValue(refused('GYM_WIFI_PASSWORD_UNREADABLE'));
    await open();
    await tap(SHOW);
    expect(screen.getByTestId('gym-wifi-news').textContent).toBe(
      'The saved password can’t be read any more. Save it again.',
    );
  });

  it('change it or remove it from the menu, once they are sure', async () => {
    shares(STAFF, true);
    await open();
    const choose = async (name: string) => {
      screen.getByRole('menuitem', { name }).click();
      await settled();
    };
    await choose('Change Wi-Fi');
    expect(edit).toHaveBeenCalledOnce();
    phone.isSure = false;
    await choose('Remove Wi-Fi');
    expect(server.RemoveGymGuestWifi).not.toHaveBeenCalled();
    phone.isSure = true;
    shares(null, true);
    await choose('Remove Wi-Fi');
    expect(server.RemoveGymGuestWifi).toHaveBeenCalledWith({ gymUuid: 'cellar' });
    expect(text()).toBe('can share');
    expect(phone.events).toEqual([{ name: 'Gym Wi-Fi Removed' }]);
  });

  it('who can’t share it can still take it down, and climbers can do neither', async () => {
    shares(STAFF, false);
    await open();
    expect(screen.getAllByRole('menuitem').map(({ textContent }) => textContent)).toEqual(['Remove Wi-Fi']);
    cleanup();
    client.clear();
    shares(NETWORK);
    await open();
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('the stories', () => {
  const registry = buildStoryRegistry([{ path: 'gym-wifi/GymWifiSection.stories.tsx', module: sectionStories }]);
  it.each(registry.map(({ id, story }) => [id, story] as const))('%s draws', (_id, story) => {
    render(<>{story.render({ onReady: () => {}, onError: () => {} })}</>);
    expect(text()).toContain('Gym Wi-Fi');
  });
});
