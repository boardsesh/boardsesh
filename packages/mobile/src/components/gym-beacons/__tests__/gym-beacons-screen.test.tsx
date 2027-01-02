// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  alert,
  app,
  button,
  chooseMove,
  COMMON,
  device,
  end,
  open,
  pressAdd,
  radio,
  row,
  SAVED_BEACON,
  SAVED_TV,
  server,
  TV,
  UID,
} from './gym-beacons-harness';
import { BOARDSESH_BEACON_NAMESPACE } from '@boardsesh/gym-beacons';
import { onItsWay, refused, settled, sheet, tap, text } from '../../moderation/__tests__/queue-on-screen';

const ALONE = 'Doesn’t count alone';

describe('who gets in', () => {
  it.each([
    ['the flag is off', { isOn: false }],
    ['nobody is signed in', { isSignedIn: false }],
  ])('is nobody while %s, and the server isn’t asked', async (_when, state) => {
    Object.assign(app, state);
    await open();
    expect(text()).toContain('You can’t add devices here');
    expect(app.bar.trailing).toBeUndefined();
    expect(server.GymBeacons).not.toHaveBeenCalled();
  });

  it('is not a climber the server says no to', async () => {
    server.CanManageGymBeacons.mockResolvedValue({ gym: { viewerCanManageGymBeacons: false } });
    await open();
    expect(text()).toContain('You can’t add devices here');
    expect(app.bar.trailing).toBeUndefined();
  });

  it('can try again when the list didn’t load', async () => {
    server.CanManageGymBeacons.mockRejectedValue(new Error('no'));
    await open();
    await settled();
    server.CanManageGymBeacons.mockResolvedValue({ gym: { viewerCanManageGymBeacons: true } });
    await tap('placard: error');
    expect(text()).toContain('No beacons or devices yet');
  });
});

describe('the gym’s devices', () => {
  it('say where they stand, and which ones need a second sign', async () => {
    await open(SAVED_BEACON, SAVED_TV);
    expect(row('Beacon e5f6').textContent).toContain('Next to The Kilter');
    expect(row('Beacon e5f6').textContent).not.toContain(ALONE);
    expect(row(TV).textContent).toContain('At reception');
    expect(row(TV).textContent).toContain(ALONE);
    expect(text()).toContain(COMMON);
  });

  it('say so when their board is gone', async () => {
    await open({ ...SAVED_BEACON, board: null });
    expect(row('Beacon e5f6').textContent).toContain('Its board isn’t listed at your gym now');
  });

  it('are out of a screen recording', async () => {
    await open(SAVED_TV);
    expect(screen.getByTestId('masked').contains(row(TV))).toBe(true);
  });

  it('don’t start the radio by themselves', async () => {
    await open(SAVED_BEACON);
    expect(radio.listened).toBe(0);
  });

  it('are checked all at once, and one is only missing when the time is up', async () => {
    radio.around = [device('name', TV)];
    await open(SAVED_BEACON, SAVED_TV);
    await tap('Check which ones this phone hears');
    expect(row(TV).textContent).toContain('Heard now');
    expect(row('Beacon e5f6').textContent).not.toContain('Not heard');
    end('over');
    expect(row('Beacon e5f6').textContent).toContain('Not heard');
  });

  it('aren’t called missing when the check was cut short', async () => {
    await open(SAVED_BEACON);
    await tap('Check which ones this phone hears');
    await chooseMove();
    expect(row('Beacon e5f6').textContent).not.toContain('Not heard');
  });

  it('can’t be changed while another change is on its way', async () => {
    const removing = onItsWay();
    server.RemoveGymBeacon.mockReturnValue(removing.answer);
    await open(SAVED_TV);
    screen.getByRole('menuitem', { name: 'Remove' }).click();
    await settled();
    await chooseMove();
    expect(screen.queryByRole('dialog')).toBeNull();
    await removing.arrive({ removeGymBeacon: true });
    await chooseMove();
    expect(screen.getByRole('dialog')).toBeDefined();
  });

  it('aren’t called missing when the phone couldn’t listen', async () => {
    radio.answer = 'off';
    await open(SAVED_BEACON);
    await tap('Check which ones this phone hears');
    expect(row('Beacon e5f6').textContent).not.toContain('Not heard');
    expect(button('Listen again')).toBeDefined();
  });

  it('go after a yes', async () => {
    await open(SAVED_TV);
    app.isSure = false;
    const menu = within(screen.getByRole('menu', { name: `Options for ${TV}` }));
    menu.getByRole('menuitem', { name: 'Remove' }).click();
    await settled();
    expect(app.asked).toEqual([`Remove ${TV}?`]);
    expect(server.RemoveGymBeacon).not.toHaveBeenCalled();
    app.isSure = true;
    server.GymBeacons.mockResolvedValue({ gymBeacons: [] });
    menu.getByRole('menuitem', { name: 'Remove' }).click();
    await settled();
    expect(server.RemoveGymBeacon).toHaveBeenCalledWith({ uuid: 'saved-tv' });
    expect(text()).toContain('No beacons or devices yet');
  });
});

describe('adding one', () => {
  it('is picking it, saying where it stands and Add', async () => {
    radio.around = [device('eddystone', UID)];
    await open();
    await pressAdd();
    expect(radio.listened).toBe(1);
    await tap('Beacon e5f6', sheet());
    expect(radio.stopped).toBeGreaterThan(0);
    expect(button('Add').disabled).toBe(true);
    await tap('The Kilter', sheet());
    server.GymBeacons.mockResolvedValue({ gymBeacons: [SAVED_BEACON] });
    await tap('Add', sheet());
    expect(server.AddGymBeacon).toHaveBeenCalledWith({
      input: { gymUuid: 'cellar', boardUuid: 'kilter', kind: 'EDDYSTONE', identity: UID, deviceName: null },
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(row('Beacon e5f6').textContent).toContain('Next to The Kilter');
  });

  it('offers reception and the boards that climbers can see', async () => {
    radio.around = [device('name', TV)];
    await open();
    await pressAdd();
    await tap(TV, sheet());
    expect(sheet().getByRole('button', { name: 'Reception' })).toBeDefined();
    expect(sheet().queryByRole('button', { name: 'Office wall' })).toBeNull();
    expect(text()).toContain(COMMON);
    // Its name is the sheet's title now.
    const masked = screen.getAllByTestId('masked');
    expect(masked.some((box) => box.contains(sheet().getByRole('heading', { name: TV })))).toBe(true);
    await tap('Reception', sheet());
    await tap('Add', sheet());
    expect(server.AddGymBeacon).toHaveBeenCalledWith({
      input: { gymUuid: 'cellar', boardUuid: null, kind: 'NAME', identity: TV, deviceName: TV },
    });
  });

  it('marks what the gym has already, which can’t be picked', async () => {
    radio.around = [device('name', TV)];
    await open(SAVED_TV);
    await pressAdd();
    expect(sheet().getByRole('group', { name: TV }).textContent).toContain('Added');
    expect(sheet().queryByRole('button', { name: TV })).toBeNull();
  });

  it('keeps the sheet and says why when it didn’t save', async () => {
    radio.around = [device('name', TV)];
    server.AddGymBeacon.mockRejectedValue(refused('GYM_BEACON_LIMIT'));
    await open();
    await pressAdd();
    await tap(TV, sheet());
    await tap('Reception', sheet());
    await tap('Add', sheet());
    expect(alert()).toBe('Your gym has 20 devices. Remove one first.');
    expect(app.reported).toEqual([]);
    server.AddGymBeacon.mockResolvedValue({ addGymBeacon: SAVED_TV });
    await tap('Add', sheet());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('can’t be pressed twice', async () => {
    const saving = onItsWay();
    radio.around = [device('name', TV)];
    server.AddGymBeacon.mockReturnValue(saving.answer);
    await open();
    await pressAdd();
    await tap(TV, sheet());
    await tap('Reception', sheet());
    await tap('Add', sheet());
    expect(button('Add').disabled).toBe(true);
    await saving.arrive({ addGymBeacon: SAVED_TV });
    expect(server.AddGymBeacon).toHaveBeenCalledTimes(1);
  });

  it('sends nothing without a connection', async () => {
    app.isOffline = true;
    radio.around = [device('name', TV)];
    await open();
    await pressAdd();
    await tap(TV, sheet());
    await tap('Reception', sheet());
    await tap('Add', sheet());
    expect(alert()).toContain('You’re offline');
    expect(server.AddGymBeacon).not.toHaveBeenCalled();
  });

  it('explains an empty list, and why Android hears no beacons', async () => {
    app.hidesBeacons = true;
    await open();
    await pressAdd();
    expect(text()).toContain('can’t hear beacons on Android');
    expect(text()).not.toContain('This phone didn’t hear anything');
    end('over');
    expect(text()).toContain('This phone didn’t hear anything');
    await tap('Listen again', sheet());
    expect(radio.listened).toBe(2);
  });

  it('leads to the Settings app when Bluetooth is blocked', async () => {
    radio.answer = 'blocked';
    await open();
    await pressAdd();
    expect(text()).toContain('Bluetooth is blocked');
    expect(sheet().getByRole('button', { name: 'Open Settings' })).toBeDefined();
  });
});

describe('a new beacon', () => {
  it('gets an ID to copy in two parts, the same one until the sheet closes', async () => {
    await open();
    await pressAdd();
    await tap('Set up a new beacon', sheet());
    await tap('Copy Namespace', sheet());
    await tap('Copy Instance', sheet());
    expect(app.copied).toEqual([BOARDSESH_BEACON_NAMESPACE, '5a5a5a5a5a5a']);
    await tap('back', sheet());
    expect(radio.listened).toBe(2);
    await tap('Set up a new beacon', sheet());
    expect(text()).toContain('5a5a5a5a5a5a');
  });
});

describe('moving one', () => {
  it('starts where it stands, and saves only a change', async () => {
    await open(SAVED_TV);
    await chooseMove();
    expect(radio.listened).toBe(0);
    expect(sheet().getByRole('button', { name: 'Reception' }).getAttribute('aria-pressed')).toBe('true');
    expect(button('Save').disabled).toBe(true);
    await tap('The Kilter', sheet());
    await tap('Save', sheet());
    expect(server.MoveGymBeacon).toHaveBeenCalledWith({ uuid: 'saved-tv', boardUuid: 'kilter' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
