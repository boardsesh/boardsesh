import {
  GET_SPRAY_WALL_LED_SETUP,
  SAVE_SPRAY_WALL_LED_SETUP,
  type GetSprayWallLedSetupQueryResponse,
  type SaveSprayWallLedSetupMutationResponse,
  type SaveSprayWallLedSetupMutationVariables,
  type SprayWallLedSetupData,
} from '@boardsesh/graphql/operations/spray-walls';
import { hasGraphqlErrorCode, isSprayWallLedSaveRefused } from '@boardsesh/graphql/errors';
import { normalizeLocalControllerUrl } from '@boardsesh/led-controller';
import {
  keepLedLinksFromOlderApp,
  keepLedPairsFromOlderApp,
  readTnutLayout,
  type TnutLayout,
} from '@boardsesh/spray-wall-geometry';
import { getPreference, removePreference, setPreference } from '../preference-store';
import { notifySprayLedConfiguration } from './spray-led-config-events';
import {
  eraseSprayWallLedCache,
  serializeSprayWallLedCacheWrite as serializeCacheWrite,
  sprayWallLedCacheGeneration,
  notifySprayWallLedServerChange,
  notifySprayWallLedUploadOutcome,
  readSprayWallLedSettings,
  sprayWallLedLayoutKey,
  sprayWallLedSettingsKey,
  sprayWallLedUnsentKey,
  SPRAY_WALL_LED_FIELDS,
  subscribeSprayWallLedCacheErased,
  type SprayWallLedField,
  type SprayWallLedSettings,
} from './spray-wall-led-cache';

/**
 * The server is the source of truth for a wall's LED setup and this phone keeps
 * a copy, so the wall still lights with no internet. Any climber who can read a
 * wall can light it; only someone who can edit the wall saves.
 *
 * Reading the setup only ever talks to the backend. A LAN request still needs a
 * climber's press (confirming an address, a test light, taking the wall).
 *
 * - A read answers from the copy when there is one and refreshes behind it, so a
 *   phone on a wall's own Wi-Fi with no internet never waits for the backend to
 *   give up. With no copy it waits for the backend.
 * - One fetch per wall: the player and DriveModeWatcher both read, and
 *   `prepareSprayWallLedRead` hands them the same request and one freshness window.
 * - Saves write the copy, then upload. One upload per wall runs at a time and it
 *   reads the newest copy when it goes, so step saves collapse and cannot land
 *   out of order. A failure stays unsent on disk and retries on the next load.
 * - `notifySprayLedConfiguration` blanks and relights the wall, so it fires from
 *   here only when the server's copy really differs from this phone's.
 */

/**
 * Loaded on demand. This module sits under the player and DriveModeWatcher, which
 * mount for every board; the HTTP client's graph only matters for a Spraywall.
 */
const httpClient = () => import('../graphql/client').then(({ getHttpClient }) => getHttpClient());
const authToken = () => import('../auth-store').then(({ getAuthToken }) => getAuthToken());

const FRESH_FOR_MS = 10 * 60 * 1000;
/** Usually a dropped connection. An older backend that lacks the query fails every time. */
const RETRY_AFTER_FAILURE_MS = 30 * 1000;
const EDITOR_REFRESH_TIMEOUT_MS = 20_000;

type Freshness = { settledAtMs: number; freshForMs: number };
type UploadQueue = { dirty: Set<SprayWallLedField> };
type ServerRead = { promise: Promise<void>; boundNetworkWait: () => void };

const fetches = new Map<string, ServerRead>();
const freshness = new Map<string, Freshness>();
const uploads = new Map<string, UploadQueue>();
const fieldGenerations = new Map<string, Partial<Record<SprayWallLedField, number>>>();
const reconciledLegacyLayouts = new Map<string, number>();
const LAYOUT_CAPABILITIES = ['ledGroups', 'tnutLeds', 'holdAboveLeds', 'ledStripes'] as const;
const LEGACY_CAPABILITIES_KEY = '_legacyLedCapabilities';
type LayoutCapability = (typeof LAYOUT_CAPABILITIES)[number];
type LayoutCapabilities = Record<LayoutCapability, boolean>;

function layoutCapabilities(stored: unknown): LayoutCapabilities {
  const record = typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
  // A verified merge can copy modern assignments for local lighting. They are
  // still server-owned, so retries retain the original writer's capabilities.
  const original = record[LEGACY_CAPABILITIES_KEY];
  return Object.fromEntries(
    LAYOUT_CAPABILITIES.map((field) => [
      field,
      original === undefined ? Object.hasOwn(record, field) : Array.isArray(original) && original.includes(field),
    ]),
  ) as LayoutCapabilities;
}

function modernLayout(capabilities: LayoutCapabilities): boolean {
  return LAYOUT_CAPABILITIES.every((field) => capabilities[field]);
}

function layoutCopy(layout: TnutLayout, capabilities: LayoutCapabilities) {
  return {
    ...layout,
    ...(capabilities.ledGroups ? { ledGroups: layout.ledGroups ?? null } : {}),
    ...(capabilities.ledStripes ? { ledStripes: layout.ledStripes ?? null } : {}),
  };
}

function legacyLayoutCopy(layout: TnutLayout, capabilities: LayoutCapabilities) {
  return {
    ...layoutCopy(layout, capabilities),
    [LEGACY_CAPABILITIES_KEY]: LAYOUT_CAPABILITIES.filter((field) => capabilities[field]),
  };
}

function fieldGenerationOf(wallUuid: string, field: SprayWallLedField): number {
  return fieldGenerations.get(wallUuid)?.[field] ?? 0;
}
/** Bumped when the copy changes for any reason but a read's answer: a read started earlier is stale. */
const writeGenerations = new Map<string, number>();
let epoch = 0;

function generationOf(wallUuid: string): number {
  return writeGenerations.get(wallUuid) ?? 0;
}

function bumpGeneration(wallUuid: string): void {
  writeGenerations.set(wallUuid, generationOf(wallUuid) + 1);
}

subscribeSprayWallLedCacheErased((wallUuid) => {
  if (wallUuid === null) {
    epoch += 1;
    fetches.clear();
    freshness.clear();
    uploads.clear();
    writeGenerations.clear();
    reconciledLegacyLayouts.clear();
    return;
  }
  fetches.delete(wallUuid);
  freshness.delete(wallUuid);
  uploads.delete(wallUuid);
  reconciledLegacyLayouts.delete(wallUuid);
  bumpGeneration(wallUuid);
});

/**
 * The dev story (`spray-wall-led-section--setup`) has no real wall, so its copy
 * stays on the phone and it sends nothing.
 */
function isLocalOnlyWall(wallUuid: string): boolean {
  return wallUuid.startsWith('dev-story-');
}

/** Not a local address means no address: this phone will never contact it. */
function localAddressOrEmpty(url: string): string {
  if (url === '') {
    return '';
  }
  try {
    return normalizeLocalControllerUrl(url);
  } catch {
    return '';
  }
}

function settingsFromServer(setup: SprayWallLedSetupData): SprayWallLedSettings {
  return {
    version: 1,
    enabled: (setup.controllerType === 'wled' || setup.controllerType === 'wled-ble') && setup.enabled,
    controller:
      setup.controllerType === 'wled-ble' &&
      (setup.controllerUrl === '' || /^wled-ble:wled-[a-f0-9]{12}$/i.test(setup.controllerUrl))
        ? { type: 'wled-ble', url: setup.controllerUrl.toLowerCase() }
        : { type: 'wled', url: setup.controllerType === 'wled' ? localAddressOrEmpty(setup.controllerUrl) : '' },
    // A server from before these settings sends neither; read them with the defaults.
    ...readSprayWallLedLighting(setup),
  };
}

function readSprayWallLedLighting(setup: SprayWallLedSetupData) {
  const { brightness, autoOffMinutes } = readSprayWallLedSettings({
    version: 1,
    enabled: false,
    controller: { type: 'wled', url: '' },
    brightness: setup.brightness ?? undefined,
    autoOffMinutes: setup.autoOffMinutes ?? undefined,
  });
  return { brightness, autoOffMinutes };
}

function isUnsent(field: SprayWallLedField, wallUuid: string): Promise<boolean> {
  return getPreference<boolean>(sprayWallLedUnsentKey(field, wallUuid)).then(
    (stored) => stored === true,
    () => false,
  );
}

async function readUnsent(wallUuid: string): Promise<Unsent> {
  const flags = await Promise.all(SPRAY_WALL_LED_FIELDS.map((field) => isUnsent(field, wallUuid)));
  return Object.fromEntries(SPRAY_WALL_LED_FIELDS.map((field, index) => [field, flags[index]])) as Unsent;
}

async function readCachedSettings(wallUuid: string): Promise<SprayWallLedSettings | null> {
  try {
    const stored = await getPreference<unknown>(sprayWallLedSettingsKey(wallUuid), { strictParsing: true });
    return stored === null ? null : readSprayWallLedSettings(stored);
  } catch {
    return null;
  }
}

async function readCachedLayout(wallUuid: string): Promise<TnutLayout | null> {
  try {
    const stored = await getPreference<unknown>(sprayWallLedLayoutKey(wallUuid), { strictParsing: true });
    return stored === null ? null : readTnutLayout(stored);
  } catch {
    return null;
  }
}

/** Key order is fixed by the readers, whatever order the jsonb column handed back. */
function sameLayout(left: TnutLayout | null, right: TnutLayout | null): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function sameSettings(left: SprayWallLedSettings, right: SprayWallLedSettings): boolean {
  return (
    left.enabled === right.enabled &&
    left.controller.type === right.controller.type &&
    left.controller.url === right.controller.url &&
    left.brightness === right.brightness &&
    left.autoOffMinutes === right.autoOffMinutes
  );
}

type Unsent = Record<SprayWallLedField, boolean>;

/** Take the server's settings, except the fields this phone has yet to send. */
async function applyServerSettings(
  wallUuid: string,
  server: SprayWallLedSettings | null,
  unsent: Unsent,
): Promise<boolean> {
  const cached = await readCachedSettings(wallUuid);
  const next = server ?? readSprayWallLedSettings(null);
  if (cached && unsent.settings) {
    next.enabled = cached.enabled;
    next.controller = cached.controller;
  }
  if (cached && unsent.brightness) {
    next.brightness = cached.brightness;
  }
  if (cached && unsent.autoOff) {
    next.autoOffMinutes = cached.autoOffMinutes;
  }
  if (cached?.wifiUrl) {
    next.wifiUrl = cached.wifiUrl;
  } else if (next.controller.type === 'wled-ble' && cached?.controller.type === 'wled' && cached.controller.url) {
    next.wifiUrl = cached.controller.url;
  }
  if (cached === null ? sameSettings(next, readSprayWallLedSettings(null)) : sameSettings(cached, next)) {
    return false;
  }
  await setPreference(sprayWallLedSettingsKey(wallUuid), next);
  return true;
}

async function applyServerLayout(
  wallUuid: string,
  server: TnutLayout | null,
  capabilities: LayoutCapabilities,
): Promise<boolean> {
  const stored = await getPreference<unknown>(sprayWallLedLayoutKey(wallUuid), { strictParsing: true });
  const cached = readTnutLayout(stored);
  const changed = !sameLayout(cached, server);
  const legacy = typeof stored === 'object' && stored !== null && Object.hasOwn(stored, LEGACY_CAPABILITIES_KEY);
  const cachedCapabilities = layoutCapabilities(stored);
  if (!changed && !legacy && LAYOUT_CAPABILITIES.every((key) => capabilities[key] === cachedCapabilities[key])) {
    return false;
  }
  if (server === null) {
    await removePreference(sprayWallLedLayoutKey(wallUuid));
  } else {
    await setPreference(sprayWallLedLayoutKey(wallUuid), layoutCopy(server, capabilities));
  }
  return changed;
}

function publishServerChange(wallUuid: string): void {
  notifySprayLedConfiguration(wallUuid);
  notifySprayWallLedServerChange(wallUuid);
}

/**
 * The owner's first read after this feature shipped: their setup is only on this
 * phone. Upload the copy once, then the row exists and this path is closed.
 * An address the server would refuse stays behind.
 */
async function adoptLocalSetup(wallUuid: string): Promise<void> {
  const cacheGeneration = sprayWallLedCacheGeneration(wallUuid);
  const [settings, layout] = await Promise.all([readCachedSettings(wallUuid), readCachedLayout(wallUuid)]);
  const hasSettings = settings !== null && (settings.enabled || settings.controller.url !== '');
  const fields: SprayWallLedField[] = [];
  if (hasSettings) {
    fields.push('settings', 'brightness', 'autoOff');
  }
  if (layout !== null) {
    fields.push('layout');
  }
  if (fields.length === 0) {
    return;
  }
  await Promise.all(fields.map((field) => setPreference(sprayWallLedUnsentKey(field, wallUuid), true)));
  if (sprayWallLedCacheGeneration(wallUuid) === cacheGeneration) {
    queueUpload(wallUuid, fields);
  }
}

async function mergeServerAnswer(
  wallUuid: string,
  answer: GetSprayWallLedSetupQueryResponse['sprayWallLedSetup'],
  startedAt: { epoch: number; generation: number },
): Promise<void> {
  const isCurrent = () => epoch === startedAt.epoch && generationOf(wallUuid) === startedAt.generation;
  if (!isCurrent()) {
    return;
  }

  // Null is the server's "you cannot read this wall", not a network problem.
  if (answer === null) {
    const hadCopy = (await readCachedLayout(wallUuid)) !== null || (await readCachedSettings(wallUuid)) !== null;
    if (!isCurrent()) {
      return;
    }
    await eraseSprayWallLedCache(wallUuid);
    if (hadCopy) {
      publishServerChange(wallUuid);
    }
    return;
  }

  const { setup, viewerCanEdit } = answer;
  const unsent = await readUnsent(wallUuid);
  if (setup === null && viewerCanEdit) {
    if (!isCurrent()) {
      return;
    }
    reconciledLegacyLayouts.set(wallUuid, fieldGenerationOf(wallUuid, 'layout'));
    if (!SPRAY_WALL_LED_FIELDS.some((field) => unsent[field])) {
      await adoptLocalSetup(wallUuid);
    }
    return;
  }

  const serverSettings = setup === null ? null : settingsFromServer(setup);
  const serverLayout = setup?.layout == null ? null : readTnutLayout(setup.layout);
  const serverCapabilities = layoutCapabilities(setup?.layout);
  if (!isCurrent()) {
    return;
  }
  const settingsChanged =
    unsent.settings && unsent.brightness && unsent.autoOff
      ? false
      : await applyServerSettings(wallUuid, serverSettings, unsent);
  if (!isCurrent()) {
    return;
  }
  let layoutChanged = false;
  if (!unsent.layout) {
    layoutChanged = await applyServerLayout(wallUuid, serverLayout, serverCapabilities);
    if (!isCurrent()) {
      return;
    }
    reconciledLegacyLayouts.set(wallUuid, fieldGenerationOf(wallUuid, 'layout'));
  } else {
    const stored = await getPreference<unknown>(sprayWallLedLayoutKey(wallUuid), { strictParsing: true });
    const cached = readTnutLayout(stored);
    const capabilities = layoutCapabilities(stored);
    if (!isCurrent()) {
      return;
    }
    if (cached && !modernLayout(capabilities)) {
      if (!capabilities.ledStripes && serverLayout?.ledPlacement === 'stripe') {
        // Write the replacement before clearing only this rejected layout. A
        // failed refresh or restart must never make the legacy copy editable.
        layoutChanged = await applyServerLayout(wallUuid, serverLayout, serverCapabilities);
        if (!isCurrent()) {
          return;
        }
        await removePreference(sprayWallLedUnsentKey('layout', wallUuid));
        uploads.get(wallUuid)?.dirty.delete('layout');
        if (!isCurrent()) {
          return;
        }
        reconciledLegacyLayouts.set(wallUuid, fieldGenerationOf(wallUuid, 'layout'));
      } else {
        const merged = keepLedLinksFromOlderApp(
          keepLedPairsFromOlderApp(cached, capabilities.ledGroups, serverLayout),
          capabilities,
          serverLayout,
        );
        layoutChanged = !sameLayout(cached, merged);
        await setPreference(sprayWallLedLayoutKey(wallUuid), legacyLayoutCopy(merged, capabilities));
        if (!isCurrent()) {
          return;
        }
        reconciledLegacyLayouts.set(wallUuid, fieldGenerationOf(wallUuid, 'layout'));
      }
    }
  }
  if (isCurrent() && (settingsChanged || layoutChanged)) {
    publishServerChange(wallUuid);
  }
}

function refreshFromServer(wallUuid: string, forEditing = false): Promise<void> {
  const inFlight = fetches.get(wallUuid);
  if (inFlight) {
    if (forEditing) {
      inFlight.boundNetworkWait();
    }
    return inFlight.promise;
  }
  // An older successful read cannot authorize promotion after this refresh fails.
  reconciledLegacyLayouts.delete(wallUuid);
  const startedAt = { epoch, generation: generationOf(wallUuid) };
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  let rejectDeadline!: (error: Error) => void;
  const deadline = new Promise<never>((_resolve, reject) => {
    rejectDeadline = reject;
  });
  const boundNetworkWait = () => {
    if (deadlineTimer !== undefined) {
      return;
    }
    // Editing needs the latest copy before its first snapshot. Bound this wait
    // even when the general interactive-request deadline has been switched off.
    deadlineTimer = setTimeout(
      () => rejectDeadline(new Error('LED setup refresh timed out')),
      EDITOR_REFRESH_TIMEOUT_MS,
    );
  };
  const readServer = async () => {
    // Reading needs an account: signed out there is nothing to ask.
    if ((await authToken()) === null) {
      return null;
    }
    const client = await httpClient();
    return client.request<GetSprayWallLedSetupQueryResponse>(GET_SPRAY_WALL_LED_SETUP, { boardUuid: wallUuid });
  };
  const request: Promise<void> = (async () => {
    let freshForMs = RETRY_AFTER_FAILURE_MS;
    try {
      const response = await Promise.race([readServer(), deadline]);
      if (response === null) {
        return;
      }
      freshForMs = FRESH_FOR_MS;
      // Erasure owns its own lane; nesting it inside a write would deadlock.
      if (response.sprayWallLedSetup === null) {
        await mergeServerAnswer(wallUuid, null, startedAt);
      } else {
        await serializeCacheWrite(wallUuid, () => mergeServerAnswer(wallUuid, response.sprayWallLedSetup, startedAt));
      }
    } catch {
      // The copy stands. A storage failure reads like a dropped connection: try again later.
    }
    if (epoch === startedAt.epoch) {
      freshness.set(wallUuid, { settledAtMs: Date.now(), freshForMs });
    }
  })().finally(() => {
    clearTimeout(deadlineTimer);
    if (fetches.get(wallUuid)?.promise === request) {
      fetches.delete(wallUuid);
    }
  });
  fetches.set(wallUuid, { promise: request, boundNetworkWait });
  if (forEditing) {
    boundNetworkWait();
  }
  return request;
}

async function hasCachedCopy(field: SprayWallLedField, wallUuid: string): Promise<boolean> {
  const stored = await getPreference<unknown>(
    field === 'layout' ? sprayWallLedLayoutKey(wallUuid) : sprayWallLedSettingsKey(wallUuid),
  ).catch(() => null);
  return stored !== null;
}

async function retryUnsent(wallUuid: string): Promise<void> {
  const cacheGeneration = sprayWallLedCacheGeneration(wallUuid);
  if (uploads.has(wallUuid)) {
    return;
  }
  const unsent = await readUnsent(wallUuid);
  const fields = SPRAY_WALL_LED_FIELDS.filter((field) => unsent[field]);
  if (fields.length > 0 && sprayWallLedCacheGeneration(wallUuid) === cacheGeneration) {
    queueUpload(wallUuid, fields);
  }
}

/**
 * Run before reading the copy. Settles when the copy is ready to be read.
 * Never rejects: a read that needs the server and cannot reach it falls back to
 * whatever the copy has, as the setup always did.
 */
export async function prepareSprayWallLedRead(wallUuid: string, field: SprayWallLedField): Promise<void> {
  if (isLocalOnlyWall(wallUuid)) {
    return;
  }
  const known = freshness.get(wallUuid);
  if (known && Date.now() - known.settledAtMs < known.freshForMs) {
    return;
  }
  const refresh = refreshFromServer(wallUuid);
  // After the merge, which skips whatever is still unsent. Neither step can reject.
  void refresh.then(() => retryUnsent(wallUuid));
  if (await hasCachedCopy(field, wallUuid)) {
    return;
  }
  await refresh;
}

/**
 * The editor takes one snapshot and can save the whole layout. Unlike playback,
 * it must finish refreshing before taking that snapshot, even inside the normal
 * freshness window. No later refresh is applied over the climber's active edits.
 * Known offline and failed reads retain the phone's copy.
 */
export async function prepareSprayWallLedEdit(wallUuid: string): Promise<void> {
  if (isLocalOnlyWall(wallUuid)) {
    return;
  }
  const cacheGeneration = sprayWallLedCacheGeneration(wallUuid);
  const { getConnectivitySnapshot } = await import('../connectivity/connectivity-store');
  const refreshing = !getConnectivitySnapshot().effectiveOffline || fetches.has(wallUuid);
  if (refreshing) {
    await refreshFromServer(wallUuid, true);
    void retryUnsent(wallUuid);
  }
  if (sprayWallLedCacheGeneration(wallUuid) !== cacheGeneration) {
    throw new Error('LED setup access changed');
  }
  const stored = await getPreference<unknown>(sprayWallLedLayoutKey(wallUuid), { strictParsing: true });
  const capabilities = layoutCapabilities(stored);
  if (
    stored !== null &&
    !modernLayout(capabilities) &&
    (!refreshing || reconciledLegacyLayouts.get(wallUuid) !== fieldGenerationOf(wallUuid, 'layout'))
  ) {
    // Even a clean pre-upgrade copy can predate another phone's strip or link
    // edits. Only this admission's authoritative refresh permits promotion.
    const pending = await getPreference<unknown>(sprayWallLedUnsentKey('layout', wallUuid), { strictParsing: true });
    if (pending !== null && typeof pending !== 'boolean') {
      throw new Error('Invalid saved LED layout flag');
    }
    throw new Error('Refresh the saved LED layout before editing');
  }
  if (sprayWallLedCacheGeneration(wallUuid) !== cacheGeneration) {
    throw new Error('LED setup access changed');
  }
}

/**
 * The registry also withdraws a wall for routine reasons: a draft published, an
 * offline copy removed. Only the server can say access actually went, so ask it
 * rather than erasing a copy, and any unsent save, on the registry's word.
 */
export function recheckSprayWallLedAccess(wallUuid: string): void {
  if (isLocalOnlyWall(wallUuid)) {
    return;
  }
  freshness.delete(wallUuid);
  void refreshFromServer(wallUuid);
}

/** Call before writing the copy: from here until the server has it, a read must not replace it. */
export async function markSprayWallLedSaveStarted(
  wallUuid: string,
  field: SprayWallLedField | readonly SprayWallLedField[],
  writeCopy: () => Promise<void> = async () => undefined,
): Promise<void> {
  if (isLocalOnlyWall(wallUuid)) {
    return writeCopy();
  }
  const fields = typeof field === 'string' ? [field] : field;
  const cacheGeneration = sprayWallLedCacheGeneration(wallUuid);
  const assertCurrent = () => {
    if (sprayWallLedCacheGeneration(wallUuid) !== cacheGeneration) {
      throw new Error('LED save withdrawn');
    }
  };
  bumpGeneration(wallUuid);
  if (fields.includes('layout')) {
    reconciledLegacyLayouts.delete(wallUuid);
  }
  fieldGenerations.set(wallUuid, {
    ...fieldGenerations.get(wallUuid),
    ...Object.fromEntries(fields.map((name) => [name, fieldGenerationOf(wallUuid, name) + 1])),
  });
  await serializeCacheWrite(wallUuid, async () => {
    assertCurrent();
    for (const name of fields) {
      await setPreference(sprayWallLedUnsentKey(name, wallUuid), true);
    }
    assertCurrent();
    await writeCopy();
    assertCurrent();
  });
  assertCurrent();
}

/** Call after the copy is written. */
export function queueSprayWallLedUpload(
  wallUuid: string,
  field: SprayWallLedField | readonly SprayWallLedField[],
): void {
  if (isLocalOnlyWall(wallUuid)) {
    return;
  }
  bumpGeneration(wallUuid);
  queueUpload(wallUuid, typeof field === 'string' ? [field] : [...field]);
}

function queueUpload(wallUuid: string, fields: SprayWallLedField[]): void {
  const running = uploads.get(wallUuid);
  if (running) {
    for (const field of fields) {
      running.dirty.add(field);
    }
    return;
  }
  const queue: UploadQueue = { dirty: new Set(fields) };
  uploads.set(wallUuid, queue);
  void drainUploads(wallUuid, queue);
}

async function buildUploadInput(
  wallUuid: string,
  fields: SprayWallLedField[],
): Promise<SaveSprayWallLedSetupMutationVariables['input'] | null> {
  const input: SaveSprayWallLedSetupMutationVariables['input'] = { boardUuid: wallUuid };
  if (fields.some((field) => field !== 'layout')) {
    const stored = await getPreference<unknown>(sprayWallLedSettingsKey(wallUuid), { strictParsing: true });
    const settings = readSprayWallLedSettings(stored);
    if (fields.includes('settings')) {
      const url =
        settings.controller.type === 'wled-ble'
          ? settings.controller.url
          : localAddressOrEmpty(settings.controller.url);
      input.controllerType = settings.controller.type;
      input.controllerUrl = url;
      // Sent as stored: the switch can be on before an address exists.
      input.enabled = settings.enabled;
    }
    // Only a value this phone changed: the server keeps whatever is left out.
    if (fields.includes('brightness')) {
      input.brightness = settings.brightness;
    }
    if (fields.includes('autoOff')) {
      input.autoOffMinutes = settings.autoOffMinutes;
    }
  }
  if (fields.includes('layout')) {
    const stored = await getPreference<unknown>(sprayWallLedLayoutKey(wallUuid), { strictParsing: true });
    const layout = stored === null ? null : readTnutLayout(stored);
    if (!layout) {
      throw new Error('Invalid saved T-nut layout');
    }
    const capabilities = layoutCapabilities(stored);
    if (!modernLayout(capabilities)) {
      // Keep this provenance after acknowledgement too: an editor opened after
      // a restart still needs an authoritative snapshot before promoting it.
      await setPreference(sprayWallLedLayoutKey(wallUuid), legacyLayoutCopy(layout, capabilities));
    }
    const uploadedLayout: Record<string, unknown> = { ...layout };
    for (const field of LAYOUT_CAPABILITIES) {
      if (capabilities[field]) {
        uploadedLayout[field] = layout[field] ?? (field === 'ledGroups' || field === 'ledStripes' ? null : []);
      } else {
        delete uploadedLayout[field];
      }
    }
    input.layout = uploadedLayout;
  }
  return fields.length > 0 ? input : null;
}

async function drainUploads(wallUuid: string, queue: UploadQueue): Promise<void> {
  const stale = () => uploads.get(wallUuid) !== queue;
  try {
    while (queue.dirty.size > 0 && !stale()) {
      const fields = [...queue.dirty];
      queue.dirty.clear();
      // Capture before reading disk, including saves whose copy write has not finished.
      const sentGenerations = new Map(fields.map((field) => [field, fieldGenerationOf(wallUuid, field)]));
      const clearAcknowledgedFields = () =>
        serializeCacheWrite(wallUuid, async () => {
          if (stale()) {
            return;
          }
          for (const field of fields) {
            if (fieldGenerationOf(wallUuid, field) === sentGenerations.get(field) && !queue.dirty.has(field)) {
              await removePreference(sprayWallLedUnsentKey(field, wallUuid));
            }
          }
        });
      try {
        const input = await serializeCacheWrite(wallUuid, () => buildUploadInput(wallUuid, fields));
        if (stale()) {
          return;
        }
        if (input) {
          const client = await httpClient();
          if (stale()) {
            return;
          }
          await client.request<SaveSprayWallLedSetupMutationResponse>(SAVE_SPRAY_WALL_LED_SETUP, { input });
        }
        if (stale()) {
          return;
        }
        // A read started before this upload landed still holds the old copy.
        bumpGeneration(wallUuid);
        await clearAcknowledgedFields();
        if (stale()) {
          return;
        }
        if (queue.dirty.size === 0 && !(await isUnsent('layout', wallUuid)) && !stale()) {
          notifySprayWallLedUploadOutcome(wallUuid, 'uploaded');
        }
      } catch (uploadError) {
        if (stale()) {
          return;
        }
        if (fields.includes('layout') && hasGraphqlErrorCode(uploadError, 'SPRAY_WALL_LED_STRIPE_UPGRADE_REQUIRED')) {
          if (fieldGenerationOf(wallUuid, 'layout') === sentGenerations.get('layout')) {
            reconciledLegacyLayouts.delete(wallUuid);
          }
          // The whole mutation was refused, including independent settings.
          // Retry those fields without resending the refused legacy geometry.
          for (const field of fields) {
            if (field !== 'layout') {
              queue.dirty.add(field);
            }
          }
          bumpGeneration(wallUuid);
          freshness.delete(wallUuid);
          await refreshFromServer(wallUuid, true);
          if (stale()) {
            return;
          }
        } else if (isSprayWallLedSaveRefused(uploadError)) {
          // This viewer can never send it: the server's copy wins on the next read.
          await clearAcknowledgedFields();
          if (stale()) {
            return;
          }
          freshness.delete(wallUuid);
        } else {
          freshness.set(wallUuid, { settledAtMs: Date.now(), freshForMs: RETRY_AFTER_FAILURE_MS });
          // A newer save came in while this one was on the wire: send them together, once.
          if (queue.dirty.size > 0) {
            for (const field of fields) {
              queue.dirty.add(field);
            }
            continue;
          }
        }
        notifySprayWallLedUploadOutcome(wallUuid, 'failed');
      }
    }
  } finally {
    if (uploads.get(wallUuid) === queue) {
      uploads.delete(wallUuid);
    }
  }
}

/** Test seam: forget this session's fetches, freshness and uploads, leaving storage alone. */
export function resetSprayWallLedSyncForTests(): void {
  epoch += 1;
  fetches.clear();
  freshness.clear();
  uploads.clear();
  writeGenerations.clear();
  fieldGenerations.clear();
  reconciledLegacyLayouts.clear();
}
