import { WLED_APP_SLOT_BYTES, type SettingsChange, type SourceProfile } from '../../engine';

/**
 * What an update from Gledopto's factory WLED 0.15.4 to WLED 16.0.1 with the BLE JSON add-on
 * changes in the settings, measured on a GL-C-015WL-D (2026-11-26).
 */
export const measured: SettingsChange[] = [
  { path: 'vid', kind: 'changed' },
  { path: 'id.inv', kind: 'removed' },
  { path: 'nw.linked_remote', kind: 'removed' },
  { path: 'hw.led.ledma', kind: 'removed' },
  { path: 'hw.led.ld', kind: 'removed' },
  { path: 'hw.led.prl', kind: 'removed' },
  { path: 'light.tr.mode', kind: 'removed' },
  { path: 'light.tr.fx', kind: 'removed' },
  { path: 'light.tr.pal', kind: 'removed' },
  { path: 'if.mqtt', kind: 'removed', feature: 'mqtt' },
  { path: 'if.hue', kind: 'removed', feature: 'hue' },
  { path: 'if.va', kind: 'removed', feature: 'alexa' },
  // The IR section stays ({"sel":true}); only its pin and type go.
  { path: 'hw.ir.pin', kind: 'removed', feature: 'ir' },
  { path: 'hw.ir.type', kind: 'removed', feature: 'ir' },
  { path: 'nw.espnow', kind: 'removed', feature: 'espnow' },
  { path: 'if.sync.espnow', kind: 'removed', feature: 'espnow' },
];
export const factoryProfile: SourceProfile = {
  version: '0.15.4',
  brand: 'GLEDOPTO',
  product: 'GLEDOPTO',
  appSlotBytes: WLED_APP_SLOT_BYTES,
  settingsChanges: measured,
};
