import type { Backup, JsonObject, SettingsChange, SourceProfile } from './engine';

/**
 * The read-back check: which settings a firmware update may change and which it lost. Pure
 * functions over WLED's cfg.json, kept apart from the install flow in ./engine.
 */
export function isObject(candidate: unknown): candidate is JsonObject {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate);
}
/**
 * Settings no manifest may excuse: what a wall needs to light and to be reached (the doc's
 * preservation rules). A waiver equal to, inside or above one of these makes the release unusable.
 */
export const PROTECTED_SETTINGS = [
  'hw.led.ins',
  'hw.led.total',
  'hw.led.maxpwr',
  'hw.relay',
  'hw.btn.ins',
  'hw.btn.pull',
  'nw.ins',
  'ap',
  'wifi',
  'id.name',
  'id.mdns',
  'um.AudioReactive',
  'um.BLE JSON',
  'def',
  'light.gc',
];
const SETTING_PATH = /^[A-Za-z0-9_-]+( [A-Za-z0-9_-]+)*(\.[A-Za-z0-9_-]+( [A-Za-z0-9_-]+)*)*$/;
function overlaps(path: string, protectedPath: string) {
  return path === protectedPath || path.startsWith(`${protectedPath}.`) || protectedPath.startsWith(`${path}.`);
}
export function validSettingsChanges(candidate: unknown): boolean {
  return (
    Array.isArray(candidate) &&
    candidate.every(
      (change: unknown) =>
        isObject(change) &&
        typeof change.path === 'string' &&
        SETTING_PATH.test(change.path) &&
        (change.kind === 'removed' || change.kind === 'changed') &&
        (change.feature === undefined || (typeof change.feature === 'string' && change.feature.length > 0)) &&
        !PROTECTED_SETTINGS.some((protectedPath) => overlaps(change.path as string, protectedPath)),
    )
  );
}
function canonical(candidate: unknown): string {
  if (Array.isArray(candidate)) {
    return `[${candidate.map(canonical).join(',')}]`;
  }
  if (isObject(candidate)) {
    return `{${Object.keys(candidate)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(candidate[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(candidate) ?? 'null';
}
/** `base` with `changes` merged in, objects recursively. Arrays and values in `changes` replace. */
export function mergeSettings(base: JsonObject, changes: JsonObject): JsonObject {
  const merged: JsonObject = { ...base };
  for (const [key, value] of Object.entries(changes)) {
    merged[key] = isObject(value) && isObject(base[key]) ? mergeSettings(base[key], value) : value;
  }
  return merged;
}
/**
 * Collects the paths where `after` lost or changed a setting of `before`. Keys only in `after` are
 * allowed: WLED 16 writes its full settings format the first time it saves, adding keys an older
 * file lacked. Arrays keep their length and order.
 */
function collectDifferences(before: unknown, after: unknown, path: string, found: string[]) {
  if (Array.isArray(before)) {
    if (!Array.isArray(after) || before.length !== after.length) {
      found.push(path);
    } else {
      before.forEach((item, index) => collectDifferences(item, after[index], `${path}[${index}]`, found));
    }
  } else if (isObject(before)) {
    if (!isObject(after)) {
      found.push(path);
    } else {
      for (const key of Object.keys(before)) {
        collectDifferences(before[key], after[key], path ? `${path}.${key}` : key, found);
      }
    }
  } else if (canonical(before) !== canonical(after)) {
    found.push(path);
  }
}
function settingAt(document: JsonObject, segments: string[]): { found: boolean; value?: unknown } {
  let current: unknown = document;
  for (const segment of segments) {
    if (!isObject(current) || !Object.hasOwn(current, segment)) {
      return { found: false };
    }
    current = current[segment];
  }
  return { found: true, value: current };
}
function withoutSetting(document: JsonObject, segments: string[]): JsonObject {
  const [head, ...rest] = segments;
  if (!Object.hasOwn(document, head)) {
    return document;
  }
  const copy = { ...document };
  if (rest.length === 0) {
    delete copy[head];
  } else if (isObject(copy[head])) {
    copy[head] = withoutSetting(copy[head], rest);
  }
  return copy;
}
/** A button slot WLED keeps for nothing: no type and no pin. WLED 16 stops saving those. */
function isUnusedButton(button: unknown) {
  if (!isObject(button) || button.type !== 0) {
    return false;
  }
  const pins = Array.isArray(button.pin) ? button.pin : [button.pin];
  return pins.every((pin) => pin === -1);
}
/** Differences no owner made and no measurement is needed for, fixed here rather than in a manifest. */
function normalised(document: JsonObject): JsonObject {
  const copy = { ...document };
  delete copy.rev;
  if (isObject(copy.wifi)) {
    // The add-on keeps modem sleep on while Bluetooth runs.
    const wifi = { ...copy.wifi };
    delete wifi.sleep;
    copy.wifi = wifi;
  }
  if (isObject(copy.hw) && isObject(copy.hw.btn) && Array.isArray(copy.hw.btn.ins)) {
    copy.hw = { ...copy.hw, btn: { ...copy.hw.btn, ins: copy.hw.btn.ins.filter((button) => !isUnusedButton(button)) } };
  }
  return copy;
}
/** WLED 16 fills the unset mDNS name "x" with `wled-` and the MAC's last six digits, and saves it. */
function withDefaultMdns(expected: JsonObject, actual: JsonObject): JsonObject {
  const was = settingAt(expected, ['id', 'mdns']).value;
  const now = settingAt(actual, ['id', 'mdns']).value;
  if (was !== 'x' || typeof now !== 'string' || !/^wled-[0-9a-f]{6}$/i.test(now) || !isObject(actual.id)) {
    return actual;
  }
  return { ...actual, id: { ...actual.id, mdns: was } };
}
/**
 * Settings WLED resets when a /json/cfg write leaves them out. WLED 0.15.4 rereads every section on
 * any write and takes a missing frame rate as unlimited and missing gamma as off; WLED 16 falls
 * back to its defaults. `changes` plus the controller's own values, so a write changes only what
 * it names.
 */
export function withFragileSettings(config: JsonObject, changes: JsonObject): JsonObject {
  const kept: JsonObject = {};
  const fps = settingAt(config, ['hw', 'led', 'fps']);
  if (fps.found) {
    kept.hw = { led: { fps: fps.value } };
  }
  const gamma = settingAt(config, ['light', 'gc']).value;
  if (isObject(gamma)) {
    kept.light = { gc: gamma };
  }
  return mergeSettings(kept, changes);
}
/**
 * Settings the controller lost or changed, as dotted paths (`presets` for the presets file). Allowed:
 * keys WLED adds when it rewrites the file, `rev`, Wi-Fi sleep, the filled-in mDNS name, unused button slots, a button count
 * that only grows, `changes` the installer wrote itself, and the source profile's measured
 * `settingsChanges`, which can never cover a protected setting.
 */
export function settingsDifferences(
  before: Backup,
  config: JsonObject,
  presets: JsonObject,
  changes: JsonObject = {},
  settingsChanges: SettingsChange[] = [],
): string[] {
  let expected = normalised(mergeSettings(before.config, changes));
  let actual = withDefaultMdns(expected, normalised(config));
  const found: string[] = [];
  const buttonCount = settingAt(expected, ['hw', 'btn', 'max']);
  const newButtonCount = settingAt(actual, ['hw', 'btn', 'max']);
  if (
    typeof buttonCount.value === 'number' &&
    typeof newButtonCount.value === 'number' &&
    newButtonCount.value >= buttonCount.value
  ) {
    expected = withoutSetting(expected, ['hw', 'btn', 'max']);
    actual = withoutSetting(actual, ['hw', 'btn', 'max']);
  }
  for (const change of settingsChanges) {
    if (PROTECTED_SETTINGS.some((protectedPath) => overlaps(change.path, protectedPath))) {
      continue;
    }
    const segments = change.path.split('.');
    const was = settingAt(expected, segments);
    if (!was.found) {
      continue;
    }
    const now = settingAt(actual, segments);
    if (change.kind === 'removed' && now.found && canonical(now.value) !== canonical(was.value)) {
      found.push(change.path);
    }
    expected = withoutSetting(expected, segments);
    actual = withoutSetting(actual, segments);
  }
  collectDifferences(expected, actual, '', found);
  if (canonical(before.presets) !== canonical(presets)) {
    found.push('presets');
  }
  return found;
}
export function settingsPreserved(
  before: Backup,
  config: JsonObject,
  presets: JsonObject,
  changes: JsonObject = {},
  settingsChanges: SettingsChange[] = [],
): boolean {
  return settingsDifferences(before, config, presets, changes, settingsChanges).length === 0;
}
/** App-coded test of whether a dropped integration was in use, by the manifest's `feature` name. */
const FEATURE_IN_USE: Record<string, (config: JsonObject) => boolean> = {
  mqtt: (config) => settingAt(config, ['if', 'mqtt', 'en']).value === true,
  hue: (config) => settingAt(config, ['if', 'hue', 'en']).value === true,
  alexa: (config) => settingAt(config, ['if', 'va', 'alexa']).value === true,
  ir: (config) => {
    const pin = settingAt(config, ['hw', 'ir', 'pin']).value;
    return typeof pin === 'number' && pin >= 0;
  },
  espnow: (config) =>
    settingAt(config, ['nw', 'espnow']).value === true || settingAt(config, ['if', 'sync', 'espnow']).value === true,
};
/** Integrations the new firmware leaves out that the owner had on. An unknown feature counts as on. */
export function droppedFeaturesInUse(config: JsonObject, profile: SourceProfile | undefined): string[] {
  const features = new Set<string>();
  for (const change of profile?.settingsChanges ?? []) {
    if (!change.feature) {
      continue;
    }
    const inUse = FEATURE_IN_USE[change.feature];
    if (!inUse || inUse(config)) {
      features.add(change.feature);
    }
  }
  return [...features];
}
