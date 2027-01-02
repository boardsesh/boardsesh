import { describe, expect, it, vi } from 'vitest';
import {
  createWledInstaller,
  isObject,
  mergeSettings,
  settingsDifferences,
  WLED_APP_SLOT_BYTES,
  type FirmwareRelease,
  type InstallerIO,
  type InstallJournal,
  type JsonObject,
} from '../engine';
import { withFragileSettings } from '../settings-check';
// Measured on a GL-C-015WL-D: Gledopto's factory settings, then the same file after an over-the-air
// update to WLED 16.0.1 with the BLE JSON add-on (2026-11-26).
import factoryConfig from './fixtures/gledopto-0.15.4-cfg.json';
import updatedConfig from './fixtures/gledopto-0.15.4-to-16.0.1-ble-cfg.json';
import { factoryProfile, measured } from './fixtures/gledopto-factory-profile';

const factory = factoryConfig as JsonObject;
const updated = updatedConfig as JsonObject;
const presets = { '0': {} };
const backup = { uri: 'file:///backup.json', config: factory, presets };
const factoryGamma = { bri: 1, col: 2.8, val: 2.8 };

/**
 * WLED 0.15.4 rereads every section on any /json/cfg write: a frame rate the write leaves out
 * becomes 0 (unlimited), and left-out gamma values read as 0 and save as gamma off.
 */
function wled0154Write(saved: JsonObject, changes: JsonObject): JsonObject {
  const merged = structuredClone(mergeSettings(saved, changes)) as { hw: { led: JsonObject }; light: JsonObject };
  const postedLed = isObject(changes.hw) && isObject(changes.hw.led) ? changes.hw.led : {};
  const postedGamma = isObject(changes.light) && isObject(changes.light.gc) ? changes.light.gc : {};
  merged.hw.led.fps = postedLed.fps ?? 0;
  merged.light.gc = { ...(merged.light.gc as JsonObject), bri: postedGamma.bri ?? 1, col: postedGamma.col ?? 1 };
  return merged as unknown as JsonObject;
}

describe('installer settings writes', () => {
  it("carries the controller's frame rate and gamma, and lets the write's own values win", () => {
    expect(withFragileSettings(factory, { id: { name: 'Spraywall' } })).toEqual({
      hw: { led: { fps: 42 } },
      light: { gc: factoryGamma },
      id: { name: 'Spraywall' },
    });
    expect(withFragileSettings(factory, { hw: { led: { total: 8, fps: 60 } } })).toEqual({
      hw: { led: { total: 8, fps: 60 } },
      light: { gc: factoryGamma },
    });
  });
  it('adds nothing a controller never had', () => {
    expect(withFragileSettings({ hw: { led: {} } }, { ota: { 'same-subnet': true } })).toEqual({
      ota: { 'same-subnet': true },
    });
  });
});

describe('the mDNS name WLED 16 fills in', () => {
  const withMdns = (mdns: string) => ({ ...updated, id: { ...(updated.id as JsonObject), mdns } });
  const mdnsDifferences = (mdns: string) =>
    settingsDifferences(backup, withMdns(mdns), presets, {}, measured).filter((path) => path === 'id.mdns');
  it('accepts wled- and six MAC digits in place of the unset name "x"', () => {
    expect(mdnsDifferences('wled-ccddee')).toEqual([]);
  });
  it('still reports any other name', () => {
    expect(mdnsDifferences('climbing')).toEqual(['id.mdns']);
    expect(mdnsDifferences('wled-ccdde')).toEqual(['id.mdns']);
  });
});

describe('naming a factory Gledopto during the install', () => {
  const release: FirmwareRelease = {
    id: 'beta-audio',
    hardwareModel: 'GL-C-015WL-D',
    architecture: 'esp32',
    flashBytes: 4_194_304,
    sourceProfiles: [factoryProfile],
    wledVersion: '16.0.1',
    usermodVersion: '0.1.0',
    protocolVersion: 1,
    buildId: 'beta-audio',
    audio: true,
    imageBytes: 1_000_000,
    appSlotBytes: WLED_APP_SLOT_BYTES,
    url: 'https://example.com/firmware.bin',
    sha256: 'a'.repeat(64),
    qualified: false,
    channel: 'beta',
  };
  const info = { mac: '001122ccddee', arch: 'esp32', flash: 4, brand: 'GLEDOPTO', product: 'GLEDOPTO' };

  it('keeps the frame rate and gamma, so the read-back check passes', async () => {
    const state = { saved: factory, uploaded: false, journal: null as InstallJournal | null };
    const io: InstallerIO = {
      readJson: vi.fn(async (url: string) => {
        if (url.endsWith('release-manifest.json')) {
          return { manifestVersion: 1, releases: [release] };
        }
        if (url.endsWith('/presets.json')) {
          return presets;
        }
        const saved = state.saved as { id: JsonObject; hw: { led: JsonObject }; light: JsonObject };
        if (url.endsWith('/cfg.json')) {
          // WLED 16 rewrites the file in its own format, keeping what 0.15.4 had saved.
          return state.uploaded
            ? mergeSettings(updated, {
                id: { name: saved.id.name, mdns: 'wled-ccddee' },
                hw: { led: { fps: saved.hw.led.fps } },
                light: { gc: saved.light.gc },
              })
            : state.saved;
        }
        return state.uploaded
          ? {
              ...info,
              name: saved.id.name,
              ver: '16.0.1',
              leds: { count: 60 },
              bleJson: {
                controllerId: 'wled-001122ccddee',
                protocolVersion: 1,
                usermodVersion: '0.1.0',
                buildId: release.buildId,
                audio: true,
                ledCount: 60,
                maxMessageBytes: 8192,
              },
            }
          : { ...info, name: saved.id.name, ver: '0.15.4', leds: { count: 60 } };
      }),
      checkUpdateAccess: vi.fn(async () => undefined),
      writeConfig: vi.fn(async (_url: string, changes: JsonObject) => {
        state.saved = wled0154Write(state.saved, changes);
      }),
      saveBackup: vi.fn(async () => 'file:///backup.json'),
      exportBackup: vi.fn(async () => undefined),
      download: vi.fn(async (candidate: FirmwareRelease) => ({
        uri: 'file:///firmware.bin',
        bytes: candidate.imageBytes,
        sha256: candidate.sha256,
      })),
      upload: vi.fn(async () => {
        state.uploaded = true;
      }),
      readJournal: vi.fn(async () => state.journal),
      writeJournal: vi.fn(async (journal: InstallJournal) => {
        state.journal = journal;
      }),
      clearJournal: vi.fn(async () => {
        state.journal = null;
      }),
      awake: vi.fn(async () => undefined),
      wait: vi.fn(async () => undefined),
    };
    const installer = createWledInstaller('192.168.1.5', io, vi.fn());
    await installer.inspect(true);
    await installer.install(true, false, true, 'Home spray wall');
    expect(state.saved).toMatchObject({ hw: { led: { fps: 42 } }, light: { gc: factoryGamma } });
    expect(installer.getSnapshot()).toMatchObject({ stage: 'complete' });
  });
});
