import { requireOptionalNativeModule } from 'expo-modules-core';
import { AppRegistry } from 'react-native';
import type { KeeperState, NativeWork } from './share-work';

type MediaScan = {
  isAvailable(): boolean;
  begin(id: number, title: string, line: string, channel: string | null, tapUrl: string | null): Promise<boolean>;
  update(id: number, title: string, line: string, fraction: number, tapUrl: string | null): void;
  end(id: number): void;
  addListener(event: 'onScanExpired', listener: (event: { id: number }) => void): { remove(): void };
};

const service = requireOptionalNativeModule<MediaScan>('BoardseshMediaScan');
let sequence = 0;
let current: number | null = null;
let keeper: KeeperState = 'none';
const timers = new Set<() => void>();

function finished() {
  current = null;
  keeper = 'none';
  timers.forEach((release) => release());
  timers.clear();
}

if (service) {
  AppRegistry.registerHeadlessTask(
    'BoardseshScanTimers',
    () => () =>
      new Promise<void>((resolve) => {
        if (current === null) {
          resolve();
        } else {
          timers.add(resolve);
        }
      }),
  );
}

// A local scan can run offline, even while a network transfer is waiting for Wi-Fi.
export const mediaWork: NativeWork = {
  isAvailable: () => service?.isAvailable() ?? false,
  async begin({ title, subtitle, channel, tapUrl }) {
    if (!service || current !== null) {
      return false;
    }
    const id = ++sequence;
    current = id;
    keeper = 'starting';
    try {
      if ((await service.begin(id, title, subtitle, channel ?? null, tapUrl ?? null)) && current === id) {
        keeper = 'running';
        return true;
      }
    } catch {
      // The review can still run while the app is in front.
    }
    if (current === id) {
      finished();
    }
    return false;
  },
  update({ title, subtitle, fraction, tapUrl }) {
    if (current !== null && title && subtitle) {
      service?.update(current, title, subtitle, fraction, tapUrl ?? null);
    }
  },
  end() {
    if (current !== null) {
      service?.end(current);
    }
    finished();
  },
  onExpired(listener) {
    const subscription = service?.addListener('onScanExpired', ({ id }) => {
      if (id === current) {
        finished();
        listener('system');
      }
    });
    return () => subscription?.remove();
  },
  // This card has a single service. Its grant and loss are already signalled by begin and onExpired.
  keeperOf: () => keeper,
  onKeeperChange: () => () => {},
  retry: () => {},
  // Only the data transfer job has an action button and state to flush on expiry.
  onAction: () => () => {},
  onExpiring: () => () => {},
};
